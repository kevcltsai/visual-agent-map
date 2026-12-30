// AI lock (owner request 2026-11-04): `ai-locked: true` on a topic note forbids AI-initiated writes to the topic and its
// relations. Ticket 02: reader, writer, the shared helper, the inspector toggle and card button, and research refused
// before any provider call and fenced at write time.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support.cjs');
const { runCard } = S;
const dom = require('./support-dom.cjs');
const { core, fixture, DEFAULT_SETTINGS, obsidian, withExpansionCoordinator, attachTopicRuns, startResearch, until } = S;

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const lock = S.load('core/ai-lock.ts');
const values = S.load('note-values.ts');
const { t } = S.load('i18n.ts');
const MAP = 'Agent Workspace/Topics/map-a/Map.md';
const LOCKED_NOTICE = /卡片已鎖定，AI 不會修改|Card is locked; AI will not change it/;

// ---- the pure helper --------------------------------------------------------------------------------------------------
const tree = () => ({
  nodes: [
    { id: 'root', parentId: null }, { id: 'a', parentId: 'root' }, { id: 'a1', parentId: 'a' }, { id: 'b', parentId: 'root' }, { id: 'c', parentId: null }
  ],
  topicRelations: [{ kind: 'supports', from: 'c', to: 'b' }]
});
const notesOf = locked => new Map(['root', 'a', 'a1', 'b', 'c'].map(id => [id, locked.includes(id) ? { aiLocked: true } : {}]));

test('helper: nothing locked never blocks', () => {
  for (const op of ['write', 'addChild', 'remove', 'move']) assert.equal(lock.aiLockBlock(op, ['a', 'b', 'c'], tree(), notesOf([]), { to: 'root' }), null, op);
  assert.equal(lock.mapHasAiLock(tree(), notesOf([])), false);
  assert.equal(lock.mapHasAiLock(tree(), notesOf(['a1'])), true);
});

test('helper: a locked target refuses every op; write and addChild look only at the target', () => {
  for (const op of ['write', 'addChild', 'remove', 'move']) assert.equal(lock.aiLockBlock(op, ['a'], tree(), notesOf(['a'])), 'locked', op);
  for (const op of ['write', 'addChild']) assert.equal(lock.aiLockBlock(op, ['a1'], tree(), notesOf(['root'])), 'locked', 'a lock holds for every card under the locked one');
  assert.equal(lock.aiLockBlock('write', ['c'], tree(), notesOf(['root'])), null, 'another tree is not under it');
});

test('helper: removing or moving a direct child of a locked topic is refused', () => {
  assert.equal(lock.aiLockBlock('remove', ['a1'], tree(), notesOf(['a'])), 'lockedParent');
  assert.equal(lock.aiLockBlock('move', ['a1'], tree(), notesOf(['a']), { to: 'b' }), 'lockedParent');
  assert.equal(lock.aiLockBlock('move', ['b'], tree(), notesOf(['a']), { to: 'a' }), 'lockedParent', 'moving under a locked topic adds it a child');
  assert.equal(lock.aiLockBlock('move', ['b'], tree(), notesOf(['a']), { to: 'c' }), null);
});

test('helper: removing a subtree with a locked topic, or a topic related to a locked one, is refused', () => {
  assert.equal(lock.aiLockBlock('remove', ['a'], tree(), notesOf(['a1'])), 'lockedDescendant');
  assert.equal(lock.aiLockBlock('remove', ['c'], tree(), notesOf(['b'])), 'lockedRelation');
  assert.equal(lock.aiLockBlock('remove', ['b'], tree(), notesOf(['c'])), 'lockedRelation', 'relations count in both directions');
  assert.equal(lock.aiLockBlock('remove', ['c'], tree(), notesOf(['a'])), null);
  assert.equal(lock.aiLockBlock('remove', ['x'], tree(), notesOf(['a'])), null, 'an id off the map checks only itself');
  assert.equal(lock.aiLockBlock('write', ['a'], tree(), id => id === 'a'), 'locked', 'a function answers the lock too');
});

// ---- reader and writer ------------------------------------------------------------------------------------------------
test('reader: only `ai-locked: true` locks; anything else reads as unlocked', () => {
  assert.equal(values.readAiLocked({ 'ai-locked': true }), true);
  for (const value of [undefined, false, 'true', 1, null]) assert.equal(values.readAiLocked({ 'ai-locked': value }), false, String(value));
});

async function harness(titles = ['A', 'B'], plugin = {}, modalBase = null) {
  const { repo, app, contents } = fixture('zh-TW');
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(mapDoc));
  const nodes = [];
  for (const title of titles) {
    const created = await repo.createNote(title, 'gpt-6-luna', mapDoc, MAP, 'workspace');
    await repo.updateNote(created.path, { prompt: `Research ${title}` });
    mapDoc.nodes.push(created);
    nodes.push(created);
  }
  await repo.saveMap(MAP, mapDoc);
  const calls = [], notices = [], logged = [];
  let gate = null;
  const reply = { summary: 'AI summary', detail: 'AI detail', visualReferences: [], suggestions: [] };
  const host = withExpansionCoordinator({
    repo, settings: { ...DEFAULT_SETTINGS, language: 'zh-TW', cliModel: 'gpt-6-luna', cliReasoning: 'low' }, running: new Set(),
    logs: { appendLog: (...entry) => logged.push(entry) }, getBookPipelineProgress: () => undefined,
    rebuildDerivedData: async () => {},
    recordFailure: (_label, error) => String(error?.message ?? error), views: () => [],
    mutate: async work => work(),
    confirmAiUsage: async (_model, run) => { await run(); return true; },
    askModel: async (context, model, _reasoning, signal, _exchange, accepted) => {
      calls.push({ title: context.title, model });
      accepted?.();
      if (gate) await new Promise((resolve, reject) => { gate.push(resolve); signal?.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }))); });
      return reply;
    },
    ...plugin
  });
  repo.settings = host.settings;
  const modals = [];
  const { VisualAgentMapView } = S.load('main.ts', { obsidian: { ...obsidian, Notice: class { constructor(message) { notices.push(message); } hide() {} }, Modal: modalBase ? class extends modalBase { open() { modals.push(this); super.open(); } } : class { constructor(app) { this.app = app; } open() { modals.push(this); } close() {} } } });
  const view = new VisualAgentMapView({ app }, attachTopicRuns(host));
  view.chatHighlight.armHighlightFade = () => {}; // the 5 s fade is not under test here
  const hydrate = async () => { view.notes = new Map(await Promise.all(mapDoc.nodes.map(async n => [n.id, await repo.readNote(n.path, mapDoc)]))); };
  Object.assign(view, { path: MAP, map: mapDoc, contentEl: { querySelector: () => null }, render() {}, ancestorContext: async () => '' }); Object.assign(view.mapWrite ??= {}, { hydrate });
  view.plugin.topicRuns.charts.ask = () => {};
  await hydrate();
  const raw = node => contents.get(node.path);
  return { repo, app, contents, view, host, nodes, calls, notices, logged, raw, modals, reply, hold: () => { gate = []; return gate; } };
}
const research = { researchMode: 'local', researchDepth: 'normal', visualMode: 'off', referenceGroups: [] };

test('writer: writeAiLocked adds and removes only `ai-locked`; readNote reads it as aiLocked', async () => {
  const h = await harness(['A']);
  const [a] = h.nodes;
  const before = h.raw(a);
  assert.equal((await h.repo.readNote(a.path)).aiLocked, undefined, 'absent = unlocked, no key on the note');
  await h.repo.writeAiLocked(a.path, true);
  assert.match(h.raw(a), /^ai-locked: true$/m);
  assert.equal((await h.repo.readNote(a.path)).aiLocked, true);
  assert.equal(h.raw(a).replace(/^ai-locked: true\n/m, ''), before, 'no other byte changes');
  await h.repo.writeAiLocked(a.path, false);
  assert.equal(h.raw(a), before, 'unlock removes the key and restores the note byte for byte');
});

// ---- research ---------------------------------------------------------------------------------------------------------
test('research on a locked topic is refused before any provider call and writes nothing', async () => {
  const h = await harness(['A']);
  const [a] = h.nodes;
  await h.repo.writeAiLocked(a.path, true);
  const before = h.raw(a);
  const failures = [];
  const handle = await startResearch(h.host, a, { map: h.view.map, failed: message => failures.push(message), request: { task: 'go', ...research } });
  assert.equal(handle, null);
  assert.equal(h.calls.length, 0, 'provider calls: 0');
  assert.equal(h.raw(a), before, 'not even the running status is written');
  assert.equal(failures.length, 1); assert.match(failures[0], LOCKED_NOTICE);
  assert.equal(h.host.topicRuns.isRunning(a.path), false);
});

test('an unlocked topic still researches and writes as before', async () => {
  const h = await harness(['A']);
  const [a] = h.nodes;
  const handle = await startResearch(h.host, a, { map: h.view.map, request: { task: 'go', ...research } });
  await handle.finished;
  assert.equal(h.calls.length, 1);
  const note = await h.repo.readNote(a.path);
  assert.equal(note.summary, 'AI summary'); assert.equal(note.status, 'completed');
});

test('late fence: a topic locked while the AI runs gets no write and its status does not stay running', async () => {
  const h = await harness(['A']);
  const [a] = h.nodes;
  const gate = h.hold();
  const failures = [];
  const handle = await startResearch(h.host, a, { map: h.view.map, failed: message => failures.push(message), request: { task: 'go', ...research } });
  await until(() => gate.length === 1);
  assert.equal((await h.repo.readNote(a.path)).status, 'running');
  // Locked straight in the note (another device, a hand edit): no Stop, only the fence inside the write.
  await h.repo.writeAiLocked(a.path, true);
  gate[0]();
  await handle.finished;
  const note = await h.repo.readNote(a.path);
  assert.notEqual(note.summary, 'AI summary', 'the result is not written');
  assert.equal(note.status, 'idea', 'status is back to what it was');
  assert.ok(failures.some(message => LOCKED_NOTICE.test(message)));
});

test('locking from the view while the AI runs stops the task through Stop: no write, not running, one undo step', async () => {
  const h = await harness(['A']);
  const [a] = h.nodes;
  h.hold();
  const handle = await startResearch(h.host, a, { map: h.view.map, request: { task: 'go', ...research } });
  await until(() => h.calls.length === 1);
  await h.view.aiLockControl.setAiLock([a], true);
  await handle.finished;
  const note = await h.repo.readNote(a.path);
  assert.equal(note.aiLocked, true);
  assert.notEqual(note.summary, 'AI summary');
  assert.equal(note.status, 'idea');
  assert.equal(h.host.topicRuns.isRunning(a.path), false);
  assert.equal(h.view.history.canUndo, true);
  await h.view.history.undo().undo();
  assert.equal((await h.repo.readNote(a.path)).aiLocked, undefined, 'one undo unlocks');
  assert.equal(h.view.history.canUndo, false, 'the lock was a single step');
  await h.view.history.redo().redo();
  assert.equal((await h.repo.readNote(a.path)).aiLocked, true, 'redo locks again');
});

test('the view entries refuse a locked topic before the AI: the topic chat and multi research', async () => {
  const h = await harness(['A', 'B']);
  const [a, b] = h.nodes;
  await h.view.aiLockControl.setAiLock([a], true);
  assert.equal(h.view.rerunStandard, undefined, 'the re-run with Standard entry is gone');
  let pending;
  h.view.mapQueue.enqueue = fn => { pending = fn(); };
  h.view.topicChatWindows.openTopicChat(a);
  await pending;
  assert.match(h.notices.at(-1) ?? '', LOCKED_NOTICE, 'the topic chat is not opened');
  assert.equal(h.view.topicChatRequest.topicChatOpen ?? null, null, 'no topic chat window is open on a locked topic');
  h.view.selection.replaceMulti([a.id, b.id]);
  await h.view.multiResearch.startMultiResearch({ request: { requirements: '', researchMode: 'local', researchDepth: 'normal', imageSearch: false } });
  await until(() => h.view.plugin.expansionBatches.get(`multi-research:${MAP}`)?.status === 'completed');
  assert.deepEqual(h.calls.map(call => call.title), ['B'], 'only the unlocked topic reaches the provider');
  assert.notEqual((await h.repo.readNote(a.path)).summary, 'AI summary');
});

test('multi research leaves the final-question card out (the program integrates it last)', async () => {
  const h = await harness(['Q', 'B']);
  const [q, b] = h.nodes;
  await h.repo.writeTopicKind(q.path, 'conclusion');
  await h.repo.updateNote(q.path, { prompt: 'What should we do?' });
  await h.view.mapWrite.hydrate();
  assert.equal(h.view.cardContext.isFinalQuestionId(q.id), true, 'fixture: Q is the final question');
  h.view.selection.replaceMulti([q.id, b.id]);
  await h.view.multiResearch.startMultiResearch({ request: { requirements: '', researchMode: 'local', researchDepth: 'normal', imageSearch: false } });
  await until(() => h.view.plugin.expansionBatches.get(`multi-research:${MAP}`)?.status === 'completed');
  assert.deepEqual(h.calls.map(call => call.title), ['B'], 'only the ordinary card reaches the provider');
  assert.notEqual((await h.repo.readNote(q.path)).summary, 'AI summary');
});

test('the topic chat does not research the final-question card (the program integrates it last)', async () => {
  const h = await harness(['Q', 'B']);
  const [q] = h.nodes;
  await h.repo.writeTopicKind(q.path, 'conclusion');
  await h.repo.updateNote(q.path, { prompt: 'What should we do?' });
  await h.view.mapWrite.hydrate();
  assert.equal(h.view.cardContext.isFinalQuestionId(q.id), true, 'fixture: Q is the final question');
  const entry = h.view.topicChatRequest.topicChatEntry(q);
  const started = await h.view.topicChatWindows.submitTopicChatNow(entry, q, 'research', 'dig in');
  assert.equal(started, true, 'the request is answered in the chat');
  assert.deepEqual(h.calls, [], 'no provider call');
  assert.equal(entry.session.turns.at(-1).text, t('ui.topic_chat_final_question_no_research'));
  assert.equal((await h.repo.readNote(q.path)).prompt, 'What should we do?');
  assert.notEqual((await h.repo.readNote(q.path)).summary, 'AI summary');
});

test('the topic chat still researches an ordinary card while a final-question card exists', async () => {
  const h = await harness(['Q', 'B']);
  const [q, b] = h.nodes;
  await h.repo.writeTopicKind(q.path, 'conclusion');
  await h.repo.updateNote(q.path, { prompt: 'What should we do?' });
  await h.view.mapWrite.hydrate();
  assert.equal(h.view.cardContext.isFinalQuestionId(b.id), false, 'fixture: B is an ordinary card');
  const entry = h.view.topicChatRequest.topicChatEntry(b);
  await h.view.topicChatWindows.submitTopicChatNow(entry, b, 'research', 'dig in');
  await until(() => h.calls.length > 0);
  assert.deepEqual(h.calls.map(call => call.title), ['B'], 'the research reached the provider');
  assert.notEqual(entry.session.turns.at(-1).text, t('ui.topic_chat_final_question_no_research'));
});

test('a user edit of a locked topic is still written', async () => {
  const h = await harness(['A']);
  const [a] = h.nodes;
  await h.view.aiLockControl.setAiLock([a], true);
  await h.view.mapWrite.noteChange(a, { summary: 'Typed by hand' });
  const note = await h.repo.readNote(a.path);
  assert.equal(note.summary, 'Typed by hand');
  assert.equal(note.aiLocked, true);
});

test('an edit that ends the research of a card is told in the list of what is left; an edit of an idle card is not', async () => {
  const h = await harness(['A', 'B']);
  const [a, b] = h.nodes;
  const left = require('./support-just-done.cjs').watchDone(h.view);
  const task = new AbortController();
  h.host.topicRuns.begin(a.path, 'research');
  h.host.topicRuns.registerTask(a.path, task);
  await h.view.mapWrite.noteChange(a, { title: 'New name' });
  await h.view.mapWrite.noteChange(b, { title: 'Other name' });
  assert.equal(task.signal.aborted, true);
  assert.deepEqual(left().items, [{ kind: 'changed', id: a.id }]);
});

// ---- UI ----------------------------------------------------------------------------------------------------------------
const lockPill = heading => dom.find(heading, i => dom.hasCls(i, 'vam-card-lock-pill'));
const lockSection = panel => dom.find(panel, i => dom.hasCls(i, 'vam-ai-lock-section'));

test('inspector: an unlocked card has the Lock item in More and a hidden pill; the header lock button shows only when locked and a click unlocks', async () => {
  const h = await harness(['A']);
  const [a] = h.nodes;
  const calls = [];
  h.view.aiLockControl.setAiLock = async (nodes, locked) => { calls.push(JSON.stringify([nodes.map(n => n.id), locked])); };
  h.view.mapQueue.enqueue = fn => fn();
  const panel = dom.element('div'), heading = dom.element('div');
  h.view.aiLockControl.renderAiLockSection(panel, a, heading);
  assert.equal(lockPill(heading).hidden, true, 'unlocked: the pill is hidden');
  assert.equal(lockSection(panel).hidden, false);
  assert.ok(dom.texts(lockSection(panel)).includes(t('ui.ai_lock')), 'heading AI lock');
  const lock = dom.find(lockSection(panel), i => i.tag === 'button' && dom.hasCls(i, 'vam-card-lock-button'));
  assert.equal(lock.text, t('ui.ai_lock_toggle'));
  assert.equal(lock.attrs['aria-pressed'], undefined, 'no pressed toggle any more');
  lock.click(); await dom.tick();
  assert.deepEqual(calls, [JSON.stringify([[a.id], true])]);
  const header = dom.element('div'), card = dom.element('div');
  h.view.aiLockControl.paintAiLock(card, header, a);
  assert.equal(dom.findAll(header, i => i.tag === 'button').length, 0, 'unlocked: no card button');
  h.view.notes.set(a.id, { ...h.view.notes.get(a.id), aiLocked: true });
  h.view.aiLockControl.paintAiLock(card, header, a);
  const button = dom.findAll(header, i => i.tag === 'button')[0];
  assert.ok(button, 'locked: a card button');
  assert.match(button.attrs['aria-label'], /解除|Unlock/);
  button.click(); await dom.tick();
  assert.equal(calls.at(-1), JSON.stringify([[a.id], false]));
});

test('34 inspector: a locked card shows the pill with Unlock and no lock item in More; Unlock calls setAiLock false and the item comes back', async () => {
  const h = await harness(['A']);
  const [a] = h.nodes;
  const calls = [];
  h.view.aiLockControl.setAiLock = async (nodes, locked) => { calls.push([nodes.map(n => n.id), locked]); h.view.notes.set(a.id, { ...h.view.notes.get(a.id), aiLocked: locked }); };
  h.view.mapQueue.enqueue = fn => fn();
  h.view.notes.set(a.id, { ...h.view.notes.get(a.id), aiLocked: true });
  const panel = dom.element('div'), heading = dom.element('div');
  h.view.aiLockControl.renderAiLockSection(panel, a, heading);
  const pill = lockPill(heading);
  assert.equal(pill.hidden, false);
  assert.ok(dom.texts(pill).includes(t('ui.card_settings_locked')), 'says why');
  const unlock = dom.find(pill, i => i.tag === 'button' && dom.hasCls(i, 'vam-card-lock-unlock'));
  assert.equal(unlock.text, t('ui.card_settings_unlock'));
  assert.equal(lockSection(panel).hidden, true, 'the More item is hidden while locked');
  assert.equal(dom.findAll(lockSection(panel), i => dom.hasCls(i, 'vam-card-lock-button')).length, 0);
  unlock.click(); await dom.tick();
  assert.equal(JSON.stringify(calls), JSON.stringify([[[a.id], false]]));
  assert.equal(pill.hidden, true); assert.equal(lockSection(panel).hidden, false);
  assert.equal(dom.find(lockSection(panel), i => dom.hasCls(i, 'vam-card-lock-button')).text, t('ui.ai_lock_toggle'), 'Lock from AI is back');
  assert.equal(dom.findAll(pill, i => i.tag === 'button').length, 0, 'no unlock button while unlocked');
  dom.find(lockSection(panel), i => dom.hasCls(i, 'vam-card-lock-button')).click(); await dom.tick();
  assert.equal(JSON.stringify(calls.at(-1)), JSON.stringify([[a.id], true])); assert.equal(pill.hidden, false);
});

test('i18n: the locked notice and the toggle names exist in every language', () => {
  for (const lang of ['en', 'zh-TW', 'zh-CN']) {
    const text = read(`i18n/${lang}.ts`);
    for (const key of ['ui.ai_locked_notice', 'ui.ai_lock', 'ui.ai_lock_toggle', 'ui.ai_unlock_card']) assert.ok(text.includes(`"${key}"`), `${lang} ${key}`);
  }
  assert.match(read('i18n/zh-TW.ts'), /"ui\.ai_locked_notice": "卡片已鎖定，AI 不會修改；上層卡鎖定時，底下的卡也一樣。要讓 AI 改，按上鎖那張卡的「已鎖定」"/);
  assert.match(t('ui.ai_locked_notice'), LOCKED_NOTICE);
});

// ---- ticket 03: bulk lock from the selection bar ---------------------------------------------------------------------
// The lock lives in the selection bar's More menu now: open it and take the lock entry (title, disabled, click) as a button-like object.
const selectionButton = (h) => {
  const entries = [];
  h.view.uiParts.newMenu = () => { const m = { addItem(build) { const it = { attrs: {} }; const chain = { setTitle(t) { it.text = t; it.attrs.title = t; it.attrs['aria-label'] = t; return chain; }, setIcon() { return chain; }, setWarning() { return chain; }, setDisabled(v) { it.disabled = !!v; return chain; }, onClick(fn) { it.click = () => fn(); return chain; } }; build(chain); entries.push(it); return m; }, addSeparator() { return m; }, showAtMouseEvent() {} }; return m; };
  h.view.selectionBar.openSelectionMoreMenu({}, h.view.selection.state.multiSelected.size);
  const entry = entries.find(i => /lock|鎖|解除/i.test(i.text));
  if (entry) entry.attrs['aria-pressed'] = /解除|Unlock/.test(entry.text) ? 'true' : / \(/.test(entry.text) ? 'mixed' : 'false';
  return entry;
};

test('03 bulk: the selection bar locks every selected topic in one undo step, then unlocks them in one', async () => {
  const h = await harness(['A', 'B', 'C']);
  const [a, b, c] = h.nodes;
  h.view.selection.replaceMulti([a.id, b.id, c.id]);
  let pending;
  h.view.mapQueue.enqueue = fn => { pending = fn(); };
  const button = selectionButton(h);
  assert.equal(button.attrs['aria-pressed'], 'false');
  button.click(); await pending;
  for (const node of h.nodes) assert.equal((await h.repo.readNote(node.path)).aiLocked, true);
  await h.view.history.undo().undo();
  for (const node of h.nodes) assert.equal((await h.repo.readNote(node.path)).aiLocked, undefined, 'one undo unlocks all three');
  assert.equal(h.view.history.canUndo, false);
  await h.view.history.redo().redo();
  await h.view.mapWrite.hydrate();
  const again = selectionButton(h);
  assert.equal(again.attrs['aria-pressed'], 'true', 'all locked: pressed');
  assert.match(again.text, /解除|Unlock/);
  again.click(); await pending;
  for (const node of h.nodes) assert.equal((await h.repo.readNote(node.path)).aiLocked, undefined);
  void c;
});

test('03 bulk: a mixed selection says how many are locked and the click locks the rest', async () => {
  const h = await harness(['A', 'B', 'C']);
  const [a, b, c] = h.nodes;
  await h.view.aiLockControl.setAiLock([a], true);
  h.view.selection.replaceMulti([a.id, b.id, c.id]);
  let pending;
  h.view.mapQueue.enqueue = fn => { pending = fn(); };
  const button = selectionButton(h);
  assert.equal(button.attrs['aria-pressed'], 'mixed');
  assert.match(button.attrs.title, /1.*3/, 'the title names 1 of 3');
  assert.match(button.attrs['aria-label'], /1.*3/);
  const before = h.raw(a);
  button.click(); await pending;
  for (const node of [a, b, c]) assert.equal((await h.repo.readNote(node.path)).aiLocked, true);
  assert.equal(h.raw(a), before, 'the already locked note is not rewritten');
  await h.view.history.undo().undo();
  assert.equal((await h.repo.readNote(a.path)).aiLocked, true, 'undo leaves the topic that was locked before');
  assert.equal((await h.repo.readNote(b.path)).aiLocked, undefined);
});

test('03 bulk: nothing selected has no menu row; a selection with no lockable card shows it off with the reason (B09); the bar wires it in', async () => {
  const h = await harness(['A']);
  assert.equal(selectionButton(h), undefined, 'no card picked: the More menu has no rows');
  h.view.selection.replaceMulti([h.nodes[0].id]);
  h.view.notes.clear();
  const reasons = [];
  h.view.uiParts.newMenu = () => { const m = { addItem(build) { const it = {}; const chain = { setTitle(t) { it.text = t; return chain; }, setIcon() { return chain; }, setWarning() { return chain; }, setDisabled(v) { it.disabled = !!v; return chain; }, onClick() { return chain; } }; chain.dom = { setAttr() {}, createDiv(v) { reasons.push(v.text); return {}; } }; build(chain); if (it.disabled) it.reason = reasons.at(-1); (m.entries ??= []).push(it); return m; }, addSeparator() { return m; }, showAtMouseEvent() {} }; return m; };
  const menu = h.view.uiParts.newMenu(); h.view.uiParts.newMenu = () => menu;
  h.view.selectionBar.openSelectionMoreMenu({}, 1);
  const lock = menu.entries.find(i => i.text === 'Lock from AI');
  assert.ok(lock, 'still listed'); assert.equal(lock.disabled, true); assert.equal(lock.reason, 'None of the selected cards can be locked');
  assert.equal(menu.entries.at(-1).text, 'Delete selected', 'Remove (the warning row) is the last row; the help row is gone');
  assert.match(read('experiences/visual-map/selection-bar.ts'), /openSelectionMoreMenu\(event: MouseEvent, count: number\)[\s\S]*?actionsFor\("more", context\)/, 'the bar\'s More menu is made from the card action list');
});

// ---- ticket 04: integrate, charts, integrate selection -------------------------------------------------------------
async function parentHarness() {
  const h = await harness(['P', 'C1', 'C2']);
  const [p, c1, c2] = h.nodes;
  c1.parentId = p.id; c2.parentId = p.id;
  await h.repo.saveMap(MAP, h.view.map);
  for (const child of [c1, c2]) await h.repo.updateNote(child.path, { summary: `${child.path} summary`, detail: 'Child detail', status: 'completed' });
  await h.view.mapWrite.hydrate();
  return { ...h, p, c1, c2 };
}
const synthesis = { researchMode: 'local', researchDepth: 'normal', visualMode: 'off', referenceGroups: [] };

test('04 integrate: integrating into a locked parent is refused before the AI and writes nothing', async () => {
  const h = await parentHarness();
  await h.view.aiLockControl.setAiLock([h.p], true);
  const before = h.raw(h.p), failures = [];
  await h.view.topicIntegration.integrateChildren(h.p, synthesis, '', undefined, message => failures.push(message));
  assert.equal(h.calls.length, 0, 'provider calls: 0');
  assert.equal(h.raw(h.p), before);
  assert.match(failures.join('\n'), LOCKED_NOTICE);
});

test('04 integrate: locked children are read as sources; the unlocked parent is written', async () => {
  const h = await parentHarness();
  await h.view.aiLockControl.setAiLock([h.c1], true);
  const child = h.raw(h.c1);
  await h.view.topicIntegration.integrateChildren(h.p, synthesis, '', undefined, message => assert.fail(message));
  assert.equal(h.calls.length, 1);
  assert.equal((await h.repo.readNote(h.p.path)).summary, 'AI summary');
  assert.equal(h.raw(h.c1), child, 'the locked child is not touched');
});

test('04 integrate: late fence: a parent locked while the AI runs gets no write and does not stay running', async () => {
  const h = await parentHarness();
  const gate = h.hold(), failures = [];
  const run = h.view.topicIntegration.integrateChildren(h.p, synthesis, '', undefined, message => failures.push(message));
  await until(() => gate.length === 1);
  await h.repo.writeAiLocked(h.p.path, true);
  gate[0]();
  await run;
  const note = await h.repo.readNote(h.p.path);
  assert.notEqual(note.summary, 'AI summary');
  assert.notEqual(note.status, 'running');
  assert.match(failures.join('\n'), LOCKED_NOTICE);
});

test('04 charts: a chart result for a topic locked meanwhile is not written; locking stops its chart job', async () => {
  const h = await harness(['A']);
  const [a] = h.nodes;
  const jobs = [], aborted = [];
  h.host.addChartsAfterWrite = job => jobs.push(job);
  h.host.abortChartJobs = path => aborted.push(path);
  delete h.view.plugin.topicRuns.charts.ask; // the harness stubs it out; this test drives the real one
  const saved = await h.repo.readNote(a.path);
  h.view.plugin.topicRuns.charts.queue({ path: a.path, saved, context: { title: 'A' }, detail: saved.detail, model: 'gpt-6-luna', language: 'zh-TW' }, h.view.noteRecord.charts());
  assert.equal(jobs.length, 1);
  await h.view.aiLockControl.setAiLock([a], true);
  assert.ok(aborted.includes(a.path), 'locking stops the chart job of the topic');
  const before = h.raw(a);
  assert.equal(await jobs[0].apply('Detail with a chart'), false);
  assert.equal(h.raw(a), before, 'no chart is written to a locked topic');
  jobs.length = 0;
  h.view.plugin.topicRuns.charts.queue({ path: a.path, saved: await h.repo.readNote(a.path), context: { title: 'A' }, detail: saved.detail, model: 'gpt-6-luna', language: 'zh-TW' }, h.view.noteRecord.charts());
  assert.equal(jobs.length, 0, 'a locked topic gets no chart job at all');
});

// P3.9 F07 (A19 late chart): a chart queued while the card was ordinary does not land once the note became a legacy AI
// card (`ai-card: true`, which now reads as locked), with or without the old managed region.
const legacyFlag = (h, a, extra = '') => h.contents.set(a.path, h.raw(a).replace(/^---\r?\n/, '---\nai-card: true\n') + extra);
for (const [name, becomeAi] of [
  ['the `ai-card: true` flag alone', async (h, a) => { legacyFlag(h, a); }],
  ['the flag and an old managed region', async (h, a) => { legacyFlag(h, a, '\n<!-- vam-living-node:begin v1 -->\nold\n<!-- vam-living-node:end v1 -->\n'); }]
]) test(`P3.9 late chart: a chart queued on an ordinary card is not written after it became a legacy AI card through ${name}; the exchange is marked failed`, async () => {
  const h = await harness(['A']);
  const [a] = h.nodes;
  const failed = [], release = [];
  h.host.researchProgress = new Proxy({}, { get: () => () => {} });
  h.host.aiTasks = {
    chartEligible: () => true,
    chartDetail: async request => { request.onExchange?.('chart-x'); await new Promise(resolve => release.push(resolve)); return `${request.detail}\n\nCHART`; },
    failExchange: (id, reason) => failed.push([id, reason])
  };
  const applied = [];
  const { charts } = h.host.topicRuns; delete charts.addChartsAfterWrite; // the harness stubs it out
  const ask = charts.addChartsAfterWrite.bind(charts);
  charts.addChartsAfterWrite = job => ask({ ...job, apply: async charted => { const ok = await job.apply(charted); applied.push(ok); return ok; } });
  delete h.view.plugin.topicRuns.charts.ask; // the harness stubs it out; this test drives the real one
  await h.repo.updateNote(a.path, { detail: 'Written detail' });
  const saved = await h.repo.readNote(a.path);
  assert.ok(!saved.aiLocked, 'the card is ordinary when the chart is queued');
  h.view.plugin.topicRuns.charts.queue({ path: a.path, saved, context: { title: 'A' }, detail: saved.detail, model: 'gpt-6-luna', language: 'zh-TW' }, h.view.noteRecord.charts());
  await until(() => release.length === 1);
  await becomeAi(h, a);
  const before = h.raw(a);
  release[0]();
  await until(() => failed.length === 1);
  assert.equal(h.raw(a), before, 'the note keeps its bytes');
  assert.equal(failed[0][0], 'chart-x', 'the chart exchange is marked failed');
  assert.equal(failed[0][1], t('log.chart_stale_not_applied'), 'with the stale-chart reason');
  assert.deepEqual(applied, [false], 'apply refuses the late chart with a false outcome (§5.4: a refused writer reports its outcome to the caller)');
  assert.equal(h.calls.length, 0, 'no research call');
});

// Leon trial (undo during "adding charts"): a research was undone while its chart step still ran, then the card's note was
// parked by a later undo. The chart result then read the old path and the write queue showed "File not found".
async function lateChartHarness() {
  const h = await harness(['A']);
  const [a] = h.nodes;
  const failed = [], release = [];
  h.host.researchProgress = new Proxy({}, { get: () => () => {} });
  h.host.aiTasks = {
    chartEligible: () => true,
    chartDetail: request => { request.onExchange?.('chart-x'); return new Promise((resolve, reject) => { release.push(() => resolve(`${request.detail}\n\nCHART`)); request.signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }))); }); },
    failExchange: (id, reason) => failed.push([id, reason])
  };
  const errors = [];
  h.host.mutate = async work => { try { await work(); } catch (error) { errors.push(error); throw error; } };
  delete h.host.topicRuns.charts.addChartsAfterWrite; // the harness stubs it out
  h.host.abortChartJobs = path => h.host.topicRuns.charts.abortCharts(path);
  delete h.view.plugin.topicRuns.charts.ask; // the harness stubs it out; this test drives the real one
  const before = await h.repo.readNote(a.path);
  await h.repo.updateNote(a.path, { summary: 'Researched', detail: 'Researched detail', status: 'completed' });
  const saved = await h.repo.readNote(a.path);
  h.view.noteRecord.recordNoteWrite(a.path, before, saved, 'Research');
  h.view.plugin.topicRuns.charts.queue({ path: a.path, saved, context: { title: 'A' }, detail: saved.detail, model: 'gpt-6-luna', language: 'zh-TW' }, h.view.noteRecord.charts());
  await until(() => release.length === 1);
  return { h, a, failed, release, errors };
}

test('Leon undo: undoing the research write stops the chart step still running on that card', async () => {
  const { h, a, failed } = await lateChartHarness();
  assert.equal(h.host.topicRuns.charts.chartJobs.has(a.path), true, 'the chart step runs');
  await h.view.history.undoEntry.undo();
  assert.equal((await h.repo.readNote(a.path)).detail.includes('Researched detail'), false, 'the research is undone');
  assert.equal(h.host.topicRuns.charts.chartJobs.has(a.path), false, 'its chart step is stopped with it');
  await until(() => failed.length === 1);
  assert.equal(failed[0][1], t('log.chart_stopped_not_applied'));
});

test('Leon undo: a chart result for a note that is no longer at its path is dropped as stale, without a "file not found" error', async () => {
  const { h, a, failed, release, errors } = await lateChartHarness();
  // A later undo parks the card's note (an undone AI card goes to Unassigned).
  await h.app.vault.rename(h.app.vault.getAbstractFileByPath(a.path), 'Agent Workspace/Topics/map-a/Unassigned/A.md');
  release[0]();
  await until(() => failed.length === 1);
  assert.deepEqual(errors.map(error => error.message), [], 'nothing fails in the write queue (that is the notice the user saw)');
  assert.equal(failed[0][1], t('log.chart_stale_not_applied'));
});

// UI audit bugfix-2 P2 (FLOWS.md AI 任務): a synthesis that picks a locked topic is refused before any AI call, with the reason.
test('04 integrate selection: a locked source refuses the synthesis before any AI call; no topic is added or written', async () => {
  const h = await harness(['A', 'B']);
  const [a, b] = h.nodes;
  for (const node of h.nodes) await h.repo.updateNote(node.path, { summary: 'S', detail: 'Source detail', status: 'completed' });
  await h.view.aiLockControl.setAiLock([a], true);
  const sources = [h.raw(a), h.raw(b)];
  const failures = [];
  const callsBefore = h.calls.length;
  await h.view.selectionSynthesis.startSelectionSynthesis([a, b], { ...synthesis, synthesisTitle: 'Synth' }, 'Compare them', message => failures.push(message), () => {});
  assert.match(failures.join('\n'), LOCKED_NOTICE, 'the refusal says why');
  assert.equal(h.calls.length, callsBefore, 'no AI call');
  assert.equal(h.view.map.nodes.length, 2, 'no new topic');
  assert.deepEqual([h.raw(a), h.raw(b)], sources, 'sources stay as they were');
});

// ---- ticket 05: merge -----------------------------------------------------------------------------------------------
async function mergeHarness(titles = ['A', 'B', 'C']) {
  const h = await harness(titles);
  for (const node of h.nodes) await h.repo.updateNote(node.path, { summary: `${node.path} summary`, detail: 'Source detail', status: 'completed' });
  await h.view.mapWrite.hydrate();
  h.view.mergeFlow.mergeOpen = false;
  return h;
}
const snapshotOf = (h, nodes, targetId = null) => ({ path: MAP, mapId: h.view.map.id, parentId: null, targetId, sources: nodes.map(n => ({ id: n.id, path: n.path })) });
const signal = () => new AbortController().signal;

test('05 merge: an AI merge with one locked source is refused before the AI and writes nothing', async () => {
  const h = await mergeHarness();
  const [a, b] = h.nodes;
  await h.view.aiLockControl.setAiLock([a], true);
  const before = [h.raw(a), h.raw(b)], mapBefore = h.contents.get(MAP);
  const began = await h.view.mergeFlow.startMergeDraft('M', snapshotOf(h, [a, b]), () => assert.fail('not started'), signal());
  assert.equal(began, false);
  assert.equal(h.calls.length, 0, 'provider calls: 0');
  assert.match(h.notices.join('\n'), LOCKED_NOTICE);
  assert.deepEqual([h.raw(a), h.raw(b)], before);
  assert.equal(h.contents.get(MAP), mapBefore);
});

test('05 merge: Merge on a selection with a locked topic shows the notice and joins the texts without AI; otherwise AI merges', async () => {
  const h = await mergeHarness();
  const [a, b] = h.nodes;
  await h.view.aiLockControl.setAiLock([b], true);
  const began = [];
  h.view.mergeFlow.startMergeDraft = async (_title, snapshot) => { began.push(['ai', snapshot.sources.length]); return true; };
  h.view.mergeFlow.mergeSelected = async (title, snapshot) => { began.push(['plain', title, snapshot.sources.length]); };
  h.view.selection.replaceMulti([a.id, b.id]);
  h.view.mergeFlow.openMerge();
  assert.match(h.notices.join('\n'), LOCKED_NOTICE);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(began, [['plain', h.view.notes.get(b.id).title, 2]], 'no AI merge; the locked card names it');
  h.view.selection.replaceMulti([a.id, h.nodes[2].id]);
  h.view.mergeFlow.openMerge();
  assert.deepEqual(began.at(-1), ['ai', 2], 'nothing locked: the AI merges at once');
});

test('05 merge: an AI merge of a topic related to a locked topic, or under a locked parent, is refused', async () => {
  const h = await mergeHarness(['A', 'B', 'C', 'P', 'X', 'Y']);
  const [a, b, c, p, x, y] = h.nodes;
  h.view.map.topicRelations = [{ kind: 'related', from: a.id, to: c.id }];
  x.parentId = p.id; y.parentId = p.id;
  await h.repo.saveMap(MAP, h.view.map);
  await h.view.aiLockControl.setAiLock([c, p], true);
  assert.equal(await h.view.mergeFlow.startMergeDraft('M', snapshotOf(h, [a, b]), () => assert.fail('related'), signal()), false);
  assert.equal(await h.view.mergeFlow.startMergeDraft('M', { ...snapshotOf(h, [x, y]), parentId: p.id }, () => assert.fail('locked parent'), signal()), false);
  assert.equal(h.calls.length, 0);
});

test('05 merge: merging into a locked parent topic is refused', async () => {
  const h = await mergeHarness(['P', 'C1', 'C2']);
  const [p, c1, c2] = h.nodes;
  c1.parentId = p.id; c2.parentId = p.id;
  await h.repo.saveMap(MAP, h.view.map);
  await h.view.aiLockControl.setAiLock([p], true);
  assert.equal(await h.view.mergeFlow.startMergeDraft('M', snapshotOf(h, [p, c1, c2], p.id), () => assert.fail('started'), signal()), false);
  assert.equal(h.calls.length, 0);
});

test('05 merge: late fence: a source locked while the AI merges gets no merge written', async () => {
  const h = await mergeHarness();
  const [a, b] = h.nodes;
  const gate = h.hold();
  const before = h.raw(b), nodes = h.view.map.nodes.length;
  assert.equal(await h.view.mergeFlow.startMergeDraft('M', snapshotOf(h, [a, b]), () => {}, signal()), true);
  await until(() => gate.length === 1);
  await h.repo.writeAiLocked(a.path, true);
  gate[0]();
  await h.view.mergeFlow.mergeDrafts.tasks.get(MAP)?.run;
  assert.equal(h.view.map.nodes.length, nodes, 'no merged topic');
  assert.equal(h.raw(b), before, 'the other source is untouched');
  assert.match((await h.repo.readNote(a.path)).aiLocked ? 'locked' : '', /locked/);
  assert.ok(h.app.vault.getAbstractFileByPath(a.path), 'the locked source note stays where it was');
  assert.match(h.notices.join('\n'), LOCKED_NOTICE);
});

// A chat-started merge reports every failure on the reply (failedLine), not only a failed content check.
test('05 merge: chat failure line: AI lock fence, changed source and AI error each reach failedLine', async () => {
  const lines = [];
  const startWith = async (h, gate) => {
    const [a, b] = h.nodes;
    assert.equal(await h.view.mergeFlow.startMergeDraft('M', snapshotOf(h, [a, b]), () => {}, signal(), { failedLine: text => lines.push(text) }), true);
    if (gate) await until(() => gate.length === 1);
    return h;
  };
  let h = await mergeHarness();
  let gate = h.hold();
  await startWith(h, gate);
  await h.repo.writeAiLocked(h.nodes[0].path, true);
  gate[0]();
  await h.view.mergeFlow.mergeDrafts.tasks.get(MAP)?.run;
  assert.deepEqual(lines, [t('ui.ai_locked_notice')], 'locked');
  lines.length = 0;
  h = await mergeHarness();
  gate = h.hold();
  await startWith(h, gate);
  await h.repo.updateNote(h.nodes[1].path, { detail: 'Changed while the AI worked' });
  gate[0]();
  await h.view.mergeFlow.mergeDrafts.tasks.get(MAP)?.run;
  assert.deepEqual(lines, [t('ui.merge_draft_kept')], 'source changed');
  lines.length = 0;
  h = await mergeHarness();
  h.host.askModel = async () => { throw new Error('provider exploded'); };
  await startWith(h, null);
  await until(() => lines.length === 1);
  assert.match(lines[0], /provider exploded/, 'AI error');
});

// A card changed while the AI merged: the answer waits as a draft that the user takes or not.
const editedMerge = async () => {
  const h = await mergeHarness(), [a, b] = h.nodes, gate = h.hold();
  await h.view.mergeFlow.startMergeDraft('M', snapshotOf(h, [a, b]), () => {}, signal());
  await until(() => gate.length === 1);
  await h.repo.updateNote(b.path, { detail: 'My own words' });
  gate[0]();
  await h.view.mergeFlow.mergeDrafts.tasks.get(MAP)?.run;
  const drafts = () => [...h.view.noteRecord.justDone.draftsOn(h.view.map.id, h.view.map.nodes).values()];
  return { h, a, b, drafts, place: { map: h.view.map, noteRecord: h.view.noteRecord, origin: h.view } };
};
test('05 merge: a draft kept because a card changed is written when the user takes it; the user\'s words stay in the merged-away card, and one undo brings both cards back', async () => {
  const { h, a, b, drafts, place } = await editedMerge();
  assert.deepEqual(h.view.map.nodes.length, 3, 'nothing merged yet');
  const [draft] = drafts();
  assert.ok(draft.text.trim());
  const asked = h.calls.length;
  assert.equal(await draft.use(place), undefined);
  assert.equal(h.view.map.nodes.length, 2);
  assert.equal(h.calls.length, asked, 'no AI call');
  assert.ok([...h.contents.values()].some(text => String(text).includes('My own words')), 'the edited note is kept');
  assert.equal(h.view.mergeFlow.mergeDrafts.isRunning(), false);
  await h.view.history.undo().undo();
  await h.view.mapWrite.hydrate();
  assert.deepEqual([a.id, b.id].every(id => h.view.map.nodes.some(node => node.id === id)), true);
  assert.equal((await h.repo.readNote(h.view.map.nodes.find(node => node.id === b.id).path)).detail, 'My own words');
});
test('05 merge: a kept draft is refused, and stays, when one of its cards is locked or no longer on the map', async () => {
  const { h, a, b, drafts, place } = await editedMerge();
  const [draft] = drafts();
  await h.repo.writeAiLocked(a.path, true); await h.view.mapWrite.hydrate();
  assert.equal(await draft.use(place), t('ui.ai_locked_notice'));
  await h.repo.writeAiLocked(a.path, false); await h.view.mapWrite.hydrate();
  h.view.map.nodes = h.view.map.nodes.filter(node => node.id !== b.id);
  assert.equal(await draft.use(place), t('ui.draft_card_gone'));
  assert.equal(drafts().length, 1);
  assert.equal(h.view.mergeFlow.mergeDrafts.isRunning(), false, 'the other card is free');
});

test('05 merge: Retry of a failed chat merge is stopped by the chat Stop', async () => {
  const h = await mergeHarness();
  const chatStop = new AbortController();
  const [a, b] = h.nodes;
  const failed = { mapPath: MAP, mapId: h.view.map.id, parentId: null, targetId: null, title: 'M', sources: [a, b].map(n => ({ id: n.id, path: n.path })), stopWith: chatStop.signal, failedLine: () => {} };
  h.view.mergeFlow.mergeDrafts.failedDraft = failed;
  const gate = h.hold();
  h.view.mergeFlow.retryFailedMerge(failed, null);
  await until(() => gate.length === 1);
  const running = h.view.mergeFlow.mergeDrafts.tasks.get(MAP);
  assert.ok(running, 'the retry runs');
  chatStop.abort();
  assert.equal(running.controller.signal.aborted, true, 'the chat Stop aborts the retried merge');
});

test('05 merge: a merge by hand (no AI) of locked topics still works', async () => {
  const h = await mergeHarness();
  const [a, b] = h.nodes;
  await h.view.aiLockControl.setAiLock([a], true);
  await h.view.mergeFlow.mergeSelected('Merged by hand', snapshotOf(h, [a, b]));
  assert.equal(h.view.map.nodes.some(node => node.id === a.id), false, 'the user merge went through');
});

test('05 merge: a merge by hand keeps the AI lock when any source is locked, and stays unlocked when none is', async () => {
  const h = await mergeHarness();
  const [a, b] = h.nodes;
  await h.view.aiLockControl.setAiLock([b], true);
  await h.view.mergeFlow.mergeSelected('Merged locked', snapshotOf(h, [a, b]));
  const mergedLocked = h.view.map.nodes.find(node => ![a.id, b.id].includes(node.id) && node.parentId === (a.parentId ?? null) && node.path.includes('Merged locked'));
  assert.ok(mergedLocked, 'the merged topic exists');
  assert.equal((await h.repo.readNote(mergedLocked.path)).aiLocked, true, 'one locked source: the merged topic is locked');
});

test('05 merge: a merge by hand of unlocked topics produces an unlocked topic', async () => {
  const h = await mergeHarness();
  const [a, b] = h.nodes;
  await h.view.mergeFlow.mergeSelected('Merged plain', snapshotOf(h, [a, b]));
  const merged = h.view.map.nodes.find(node => ![a.id, b.id].includes(node.id) && node.path.includes('Merged plain'));
  assert.ok(merged);
  assert.equal((await h.repo.readNote(merged.path)).aiLocked, undefined);
});

test('05 merge: the map chat merge of a locked topic is skipped and writes nothing', async () => {
  const h = await mergeHarness();
  const [a, b] = h.nodes;
  await h.view.aiLockControl.setAiLock([a], true);
  h.view.selectionState.canSelectTopics = () => true;
  const before = h.contents.get(MAP);
  const outcome = await h.view.chatTurns.actions.runChatSelection({ kind: 'run_map_action', action: 'merge', title: 'Merged', nodeIds: [a.id, b.id] });
  assert.equal(outcome.status, 'skipped');
  assert.match(outcome.reason, LOCKED_NOTICE);
  assert.equal(h.contents.get(MAP), before);
  assert.ok(h.view.map.nodes.some(node => node.id === a.id));
});

// ---- ticket 06: expand, grade by goal, tree proposals, AI outline import -------------------------------------

test('06 expand: quick explore and the chat expand refuse a locked topic before the AI', async () => {
  const h = await harness(['P']);
  const [p] = h.nodes;
  await h.view.aiLockControl.setAiLock([p], true);
  let outlineCalls = 0;
  h.host.outlineGeneration = { generate: async () => { outlineCalls++; return { nodes: [], markdown: '' }; } };
  await assert.rejects(h.view.outlineAi.quickOutline(p).generate({ presetId: 'default', requirements: '', language: 'en', byContent: true }, signal()), LOCKED_NOTICE);
  await h.view.chatTurns.expander.chatExpand(p, '');
  assert.equal(outlineCalls, 0, 'provider calls: 0');
  assert.match(h.notices.join('\n'), LOCKED_NOTICE);
  assert.equal(h.host.running.has(p.path), false, 'the chat expand does not stay running');
});

test('06 outline: an AI outline under a locked topic is refused and says how many topics were skipped; a pasted outline still goes in', async () => {
  const h = await harness(['P']);
  const [p] = h.nodes;
  await h.view.aiLockControl.setAiLock([p], true);
  const count = h.view.map.nodes.length;
  const outline = [{ index: 0, title: 'One', level: 1, parent: null, line: 1 }, { index: 1, title: 'Two', level: 1, parent: null, line: 2 }];
  await assert.rejects(h.view.outlineImport.importOutline({ nodes: outline, source: null, shallowResearch: false, aiGenerated: true, placement: { kind: 'under', parentId: p.id } }), /2/);
  assert.equal(h.view.map.nodes.length, count, 'nothing added under the locked topic');
  await h.view.outlineImport.importOutline({ nodes: outline, source: null, shallowResearch: false, placement: { kind: 'under', parentId: p.id } });
  assert.equal(h.view.map.nodes.length, count + 2, 'a user outline is the user\'s own edit');
});

test('06 structure: applying a suggestion to a topic locked meanwhile refuses at write time', async () => {
  const h = await harness(['A', 'B', 'C']);
  const c = h.nodes[2];
  const basis = { targetTitle: '', targetParentId: null };
  await h.repo.writeAiLocked(c.path, true); // locked after the review
  const count = h.view.map.nodes.length;
  await assert.rejects(h.view.reviewControl.applyStructureSuggestion({ kind: 'strengthen', targetId: c.id, basis }, 'New', () => null), LOCKED_NOTICE);
  assert.equal(h.view.map.nodes.length, count);
});

test('V3.3 #02 structure: a card changed on disk after the review abandons the suggestion with a notice; nothing is written', async () => {
  const { structureContentVersion } = S.load('core/steps/structure-review/step.ts');
  const h = await harness(['A', 'B']);
  const [a, b] = h.nodes;
  const basis = { targetTitle: '', targetParentId: null };
  // What the review sent for each card (the view's cards at review time).
  const reviewed = id => { const note = h.view.notes.get(id); return note ? structureContentVersion(note) : undefined; };
  const seen = new Map([a, b].map(n => [n.id, reviewed(n.id)]));
  await h.repo.updateNote(a.path, { summary: 'Edited outside the review window' });
  const files = JSON.stringify([...h.contents]);
  const count = h.view.map.nodes.length;
  const stale = t('ui.structure_review_stale_content');
  // The real mutate() shows a failed write's message as a notice (errorNotice); the stub does not, so mirror it here.
  h.view.plugin.mutate = work => work().catch(error => { h.notices.push(error.message); throw error; });
  for (const suggestion of [{ kind: 'strengthen', targetId: a.id, basis }, { kind: 'move', targetId: b.id, newParentId: a.id, basis }]) {
    await assert.rejects(h.view.reviewControl.applyStructureSuggestion(suggestion, 'New', () => null, id => seen.get(id)), error => error.message === stale, suggestion.kind);
    assert.equal(h.view.map.nodes.length, count, suggestion.kind);
    assert.equal(JSON.stringify([...h.contents]), files, `${suggestion.kind}: every file byte for byte as before`);
  }
  assert.equal(h.notices.filter(message => message === stale).length, 2, 'one notice per stale apply, not two');
  // Unchanged since the review: applied as before.
  await h.view.reviewControl.applyStructureSuggestion({ kind: 'strengthen', targetId: b.id, basis }, 'New', () => null, id => seen.get(id));
  assert.equal(h.view.map.nodes.length, count + 1);
});

// ---- ticket 07: map chat ---------------------------------------------------------------------------------------------
const chatBaseline = h => ({ mdHashes: {}, topicHashes: Object.fromEntries(h.view.map.nodes.map(n => [n.id, { title: h.view.notes.get(n.id).title, parentId: n.parentId }])) });
const applyChat = (h, action, baseline = chatBaseline(h)) => h.view.chatTurns.gate.apply(action, baseline, () => true);

test('07 chat: a rename of a locked card is a tool error saying it is locked, and nothing is written', async () => {
  const h = await harness(['A', 'B']);
  const [a, b] = h.nodes;
  await h.view.aiLockControl.setAiLock([a], true);
  const before = h.raw(a);
  const outcome = await applyChat(h, { kind: 'rename_topic', nodeId: a.id, title: 'Renamed' });
  assert.equal(outcome.status, 'skipped');
  assert.match(outcome.reason, LOCKED_NOTICE);
  assert.equal(h.raw(a), before);
  const ok = await applyChat(h, { kind: 'rename_topic', nodeId: b.id, title: 'Renamed' });
  assert.equal(ok.status, 'done', 'an unlocked card is renamed as before');
  assert.equal((await h.repo.readNote(h.view.map.nodes.find(n => n.id === b.id).path)).title, 'Renamed');
  assert.deepEqual(h.logged, []);
});

test('07 chat: every write tool on a locked target is refused (summary, note, kind, collapse, expand, child, move, delete, related delete)', async () => {
  const h = await harness(['A', 'B', 'C', 'D']);
  const [a, b, c, d] = h.nodes;
  c.parentId = a.id;
  h.view.map.topicRelations = [{ kind: 'related', from: d.id, to: a.id }];
  await h.repo.saveMap(MAP, h.view.map);
  await h.view.aiLockControl.setAiLock([a], true);
  const mapBefore = h.contents.get(MAP), noteBefore = h.raw(a);
  const actions = [
    { kind: 'update_summary', nodeId: a.id, summary: 'S' },
    { kind: 'collapse_topic', nodeId: a.id },
    { kind: 'expand_topic', nodeId: a.id },
    { kind: 'edit_topic_note', nodeId: a.id, detail: 'D' },
    { kind: 'set_topic_kind', nodeIds: [a.id], topicKind: 'hypothesis' },
    { kind: 'set_appearance', nodeIds: [a.id], color: 'red', markers: ['star'] },
    { kind: 'add_child', parentId: a.id, title: 'New child' },
    { kind: 'move_topic', nodeId: a.id, newParentId: b.id },
    { kind: 'move_topic', nodeId: b.id, newParentId: a.id },
    { kind: 'move_topic', nodeId: c.id, newParentId: b.id },
    { kind: 'move_topic', nodeId: b.id, newParentId: a.id, beforeId: c.id },
    { kind: 'add_relation', fromId: b.id, toId: a.id, relationKind: 'supports' },
    { kind: 'add_relation', fromId: a.id, toId: b.id, relationKind: 'supports' },
    { kind: 'remove_relation', fromId: d.id, toId: a.id },
    { kind: 'remove_relation', fromId: a.id, toId: d.id },
    { kind: 'delete_topic', nodeId: a.id, branch: true },
    { kind: 'delete_topic', nodeId: c.id, branch: true },
    { kind: 'delete_topic', nodeId: d.id, branch: true }
  ];
  for (const action of actions) {
    const outcome = await applyChat(h, action);
    assert.equal(outcome.status, 'skipped', JSON.stringify(action));
    assert.match(outcome.reason, LOCKED_NOTICE, JSON.stringify(action));
  }
  assert.equal(h.contents.get(MAP), mapBefore);
  assert.equal(h.raw(a), noteBefore);
});

test('07 chat: one reply of remove_relation(D, A) then delete_topic(D) with A locked removes neither the relation nor D', async () => {
  const h = await harness(['A', 'B', 'C', 'D']);
  const [a, , , d] = h.nodes;
  h.view.map.topicRelations = [{ kind: 'related', from: d.id, to: a.id }];
  await h.repo.saveMap(MAP, h.view.map);
  await h.view.aiLockControl.setAiLock([a], true);
  const mapBefore = h.contents.get(MAP);
  for (const action of [{ kind: 'remove_relation', fromId: d.id, toId: a.id }, { kind: 'delete_topic', nodeId: d.id, branch: true }]) {
    const outcome = await applyChat(h, action);
    assert.equal(outcome.status, 'skipped', JSON.stringify(action));
    assert.match(outcome.reason, LOCKED_NOTICE, JSON.stringify(action));
  }
  assert.equal(h.contents.get(MAP), mapBefore, 'the relation is still there');
  assert.ok(h.view.map.nodes.some(n => n.id === d.id), 'D is not deleted');
});

test('07 chat: add_relation / remove_relation between unlocked cards still go through', async () => {
  const h = await harness(['A', 'B', 'C']);
  const [a, b, c] = h.nodes;
  await h.view.aiLockControl.setAiLock([c], true);
  const added = await applyChat(h, { kind: 'add_relation', fromId: a.id, toId: b.id, relationKind: 'supports' });
  assert.equal(added.status, 'done', JSON.stringify(added));
  const removed = await applyChat(h, { kind: 'remove_relation', fromId: a.id, toId: b.id });
  assert.equal(removed.status, 'done', JSON.stringify(removed));
});

test('07 chat: edit_md_file on a locked note is refused', async () => {
  const h = await harness(['A']);
  const [a] = h.nodes;
  await h.view.aiLockControl.setAiLock([a], true);
  const before = h.raw(a);
  const outcome = await applyChat(h, { kind: 'edit_md_file', path: a.path, find: 'A', replace: 'Z' }, { mdHashes: {}, topicHashes: {} });
  assert.equal(outcome.status, 'skipped');
  assert.match(outcome.reason, LOCKED_NOTICE);
  assert.equal(h.raw(a), before);
});

test('07 chat: a card locked between the proposal and the confirmation is refused on apply', async () => {
  const h = await harness(['A']);
  const [a] = h.nodes;
  const baseline = chatBaseline(h); // what the model saw: unlocked
  await h.repo.writeAiLocked(a.path, true); // locked before the user confirms; the view has not refreshed
  const before = h.raw(a);
  const outcome = await applyChat(h, { kind: 'delete_topic', nodeId: a.id, branch: false }, baseline);
  assert.equal(outcome.status, 'skipped');
  assert.match(outcome.reason, LOCKED_NOTICE);
  assert.equal(h.raw(a), before);
  assert.ok(h.view.map.nodes.some(n => n.id === a.id));
});

test('07 chat: a picture is not inserted into a locked card; run_map_action on locked cards is skipped', async () => {
  const h = await harness(['A']);
  const [a] = h.nodes;
  await h.view.aiLockControl.setAiLock([a], true);
  const before = h.raw(a);
  const result = await h.view.chatTurns.imageFinder.place({ mapPath: MAP, mapId: h.view.map.id, nodeId: a.id }, { url: 'https://example.org/a.png', title: 'A', source: 'https://example.org' }, () => true);
  assert.equal(result.ok, false);
  assert.match(result.reason, LOCKED_NOTICE);
  assert.equal(h.raw(a), before);
  h.view.selectionState.canSelectTopics = () => true;
  for (const action of ['expand', 'research_standard', 'find_images']) {
    const outcome = await h.view.chatTurns.actions.runChatSelection({ kind: 'run_map_action', action, nodeIds: [a.id], direction: '' });
    assert.equal(outcome.status, 'skipped', action);
    assert.match(outcome.reason, LOCKED_NOTICE, action);
  }
  assert.equal(h.calls.length, 0);
});

test('07 chat context: locked cards are marked only when the map has one; without locks the bytes are unchanged', () => {
  const { buildMapChatContext } = S.load('core/map-chat-context.ts', { obsidian });
  const input = { mapTitle: 'M', outline: [{ id: 'n1', title: 'Root', summary: '', parentId: null, depth: 0 }, { id: 'n2', title: 'Child', summary: '', parentId: 'n1', depth: 1 }], selected: [], references: [], snippets: [], files: [], history: [] };
  const plain = buildMapChatContext(input).json;
  const withFalse = buildMapChatContext({ ...input, outline: input.outline.map(n => ({ ...n, aiLocked: false })) }).json;
  assert.equal(withFalse, plain, 'no lock: byte for byte the same');
  assert.doesNotMatch(plain, /aiLocked/);
  const locked = JSON.parse(buildMapChatContext({ ...input, outline: [{ ...input.outline[0], aiLocked: true }, input.outline[1]] }).json);
  assert.equal(locked.outline[0].aiLocked, true);
  assert.equal('aiLocked' in locked.outline[1], false);
  assert.match(locked.aiLockedNote, /locked/i);
});

// ---- ticket 08: editor selection AI and image translate --------------------------------------------------------------
const { assertLockedBeforeRunAndApply } = require('./support-annotation-guards.cjs');
const LOCKED_NOTE = '---\ntype: topic\nai-locked: true\n---\n\nSome text to rewrite.\n';
const OPEN_NOTE = '---\ntype: topic\n---\n\nSome text to rewrite.\n';

test('08 annotations controller source: the lock check runs before the AI call (refusal notice, then return) and again before the write', () => {
  assertLockedBeforeRunAndApply();
});

test('08 image translate: a locked note is not written and no image AI runs; an unlocked note is written as before', async () => {
  class Component { load() {} unload() {} registerDomEvent() {} }
  class MarkdownView {}
  const notices = [];
  const { ImageTranslateAction } = S.load('experiences/markdown-context/image-translate-action.ts', { obsidian: { Component, MarkdownView, Notice: class { constructor(m) { notices.push(m); } }, setIcon() {}, parseYaml: text => require('yaml').parse(text) } });
  const embed = '![egg](https://x/egg.png)';
  const write = async text => {
    let content = text;
    const app = { workspace: { getLeavesOfType: () => [] }, vault: { process: async (_file, edit) => { content = edit(content); } } };
    let error;
    try { await new ImageTranslateAction(app, {}).write({ token: { text: embed, occurrence: 0, count: 1 } }, { path: 'Note.md' }, '![[egg-en.png]]', 'replace'); } catch (e) { error = e; }
    return { content, error };
  };
  const lockedText = `---\nai-locked: true\n---\n\n${embed}\n`;
  const lockedWrite = await write(lockedText);
  assert.equal(lockedWrite.content, lockedText, 'the locked note is unchanged');
  assert.match(lockedWrite.error?.message ?? '', LOCKED_NOTICE);
  const openText = `---\ntype: topic\n---\n\n${embed}\n`;
  assert.equal((await write(openText)).content, '---\ntype: topic\n---\n\n![[egg-en.png]]\n');
  let calls = 0;
  const action = new ImageTranslateAction({ workspace: { getLeavesOfType: () => [] } }, { model: () => 'm', run: async () => { calls++; return ''; }, saveImage: async () => '' });
  await action.translate({ view: { editor: { getValue: () => lockedText }, containerEl: {} }, path: 'Note.md', image: {}, token: null }, 'en', 'replace', {}, {});
  assert.equal(calls, 0, 'provider calls: 0');
  assert.match(notices.join('\n'), LOCKED_NOTICE);
});

test('08 note text lock: only a frontmatter `ai-locked: true` counts', () => {
  const parse = text => require('yaml').parse(text);
  assert.equal(values.noteTextAiLocked(LOCKED_NOTE, parse), true);
  assert.equal(values.noteTextAiLocked(OPEN_NOTE, parse), false);
  assert.equal(values.noteTextAiLocked('Body\nai-locked: true\n', parse), false, 'a body line is not frontmatter');
  assert.equal(values.noteTextAiLocked('---\nai-locked: "true"\n---\n', parse), false);
  assert.equal(values.noteTextAiLocked('---\nai-locked: [\n---\n', parse), false, 'broken YAML reads as unlocked');
});

// ---- fix batch after review: outline window lock, chat collapse/expand, late fences ------------------------------------
const outlineModal = (create, generate, locked = false) => {
  const Modal = dom.makeModal();
  const mod = S.load('experiences/visual-map/outline-import-modal.ts', { obsidian: { ...obsidian, Modal, Notice: class {} } });
  const generator = { presets: { settings: { language: 'en', promptPresets: [] }, async saveSettings() {} }, initialTopic: 'Sleep', generate };
  const modal = new mod.OutlineImportModal({}, create, { map: 'editable', selected: { id: 'n1', title: 'Sleep' } }, 'under', generator, {});
  modal.open();
  const button = text => dom.find(modal.modalEl, i => i.tag === 'button' && i.text === text);
  return { modal, button, area: () => dom.find(modal.contentEl, i => i.tag === 'textarea' && i.cls?.includes('vam-outline-text')) };
};

test('fix B1: the outline window refuses AI generation under a locked parent before any provider call', async () => {
  const h = await harness(['P']);
  const [p] = h.nodes;
  await h.view.aiLockControl.setAiLock([p], true);
  let outlineCalls = 0, started = 0;
  h.host.outlineGeneration = { generate: async () => { outlineCalls++; return { nodes: [], markdown: '# X' }; } };
  h.host.currentModelChoice = () => ({ model: 'gpt-6-luna', reasoning: 'low' });
  const generator = h.view.outlineAi.outlineGenerator('P');
  await assert.rejects(generator.generate({ topic: 'P', presetText: 'x', placement: { kind: 'under', parentId: p.id } }, new AbortController().signal, () => { started++; return {}; }), LOCKED_NOTICE);
  assert.equal(outlineCalls, 0, 'provider calls: 0');
  assert.equal(started, 0);
  assert.match(h.notices.join('\n'), LOCKED_NOTICE);
});

test('fix B1: AI-generated outline text carries aiGenerated; pasted, or typed over it, does not', async () => {
  const requests = [];
  const m = outlineModal(async request => { requests.push(request); }, async () => '# Sleep\n## A\n');
  m.area().value = '# Pasted\n## B\n'; m.area().fire('input');
  m.button(t('ui.outline_import_add')).fire('click'); await dom.tick();
  assert.equal(requests.length, 1);
  assert.equal('aiGenerated' in requests[0], false, 'a pasted outline is the user\'s own edit');
  const g = outlineModal(async request => { requests.push(request); }, async () => '# Sleep\n## A\n');
  g.button(t('ui.outline_ai_run')).fire('click'); await dom.tick(); await dom.tick();
  assert.match(g.area().value, /Sleep/);
  g.button(t('ui.outline_import_add')).fire('click'); await dom.tick();
  assert.equal(requests[1].aiGenerated, true, 'text produced by the AI is marked');
  const e = outlineModal(async request => { requests.push(request); }, async () => '# Sleep\n## A\n');
  e.button(t('ui.outline_ai_run')).fire('click'); await dom.tick(); await dom.tick();
  e.area().value = '# Mine\n'; e.area().fire('input');
  e.button(t('ui.outline_import_add')).fire('click'); await dom.tick();
  assert.equal('aiGenerated' in requests[2], false, 'text typed over the AI text is the user\'s');
});

test('fix B1: an AI-generated outline is blocked at import when the parent got locked meanwhile; the same text pasted is not', async () => {
  const h = await harness(['P']);
  const [p] = h.nodes;
  const count = h.view.map.nodes.length;
  const outline = [{ index: 0, title: 'One', level: 1, parent: null, line: 1 }];
  await h.view.aiLockControl.setAiLock([p], true);
  await assert.rejects(h.view.outlineImport.importOutline({ nodes: outline, source: null, shallowResearch: false, aiGenerated: true, placement: { kind: 'under', parentId: p.id } }), LOCKED_NOTICE);
  assert.equal(h.view.map.nodes.length, count, 'nothing written');
  await h.view.outlineImport.importOutline({ nodes: outline, source: null, shallowResearch: false, placement: { kind: 'under', parentId: p.id } });
  assert.equal(h.view.map.nodes.length, count + 1, 'the pasted outline still goes in');
});

test('fix M2a: annotations controller source: apply re-checks the lock before the write, so a note locked while the AI runs is refused (source-order check)', () => {
  assertLockedBeforeRunAndApply();
  const { planBatch } = S.load('experiences/markdown-context/annotations/model.ts');
  const doc = 'Some text to rewrite.';
  const target = { id: 't1', kind: 'text', from: 5, to: 9, original: 'text', annotations: [{ id: 'a1', quote: 'text', instruction: 'x' }] };
  const results = [{ target: 't1', status: 'ok', replacement: 'words' }];
  assert.deepEqual(JSON.parse(JSON.stringify(planBatch(doc, [target], results, () => ({ from: 5, to: 9 })).applied)), ['a1'], 'an unchanged target is written');
  const edited = planBatch('Some xext to rewrite.', [target], results, () => ({ from: 5, to: 9 }));
  assert.deepEqual(JSON.parse(JSON.stringify([edited.changes, edited.failed])), [[], [{ id: 'a1', failure: 'changed' }]], 'a target edited meanwhile is not written');
});

// ---- a stored suggestion row, as the review list gets it -------------------------------------------------------------
const sug = (title, parentTitle) => ({ title, task: `do ${title}`, contribution: '', ...(parentTitle === undefined ? {} : { parentTitle }) });

// UI audit bugfix-2 P2: the suggestions dialog refuses creating subtopics under a locked topic and says how to proceed; its button keeps the focus.

// ---- topic busy state: the chat expand and the other busy readers -----------------------------------------------------
test('busy: a synthesis waiting on a chat-expanded child wakes when the expand ends', async () => {
  const h = await harness(['P']);
  const [p] = h.nodes;
  let release; const gate = new Promise(resolve => { release = resolve; });
  h.host.outlineGeneration = { generate: async () => { await gate; return { nodes: [], markdown: '' }; } };
  const expanding = h.view.chatTurns.expander.chatExpand(p, '');
  await dom.tick();
  assert.equal(h.host.running.has(p.path), true, 'the expand shows running');
  const idle = h.host.topicRuns.whenIdle([p.path]);
  release();
  await expanding;
  const outcome = await Promise.race([idle.then(() => 'woke'), new Promise(resolve => setTimeout(() => resolve('stuck'), 100))]);
  assert.equal(outcome, 'woke', 'a whenIdle waiter is not left waiting after the expand ended');
});

test('expand: the sentence the button put in the field is not sent as a request of the user; words added to it are', async () => {
  const sent = [];
  for (const words of [t('ui.topic_chat_suggest_expand'), `${t('ui.topic_chat_suggest_expand')} By cost.`]) {
    const h = await harness(['P']);
    h.host.outlineGeneration = { generate: async request => { sent.push(JSON.stringify(request)); return { nodes: [], markdown: '' }; } };
    await h.view.chatTurns.expander.chatExpand(h.nodes[0], words);
  }
  assert.deepEqual(sent.map(request => request.includes(t('ui.topic_chat_suggest_expand'))), [false, true]);
  assert.match(sent[1], /By cost/);
});

test('busy: Stop on a chat expand reaches it through the topic runs and clears every busy mark', async () => {
  const h = await harness(['P']);
  const [p] = h.nodes;
  let seen;
  h.host.outlineGeneration = { generate: (_request, sig) => { seen = sig; return new Promise((_, reject) => sig.addEventListener('abort', () => reject(new Error('aborted')))); } };
  const expanding = h.view.chatTurns.expander.chatExpand(p, '');
  await dom.tick();
  assert.equal(h.host.topicRuns.noteRuns.has(p.path, 'task'), true);
  h.host.topicRuns.stopTask(p.path);
  assert.equal(seen.aborted, true);
  assert.equal((await expanding).status, 'stopped');
  assert.equal(h.host.running.has(p.path) || h.host.activeTasks.has(p.path) || h.host.quickExpandPending.has(p.path), false);
});

test('busy: a chat expand while the same parent is still reading its sources for a batch is refused before the AI', async () => {
  const h = await harness(['P', 'K']);
  const [p, k] = h.nodes;
  let releaseSources; const gate = new Promise(resolve => { releaseSources = resolve; });
  h.view.cardContext.readMapSourceGroups = () => gate.then(() => []);
  let outlineCalls = 0;
  h.host.outlineGeneration = { generate: async () => { outlineCalls++; return { nodes: [], markdown: '' }; } };
  const batch = h.view.researchRun.startShallowResearch(p, [k], { ...synthesis, shallowResearch: true });
  await dom.tick();
  assert.equal(h.host.quickExpandPending.has(p.path), true, 'the batch has marked the parent');
  const expand = h.view.chatTurns.expander.chatExpand(p, '');
  await Promise.race([expand, new Promise(resolve => setTimeout(resolve, 300))]);
  releaseSources([]);
  await Promise.race([expand, new Promise(resolve => setTimeout(resolve, 500))]);
  assert.equal(outlineCalls, 0, 'no second AI call for the same parent');
  assert.match(h.notices.join('\n'), /AI|執行中|running/i);
  h.host.activeTasks.get(p.path)?.abort();
  await batch.catch(() => {});
});

test('A5: a locked card says "Locked" in words next to the lock icon; an unlocked AI card does not (V3.3 P1.2)', async () => {
  const h = await harness(['A']);
  const [a] = h.nodes;
  const header = dom.element('div'), card = dom.element('div');
  h.view.notes.set(a.id, { ...h.view.notes.get(a.id), aiLocked: true });
  h.view.aiLockControl.paintAiLock(card, header, a);
  const label = () => dom.findAll(header, i => dom.hasCls(i, 'vam-card-ai-lock-label'));
  assert.equal(label().length, 1);
  assert.equal(label()[0].text, t('ui.card_state_locked'));
  h.view.aiLockControl.paintAiLock(card, header, a);
  assert.equal(label().length, 1, 'a redraw keeps one label');
  h.view.notes.set(a.id, { ...h.view.notes.get(a.id), aiLocked: false });
  h.view.aiLockControl.paintAiLock(card, header, a);
  assert.equal(label().length, 0, 'unlocked: no label');
});

// ---- packet 1-ii: title suggestion on a card (apply / keep go through the rename path; locked and stale rows are refused) ----
const SUGGESTED = { title: 'Better A', reason: 'The run found the claim does not hold.', for: 'A' };
async function suggestedHarness(titles = ['A', 'B'], modalBase = null) {
  const h = await harness(titles, {}, modalBase);
  for (const n of h.nodes) await h.repo.updateNote(n.path, { titleSuggestion: { ...SUGGESTED, for: h.view.notes.get(n.id)?.title ?? n.title } });
  await h.view.mapWrite.hydrate();
  h.rowOf = (node, extra = {}) => { const note = h.view.notes.get(node.id); return { kind: 'rename', targetId: node.id, reason: SUGGESTED.reason, title: SUGGESTED.title, basis: { targetTitle: note.title, targetParentId: node.parentId ?? null }, ...extra }; };
  // The real mutate() shows a failed write's message as a notice; mirror it here.
  h.view.plugin.mutate = work => work().catch(error => { h.notices.push(error.message); throw error; });
  return h;
}

test('1-ii rename: applying a suggestion renames in one undo step; a note file that VAM named follows, the other fields stay, undo and redo restore title and suggestion together', async () => {
  const h = await suggestedHarness(['A']);
  const [a] = h.nodes;
  const row = h.rowOf(a), pathBefore = a.path;
  assert.equal(h.view.titleSuggest.titleSuggestionStale(row), null);
  await h.view.titleSuggest.resolveTitleSuggestion(row, SUGGESTED.title);
  let note = await h.repo.readNote(a.path);
  assert.equal(note.title, 'Better A'); assert.equal(note.titleSuggestion, undefined);
  assert.doesNotMatch(h.raw(a), /title-suggestion/); assert.match(a.path, /\/Better A\.md$/); assert.ok(!h.contents.has(pathBefore), 'the note file follows the name');
  await h.view.history.undo().undo();
  note = await h.repo.readNote(a.path);
  assert.equal(note.title, 'A'); assert.equal(a.path, pathBefore, 'and goes back with it'); assert.deepEqual(JSON.parse(JSON.stringify(note.titleSuggestion)), SUGGESTED);
  assert.equal(h.view.history.canUndo, false, 'one step');
  await h.view.history.redo().redo();
  note = await h.repo.readNote(a.path);
  assert.equal(note.title, 'Better A'); assert.equal(note.titleSuggestion, undefined); assert.deepEqual(h.logged, []);
});

test('1-ii rename: the edited title of the window row is what is applied; a title the note cannot hold is refused', async () => {
  const h = await suggestedHarness(['A']);
  const [a] = h.nodes;
  await assert.rejects(h.view.titleSuggest.resolveTitleSuggestion(h.rowOf(a), '[[Link]]'), error => error.message === t('ui.title_problem_brackets'));
  assert.equal((await h.repo.readNote(a.path)).title, 'A', 'nothing written');
  await h.view.titleSuggest.resolveTitleSuggestion(h.rowOf(a), 'My own wording');
  assert.equal((await h.repo.readNote(a.path)).title, 'My own wording');
});

test('1-ii keep: removes only the suggestion, as one undo step; the title is untouched', async () => {
  const h = await suggestedHarness(['A']);
  const [a] = h.nodes;
  await h.view.titleSuggest.resolveTitleSuggestion(h.rowOf(a), null);
  let note = await h.repo.readNote(a.path);
  assert.equal(note.title, 'A'); assert.equal(note.titleSuggestion, undefined);
  await h.view.history.undo().undo();
  note = await h.repo.readNote(a.path);
  assert.deepEqual(JSON.parse(JSON.stringify(note.titleSuggestion)), SUGGESTED);
  await h.view.history.redo().redo();
  assert.equal((await h.repo.readNote(a.path)).titleSuggestion, undefined);
});

test('1-ii refuse: a card locked after the window opened (the view has not seen it) and a locked card in the view both refuse, writing nothing', async () => {
  const h = await suggestedHarness(['A', 'B']);
  const [a, b] = h.nodes;
  await h.repo.writeAiLocked(a.path, true); // locked on disk only
  const before = JSON.stringify([...h.contents]);
  await assert.rejects(h.view.titleSuggest.resolveTitleSuggestion(h.rowOf(a), SUGGESTED.title), LOCKED_NOTICE);
  await assert.rejects(h.view.titleSuggest.resolveTitleSuggestion(h.rowOf(a), null), LOCKED_NOTICE);
  assert.equal(JSON.stringify([...h.contents]), before);
  await h.view.aiLockControl.setAiLock([b], true); // locked in the view
  assert.match(h.view.titleSuggest.titleSuggestionStale(h.rowOf(b)), LOCKED_NOTICE);
  await h.view.mapWrite.hydrate();
  assert.equal(h.view.titleSuggest.titleSuggestionCards().length, 0, 'locked cards list no suggestion');
});

test('1-ii stale rows: title edited, suggestion replaced or removed since the window opened, a run on the card: refused with the existing messages', async () => {
  const h = await suggestedHarness(['A', 'B', 'C']);
  const [a, b, c] = h.nodes;
  const rows = [a, b, c].map(n => h.rowOf(n));
  await h.repo.updateNote(a.path, { title: 'Edited by hand' });
  await h.repo.updateNote(b.path, { titleSuggestion: { ...SUGGESTED, title: 'Another suggestion', for: 'B' } });
  await h.view.mapWrite.hydrate();
  assert.equal(h.view.titleSuggest.titleSuggestionStale(rows[0]), t('ui.structure_review_stale_changed'));
  assert.equal(h.view.titleSuggest.titleSuggestionStale(rows[1]), t('ui.structure_review_stale_changed'));
  await h.repo.updateNote(c.path, { titleSuggestion: undefined });
  await h.view.mapWrite.hydrate();
  assert.equal(h.view.titleSuggest.titleSuggestionStale(rows[2]), t('ui.structure_review_stale_changed'));
  const before = JSON.stringify([...h.contents]);
  for (const row of rows) await assert.rejects(h.view.titleSuggest.resolveTitleSuggestion(row, SUGGESTED.title), error => error.message === t('ui.structure_review_stale_changed'));
  assert.equal(JSON.stringify([...h.contents]), before);
  // A run on the card holds it.
  const run = await suggestedHarness(['A']);
  run.host.running.add(run.nodes[0].path);
  assert.equal(run.view.titleSuggest.titleSuggestionStale(run.rowOf(run.nodes[0])), t('ui.ai_running_ai'));
  await assert.rejects(run.view.titleSuggest.resolveTitleSuggestion(run.rowOf(run.nodes[0]), SUGGESTED.title), error => error.message === t('ui.ai_running_ai'));
});

test('1-ii undo order: research writes the suggestion; apply, undo, redo and a manual edit each undo in turn, and undoing the research last restores the note', async () => {
  const h = await suggestedHarness(['A']);
  const [a] = h.nodes;
  await h.repo.updateNote(a.path, { titleSuggestion: undefined });
  await h.view.mapWrite.hydrate();
  const original = h.raw(a), before = await h.repo.readNote(a.path);
  h.view.cardContext.mapStyle = async () => ({ style: undefined });
  h.reply.titleSuggestion = { title: SUGGESTED.title, reason: SUGGESTED.reason };
  const handle = await runCard(h.view, a, { request: { task: 'go', ...research } });
  await handle.finished;
  await h.view.mapWrite.hydrate();
  assert.equal(h.view.notes.get(a.id).titleSuggestion?.for, 'A', 'research stored the suggestion for the title it ran on');
  assert.equal(h.view.history.canUndo, true);
  await h.view.titleSuggest.resolveTitleSuggestion(h.rowOf(a), SUGGESTED.title); // apply
  assert.equal((await h.repo.readNote(a.path)).title, 'Better A');
  await h.view.history.undo().undo(); // undo the apply
  assert.equal((await h.repo.readNote(a.path)).title, 'A');
  assert.equal((await h.repo.readNote(a.path)).titleSuggestion?.title, SUGGESTED.title);
  await h.view.history.redo().redo(); // redo the apply
  assert.equal((await h.repo.readNote(a.path)).title, 'Better A');
  await h.view.history.undo().undo(); // undo again
  // A manual title edit hides the suggestion (for != title); undoing the edit shows it again.
  await h.view.mapWrite.noteChange(h.nodes[0], { title: 'Typed by hand' });
  await h.view.mapWrite.hydrate();
  assert.equal(h.view.titleSuggest.titleSuggestionCards().length, 0, 'the edited title hides it');
  await h.view.history.undo().undo();
  await h.view.mapWrite.hydrate();
  assert.equal(h.view.titleSuggest.titleSuggestionCards().length, 1, 'undoing the edit shows it again');
  await h.view.history.undo().undo(); // the research itself
  const note = await h.repo.readNote(a.path);
  assert.equal(note.titleSuggestion, undefined); assert.equal(note.title, 'A'); assert.equal(note.summary, before.summary, 'summary is back to its value before the run'); assert.equal(note.detail, before.detail, 'detail is back to its value before the run');
  assert.notEqual(h.raw(a), undefined); assert.equal(h.raw(a).includes('AI summary'), false, 'the research text is gone: ' + original.length);
  h.reply.titleSuggestion = undefined;
});

// ---- packet 1-ii review fixes: the real wiring (window opened from the view, a real card button into the note write) ----
test('1-ii real wiring: the view opens the rename window; Apply renames one card, Keep drops the suggestion of another, each written to its note', async () => {
  const h = await suggestedHarness(['A', 'B', 'C'], dom.makeModal());
  const [a, b, c] = h.nodes;
  h.view.titleSuggest.openTitleSuggestions();
  assert.equal(h.modals.length, 1, 'the view opened the window');
  const modal = h.modals[0];
  assert.equal(modal.titleEl.text, t('ui.title_suggestions'));
  const rows = dom.findAll(modal.contentEl, i => dom.hasCls(i, 'vam-proposal'));
  assert.equal(rows.length, 3);
  const buttonOf = (row, cls) => dom.find(row, i => i.tag === 'button' && dom.hasCls(i, cls));
  buttonOf(rows[0], 'vam-structure-apply').click(); await dom.tick(); await dom.tick(); await dom.tick();
  buttonOf(rows[1], 'vam-structure-keep').click(); await dom.tick(); await dom.tick(); await dom.tick();
  const na = await h.repo.readNote(a.path), nb = await h.repo.readNote(b.path), nc = await h.repo.readNote(c.path);
  assert.equal(na.title, 'Better A'); assert.equal(na.titleSuggestion, undefined);
  assert.equal(nb.title, 'B'); assert.equal(nb.titleSuggestion, undefined, 'Keep drops the suggestion and leaves the title');
  assert.equal(nc.title, 'C'); assert.equal(nc.titleSuggestion?.title, SUGGESTED.title, 'the untouched row keeps its suggestion');
  assert.equal(buttonOf(rows[0], 'vam-structure-apply').disabled, true); assert.equal(buttonOf(rows[1], 'vam-structure-keep').disabled, true);
  assert.equal(buttonOf(rows[2], 'vam-structure-apply').disabled, false);
  modal.close();
  assert.equal(h.view.reviewControl.structureReviewWindow, null, 'closing the window releases it');
});

test('1-ii real wiring: the card Apply and Keep buttons write the note through the view (no stub between the click and the write)', async () => {
  const h = await suggestedHarness(['A', 'B']);
  const [a, b] = h.nodes;
  const paint = node => { const card = dom.element('card'); h.view.titleSuggest.paintTitleSuggestion(card, node, h.view.notes.get(node.id), h.view.notes.get(node.id).titleSuggestion); return card; };
  const settle = async check => { for (let i = 0; i < 200; i++) { if (await check()) return; await dom.tick(); } assert.fail('the write did not land'); };
  const clickIn = (card, label) => dom.find(card, i => i.tag === 'button' && i.text === label).click();
  clickIn(paint(a), t('ui.structure_review_apply')); await settle(async () => { const n = await h.repo.readNote(a.path); return n.title === 'Better A' && !n.titleSuggestion; });
  const na = await h.repo.readNote(a.path);
  assert.equal(na.titleSuggestion, undefined); assert.equal(h.view.history.canUndo, true, 'one undoable change');
  clickIn(paint(b), t('ui.title_suggestion_keep')); await settle(async () => (await h.repo.readNote(b.path)).titleSuggestion === undefined);
  assert.equal((await h.repo.readNote(b.path)).title, 'B');
});

test('1-ii refuse: a card that became an AI card on disk after the view cached it refuses Apply and Keep on its bytes, writing nothing', async () => {
  const h = await suggestedHarness(['A']);
  const [a] = h.nodes;
  h.contents.set(a.path, h.raw(a).replace(/^---\r?\n/, '---\nai-card: true\n')); // a legacy AI card on disk only: the view's cached note still says ordinary
  assert.equal(h.view.titleSuggest.titleSuggestionStale(h.rowOf(a)), null, 'the cached note does not show it');
  const before = JSON.stringify([...h.contents]);
  await assert.rejects(h.view.titleSuggest.resolveTitleSuggestion(h.rowOf(a), SUGGESTED.title));
  await assert.rejects(h.view.titleSuggest.resolveTitleSuggestion(h.rowOf(a), null));
  assert.equal(JSON.stringify([...h.contents]), before, 'the AI card bytes are unchanged');
  assert.equal(h.view.history.canUndo, false);
});

test('an AI write to a card under a locked card changes nothing, whatever way it comes; the user still writes', async () => {
  const { repo, contents } = fixture('zh-TW');
  const MAP_PATH = 'Agent Workspace/Topics/map-a/Map.md';
  const mapDoc = { id: 'map-a', title: 'A', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  repo.settings = { ...DEFAULT_SETTINGS };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  let parent = null;
  for (const title of ['Top', 'Middle', 'Bottom']) {
    const node = await repo.createNote(title, 'gpt-6-luna', mapDoc, MAP_PATH, 'workspace');
    Object.assign(node, { parentId: parent, x: 0, y: 0 });
    mapDoc.nodes.push(node); parent = node.id;
  }
  await repo.app.vault.create(MAP_PATH, core.serializeMap(mapDoc));
  const [top, , bottom] = mapDoc.nodes;
  await repo.writeAiLocked(top.path, true);
  const before = contents.get(bottom.path);
  assert.equal(await repo.lockedAbove(bottom.path), true);
  assert.equal(await repo.updateNoteGuarded(bottom.path, { summary: 'from the AI' }, { rejectAiCard: true }), 'discarded');
  assert.equal(await repo.updateNoteGuarded(bottom.path, { title: 'Renamed' }, { rejectAiLock: true }), 'discarded');
  assert.equal(await repo.updateNoteRawGuarded(bottom.path, text => `${text}AI`, { rejectAiCard: true }), 'discarded');
  // The tone tabs' rewrite writes the raw text and only says it is AI's.
  assert.equal(await repo.updateNoteRawGuarded(bottom.path, text => `${text}AI`, { expectedContent: before, byAi: true }), 'discarded');
  assert.equal(contents.get(bottom.path), before, 'byte for byte');
  assert.equal(await repo.updateNoteGuarded(bottom.path, { summary: 'mine' }), 'written');
});
