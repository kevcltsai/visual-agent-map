// Card research tree proposals: the reply field, its validation against the tree the model saw, the lenient store, and "kept only when written".
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { loadSource, load } = require('./support-replay.cjs');

const M = loadSource(`
export { parseAiResult } from "./core/steps/task/parse";
export { taskResponseShape } from "./core/steps/task/schemas";
export { assembleTaskPrompt, selectionFromContext } from "./core/steps/task/assemble";
export * from "./core/steps/structure-review/tree-proposals";
export { parseStructureReview, isSuggestionStale } from "./core/steps/structure-review/step";
export { buildStructureReviewNodes } from "./core/steps/structure-review/step";
`);
const { PendingSuggestions } = load('pending-suggestions.ts');
const { TopicRuns } = load('experiences/visual-map/topic-run.ts', { obsidian: S.obsidian });

const plain = value => JSON.parse(JSON.stringify(value));
const ctx = { title: 'T', summary: '', rules: '', detail: '', task: 'x', ancestors: '', mode: 'task', researchMode: 'local', researchDepth: 'normal', mapTree: '- [n1] R' };
const reply = extra => JSON.stringify({ summary: 'S', detail: 'D', suggestions: [], visualReferences: [], ...extra });
const draft = (kind, ref, toRef, titles, reason = 'because') => ({ kind, ref, toRef, titles, reason });

// ---- schema, prompt, parser ----
test('the schema and the parser carry treeProposals only with the map tree in the request', () => {
  const shape = M.taskResponseShape(ctx, 'en');
  assert.equal(shape.treeProposals, true);
  assert.ok(shape.schema.required.includes('treeProposals') && shape.schema.properties.treeProposals.maxItems === 3);
  assert.deepEqual(plain(shape.schema.properties.treeProposals.items.required), ['kind', 'ref', 'toRef', 'titles', 'reason']);
  const fast = M.taskResponseShape({ ...ctx, researchDepth: 'fast' }, 'en');
  assert.equal(fast.treeProposals, true); assert.equal('outline' in fast.schema.properties, false);
  for (const other of [{ mapTree: undefined }, { countRepair: true }, { mode: 'synthesize' }, { intermediateDetail: true }]) {
    const none = M.taskResponseShape({ ...ctx, ...other }, 'en');
    assert.equal(none.treeProposals, undefined, JSON.stringify(other)); assert.equal('treeProposals' in none.schema.properties, false);
  }
  const noFlag = M.parseAiResult(reply({ treeProposals: [draft('move', 'n2', 'n1', [])] }), 'L', 'en');
  assert.equal('treeProposals' in noFlag, false);
});

test('the prompt asks for treeProposals, says empty is normal, and only with the tree', () => {
  const text = (context, language = 'zh-TW') => M.assembleTaskPrompt(M.selectionFromContext(context, language), 'research', context, language).text;
  assert.match(text(ctx), /treeProposals[^]*空陣列是正常答案，絕對不要[^]*編造/);
  assert.match(text(ctx, 'en'), /treeProposals[^]*empty list is the normal answer[^]*never invent/);
  assert.match(text(ctx), /具體案例只在對讀者有幫助時才用，而且只用來源或給定的資料支持的案例/);
  assert.ok(!text({ ...ctx, mapTree: undefined }).includes('treeProposals'));
  assert.ok(!text({ ...ctx, countRepair: true }).includes('treeProposals'));
});

test('parser: well-formed items stay (0-3), a malformed item drops only itself, text is one line and clipped', () => {
  const long = 'x'.repeat(500);
  const parsed = M.parseAiResult(reply({ treeProposals: [
    draft('merge', 'n2', 'n3', [], 'same\ntopic'),
    { kind: 'bogus', ref: 'n1', toRef: '', titles: [], reason: 'r' },
    null, 'text', { kind: 'move', ref: 'n1', toRef: 'n2', titles: 'no', reason: '' },
    draft('add', 'n1', '', ['[[Bad]] ```title', 7, long], 'r'),
    draft('move', 'n2', 'n3', []), draft('move', 'n3', 'n2', [])
  ] }), 'L', 'en', true);
  const list = plain(parsed.treeProposals);
  assert.equal(list.length, 3);
  assert.equal(list[0].reason, 'same topic');
  assert.equal(list[1].kind, 'add'); assert.equal(list[1].titles.length, 2);
  assert.ok(!list[1].titles[0].includes('[[') && !list[1].titles[0].includes('```')); assert.equal([...list[1].titles[1]].length, 120);
  // A plain result keeps its exact shape: no field when there is nothing to keep.
  for (const extra of [{ treeProposals: 'x' }, { treeProposals: [] }, {}]) assert.equal('treeProposals' in M.parseAiResult(reply(extra), 'L', 'en', true), false);
});

// ---- validation ----
// root(n1) -> a(n2) -> a1(n3); root -> b(n4); root -> c(n5); b -> b1(n6)
const nodes = [['root', null], ['a', 'root'], ['a1', 'a'], ['b', 'root'], ['c', 'root'], ['b1', 'b']].map(([id, parentId]) => ({ id, parentId }));
const refs = { n1: 'root', n2: 'a', n3: 'a1', n4: 'b', n5: 'c', n6: 'b1' };
const tree = M.buildStructureReviewNodes(nodes, id => ({ title: id.toUpperCase(), summary: '', status: '' }));
const resolve = (drafts, blocked = () => false) => plain(M.resolveTreeProposals(drafts, refs, tree, blocked));

test('validation: valid merge, move, add and split are kept with the basis of the tree the model saw', () => {
  const kept = resolve([draft('merge', 'n4', 'n5', []), draft('move', 'n3', 'n5', []), draft('add', 'n5', '', ['New']), draft('split', 'n2', '', ['X', 'Y'])]);
  assert.deepEqual(kept.map(p => p.kind), ['merge', 'move', 'strengthen', 'split']);
  assert.deepEqual(kept[0], { kind: 'merge', targetId: 'b', reason: 'because', mergeIntoId: 'c', otherTitle: 'C', basis: { targetTitle: 'B', targetParentId: 'root' } });
  assert.equal(kept[2].title, 'New'); assert.deepEqual(kept[3].titles, ['X', 'Y']);
  assert.equal(M.isSuggestionStale(kept[0], [{ id: 'b', title: 'B', parentId: 'root' }, { id: 'c', title: 'C', parentId: 'root' }]), false);
  assert.equal(M.isSuggestionStale(kept[0], [{ id: 'b', title: 'B2', parentId: 'root' }, { id: 'c', title: 'C', parentId: 'root' }]), true);
});

test('validation: unknown refs, the root, cycles, no-ops, repeats, bad counts and locked targets each drop only themselves', () => {
  const bad = [
    draft('move', 'n9', 'n1', []), draft('move', 'n2', 'n9', []), draft('move', 'toString', 'n1', []), draft('move', '__proto__', 'n1', []),
    draft('move', 'n1', 'n2', []), draft('merge', 'n1', 'n2', []), draft('split', 'n1', '', ['X', 'Y']),
    draft('move', 'n2', 'n3', []), draft('move', 'n2', 'n2', []), draft('merge', 'n2', 'n3', []),
    draft('move', 'n3', 'n2', []), draft('add', 'n1', '', ['Fresh']),
    draft('split', 'n2', '', ['X']), draft('split', 'n2', '', ['1', '2', '3', '4', '5']), draft('split', 'n2', '', ['X', 'X']), draft('split', 'n2', '', ['A1', 'Z']),
    draft('add', 'n1', '', []), draft('add', 'n1', '', ['A', 'B']), draft('add', 'n2', '', ['A1']), draft('move', 'n4', 'n1', [])
  ];
  const kept = resolve(bad);
  // only "add under root: Fresh" is valid here
  assert.deepEqual(kept.map(p => [p.kind, p.targetId, p.title]), [['strengthen', 'root', 'Fresh']]);
  assert.deepEqual(resolve([draft('move', 'n3', 'n5', []), draft('move', 'n3', 'n5', [])]).length, 1);
  assert.deepEqual(resolve([draft('move', 'n3', 'n5', []), draft('move', 'n6', 'n5', [])], p => p.targetId === 'a1').map(p => p.targetId), ['b1']);
  assert.deepEqual(resolve([draft('split', 'n2', '', ['X', 'Y'])], () => { throw new Error('x'); }), []);
  assert.deepEqual(resolve([]), []);
});

test('the structure review keeps rejecting split: its kinds and schema are unchanged', () => {
  assert.deepEqual([...loadSource('export { STRUCTURE_SUGGESTION_KINDS } from "./core/steps/structure-review/step";').STRUCTURE_SUGGESTION_KINDS], ['strengthen', 'reduce', 'move', 'merge']);
  assert.throws(() => M.parseStructureReview(JSON.stringify({ suggestions: [{ kind: 'split', targetId: 'a', reason: 'r', title: '', newParentId: '', mergeIntoId: '' }] }), tree, 'en'));
});

test('addTreeProposals: a repeat replaces the older one and the oldest beyond 30 go', () => {
  const make = n => ({ kind: 'move', targetId: `t${n}`, reason: 'r', newParentId: 'p', basis: { targetTitle: 'T', targetParentId: null } });
  const old = Array.from({ length: 30 }, (_, i) => make(i));
  const next = plain(M.addTreeProposals(old, [make(5), make(100)]));
  assert.equal(next.length, 30); assert.equal(next.at(-1).targetId, 't100'); assert.equal(next.at(-2).targetId, 't5');
  assert.equal(next.some(p => p.targetId === 't0'), false);
});

test('a proposal the user could still take that gives way to a newer one is told in the window, until it is closed; one that no longer fits goes first and is not', () => {
  const { VisualAgentMapView } = S.load('main.ts', { obsidian: { ...S.obsidian, Notice: class { hide() {} } } });
  const ids = Array.from({ length: 34 }, (_, i) => `k${i}`), all = [['root', null], ...ids.map(id => [id, 'root'])].map(([id, parentId]) => ({ id, parentId }));
  const store = new Map(), view = new VisualAgentMapView({ app: {} }, { settings: { ...S.DEFAULT_SETTINGS, language: 'en' }, pendingTreeProposals: store, views: () => [] });
  view.map = { id: 'map-1', nodes: all.map(n => ({ ...n, x: 0, y: 0, path: `${n.id}.md` })), viewport: {} };
  view.notes = new Map(all.map(n => [n.id, { title: n.id }]));
  const shown = all.map(n => ({ ...n, title: n.id, summary: '', researched: true })), names = Object.fromEntries(all.map(n => [n.id, n.id]));
  const keep = id => view.reviewControl.keepTreeProposals([draft('split', id, '', ['P', 'Q'])], names, shown, 'map-1');
  let host;
  const over = () => { view.reviewControl.treeProposalsWindow = null; view.reviewControl.openTreeProposals(); host = view.reviewControl.treeProposalsWindow.host; return host.pushedOut(); };
  view.render = () => {}; S.obsidian.Modal.prototype.open ??= () => {};
  ids.slice(0, 30).forEach(keep);
  assert.equal(over(), 0);
  view.notes.set('k7', { title: 'renamed' });
  keep('k30');
  assert.equal(store.get('map-1').length, 30); assert.equal(over(), 0, 'the one that no longer fits made room');
  keep('k31'); keep('k32');
  assert.equal(over(), 2);
  host.closed([]);
  assert.equal(over(), 0);
});

// ---- store ----
function memoryAdapter(files = {}) {
  return {
    files,
    async exists(path) { return path in files; },
    async read(path) { if (!(path in files)) throw new Error('ENOENT'); return files[path]; },
    async write(path, data) { files[path] = data; },
    async rename(path, to) { files[to] = files[path]; delete files[path]; },
    async remove(path) { delete files[path]; }
  };
}
const good = { kind: 'move', targetId: 'a', reason: 'r', newParentId: 'b', basis: { targetTitle: 'A', targetParentId: 'root' } };

test('store: a bad entry is skipped, the good ones load and later saves still work', async () => {
  const errors = [];
  const files = { 'p.json': JSON.stringify([['m1', [good, { kind: 'move' }, 5, { ...good, basis: null }]], ['m2', [{ nope: 1 }]], 'junk', ['m3', [{ ...good, kind: 'split', titles: ['X', 'Y'] }]]]) };
  const adapter = memoryAdapter(files);
  const store = new PendingSuggestions(adapter, 'p.json', e => errors.push(e), M.isTreeProposal);
  await store.load();
  assert.deepEqual(errors, []);
  assert.deepEqual([...store.keys()], ['m1', 'm3']); assert.equal(store.get('m1').length, 1);
  store.set('m4', [good]); await store.flush();
  assert.deepEqual(JSON.parse(files['p.json']).map(([key]) => key), ['m1', 'm3', 'm4']);
});

// ---- the run keeps proposals only for a written result ----
const fakeNote = (over = {}) => ({ title: 'T', summary: '', rules: '', detail: '', prompt: 'ask', model: 'm1', reasoning: undefined, researchMode: 'local', visualMode: 'off', sourcePaths: [], referencePaths: [], thinkingOrigin: '', status: 'idea', newFindings: '', ...over });
function runs(answer, ask) {
  const store = new Map([['A.md', fakeNote()]]);
  const repo = {
    readNote: async p => ({ ...store.get(p) }),
    updateNote: async (p, patch) => { Object.assign(store.get(p), patch); },
    updateNoteGuarded: async (p, patch, opt) => { if (opt?.authorize && !opt.authorize()) return 'discarded'; await repo.updateNote(p, patch); return 'written'; }
  };
  const run = new TopicRuns({
    running: () => new Set(), activeTasks: () => new Map(), repository: () => repo,
    resolveModel: runOnce => ({ model: runOnce.model }), aiTasks: () => ({ chartEligible: () => false }), mutate: () => work => work(),
    askModel: ask ?? (async (_c, _m, _r, _s, onExchange, accepted) => { onExchange('ex'); accepted(); return answer; }),
    settings: () => ({ language: 'en', aiExchangeLoggingEnabled: false }), exchanges: () => null, recordFailure: (_l, e) => String(e?.message ?? e),
    progress: () => ({ begin() {}, newAttempt() {}, stage() {}, preview() {}, markSlow() {}, end() {} }),
    runStyle: () => ({ template: undefined, recipe: { ref: 'builtin:general', source: 'topic' }, label: { fileName: 'std' }, contextFields: {}, issues: {} }),
    clearOtherHistory() {}, refreshViews() {}
  });
  const got = [], failed = [];
  const options = over => ({ origin: 'v', request: { task: 'go', researchMode: 'local' }, failed: m => failed.push(m), notify: m => failed.push(m), ancestors: async () => '', userTexts: () => '',
    mapTree: () => ({ text: '- [n1] R', refs: { n1: 'root' } }), onTreeProposals: (d, r) => got.push([d, r]), ...over });
  return { run, store, got, failed, options };
}
const base = { summary: 'S', detail: 'D', visualReferences: [], suggestions: [], treeProposals: [draft('add', 'n1', '', ['New'])] };

test('run: after the write the proposals and the refs of the shown tree reach the hook', async () => {
  const h = runs(base);
  await (await S.startResearch({ topicRuns: h.run }, { path: 'A.md' }, h.options())).finished;
  assert.equal(h.store.get('A.md').status, 'completed');
  assert.deepEqual(plain(h.got), [[base.treeProposals, { n1: 'root' }]]);
});

test('run: no proposals without a tree, with an empty list, on a stale note, on a failed ask; a throwing hook never fails the research', async () => {
  const none = runs(base); await (await S.startResearch({ topicRuns: none.run }, { path: 'A.md' }, none.options({ mapTree: () => null }))).finished; assert.deepEqual(none.got, []);
  const empty = runs({ ...base, treeProposals: [] }); await (await S.startResearch({ topicRuns: empty.run }, { path: 'A.md' }, empty.options())).finished; assert.deepEqual(empty.got, []);
  let release; const gate = new Promise(r => { release = r; });
  const stale = runs(base, async (_c, _m, _r, _s, _e, accepted) => { accepted(); await gate; return base; });
  const handle = await S.startResearch({ topicRuns: stale.run }, { path: 'A.md' }, stale.options());
  stale.store.get('A.md').detail = 'edited'; release(); await handle.finished;
  assert.deepEqual(stale.got, []); assert.equal(stale.store.get('A.md').detail, 'edited');
  const broken = runs(undefined, async (_c, _m, _r, _s, _e, accepted) => { accepted(); throw new Error('boom'); });
  await (await S.startResearch({ topicRuns: broken.run }, { path: 'A.md' }, broken.options())).finished; assert.deepEqual(broken.got, []);
  const throwing = runs(base);
  await (await S.startResearch({ topicRuns: throwing.run }, { path: 'A.md' }, throwing.options({ onTreeProposals: () => { throw new Error('bad'); } }))).finished;
  assert.equal(throwing.store.get('A.md').status, 'completed'); assert.deepEqual(throwing.failed, []);
});

// ---- the view keeps the valid ones per map, and never touches the map ----
test('view.reviewControl.keepTreeProposals: valid proposals are stored under the map id, locked and structurally refused merges are not', () => {
  const { VisualAgentMapView } = S.load('main.ts', { obsidian: { ...S.obsidian, Notice: class { hide() {} } } });
  const store = new Map();
  const map = { id: 'map-1', nodes: nodes.map(n => ({ ...n, x: 0, y: 0, path: `${n.id}.md` })), viewport: {} };
  const before = JSON.stringify(map);
  const view = new VisualAgentMapView({ app: {} }, { settings: { ...S.DEFAULT_SETTINGS, language: 'en' }, pendingTreeProposals: store, views: () => [] });
  view.map = map;
  view.notes = new Map(nodes.map(n => [n.id, { aiLocked: n.id === 'c' }]));
  const shown = nodes.map(n => ({ ...n, title: n.id.toUpperCase(), summary: '', researched: true }));
  view.reviewControl.keepTreeProposals([draft('merge', 'n4', 'n2', []), draft('merge', 'n6', 'n2', []), draft('move', 'n3', 'n5', []), draft('add', 'n5', '', ['X']), draft('split', 'n4', '', ['P', 'Q']), draft('merge', 'n2', 'n4', [])], refs, shown, 'map-1');
  // merge b into a: siblings, kept. merge b1 into a: different parents, refused. move a1 under locked c: refused. add under locked c: refused; a sibling merge the other way is kept.
  assert.deepEqual(plain(store.get('map-1')).map(p => [p.kind, p.targetId]), [['merge', 'b'], ['split', 'b'], ['merge', 'a']]);
  view.reviewControl.keepTreeProposals([draft('move', 'n3', 'n4', [])], refs, shown, 'map-1');
  assert.equal(store.get('map-1').length, 4);
  assert.equal(JSON.stringify(map), before);
  view.reviewControl.keepTreeProposals([draft('move', 'n3', 'n4', [])], refs, shown, 'map-1');
  assert.equal(store.get('map-1').length, 4);
});

test('the bar of the proposals: closed, it stays closed after a reload, the menu still opens them, and a new proposal brings it back', () => {
  const { VisualAgentMapView } = S.load('main.ts', { obsidian: { ...S.obsidian, Notice: class { hide() {} } } });
  const settings = { ...S.DEFAULT_SETTINGS, language: 'en' }, store = new Map([['map-1', [good]]]);
  let saved = 0;
  const open = () => {
    const view = new VisualAgentMapView({ app: {} }, { settings, saveSettings: async () => { saved++; }, pendingTreeProposals: store, views: () => [] });
    view.map = { id: 'map-1', nodes: [], viewport: {} }; view.render = () => {};
    return view.reviewControl;
  };
  const first = open();
  assert.equal(first.treeProposalsClosed(), false);
  first.closeTreeProposalsBar();
  assert.equal(saved, 1);
  const again = open();
  assert.equal(again.treeProposalsClosed(), true);
  assert.equal(again.menuState().proposals.count, 1, 'nothing is lost: the map menu lists them');
  store.set('map-1', [good, { ...good, targetId: 'c' }]);
  assert.equal(again.treeProposalsClosed(), false);
  store.delete('map-1');
  assert.equal(again.menuState().proposals, null);
});
test('view.reviewControl.keepTreeProposals: a pane that shows another map, no map, or the same map reopened', () => {
  const { VisualAgentMapView } = S.load('main.ts', { obsidian: { ...S.obsidian, Notice: class { hide() {} } } });
  const mk = id => ({ id, nodes: nodes.map(n => ({ ...n, x: 0, y: 0, path: `${n.id}.md` })), viewport: {} });
  const store = new Map();
  const view = new VisualAgentMapView({ app: {} }, { settings: { ...S.DEFAULT_SETTINGS, language: 'en' }, pendingTreeProposals: store, views: () => [] });
  view.notes = new Map(nodes.map(n => [n.id, { aiLocked: false }]));
  const shown = nodes.map(n => ({ ...n, title: n.id.toUpperCase(), summary: '', researched: true }));
  const keep = () => view.reviewControl.keepTreeProposals([draft('merge', 'n4', 'n2', [])], refs, shown, 'map-A');
  view.map = mk('map-B'); keep();
  assert.equal(store.size, 0, 'map B open: nothing stored under B or A');
  view.map = null; keep();
  assert.equal(store.size, 0, 'pane closed');
  view.map = mk('map-A'); keep();
  assert.equal(store.get('map-A').length, 1, 'same map reopened is stored under A');
  assert.equal(store.has('map-B'), false);
});

// ---- the list names a card that was merged away or deleted since the proposal was made ----
test('view.reviewControl.describeTreeProposal: a card gone from the map keeps its name in the row; cards still there are unchanged', () => {
  const { VisualAgentMapView } = S.load('main.ts', { obsidian: { ...S.obsidian, Notice: class { hide() {} } } });
  const map = { id: 'map-1', nodes: nodes.map(n => ({ ...n, x: 0, y: 0, path: `${n.id}.md` })), viewport: {} };
  const view = new VisualAgentMapView({ app: {} }, { settings: { ...S.DEFAULT_SETTINGS, language: 'en' }, pendingTreeProposals: new Map(), views: () => [] });
  view.map = map;
  view.notes = new Map(nodes.map(n => [n.id, { aiLocked: false, title: n.id.toUpperCase() }]));
  const shown = nodes.map(n => ({ ...n, title: n.id.toUpperCase(), summary: '', researched: true }));
  view.reviewControl.keepTreeProposals([draft('merge', 'n4', 'n2', []), draft('move', 'n3', 'n5', []), draft('add', 'n5', '', ['X']), draft('split', 'n4', '', ['P', 'Q'])], refs, shown, 'map-1');
  const [merge, move, add, split] = view.reviewControl.treeProposalsOfMap();
  const rows = () => [merge, move, add, split].map(p => view.reviewControl.describeTreeProposal(p).title);
  const before = rows();
  assert.ok(before.every(title => !title.includes('“”')), before.join(' | '));
  // b (merge/split target) and a (merge into) are gone from the map; c (move's new parent) too.
  map.nodes = map.nodes.filter(n => !['b', 'a', 'c'].includes(n.id));
  const after = rows();
  assert.deepEqual(after, before, 'the rows read the same once the cards are gone');
  assert.ok(after.every(title => !title.includes('“”')));
  assert.ok(view.reviewControl.describeTreeProposal(merge).note.includes('because'));
});

test('view.reviewControl.describeTreeProposal: a proposal saved before names were kept says the card is gone, never empty quotes', () => {
  const { VisualAgentMapView } = S.load('main.ts', { obsidian: { ...S.obsidian, Notice: class { hide() {} } } });
  const map = { id: 'map-1', nodes: nodes.filter(n => n.id === 'root').map(n => ({ ...n, x: 0, y: 0, path: `${n.id}.md` })), viewport: {} };
  const view = new VisualAgentMapView({ app: {} }, { settings: { ...S.DEFAULT_SETTINGS, language: 'en' }, pendingTreeProposals: new Map(), views: () => [] });
  view.map = map;
  view.notes = new Map();
  const old = { kind: 'merge', targetId: 'b', mergeIntoId: 'a', reason: 'because', basis: { targetTitle: 'B', targetParentId: 'root' } };
  assert.ok(M.isTreeProposal(old), 'a proposal saved by the earlier version still loads');
  const { title, note } = view.reviewControl.describeTreeProposal(old);
  assert.equal(title, 'Merge “B” and “a card no longer on the map”');
  assert.ok(!title.includes('“”') && note.includes('because'));
  const noBasisTitle = view.reviewControl.describeTreeProposal({ ...old, basis: { targetTitle: '', targetParentId: 'root' } }).title;
  assert.ok(!noBasisTitle.includes('“”'), noBasisTitle);
});

// ---- the open list follows the map: an undo that brings a card back un-greys its row ----
test('proposals list: refresh() redraws the rows when the map changed under the open list (undo of a merge/delete)', () => {
  const dom = require('./support-dom.cjs');
  const { TreeProposalsModal } = load('experiences/visual-map/tree-proposals-modal.ts', { obsidian: { ...S.obsidian, Modal: dom.makeModal() } });
  const { t } = load('i18n.ts');
  const proposal = { kind: 'merge', targetId: 'b', mergeIntoId: 'a', reason: 'because', basis: { targetTitle: 'B', targetParentId: 'root' } };
  let stale = t('ui.tree_proposal_stale_missing');
  const modal = new TreeProposalsModal({}, {
    proposals: () => [proposal], describe: () => ({ title: 'Merge “B” and “A”', note: 'because' }),
    staleReason: () => stale, apply: async () => true, dismiss: () => {}, closed: () => {}
  });
  modal.open();
  const apply = () => dom.findAll(modal.contentEl, i => i.tag === 'button' && /vam-structure-apply/.test(i.cls ?? i.attrs?.class ?? ''))[0];
  assert.equal(apply().disabled, true, 'a card is gone: the row is out of date');
  stale = null; // undo brought the card back
  modal.refresh();
  assert.equal(apply().disabled, false, 'the row is normal again without closing the list');
  assert.ok(!dom.texts(modal.contentEl).join(' ').includes(t('ui.tree_proposal_stale_0', t('ui.tree_proposal_stale_missing'))));
  stale = t('ui.tree_proposal_stale_missing'); modal.refresh();
  assert.equal(apply().disabled, true, 'and out of date again when the card goes again (redo)');
});

test('view.render() refreshes the open proposals list', () => {
  const { VisualAgentMapView } = S.load('main.ts', { obsidian: { ...S.obsidian, Notice: class { hide() {} } } });
  const view = new VisualAgentMapView({ app: {} }, { settings: { ...S.DEFAULT_SETTINGS, language: 'en' }, pendingTreeProposals: new Map(), views: () => [] });
  let refreshed = 0;
  view.paint = () => {}; view.noteLoading = { lockWhileLoading() {} }; view.cardFit = { settleCardHeights() {} };
  view.reviewControl.treeProposalsWindow = { refresh: () => { refreshed++; } };
  view.render();
  assert.equal(refreshed, 1);
});
