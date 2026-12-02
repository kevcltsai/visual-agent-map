// Picture-book engine v2: the card right-click "Picture book" submenu (rerun item, chapter-role item) and the structure-undo keyboard/refusal path,
// re-added after C7 deleted tests/steps-book-pipeline-bar.cjs. The view runs on the stand-in DOM over a real repository; the engine (plugin.bookRun,
// plugin.loadedBookRun, plugin.undoBookStructure) is a fake. Real Obsidian look, focus ring and the 400px pane are UI evidence for the tester.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { loadSource } = require('./support-replay.cjs');

const MAP = 'Agent Workspace/Topics/map-bar1/Map.md';
const notices = [];
const bundle = loadSource(`
export { VisualAgentMapView } from "./experiences/visual-map/view";
export { bookOutcomeText } from "./experiences/visual-map/book-ui";
export { setUiLanguage } from "./i18n";
`, { obsidian: { ...S.obsidian, Modal: dom.makeModal(), Notice: dom.makeNotice(notices), Component: class {}, MarkdownRenderChild: class {} } }, { createFragment: dom.createFragment, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, window: { setTimeout, clearTimeout, setInterval, clearInterval } });
const { setUiLanguage } = bundle;
const tick = () => new Promise(resolve => setImmediate(resolve));
const settle = async () => { for (let i = 0; i < 20; i++) await tick(); };

/** A map of root + two chapters; `ctl` is the fake engine's look at the book (phase as the engine says it, running, busy, cards in work). */
async function viewRig({ book = true, phase = 'done' } = {}) {
  setUiLanguage('zh-TW');
  const { repo, app } = S.fixture('zh-TW', { linkIndex: true });
  repo.settings = { ...S.DEFAULT_SETTINGS, language: 'zh-TW', cliModel: 'gpt-6-luna' };
  const mapDoc = { id: 'map-bar1', title: 'BK', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-bar1');
  for (const key of ['root', 'a', 'b']) {
    const created = await repo.createNote(key, 'gpt-6-luna', mapDoc, MAP, 'workspace', { summary: `summary of ${key}` });
    Object.assign(created, { parentId: key === 'root' ? null : mapDoc.nodes[0].id, x: 0, y: mapDoc.nodes.length * 100 });
    mapDoc.nodes.push(created);
  }
  const ids = mapDoc.nodes.map(n => n.id);
  if (book) mapDoc.bookPipeline = { v: 2, runId: 'r1', phase: 'drafting', status: 'stopped', stopEpoch: 0, revision: 1, budget: { used: 1, limit: 300 }, order: ids, chapters: Object.fromEntries(mapDoc.nodes.map(n => [n.id, { title: n.id, path: n.path, rev: 1, state: 'planned', attempts: 0 }])), bibleRev: 1, factsKey: 'k', startedAt: '2026-11-17T00:00:00.000Z', phaseStartedAt: '2026-11-17T00:00:00.000Z' };
  await app.vault.create(MAP, S.core.serializeMap(mapDoc));
  await repo.rebuildDerivedData();
  const calls = [];
  const ctl = { phase: book ? phase : undefined, status: 'stopped', running: false, busy: false, working: {}, rerun: async id => { calls.push(['rerun', id]); return { ok: true }; } };
  const plugin = S.withExpansionCoordinator({
    repo, settings: repo.settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), pendingSuggestions: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    mutate: work => Promise.resolve().then(work),
    bookRun: () => ({ state: () => (ctl.phase ? { kind: 'usable', data: { ...view.map.bookPipeline, phase: ctl.phase, status: ctl.status }, running: ctl.running, busy: ctl.busy, working: ctl.working, timing: {} } : { kind: 'absent', running: false, busy: false, working: {} }) }),
    loadedBookRun: async () => ({ rerunChapter: id => ctl.rerun(id) }),
    argumentRuns: { isRunning: () => false }
  });
  S.attachTopicRuns(plugin);
  const view = new bundle.VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.stageEl = dom.element('div'); view.contentEl = dom.element('div');
  view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)])));
  view.render = () => {};
  /** The engine's state: a stopped book at `phase`, or with a drive running / cards in work. */
  const at = (phase, over = {}) => { Object.assign(ctl, { phase, status: over.running ? 'running' : 'stopped', running: !!over.running, busy: !!over.busy, working: over.working ?? {} }); view.bookPipelineSeen = null; };
  return { view, plugin, calls, ctl, at, ids, app };
}

/** A card right-click menu; a submenu-capable one (mode 'sub') lets every item open a child menu, a flat one ('flat') has no setSubmenu so all items land in one list. */
const makeMenu = mode => {
  const items = [];
  const m = { items, addItem(build) {
    const it = {};
    const chain = { setTitle(v) { it.title = v; return chain; }, setIcon(v) { it.icon = v; return chain; }, setDisabled(v) { it.disabled = !!v; return chain; }, setChecked(v) { it.checked = v; return chain; }, setWarning() { return chain; }, onClick(fn) { it.click = fn; return chain; }, dom: { addClass() {}, setAttr() {}, createSpan() {} } };
    if (mode === 'sub') chain.setSubmenu = () => (it.sub = makeMenu(mode));
    build(chain); items.push(it); return m;
  }, addSeparator() { return m; } };
  return m;
};
const cardMenu = (h, node, mode = 'sub') => { const m = makeMenu(mode); h.view.addCardMenuActions(m, node); return m; };
/** The rows of the "Picture book" submenu (or, flat, the rows after the "Picture book" item). */
const bookRows = (h, node, mode = 'sub') => {
  const m = cardMenu(h, node, mode);
  const at = m.items.findIndex(i => i.title === '圖文書');
  return at < 0 ? undefined : mode === 'sub' ? m.items[at].sub.items : m.items.slice(at + 1);
};
const hasRerun = (h, node) => !!bookRows(h, node)?.some(i => i.title === '重寫這一章');
/** The rerun row and the note line under it. */
const rerunRows = (h, node) => { const rows = bookRows(h, node); const at = rows.findIndex(i => i.title === '重寫這一章'); return { item: rows[at], line: rows[at + 1] }; };
const roleMenu = (h, node, mode = 'sub') => {
  const rows = bookRows(h, node, mode);
  if (!rows) return { at: -1, choices: [] };
  const at = rows.findIndex(i => i.title === '章節角色');
  return { at, choices: mode === 'sub' ? rows[at]?.sub.items ?? [] : at < 0 ? [] : rows.slice(at + 1, at + 6) };
};
const noteOf = (h, node) => h.plugin.repo.readNote(node.path);
const rawOf = async (h, node) => h.app.vault.read(h.app.vault.getAbstractFileByPath(node.path));

// Replaces "right-click: the rerun item and its disabled sub line ...". Changed by C7 on purpose: the item sits in the "Picture book" submenu, is offered
// when the book is done or stopped while writing (there is no gate 2 any more), and never while a drive runs (not even disabled).
test('right-click: the rerun item and its note line show in the Picture book submenu when the book is done or stopped while writing (not at the plan gate); a busy card disables it with the reason; clicking reruns through the engine and rereads the card', async () => {
  const h = await viewRig();
  const node = h.view.map.nodes[1];
  h.at('gate');
  assert.ok(!hasRerun(h, node), 'no rerun item at the plan review');
  h.at('planning');
  assert.ok(!hasRerun(h, node), 'no rerun item while planning');
  for (const phase of ['done', 'proofing']) {
    h.at(phase);
    const { item, line } = rerunRows(h, node);
    assert.equal(item.disabled, false, phase);
    // The second line is a note (never a permanent grey disabled line): it describes the rerun while it can be used.
    assert.equal(line.title, '約 2 分鐘，前後章只改銜接句');
    assert.notEqual(line.disabled, true);
  }
  // When it cannot be used the second line says why.
  const why = over => { h.at('done', over); const { item, line } = rerunRows(h, node); return { disabled: item.disabled, line: line.title }; };
  h.at('drafting', { running: true });
  assert.equal(hasRerun(h, node), false, 'no rerun item while the drive is writing');
  // A finished book whose drive still runs (a rerun's own drive) keeps the item, greyed with the reason.
  assert.deepEqual(why({ running: true }), { disabled: true, line: '圖文書正在執行，等它結束後再重跑' });
  assert.deepEqual(why({ working: { [node.id]: { step: 'write', startedAt: 1 } } }), { disabled: true, line: '這一張正在重跑' });
  assert.deepEqual(why({ working: { [node.id]: { step: 'write', startedAt: 1, rerun: true } } }), { disabled: true, line: '這一張正在重跑' });
  assert.deepEqual(why({ working: { other: { step: 'write', startedAt: 1, rerun: true } } }), { disabled: true, line: '另一張正在重跑' });
  h.view.chatChainRunner = { current: {} };
  assert.deepEqual(why({}), { disabled: true, line: '對話進行中，等它結束後再重跑' });
  h.view.chatChainRunner = null;
  h.at('drafting');
  assert.equal(hasRerun(h, node), true, 'a book stopped while writing can rewrite one chapter');
  // A card the owner added later is not in the book's order: no rerun item for it.
  h.at('done');
  h.view.map.bookPipeline.order = [h.view.map.nodes[0].id];
  assert.equal(hasRerun(h, node), false);
  h.view.map.bookPipeline.order = h.ids;
  let reread = 0;
  h.view.rereadBookCard = async () => { reread++; };
  rerunRows(h, node).item.click();
  await settle();
  assert.deepEqual(h.calls, [['rerun', node.id]]);
  assert.equal(reread, 1);
});

// Replaces "right-click rerun through the view": the engine returns an Outcome; a refusal reaches the owner as a notice (never thrown) and the card is read again.
test('right-click rerun through the view: an engine refusal is told in a notice (never thrown) and the card is read again', async () => {
  const h = await viewRig();
  const node = h.view.map.nodes[1];
  h.at('done');
  let reread = 0;
  h.view.rereadBookCard = async () => { reread++; };
  h.ctl.rerun = async () => ({ ok: false, code: 'busy' });
  notices.length = 0;
  rerunRows(h, node).item.click();
  await settle();
  assert.equal(reread, 1);
  assert.deepEqual(notices, [bundle.bookOutcomeText('busy')], 'one plain sentence for the refusal');
  // An engine that throws is also told, not thrown at the click.
  h.ctl.rerun = async () => { throw new Error('boom'); };
  notices.length = 0;
  rerunRows(h, node).item.click();
  await settle();
  assert.equal(reread, 2);
  assert.equal(notices.length, 1);
});

// Replaces "T14 menu: a chapter card ... has the role item with five choices ...". Changed by C7 on purpose: the pipeline-role field is gone, so "AI decides"
// is marked whenever book-role-by is not owner (a role written by the pipeline carries no marker of its own).
test('T14 menu: a chapter card of a usable book has the role item with five choices (submenu, and flat where there is none); the current value is marked; three languages', async () => {
  const h = await viewRig();
  const node = h.view.map.nodes[1];
  await h.plugin.repo.writePipelineFields(node.path, { bookRole: 'body' });
  await h.view.rereadBookCard(node.id);
  for (const mode of ['sub', 'flat']) {
    const m = roleMenu(h, node, mode);
    assert.ok(m.at >= 0, mode);
    assert.deepEqual(m.choices.map(c => c.title), ['本文', '導讀', '素材導覽', '收尾', '交給 AI 決定'], mode);
    assert.deepEqual(m.choices.map(c => !!c.checked), [false, false, false, false, true], `${mode}: a pipeline-written role marks the AI option`);
  }
  await h.plugin.repo.writeBookRoleChoice(node.path, 'closing');
  await h.view.rereadBookCard(node.id);
  assert.deepEqual(roleMenu(h, node).choices.map(c => !!c.checked), [false, false, false, true, false], 'an owner role is marked itself');
  for (const [lang, expect] of [['en', ['Picture book', 'Chapter role', 'Let AI decide']], ['zh-CN', ['图文书', '章节角色', '交给 AI 决定']], ['zh-TW', ['圖文書', '章節角色', '交給 AI 決定']]]) {
    setUiLanguage(lang);
    const m = cardMenu(h, node);
    const book = m.items.find(i => i.title === expect[0]);
    assert.ok(book, lang);
    const role = book.sub.items.find(i => i.title === expect[1]);
    assert.ok(role, lang);
    assert.ok(role.sub.items.some(i => i.title === expect[2]), lang);
  }
  setUiLanguage('zh-TW');
});

test('T14 menu: a legacy v1 note whose pipeline-role differs from book-role is the owner\'s hand edit (marked as the owner role); equal values are not', async () => {
  const h = await viewRig();
  const node = h.view.map.nodes[1];
  const set = async (role, legacy) => {
    await h.plugin.repo.updateNoteRawGuarded(node.path, c => c.replace(/^---\n/, `---\nbook-role: ${role}\npipeline-role: ${legacy}\n`));
    h.view.notes.delete(node.id); await h.view.rereadBookCard(node.id);
  };
  await set('gallery', 'body');
  const note = await noteOf(h, node);
  assert.equal(note.bookRoleBy, undefined, 'no book-role-by marker on the legacy note');
  assert.deepEqual(roleMenu(h, node).choices.map(c => !!c.checked), [false, false, true, false, false], 'the hand-set role is marked, not "AI decides"');
});

test('T14 menu: a legacy note with pipeline-role equal to book-role stays with AI', async () => {
  const h = await viewRig();
  const node = h.view.map.nodes[1];
  await h.plugin.repo.updateNoteRawGuarded(node.path, c => c.replace(/^---\n/, '---\nbook-role: body\npipeline-role: body\n'));
  h.view.notes.delete(node.id); await h.view.rereadBookCard(node.id);
  assert.deepEqual(roleMenu(h, node).choices.map(c => !!c.checked), [false, false, false, false, true]);
});

test('T14 menu: absent on a non-chapter card (not in the book order) and on a map without a usable book', async () => {
  const h = await viewRig();
  const node = h.view.map.nodes[1];
  h.view.map.bookPipeline.order = [h.view.map.nodes[0].id];
  h.view.bookPipelineSeen = null;
  assert.equal(roleMenu(h, node).at, -1);
  assert.equal(bookRows(h, node), undefined, 'no Picture book submenu at all');
  const plain = await viewRig({ book: false });
  assert.equal(roleMenu(plain, plain.view.map.nodes[1]).at, -1);
  assert.equal(bookRows(plain, plain.view.map.nodes[1]), undefined);
});

test('T14 menu: a choice with no run writes book-role and book-role-by owner at once, the mark follows, and it survives a reopen; the same value is written too', async () => {
  const h = await viewRig();
  const node = h.view.map.nodes[1];
  notices.length = 0;
  roleMenu(h, node).choices[1].click();
  await settle();
  let note = await noteOf(h, node);
  assert.equal(note.bookRole, 'intro');
  assert.equal(note.bookRoleBy, 'owner');
  assert.ok(notices.some(n => n.includes('導讀') && !n.includes('正在執行')), 'no run: no deferral sentence');
  assert.deepEqual(roleMenu(h, node).choices.map(c => !!c.checked), [false, true, false, false, false]);
  // a reopen: a fresh read of the same file
  h.view.notes.delete(node.id); await h.view.rereadBookCard(node.id);
  assert.deepEqual(roleMenu(h, node).choices.map(c => !!c.checked), [false, true, false, false, false]);
  // the same value again still records the owner (a pipeline-written role chosen as is)
  await h.plugin.repo.writePipelineFields(node.path, { bookRole: 'body', bookRoleBy: null });
  await h.view.rereadBookCard(node.id);
  roleMenu(h, node).choices[0].click();
  await settle();
  note = await noteOf(h, node);
  assert.equal(note.bookRole, 'body');
  assert.equal(note.bookRoleBy, 'owner', 'same value is still the owner\'s');
});

// Changed by C7 on purpose: there is no pipeline-role field now. Handing the card to AI writes only book-role-by: ai and leaves book-role as it was.
test('T14 menu: handing the card to AI writes only book-role-by ai (book-role stays, no pipeline-role); a running book is told the change waits for the next load', async () => {
  const h = await viewRig({ phase: 'drafting' });
  const node = h.view.map.nodes[1];
  await h.plugin.repo.writeBookRoleChoice(node.path, 'gallery');
  await h.view.rereadBookCard(node.id);
  h.at('drafting', { running: true });
  notices.length = 0;
  roleMenu(h, node).choices[4].click();
  await settle();
  const note = await noteOf(h, node);
  assert.equal(note.bookRoleBy, 'ai');
  assert.equal(note.bookRole, 'gallery');
  assert.equal(note.pipelineRole, undefined, 'the pipeline-role field is gone');
  assert.ok(!/pipeline-role/.test(await rawOf(h, node)), 'nothing is written to a pipeline-role line');
  assert.ok(notices.some(n => n.includes('交給 AI') && n.includes('下次載入才生效')), 'says it takes effect from the next load');
  assert.deepEqual(roleMenu(h, node).choices.map(c => !!c.checked), [false, false, false, false, true], 'the AI option is marked again');
});

// Replaces "structure undo: the keyboard goes to the next remaining undo button ...". The runner's undo now returns an Outcome (plugin.undoBookStructure).
test('structure undo: the keyboard goes to the next remaining undo button, else to "start writing"; refusals read in plain words', () => {
  setUiLanguage('zh-TW');
  const proto = bundle.VisualAgentMapView.prototype;
  const focused = [];
  const el = name => ({ focus: () => focused.push(name) });
  const world = { undos: [el('u1'), el('u2')], confirm: el('go') };
  const fake = (at, focus) => ({ closed: false, bookBarFocus: focus, bookStructureFocusAt: at, contentEl: { querySelectorAll: () => world.undos, querySelector: sel => (sel === '.vam-book-confirm' ? world.confirm : null) } });
  proto.applyBookBarFocus.call(fake(0, 'structure-undo'));
  proto.applyBookBarFocus.call(fake(5, 'structure-undo'));
  proto.applyBookBarFocus.call(fake(-1, 'structure-undo'));
  world.undos = [];
  proto.applyBookBarFocus.call(fake(0, 'structure-undo'));
  assert.deepEqual(focused, ['u1', 'u2', 'go', 'go']);
  // The fold toggle and the accepted plan review have their own targets.
  const asked = [];
  const sel = focus => ({ closed: false, bookBarFocus: focus, contentEl: { querySelector: s => ({ focus: () => asked.push(s) }) } });
  proto.applyBookBarFocus.call(sel('structure-toggle'));
  proto.applyBookBarFocus.call(sel('plan-go'));
  assert.deepEqual(asked, ['.vam-book-structure-toggle', '.vam-book-confirm']);
  const text = code => proto.structureUndoRefusalText.call({}, code);
  assert.equal(text('missing'), '找不到封存的筆記，沒有還原任何東西。');
  assert.equal(text('stale'), '心智圖剛被改過，沒有還原；請再按一次。');
  assert.equal(text('busy'), bundle.bookOutcomeText('busy'));
  assert.equal(text('not_gate1'), bundle.bookOutcomeText('not_gate1'));
  setUiLanguage('en');
  assert.equal(text('stale'), 'The map was just changed, so nothing was undone. Press undo again.');
  setUiLanguage('zh-TW');
});

test('structure undo through the view: the pressed row sets where the keyboard lands, "undo all" sends "all"; a refusal or a throw is a notice and leaves the failed mark; success clears it and asks for the keyboard', async () => {
  setUiLanguage('zh-TW');
  const proto = bundle.VisualAgentMapView.prototype;
  const row = (op, undone) => ({ dataset: { op }, classList: { contains: c => c === 'is-undone' && undone } });
  const rows = [row('o1', true), row('o2'), row('o3')];
  const sent = [];
  const make = result => ({ closed: false, renders: 0, render() { this.renders++; }, bookStructureUndo: undefined, bookStructureFocusAt: -1, bookBarFocus: null, contentEl: { querySelectorAll: () => rows }, plugin: { undoBookStructure: async (path, ids) => { sent.push([path, ids]); if (result instanceof Error) throw result; return result; } }, structureUndoRefusalText: proto.structureUndoRefusalText });
  notices.length = 0;
  const ok = make({ ok: true });
  await proto.undoBookStructure.call(ok, MAP, ['o3']);
  assert.deepEqual(sent, [[MAP, ['o3']]]);
  assert.equal(ok.bookStructureFocusAt, 1, 'the second not-yet-undone row (o3) is where the keyboard lands next');
  assert.equal(ok.bookStructureUndo, undefined);
  assert.equal(ok.bookBarFocus, 'structure-undo');
  assert.equal(ok.renders, 2, 'one render for the busy buttons, one after');
  assert.deepEqual(notices, []);
  const all = make({ ok: true });
  await proto.undoBookStructure.call(all, MAP, 'all');
  assert.deepEqual(sent[1], [MAP, 'all']);
  assert.equal(all.bookStructureFocusAt, -1, 'undo all goes to "start writing"');
  const refused = make({ ok: false, code: 'stale' });
  await proto.undoBookStructure.call(refused, MAP, ['o2']);
  assert.deepEqual(notices, ['心智圖剛被改過，沒有還原；請再按一次。']);
  assert.equal(refused.bookStructureUndo, 'failed');
  notices.length = 0;
  const threw = make(new Error('x'));
  await proto.undoBookStructure.call(threw, MAP, ['o2']);
  assert.deepEqual(notices, [bundle.bookOutcomeText('failed')]);
  assert.equal(threw.bookStructureUndo, 'failed');
  // While one undo runs, a second press does nothing.
  const busy = make({ ok: true });
  busy.bookStructureUndo = 'busy';
  const before = sent.length;
  await proto.undoBookStructure.call(busy, MAP, ['o2']);
  assert.equal(sent.length, before);
});
