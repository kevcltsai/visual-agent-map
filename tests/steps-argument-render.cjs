// P7c: argument map cards in the view (title source, no summary or type tag), tree arrowheads, the managed lock panel, and the
// production createNote kind mapping. Ordinary maps must see none of it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const support = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { t } = support.load('i18n.ts');
const machine = support.load('core/argument-map/machine.ts');
const run = support.load('experiences/visual-map/argument-run.ts');
const MAP = 'Agent Workspace/Topics/map-pv1/Map.md';
const root = path.resolve(__dirname, '..');

// P -> S, C ; C -> V, E ; V -> H ; H -> N   (proposition, situation, conclusion, verified group, eliminated group, hypothesis, need)
const SPEC = [['P', null], ['S', 'P'], ['C', 'P'], ['V', 'C'], ['E', 'C'], ['H', 'V'], ['N', 'H']];
async function harness({ argument }) {
  const { repo, app } = support.fixture('en', { linkIndex: true });
  const settings = { ...support.DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  const mapDoc = { id: 'map-pv1', title: 'PV1', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-pv1');
  const byTitle = new Map();
  for (const [title, parentTitle] of SPEC) {
    const created = await repo.createNote(title, 'gpt-6-luna', mapDoc, MAP, 'workspace');
    Object.assign(created, { parentId: parentTitle ? byTitle.get(parentTitle).id : null, x: 0, y: 0 });
    byTitle.set(title, created);
    mapDoc.nodes.push(created);
  }
  const id = title => byTitle.get(title).id;
  if (argument) {
    const state = machine.newArgumentMap({ proposition: id('P'), situation: id('S'), conclusion: id('C'), verified: id('V'), eliminated: id('E') }, 'run-1');
    state.hypotheses.push({ id: id('H'), citedData: [], round: 1, location: 'verifying', needs: [{ id: id('N'), text: 'n', addedRound: 1, state: 'pending' }] });
    mapDoc.argumentMap = state;
  }
  await app.vault.create(MAP, support.core.serializeMap(mapDoc));
  await repo.rebuildDerivedData();
  const createSvg = dom.createSvg;
  const { VisualAgentMapView } = support.load('main.ts', { obsidian: { ...support.obsidian, Modal: dom.makeModal(), Notice: dom.makeNotice([]) } }, { createFragment: dom.createFragment, createSvg, requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
  const plugin = support.withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), pendingSuggestions: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    mutate: work => Promise.resolve().then(work)
  });
  const view = new VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = dom.element('div'); view.mapCanvas.stageEl = dom.element('div');
  view.mapCamera.focusNode = () => {}; view.openDetails = () => {}; view.render = () => {};
  view.mapWrite.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  await view.mapWrite.hydrate();
  const host = { children: [], replaceChildren() { this.children = []; }, appendChild(child) { this.children.push(child); } };
  view.mapCanvas.edgesEl = host; view.relationsLayerEl = { children: [], replaceChildren() {}, appendChild() {} };
  for (const [title] of SPEC) view.mapCanvas.cardEls.set(id(title), { offsetLeft: 100, offsetTop: 40, offsetWidth: 300, offsetHeight: 80 });
  return { view, host, id, repo, tips: () => host.children.filter(c => c.classes.includes('vam-argument-tip')) };
}

test('arrowheads: an argument map draws one per parent that has children, none for the proposition or the eliminated group', async () => {
  const h = await harness({ argument: true });
  h.view.edgeLayer.drawEdges();
  assert.equal(h.tips().length, 3, 'conclusion, verified group and hypothesis (their children hang to the right)');
  for (const tip of h.tips()) assert.match(tip.attrs.d, /^M 401 80 L 408 75 L 408 85 Z$/, 'on the parent right edge, point toward the parent');
  assert.equal(h.host.children.filter(c => c.classes.includes('vam-edge')).length, 6, 'the tree edges themselves are unchanged');
});

test('arrowheads: an ordinary map (no argumentMap key) draws none', async () => {
  const h = await harness({ argument: false });
  h.view.edgeLayer.drawEdges();
  assert.equal(h.tips().length, 0);
  assert.equal(h.host.children.filter(c => c.classes.includes('vam-edge')).length, 6);
});

test('arrowheads: an unusable argumentMap key draws none', async () => {
  const h = await harness({ argument: false });
  h.view.map.argumentMap = { v: 2 };
  h.view.edgeLayer.drawEdges();
  assert.equal(h.tips().length, 0);
});

test('card view: managed cards get a view, free cards and ordinary maps do not; the heading never reads the note body', async () => {
  const h = await harness({ argument: true });
  assert.equal(h.view.argumentBar.argumentCardView(h.id('H')).role, 'hypothesis');
  assert.equal(h.view.argumentBar.argumentCardView('free'), null);
  const conclusion = h.view.argumentBar.argumentCardView(h.id('C'));
  assert.equal(conclusion.titleFrom, 'text');
  const note = { title: 'Note title', summary: 'SECRET ANSWER', detail: 'SECRET BODY' };
  assert.doesNotMatch(h.view.argumentBar.argumentTitleOf(conclusion, note), /SECRET/, 'in progress shows the derived text');
  assert.equal(h.view.argumentBar.argumentTitleOf({ titleFrom: 'summary' }, note), 'SECRET ANSWER', 'a concluded card shows the summary');
  assert.equal(h.view.argumentBar.argumentTitleOf({ titleFrom: 'note' }, note), 'Note title');
  const plain = await harness({ argument: false });
  assert.equal(plain.view.argumentBar.argumentCardView(plain.id('H')), null);
});

test('renderNode and refreshCard: managed cards skip the summary, the add-summary hint and the type tag (source)', () => {
  const view = fs.readFileSync(path.join(root, 'experiences/visual-map/view.ts'), 'utf8')
    + fs.readFileSync(path.join(root, 'experiences/visual-map/card-body.ts'), 'utf8');
  assert.match(view, /if \(argumentView\)\s+renderArgumentCardBody\(\s*card,\s*argumentEnabled\(this\.plugin\) \? argumentView : \{[^}]*\},\s*\(\) => void this\.rerunFromDefinitions\(node\.id\),\s*button => \{[\s\S]*?requestArgumentResume\(this\.plugin, this\.path, button[\s\S]*?\}\s*\);\n\s+else if \(textEditable/);
  assert.match(view, /!argumentView &&\n\s+textEditable &&/);
  assert.match(view, /if \(argumentView\) \{\n\s+summary\?\.remove\(\);\n\s+addLine\?\.remove\(\);/);
  assert.match(view, /if \(argumentView\) \{\n[^\n]*\n[^\n]*\n\s+renderArgumentKind\(header, argumentView\);/);
  // Baseline 11 on 4728cbcd; main's partial-repaint commit ffd32778 added one call site; F07b adds one (relation lines to knowledge references repaint after resolve); B12 adds one (a zoom tier change redraws the edges for the taller detail cards, parent-approved): 14.
  // The text block layer's four call sites moved to text-node-layer.ts; the view's one-line port to them is not a call site.
  const layerCalls = ['text-node-layer', 'knowledge-ref-layer', 'card-paint-pass'].map(name => fs.readFileSync(path.join(root, `experiences/visual-map/${name}.ts`), 'utf8')).join('\n').split('\n').filter(line => line.includes('this.drawEdges();'));
  // The cover layer's one call (a picture arriving) moved to card-cover-layer.ts.
  const coverCalls = fs.readFileSync(path.join(root, 'experiences/visual-map/card-cover-layer.ts'), 'utf8').split('\n').filter(line => line.includes('this.host.drawEdges();'));
  const edgeLayerLines = fs.readFileSync(path.join(root, 'experiences/visual-map/edge-layer.ts'), 'utf8').split('\n').filter(line => line.includes('drawEdges') && !line.includes('drawEdges: () =>'));
  // The research stage chip's one call moved to research-paint.ts.
  const paintCalls = fs.readFileSync(path.join(root, 'experiences/visual-map/research-paint.ts'), 'utf8').split('\n').filter(line => line.includes('drawEdges'));
  // The read-back's one redraw after refreshing the cards moved to map-disk-sync.ts.
  const syncCalls = fs.readFileSync(path.join(root, 'experiences/visual-map/map-disk-sync.ts'), 'utf8').split('\n').filter(line => line.includes('drawEdges'));
  assert.equal([...view.split('\n').filter(line => line.includes('drawEdges') && !line.includes('drawEdges: () =>')), ...edgeLayerLines, ...layerCalls, ...coverCalls, ...paintCalls, ...syncCalls, ...fs.readFileSync(path.join(root, 'experiences/visual-map/map-camera.ts'), 'utf8').split('\n').filter(line => line.includes('drawEdges'))].length, 15, 'one more drawEdges call site each for F07b (knowledge-reference relations), B12 (zoom tier change) and F01-x (a reference added)');
  // 23 before the subtree chain; it checks the AI lock before each step (one more call site, same guard, no new AI entry).
  // The two goal-suggest guards (show filter, stale check) moved to goal-suggest.ts behind the lockedParent port: 24 - 2 + 1.
  // Living Node replaces runPromptItem with the guarded formal/trial runtime. Retain the editor guard and assert the new write boundary separately.
  // P1.10a removed goal-suggest with its two lockedParent ports in view.ts: 24 - 2.
  // 全部研究 (analysis-tree v2 T4): its parent step checks the lock before integrating (one more call site, same guard, the leaf batch keeps its own): 22 + 1.
  // Tree proposals (packet 6): the move and the add-child proposal each check the lock before they may be offered (two more call sites, same guard, no new AI entry): 22 + 2.
  // Title suggestions add two call sites, both the same guard and no new AI entry: titleSuggestionLocked (an AI-locked or argument-flow card never shows or lists a suggestion) and the check on fresh bytes in resolveTitleSuggestion before Apply/Keep writes: 24 + 2.
  // The roll-up of a final question checks the lock before each card it integrates (chatRollupCard; same guard): 26 + 1.
  // Stored research plan: the lock check before a plan block is written to a card's note (planBlockPorts, one more call site, on top of the roll-up's): 27 + 1.
  // 全部校對 (tree proof): the knowledge cards it will write are counted before the run, and a locked one is skipped (blockedCards; same guard, no new AI entry): 28 + 1.
  assert.equal(`${view}\n${fs.readFileSync(path.join(root, 'experiences/visual-map/run-availability.ts'), 'utf8')}\n${fs.readFileSync(path.join(root, 'experiences/visual-map/selection-synthesis.ts'), 'utf8')}\n${['chat-expand', 'chat-action-start', 'plan-blocks', 'topic-chat-request', 'topic-chat-work', 'title-suggest', 'topic-chat-window', 'multi-research', 'research-all-control', 'child-suggestions', 'outline-import-run', 'topic-move'].map(name => fs.readFileSync(path.join(root, `experiences/visual-map/${name}.ts`), 'utf8')).join('\n')}`.split('\n').filter(line => line.includes('aiLockReason(')).length, 29);
  // requirement change D-2026-12-02: the "Re-run with Standard" card action (one aiLockReason call site) was removed with the web/no-web choice: 23 - 1.
  const runtime = fs.readFileSync(path.join(root, 'experiences/visual-map/living-node-markdown.ts'), 'utf8');
  assert.match(runtime, /!readAiCard\(fm\)\s*\|\|\s*readAiLocked\(fm\)/);
});

test('lock panel: a managed card shows a pill with the managed text and no button or More item; a free card keeps the lock item', async () => {
  const h = await harness({ argument: true });
  const panel = dom.element('div'), heading = dom.element('div');
  const node = id => h.view.map.nodes.find(n => n.id === id);
  h.view.aiLockControl.renderAiLockSection(panel, node(h.id('H')), heading);
  const pill = dom.find(heading, i => dom.hasCls(i, 'vam-card-lock-pill'));
  assert.ok(pill && dom.texts(pill).includes(t('ui.card_settings_locked_managed')));
  assert.equal(dom.findAll(pill, i => i.tag === 'button').length, 0, 'no unlock button');
  assert.equal(dom.findAll(panel, i => i.tag === 'button').length, 0, 'no lock item in More');
  const free = await harness({ argument: false });
  const plainPanel = dom.element('div'), plainHeading = dom.element('div');
  free.view.aiLockControl.renderAiLockSection(plainPanel, free.view.map.nodes[0], plainHeading);
  const plainButton = dom.find(plainPanel, i => i.tag === 'button');
  assert.equal(plainButton.disabled, false);
  assert.equal(plainButton.attrs['aria-disabled'], undefined);
  assert.equal(dom.find(plainHeading, i => dom.hasCls(i, 'vam-card-lock-pill')).hidden, true);
});

test('card lock button: a managed card always shows a disabled, pressed lock that offers no unlock; a free unlocked card has none', async () => {
  const h = await harness({ argument: true });
  const node = id => h.view.map.nodes.find(n => n.id === id);
  const card = dom.element('div');
  const header = dom.element('div');
  h.view.aiLockControl.paintAiLock(card, header, node(h.id('H')));
  const button = dom.find(header, i => i.tag === 'button');
  assert.ok(button, 'managed card has the lock button even if the note is not locked');
  assert.equal(button.disabled, true);
  assert.equal(button.attrs['aria-disabled'], 'true');
  assert.equal(button.attrs['aria-pressed'], 'true');
  assert.ok(/research flow/.test(button.attrs['aria-label']));
  assert.equal(/Unlock|unlock/.test(button.attrs['aria-label']), false);
  const free = await harness({ argument: false });
  const freeHeader = dom.element('div');
  free.view.aiLockControl.paintAiLock(dom.element('div'), freeHeader, free.view.map.nodes[0]);
  assert.equal(dom.find(freeHeader, i => i.tag === 'button'), undefined);
});

test('setAiLock: managed nodes are filtered out and nothing is written; an ordinary map still locks', async () => {
  const h = await harness({ argument: true });
  const before = new Map(h.view.map.nodes.map(n => [n.id, JSON.stringify(h.view.notes.get(n.id))]));
  h.view.mapWrite.beginMapTransaction = () => { throw new Error('must not write'); };
  await h.view.aiLockControl.setAiLock(h.view.map.nodes, true);
  assert.deepEqual(new Map(h.view.map.nodes.map(n => [n.id, JSON.stringify(h.view.notes.get(n.id))])), before);
});

test('multi-select lock menu item excludes managed nodes (source)', () => {
  const view = fs.readFileSync(path.join(root, 'experiences/visual-map/selection-bar.ts'), 'utf8');
  assert.match(view, /!!node && !this\.cardContext\.isArgumentCard\(node\.id\) && !!this\.notes\.get\(node\.id\)/);
});

test('production createNote port: datum and need become evidence, hypothesis and conclusion keep theirs, the rest are topics', () => {
  const kinds = { proposition: 'topic', situation: 'topic', group: 'topic', datum: 'evidence', need: 'evidence', hypothesis: 'hypothesis', conclusion: 'conclusion' };
  for (const [kind, expected] of Object.entries(kinds)) assert.equal(run.topicKindOfNote(kind), expected, kind);
  const main = fs.readFileSync(path.join(root, 'main.ts'), 'utf8');
  assert.match(main, /topicKind: topicKindOfNote\(input\.kind\)/, 'main.ts createNote port uses the mapping');
});

test('UI fixture: each state reads as usable, shows its conclusion state, and the default covers dashed items, stances and an eliminated hypothesis', () => {
  const fixture = require('./fixtures/argument-map-ui.cjs');
  const model = support.load('core/argument-map/model.ts');
  const views = {};
  for (const [name, one] of Object.entries(fixture.states)) {
    const ids = Object.fromEntries(one.notes.map(n => [n.key, `id-${n.key}`]));
    const read = model.readArgumentMap({ nodes: one.notes.map(n => ({ id: ids[n.key] })), argumentMap: fixture.bind(one.map.argumentMap, ids) });
    assert.equal(read.kind, 'usable', name);
    views[name] = model.conclusionView(read.data);
    if (name === 'in_progress') {
      const items = [...read.data.hypotheses.flatMap(h => h.needs), ...read.data.situation.data];
      assert.ok(items.some(i => i.state === 'not_found') && items.some(i => i.state === 'pending'), 'dashed items');
      assert.deepEqual([...new Set(items.map(i => i.stance).filter(Boolean))].sort(), ['contradicts', 'opposes', 'supports', 'uncertain']);
      assert.ok(read.data.hypotheses.some(h => h.location === 'eliminated'));
    }
  }
  assert.deepEqual(Object.fromEntries(Object.entries(views).filter(([name]) => !name.startsWith('facet_'))), { in_progress: 'in_progress', concluded: 'concluded', stopped_mismatch: 'stopped_mismatch', stopped_limit: 'stopped_limit' });
});
