// Map chat batch interrupted: a research batch the chat started that stops (cancelled, failed, or cut by a reload) is told in the
// conversation, and the cards that were not done can be run again. Core summary, record read-back, the panel row, and the view's hooks.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { load } = require('./support-replay.cjs');

const batchCore = load('core/map-chat-batch.ts');
const records = load('core/map-chat-records.ts');
const { t } = S.load('i18n.ts');
const plain = value => JSON.parse(JSON.stringify(value));

const REQUEST = { mapAiMode: 'standard', researchMode: 'research', researchDepth: 'normal', requirements: 'picture book voice', imageSearch: false };
const ids = count => Array.from({ length: count }, (_, i) => ({ id: `n${i + 1}`, title: `Topic ${i + 1}` }));
const batchOf = (count, done, extra = {}) => ({
  turn: 3, topics: ids(count), succeeded: ids(done).map(topic => topic.id), failed: [], ended: true, request: REQUEST, ...extra
});

// ---- core summary (counterexamples 1, 2, 3) ----
test('1 partial stop: 18 of 71 done, ended -> a summary with the first pending ones in order', () => {
  const summary = batchCore.summarizeChatBatch(batchOf(71, 18), false);
  assert.equal(summary.total, 71);
  assert.equal(summary.done, 18);
  assert.equal(summary.failed, 0);
  assert.equal(summary.notRun, 53);
  assert.equal(summary.pending.length, 53);
  assert.deepEqual(plain(summary.pending[0]), { id: 'n19', title: 'Topic 19' });
  assert.equal(summary.interrupted, false);
});
test('2 all succeeded -> no summary', () => {
  assert.equal(batchCore.summarizeChatBatch(batchOf(5, 5), false), null);
  assert.equal(batchCore.summarizeChatBatch(batchOf(5, 5, { ended: false }), true), null);
});
test('3 failures are counted apart from the cards that never ran; a later success clears a failure', () => {
  const batch = batchOf(71, 18, { failed: ['n19', 'n20', 'n21'] });
  const summary = batchCore.summarizeChatBatch(batch, false);
  assert.equal(summary.failed, 3);
  assert.equal(summary.notRun, 50);
  assert.equal(summary.pending.length, 53, 'a failed card is still to do');
  const again = batchCore.summarizeChatBatch({ ...batch, succeeded: [...batch.succeeded, 'n19'] }, false);
  assert.equal(again.done, 19);
  assert.equal(again.failed, 2);
});
test('restored and not ended -> interrupted', () => {
  assert.equal(batchCore.summarizeChatBatch(batchOf(10, 4, { ended: false }), true).interrupted, true);
  assert.equal(batchCore.summarizeChatBatch(batchOf(10, 4, { ended: false }), false).interrupted, false);
  assert.equal(batchCore.summarizeChatBatch(batchOf(10, 4), true).interrupted, false);
});

// ---- records (4, 5) ----
const T = '2026-11-14T10:00:00.000Z';
const startLine = turn => ({ v: 1, at: T, type: 'turn_start', turn, message: 'rewrite', request: {} });
const endLine = turn => ({ v: 1, at: T, type: 'turn_end', turn, status: 'done', raw: '{}', reply: 'ok', lines: [], modelLabel: 'M' });
const ev = (turn, kind, extra = {}) => ({ v: 1, at: T, type: 'event', turn, kind, ...extra });
const restore = lines => records.restoreConversation('20261114-100000-abcdef', lines);

test('4 reload: research_batch plus 18 topic events and no end -> the turn restores with an unended batch', () => {
  const lines = [
    startLine(1), endLine(1),
    ev(1, 'research_batch', { topics: ids(71), request: REQUEST }),
    ...ids(18).map(topic => ev(1, 'research_batch_topic', { id: topic.id, status: 'succeeded' }))
  ];
  const turn = restore(lines).turns[0];
  assert.equal(turn.batch.topics.length, 71);
  assert.equal(turn.batch.succeeded.length, 18);
  assert.equal(turn.batch.ended, false);
  assert.deepEqual(plain(turn.batch.request), REQUEST);
  assert.equal(batchCore.summarizeChatBatch(turn.batch, true).interrupted, true);
});
test('4 a later research_batch of the same turn (a rerun) reopens the batch and unions the topics', () => {
  const lines = [
    startLine(1), endLine(1),
    ev(1, 'research_batch', { topics: ids(3), request: REQUEST }),
    ev(1, 'research_batch_topic', { id: 'n1', status: 'succeeded' }),
    ev(1, 'research_batch_topic', { id: 'n2', status: 'failed' }),
    ev(1, 'research_batch_end'),
    ev(1, 'research_batch', { topics: [{ id: 'n2', title: 'Topic 2' }, { id: 'n3', title: 'Topic 3' }], request: REQUEST }),
    ev(1, 'research_batch_topic', { id: 'n2', status: 'succeeded' })
  ];
  const batch = restore(lines).turns[0].batch;
  assert.equal(batch.ended, false);
  assert.deepEqual(plain(batch.topics.map(topic => topic.id)), ['n1', 'n2', 'n3']);
  assert.deepEqual(plain(batch.succeeded), ['n1', 'n2']);
  assert.deepEqual(plain(batch.failed), []);
});
test('5 not_started drops the batch; a file with no batch events restores without a batch', () => {
  const lines = [startLine(1), endLine(1), ev(1, 'research_batch', { topics: ids(2), request: REQUEST }), ev(1, 'research_batch_end', { status: 'not_started' })];
  assert.equal(restore(lines).turns[0].batch, undefined);
  assert.equal('batch' in restore([startLine(1), endLine(1)]).turns[0], false, 'an older file restores as before');
});
test('5 the one-time words of a batch (imagesOff, videosRequired, videosOff) survive a restore only as boolean true', () => {
  const batchOf = request => restore([startLine(1), endLine(1), ev(1, 'research_batch', { topics: ids(1), request: { ...REQUEST, ...request } })]).turns[0].batch.request;
  const kept = batchOf({ imagesOff: true, videosRequired: true, videosOff: true });
  assert.equal(kept.imagesOff, true); assert.equal(kept.videosRequired, true); assert.equal(kept.videosOff, true);
  const dropped = batchOf({ imagesOff: 'yes', videosRequired: 1, videosOff: false });
  for (const key of ['imagesOff', 'videosRequired', 'videosOff']) assert.equal(key in dropped, false, key);
});
test('5 a hand-edited batch cannot crash the restore: titles, statuses, topic count and request fields are checked', () => {
  const many = Array.from({ length: 1500 }, (_, i) => ({ id: `x${i}`, title: 'T' }));
  const lines = [
    startLine(1), endLine(1),
    ev(1, 'research_batch', {
      topics: [{ id: 'a', title: 42 }, { id: 'b', title: 'y'.repeat(500) }, null, 'str', { title: 'no id' }, ...many],
      request: { mapAiMode: 'weird', researchMode: 'research', researchDepth: 7, requirements: { x: 1 }, imageSearch: 'yes', rewrite: false, model: 5, extra: 'x' }
    }),
    ev(1, 'research_batch_topic', { id: 'a', status: 'bogus' }),
    ev(1, 'research_batch_topic', { id: 'b', status: 'failed' }),
    ev(1, 'research_batch_topic', { status: 'succeeded' }),
    ev(1, 'research_batch_end', { status: 'zzz' })
  ];
  const batch = restore(lines).turns[0].batch;
  assert.ok(batch.topics.length <= 1000);
  const a = batch.topics.find(topic => topic.id === 'a');
  assert.equal(typeof a.title, 'string');
  assert.ok(batch.topics.find(topic => topic.id === 'b').title.length <= 200);
  assert.deepEqual(plain(batch.succeeded), []);
  assert.deepEqual(plain(batch.failed), ['b']);
  assert.equal(batch.ended, true, 'an end line with an unknown status still ends it');
  assert.equal(batch.request.researchMode, 'research');
  for (const key of ['mapAiMode', 'researchDepth', 'requirements', 'imageSearch', 'rewrite', 'model', 'extra'])
    assert.ok(!(key in batch.request) || ['mapAiMode', 'researchDepth', 'requirements', 'imageSearch'].includes(key), key);
  assert.ok(['quick', 'standard'].includes(batch.request.mapAiMode));
  assert.ok(['fast', 'normal', 'deep'].includes(batch.request.researchDepth));
  assert.equal(typeof batch.request.requirements, 'string');
  assert.equal(typeof batch.request.imageSearch, 'boolean');
});

// ---- panel row (1, 2, 3, 4, 6) ----
const { MapChatPanel } = S.load('experiences/visual-map/map-chat.ts', { obsidian: { ...S.obsidian, Keymap: {}, setIcon() {} } });
const { MapChatPaintScope } = S.load('experiences/visual-map/map-chat-paint-scope.ts');
function makePanel() {
  const calls = [];
  const panel = Object.create(MapChatPanel.prototype);
  Object.assign(panel, {
    built: true, busy: false, logEl: dom.element('div'), liveEl: dom.element('div'), messages: [], openings: [], rows: new WeakMap(), messageEls: [], bodyEls: [],
    spokenLater: [], stage: null, chainWaitingState: null, chainWaitingLeft: '', runSettings: { flow: null, switchOff() {} }, host: { rerunBatch: message => calls.push(message), activeElement: () => null },
    paintScope: new MapChatPaintScope(), cancelFrame() {}, renderGuide() {}, refreshSave() {}, logScroll: { atEnd: () => true, toEnd() {}, conversationRestored() {} }, markUnread() {}, renderBusy() {}
  });
  Object.defineProperty(panel, 'working', { get: () => false });
  const answer = { role: 'assistant', text: 'done', lines: [] };
  panel.messages.push({ role: 'user', text: 'rewrite', lines: [] }, answer);
  return { panel, answer, calls, box: () => dom.find(panel.logEl, el => dom.hasCls(el, 'vam-map-chat-batch')) };
}
const rerunButton = box => dom.find(box, el => el.tag === 'button');

test('1 panel: a partial stop shows the sentence, the first 5 titles in 「」 and "等 48 篇", and the button', () => {
  const { panel, answer, box } = makePanel();
  const message = panel.attachBatch(batchOf(71, 18));
  assert.equal(message, answer);
  panel.refreshBatch(message);
  const text = dom.texts(box()).join('\n');
  assert.match(text, /研究停了：做完 18／71 篇，53 篇沒做。|Research stopped: 18\/71 done, 53 not done\./);
  for (let i = 19; i <= 23; i++) assert.match(text, new RegExp(`「Topic ${i}」`));
  assert.doesNotMatch(text, /Topic 24/);
  assert.match(text, /等 48 篇|and 48 more/);
  assert.equal(box().attrs.role, 'status');
  assert.match(rerunButton(box()).text, /深度研究沒做的 53 篇|Full research of the 53 not done/);
});
test('2 panel: all succeeded, or a first run that has not ended -> no box', () => {
  const a = makePanel();
  a.panel.refreshBatch(a.panel.attachBatch(batchOf(4, 4)));
  assert.equal(a.box(), undefined);
  const b = makePanel();
  b.panel.refreshBatch(b.panel.attachBatch(batchOf(4, 1, { ended: false })));
  assert.equal(b.box(), undefined, 'the first run, still going: same as today');
});
test('3 panel: failures and never-run cards use the failure sentence', () => {
  const { panel, box } = makePanel();
  panel.refreshBatch(panel.attachBatch(batchOf(71, 18, { failed: ['n19', 'n20', 'n21'] })));
  assert.match(dom.texts(box()).join('\n'), /研究停了：做完 18／71 篇，3 篇失敗、50 篇沒跑到。|3 failed, 50 never ran/);
});
test('3 panel: a batch that ended with only failures says it finished', () => {
  const { panel, box } = makePanel();
  panel.refreshBatch(panel.attachBatch(batchOf(10, 7, { failed: ['n8', 'n9', 'n10'] })));
  assert.match(dom.texts(box()).join('\n'), /研究跑完了：做完 7／10 篇，3 篇失敗。|Research finished: 7\/10 done, 3 failed\./);
});
test('4 panel: a restored, unended batch says the plugin reload cut it', () => {
  const { panel, box } = makePanel();
  panel.refreshBatch(panel.attachBatch({ ...batchOf(10, 4, { ended: false }), restored: true }));
  assert.match(dom.texts(box()).join('\n'), /研究在外掛重新載入時中斷：做完 4／10 篇，6 篇沒做。|interrupted when the plugin reloaded/);
});
test('title text is untrusted: it is set as text, never parsed', () => {
  const { panel, box } = makePanel();
  const batch = batchOf(3, 0);
  batch.topics[0].title = '<img src=x onerror=alert(1)>';
  panel.refreshBatch(panel.attachBatch(batch));
  assert.ok(dom.texts(box()).some(text => text.includes('<img src=x onerror=alert(1)>')));
  assert.equal(dom.find(panel.logEl, el => el.tag === 'img'), undefined);
});
test('6 panel: the button calls host.rerunBatch with the message; running shows the running text and disables it', () => {
  const { panel, answer, calls, box } = makePanel();
  panel.refreshBatch(panel.attachBatch(batchOf(10, 4)));
  rerunButton(box()).click();
  assert.deepEqual(calls, [answer]);
  answer.batch.running = true;
  panel.refreshBatch(answer);
  const button = rerunButton(box());
  assert.match(button.text, /正在重跑 6 篇…|Running 6 again…/);
  assert.equal(button.disabled, true);
});
test('6 panel: when the rerun finishes everything the box goes away', () => {
  const { panel, answer, box } = makePanel();
  panel.refreshBatch(panel.attachBatch(batchOf(3, 1)));
  assert.ok(box());
  answer.batch.succeeded = ids(3).map(topic => topic.id);
  answer.batch.running = false;
  panel.refreshBatch(answer);
  assert.equal(box(), undefined);
});
test('panel restore: a restored turn carries its batch and marks it restored', () => {
  const { panel } = makePanel();
  panel.renderLog = () => {}; panel.refreshNote = () => {}; panel.renderHint = () => {}; panel.renderAutoApply = () => {}; panel.stopWaitTimer = () => {};
  panel.host = { stateChanged() {}, activeElement: () => null };
  panel.restore({ id: 'x', restoredAt: null, turns: [{ message: 'm', reply: 'r', lines: [], modelLabel: '', stalePlan: false, batch: batchOf(5, 2, { ended: false }) }] });
  const answer = panel.messages.find(message => message.role === 'assistant');
  assert.equal(answer.batch.restored, true);
  assert.equal(answer.batch.topics.length, 5);
});

// ---- view hooks (6, 7) ----
const view = async () => {
  const { VisualAgentMapView } = S.load('main.ts', { obsidian: S.obsidian });
  return VisualAgentMapView;
};
function chatStub() {
  const messages = [];
  return {
    messages,
    transcript: () => [],
    appendLines() {},
    attachBatch(batch) { const message = { batch, lines: [] }; messages.push(message); return message; },
    refreshed: 0,
    refreshBatch() { this.refreshed++; }
  };
}
/** The promises that are already settled have been heard. */
const soon = () => new Promise(resolve => setImmediate(resolve));
/** A research that goes on: started, not waited for. */
const begun = run => { void run; return soon(); };
async function rig(options = {}) {
  const View = await view();
  const instance = Object.create(View.prototype);
  instance.chatHighlight.armHighlightFade = () => {}; // the 5 s fade is not under test here
  const notices = [];
  const starts = [];
  const chat = chatStub();
  const nodes = ids(6).map(topic => ({ ...topic, path: `Maps/${topic.id}.md` }));
  // One batch on the map that the chat did not start (`running`): `end(status)` ends it.
  const other = { status: 'running' };
  const heard = [];
  const coordinator = {
    isRunning: () => options.running === true && other.status === 'running',
    stateOf: () => (options.running ? other : undefined),
    whenEnded: () => new Promise(resolve => heard.push(resolve)),
    end(status = 'completed') { other.status = status; for (const hear of heard.splice(0)) hear(); return soon(); }
  };
  Object.assign(instance, {
    closed: false, chat, map: { nodes },
    selection: { state: { multiSelected: new Set() }, chatSelect(list) { this.state.multiSelected = new Set(list); } },
    plugin: { settings: { mapChatRecords: false }, currentModelChoice() { return { model: this.settings.cliModel, reasoning: this.settings.cliReasoning ?? 'low' }; }, expansionCoordinator: coordinator },
    notes: new Map(nodes.map(node => [node.id, { title: node.title }])),
    multiResearchKey: () => 'k',
    canSelectTopics: () => true,
    readMapSourceGroups: async () => [],
    render() {}
  });
  instance.multiResearch.startMultiResearch = ({ request, onCard, ...plan }) => new Promise(resolve => {
    starts.push({ plan: plain(plan), request: plain(request), selected: [...instance.selection.state.multiSelected], onTopic: onCard, outcome: result => { resolve({ web: { searches: 0 }, summaryOnly: 0, ...result }); return soon(); } });
  });
  instance.chatTurns.records = { session: { writer: null, last: null }, markResearchRecorded() {} };
  Object.assign(instance.chatTurns.state, { chatConversation: 1, chatResearched: new Map(), chatTurnReferences: [] });
  globalThis.__notices = notices;
  return { instance, chat, starts, nodes, coordinator };
}

test('6 view: rerunChatBatch runs only the pending cards still on the map and counts them', async () => {
  const { instance, chat, starts } = await rig();
  const batch = batchOf(6, 2);
  const message = { batch, lines: [] };
  instance.map.nodes = instance.map.nodes.filter(node => node.id !== 'n6');
  await begun(instance.chatTurns.research.rerunChatBatch(message));
  assert.equal(starts.length, 1);
  assert.deepEqual(starts[0].selected, ['n3', 'n4', 'n5'], 'n6 was deleted from the map and is skipped');
  assert.equal(starts[0].request.requirements, 'picture book voice');
  assert.equal(starts[0].request.researchMode, 'research');
  assert.equal(message.batch.running, true);
  starts[0].onTopic({ id: 'n3', title: 'Topic 3', status: 'succeeded' });
  starts[0].onTopic({ id: 'n4', title: 'Topic 4', status: 'failed' });
  await starts[0].outcome({ kind: 'settled', succeeded: 1, failed: 1, stopped: 1, topics: [{ id: 'n5', title: 'Topic 5', status: 'stopped' }] });
  assert.equal(message.batch.running, false);
  assert.deepEqual(plain(message.batch.succeeded), ['n1', 'n2', 'n3']);
  assert.deepEqual(plain(message.batch.failed), ['n4']);
  void chat;
});
test('6 view: a rerun that finishes every pending card leaves nothing to summarise', async () => {
  const { instance, starts } = await rig();
  const message = { batch: batchOf(4, 2), lines: [] };
  await begun(instance.chatTurns.research.rerunChatBatch(message));
  for (const id of ['n3', 'n4']) starts[0].onTopic({ id, title: id, status: 'succeeded' });
  await starts[0].outcome({ kind: 'settled', succeeded: 2, failed: 0, stopped: 0, topics: [] });
  assert.equal(batchCore.summarizeChatBatch(message.batch, false), null);
});
test('6 view: the one card left of a batch of several is replaced as the batch was; a batch of one card keeps its own way', async () => {
  for (const [size, done, expected] of [[4, 3, true], [1, 0, undefined]]) {
    const { instance, starts } = await rig();
    await begun(instance.chatTurns.research.rerunChatBatch({ batch: batchOf(size, done) }));
    assert.equal(starts[0].selected.length, 1);
    assert.equal(starts[0].request.rewrite, expected);
  }
});
test('7 view: a batch already running -> no start, a Notice, nothing changes', async () => {
  const notices = [];
  const { instance, starts } = await rig({ running: true });
  const { VisualAgentMapView } = S.load('main.ts', { obsidian: { ...S.obsidian, Notice: class { constructor(message) { notices.push(message); } hide() {} } } });
  const other = Object.assign(Object.create(VisualAgentMapView.prototype), instance, { chatTurnsState: undefined });
  const message = { batch: batchOf(4, 1) };
  await begun(other.chatTurns.research.rerunChatBatch(message));
  assert.equal(starts.length, 0);
  assert.equal(notices.length, 1);
  assert.equal(notices[0], t('ui.multi_research_already_running'));
  assert.equal(message.batch.running, undefined);
});

// ---- the chat's own research action ----
async function chatRig(options) {
  const r = await rig(options);
  const writes = [];
  Object.assign(r.instance, {
    aiLockReason: () => null,
    freshNotesOf: async () => new Map(), chatSelectionIds: () => [],
    map: { aiMode: 'standard', nodes: r.nodes }
  });
  r.instance.chatTurns.records = { session: { last: { turn: 3 }, writer: { conversationId: 'c1', write: line => writes.push(JSON.parse(JSON.stringify(line))) } }, markResearchRecorded() {} };
  r.instance.plugin.settings.mapChatRecords = true;
  r.instance.plugin.topicRuns = { noteRuns: { holds: () => false } };
  const action = { kind: 'run_map_action', action: 'research_standard', nodeIds: ['n1', 'n2', 'n3', 'n6'], direction: 'picture book' };
  const run = async () => { r.chat.messages.length = 0; r.chat.messages.push(); return r.instance.chatTurns.actions.runChatSelection(action); };
  return { ...r, writes, run };
}
test('chat research: the batch hangs on the answer with the cards that will run, and the record gets the batch lines', async () => {
  const { chat, starts, writes, run } = await chatRig();
  assert.equal((await run()).status, 'done');
  assert.equal(starts.length, 1);
  const batch = chat.messages[0].batch;
  assert.deepEqual(plain(batch.topics.map(topic => topic.id)), ['n1', 'n2', 'n3', 'n6'], 'every card the chat asked for');
  assert.equal(batch.turn, 3);
  assert.equal(batch.request.requirements, 'picture book');
  assert.equal('referenceGroups' in batch.request, false);
  assert.equal(writes[0].kind, 'research_batch');
  assert.equal(writes[0].turn, 3);
  starts[0].onTopic({ id: 'n1', title: 'Topic 1', status: 'succeeded' });
  starts[0].onTopic({ id: 'n2', title: 'Topic 2', status: 'failed' });
  assert.ok(chat.refreshed === 2, 'a first run repaints the chat as each card finishes');
  await starts[0].outcome({ kind: 'settled', succeeded: 1, failed: 1, stopped: 2, topics: [{ id: 'n3', title: 'Topic 3', status: 'stopped' }] });
  assert.equal(batch.ended, true);
  assert.deepEqual(plain(batch.succeeded), ['n1']);
  assert.deepEqual(plain(batch.failed), ['n2']);
  assert.deepEqual(writes.map(line => line.kind), ['research_batch', 'research_batch_topic', 'research_batch_topic', 'research_batch_end']);
  assert.deepEqual(plain(writes[2]), { type: 'event', turn: 3, kind: 'research_batch_topic', id: 'n2', status: 'failed' });
});
test('chat research: a batch that never started leaves no batch and records not_started; a changed conversation writes nothing', async () => {
  const a = await chatRig();
  await a.run();
  await a.starts[0].outcome({ kind: 'not_started' });
  assert.equal(a.chat.messages[0].batch, undefined);
  assert.deepEqual(a.writes.map(line => line.status ?? line.kind), ['research_batch', 'not_started']);
  const b = await chatRig();
  await b.run();
  const before = b.writes.length;
  b.instance.chatTurns.state.chatConversation++;
  b.starts[0].onTopic({ id: 'n1', title: 'Topic 1', status: 'succeeded' });
  await b.starts[0].outcome({ kind: 'settled', succeeded: 1, failed: 0, stopped: 0, topics: [] });
  assert.equal(b.writes.length, before);
  assert.deepEqual(plain(b.chat.messages[0].batch.succeeded), []);
});
test('chat research: records off -> nothing written, the panel still follows the batch', async () => {
  const { instance, chat, starts, writes, run } = await chatRig();
  instance.plugin.settings.mapChatRecords = false;
  await run();
  await starts[0].outcome({ kind: 'settled', succeeded: 0, failed: 0, stopped: 3, topics: [] });
  assert.equal(writes.length, 0);
  assert.equal(chat.messages[0].batch.ended, true);
});

// ---- a research asked for while another one runs waits for its turn ----
const settledOf = (...topics) => ({ kind: 'settled', succeeded: topics.length, failed: 0, stopped: 0, topics });
const newWork = () => ({ controller: new AbortController(), research: [], researchTargets: 0, researchKeys: new Set(), researchIds: [], created: [], expand: [], otherBackground: false, reads: new Set() });
/** `going`: the program's own next round (true), or an answer to what the user just wrote. */
const ask = (r, nodeIds, work, extra = {}, going = true, message = going ? 'research' : 'one more thing') => {
  r.instance.plugin.repo = { readNote: async () => ({ title: 'T', summary: 'S.', status: 'completed', detail: '' }) };
  return r.instance.chatTurns.research.research({ kind: 'run_map_action', action: 'research_standard', nodeIds, direction: `about ${nodeIds[0]}`, ...extra }, nodeIds, { ids: [] }, message, work, going);
};
test('chat research while another batch runs: it starts when that one has ended, on its own cards, and the continuation has something to wait for', async () => {
  const r = await chatRig({ running: true });
  const work = newWork();
  assert.equal((await ask(r, ['n1', 'n2'], work)).status, 'done', 'taken on, not turned down');
  assert.equal(r.starts.length, 0, 'one batch at a time');
  assert.equal(work.research.length, 1); assert.equal(work.researchTargets, 2);
  r.instance.selection.chatSelect(['n5']);
  await r.coordinator.end();
  assert.equal(r.starts.length, 1);
  assert.deepEqual(r.starts[0].plan.ids, ['n1', 'n2'], 'not what is selected by now');
  await r.starts[0].outcome(settledOf(done(1), done(2)));
  assert.equal((await work.research[0]).succeeded, 2);
});
test('chat research that waits never starts after Stop, a stopped batch, another map or a new conversation', async () => {
  const cases = {
    'the continuation was stopped': (r, work) => { work.controller.abort(); return r.coordinator.end(); },
    'the batch before it was stopped': r => r.coordinator.end('stopped'),
    'another map is open': r => { r.instance.map = { ...r.instance.map, id: 'other' }; return r.coordinator.end(); },
    'the map was closed': r => { r.instance.closed = true; return r.coordinator.end(); },
    'a new conversation': r => { r.instance.chatTurns.state.chatConversation++; return r.coordinator.end(); }
  };
  for (const [name, change] of Object.entries(cases)) {
    const r = await chatRig({ running: true });
    const work = newWork();
    await ask(r, ['n1'], work);
    await change(r, work);
    assert.equal(r.starts.length, 0, name);
    assert.equal((await work.research[0]).kind, 'not_started', name);
  }
});
test('several research actions in one reply run one after the other, and the reply keeps one batch with all their cards and findings', async () => {
  const r = await chatRig();
  // The reply that holds them is one message.
  r.chat.attachBatch = batch => { r.chat.messages[0] = r.chat.messages[0] ?? { lines: [] }; r.chat.messages[0].batch = batch; return r.chat.messages[0]; };
  const work = newWork();
  await ask(r, ['n1'], work); await ask(r, ['n2'], work); await ask(r, ['n3'], work);
  assert.equal(r.starts.length, 1);
  const { batch } = r.chat.messages[0];
  assert.deepEqual(plain(batch.topics.map(topic => topic.id)), ['n1', 'n2', 'n3']);
  r.starts[0].onTopic(done(1));
  await r.starts[0].outcome(settledOf(done(1)));
  assert.equal(r.starts.length, 2, 'the second goes on by itself');
  assert.equal(r.starts[1].request.requirements, 'about n2', 'with its own words');
  assert.equal(batch.ended, false, 'two are left');
  assert.equal(r.writes.some(line => line.kind === 'research_batch_end'), false);
  r.starts[1].onTopic({ ...done(2), status: 'failed' });
  await r.starts[1].outcome({ kind: 'settled', succeeded: 0, failed: 1, stopped: 0, topics: [{ ...done(2), status: 'failed' }] });
  assert.equal(r.starts.length, 3, 'a failure does not hold the rest back');
  await r.starts[2].outcome({ kind: 'not_started' });
  assert.equal(r.chat.messages[0].batch, batch, 'a last one that never started takes nothing away');
  assert.equal(batch.ended, true);
  assert.deepEqual(plain([batch.succeeded, batch.failed]), [['n1'], ['n2']]);
  assert.match(batch.request.requirements, /about n1[\s\S]*about n2/, 'the cards left can be run again with what was asked');
});
test('a card that is being researched is not researched again: the continuation waits for the batch that does it', async () => {
  const r = await chatRig();
  await ask(r, ['n1', 'n2'], newWork());
  const next = newWork();
  assert.equal((await ask(r, ['n1', 'n2'], next)).status, 'skipped');
  assert.equal(next.research.length, 1); assert.equal(next.researchTargets, 2);
  const partly = newWork();
  await ask(r, ['n2', 'n3'], partly);
  assert.equal(partly.research.length, 2); assert.equal(partly.researchTargets, 2);
  await r.starts[0].outcome(settledOf(done(1), done(2)));
  assert.equal((await next.research[0]).succeeded, 2);
  assert.deepEqual(r.starts[1].plan.ids, ['n3']);
});
test('Stop in the chat stops only what this chat round started, never the batch it waits behind or counts on', async () => {
  const waiting = await chatRig({ running: true }), work = newWork();
  await ask(waiting, ['n1'], work);
  assert.deepEqual([...work.researchKeys], [], 'the running batch is the user\'s own');
  await waiting.coordinator.end();
  assert.equal(work.researchKeys.size, 1, 'its own has started: Stop reaches it');
  const r = await chatRig(), first = newWork(), next = newWork();
  await ask(r, ['n1'], first);
  assert.equal(first.researchKeys.size, 1);
  await ask(r, ['n1'], next);
  assert.equal(next.research.length, 1); assert.deepEqual([...next.researchKeys], []);
  await r.starts[0].outcome(settledOf(done(1)));
  assert.deepEqual([...first.researchKeys], [], 'its own has ended: what runs under the key from now on is somebody else\'s');
  const two = await chatRig(), both = newWork();
  await ask(two, ['n1'], both); await ask(two, ['n2'], both);
  await two.starts[0].outcome(settledOf(done(1)));
  assert.equal(two.starts.length, 2); assert.equal(both.researchKeys.size, 1, 'the second one runs now');
});
test('another question about a card that is being researched is not lost: it runs after that research', async () => {
  for (const extra of [{ direction: 'the law' }, { images: true }, { videos: true }]) {
    const r = await chatRig();
    await ask(r, ['n1'], newWork());
    assert.equal((await ask(r, ['n1'], newWork(), extra, false)).status, 'done', JSON.stringify(extra));
    await r.starts[0].outcome(settledOf(done(1)));
    assert.equal(r.starts.length, 2);
  }
  // A later round of a new message brings the wish of that message.
  const later = await chatRig();
  await ask(later, ['n1'], newWork());
  assert.equal((await ask(later, ['n1'], newWork(), { direction: 'the law' }, true, 'add cards, then look up the law')).status, 'done');
  // Two researches of one card in the same reply; asked again without anything new, it is covered.
  const r = await chatRig(), work = newWork();
  await ask(r, ['n1'], work); await ask(r, ['n1'], work, { direction: 'the law' });
  assert.equal((await ask(r, ['n1'], newWork(), { direction: '' }, false)).status, 'skipped');
  await r.starts[0].outcome(settledOf(done(1)));
  assert.equal(r.starts[1].request.requirements, 'the law');
});
test('a full research of a card a quick one looks up now is still done, after it', async () => {
  const r = await chatRig();
  r.instance.cardContext.subtreePlanNodes = () => [];
  await ask(r, ['n1'], newWork(), { quick: true });
  assert.equal((await ask(r, ['n1'], newWork())).status, 'done');
  await r.starts[0].outcome(settledOf(done(1)));
  assert.equal(r.starts.length, 2);
});

// ---- map-chat-hard-rules: what the chat asks for is a rule, not left to the AI ----
test('chat research: images the user asked for start the batch with imagesRequired; the batch runs on the chat menu model', async () => {
  const { instance, chat, starts } = await chatRig();
  instance.plugin.settings.cliModel = 'claude:opus';
  const action = { kind: 'run_map_action', action: 'research_standard', nodeIds: ['n1', 'n2'], direction: 'with pictures', images: true };
  chat.messages.length = 0;
  await instance.chatTurns.actions.runChatSelection(action);
  assert.equal(starts[0].request.imageSearch, true);
  assert.equal(starts[0].request.imagesRequired, true, 'asked for images: VISUAL_ON, not "auto"');
  assert.equal(starts[0].request.batchModel, 'claude:opus', 'the batch is fixed to the model the chat menu shows when it starts');
  assert.equal(starts[0].request.batchReasoning, 'low', 'and to its level');
  assert.equal('model' in starts[0].request, false, 'no model is picked for the run');
  assert.equal(chat.messages[0].batch.request.batchModel, 'claude:opus', 'kept with the batch for a rerun');
  // No images asked: nothing is required.
  const other = await chatRig();
  await other.run();
  assert.equal(other.starts[0].request.imagesRequired, false);
});
test('chat research: the quick research the user named runs as it does from the card menu, in a rerun too; a full one is as before', async () => {
  const quick = await chatRig();
  quick.instance.cardContext.subtreePlanNodes = () => [{ id: 'n1' }];
  quick.instance.plugin.repo = { readNote: async () => ({ title: 'T', summary: 'S.', status: 'completed', detail: '' }) };
  assert.equal((await quick.instance.chatTurns.actions.runChatSelection({ kind: 'run_map_action', action: 'research_standard', nodeIds: ['n1', 'n2'], direction: 'costs', quick: true })).status, 'done');
  const check = ({ request, plan }) => {
    assert.equal(request.settled.researchDepth, 'fast');
    assert.equal(request.settled.switches.briefCharts, true);
    assert.equal(request.rewrite, false, 'the user\'s own text stays');
    assert.equal(request.requirements, 'costs');
    assert.deepEqual(plan.outline, [{ id: 'n1' }], 'no research plan is made');
  };
  check(quick.starts[0]);
  const { batch } = quick.chat.messages[0];
  assert.equal('settled' in batch.request, false, 'the record keeps the level only');
  await quick.starts[0].outcome({ kind: 'settled', succeeded: 1, failed: 1, stopped: 0, topics: [done(1), { ...done(2), status: 'failed' }] });
  await begun(quick.instance.chatTurns.research.rerunChatBatch({ batch }));
  check(quick.starts[1]);
  const full = await chatRig();
  await full.run();
  assert.equal('settled' in full.starts[0].request, false);
  assert.equal('outline' in full.starts[0].plan, false);
});
test('chat research: a rerun keeps the batch model, its level and the required images even after the menu changed', async () => {
  const { instance, starts } = await rig();
  instance.plugin.settings.cliModel = 'claude:sonnet';
  const message = { batch: batchOf(4, 2, { request: { ...REQUEST, imageSearch: true, batchModel: 'claude:opus', batchReasoning: 'high' } }) };
  await begun(instance.chatTurns.research.rerunChatBatch(message));
  assert.equal(starts[0].request.batchModel, 'claude:opus');
  assert.equal(starts[0].request.batchReasoning, 'high');
  assert.equal(starts[0].request.imagesRequired, true);
});
test('chat research: the batch model is read back from the record; a bad value is dropped', () => {
  const read = batchModel => restore([startLine(1), endLine(1), ev(1, 'research_batch', { topics: [{ id: 'a', title: 'A' }], request: { ...REQUEST, batchModel } })]).turns[0].batch.request;
  assert.equal(read('claude:opus').batchModel, 'claude:opus');
  for (const bad of [5, '', 'x'.repeat(201)]) assert.equal('batchModel' in read(bad), false, String(bad));
  const level = batchReasoning => restore([startLine(1), endLine(1), ev(1, 'research_batch', { topics: [{ id: 'a', title: 'A' }], request: { ...REQUEST, batchReasoning } })]).turns[0].batch.request;
  assert.equal(level('high').batchReasoning, 'high');
  for (const bad of [undefined, 5, '', 'max', ['high']]) assert.equal('batchReasoning' in level(bad), false, String(bad));
});

// ---- the finding is told under the reply (2026-12-22: "what I asked and what you report have nothing to do with each other") ----
async function answered(options = {}) {
  const built = await rig();
  const { instance, starts, nodes } = built;
  const notes = options.notes ?? {};
  const parents = options.parents ?? {};
  for (const node of nodes) node.parentId = parents[node.id] ?? null;
  instance.plugin.repo = {
    readNote: async path => {
      const id = path.slice('Maps/'.length, -'.md'.length);
      return { title: `Topic ${id.slice(1)}`, summary: `Finding of ${id}.`, preview: '', status: 'completed', detail: '', ...notes[id] };
    }
  };
  if (options.web === false) instance.plugin.settings.webResearch = false;
  const message = { batch: batchOf(options.size ?? 1, 0), lines: [] };
  await begun(instance.chatTurns.research.rerunChatBatch(message));
  return { ...built, message, start: starts[0] };
}
const settle = async (start, topics, web = { searches: 0 }) => {
  await start.outcome({ kind: 'settled', succeeded: 0, failed: 0, stopped: 0, topics, web });
  await new Promise(resolve => setTimeout(resolve, 5));
};
const done = (n, extra = {}) => ({ id: `n${n}`, title: `Topic ${n}`, status: 'succeeded', ...extra });

test('answer: a finished research tells the finding as the saved note has it, and the row is laid out again', async () => {
  const web = { researchMode: 'research', researchRetrievedAt: '2026-12-29T00:00:00.000Z', researchSources: ['https://a.example'], sources: ['https://a.example'] };
  const { message, start, chat } = await answered({ notes: { n1: web } });
  const before = chat.refreshed;
  await settle(start, [done(1)]);
  const filled = await answered(); await settle(filled.start, [done(1)]);
  assert.equal('unproved' in filled.message.batch.answers[0], false, 'nothing from the web stands in it: nothing to compare');
  assert.deepEqual(plain(message.batch.answers), [{ id: 'n1', title: 'Topic 1', text: 'Finding of n1.', unproved: 'full' }], 'what a full research wrote has 「核對來源」 beside it');
  assert.equal(chat.refreshed, before + 2, 'once for the end, once for the finding');
});
test('answer: a card written from others of the batch speaks for them; a failed card and an empty note tell nothing', async () => {
  const whole = await answered({ size: 3, parents: { n2: 'n1', n3: 'n2' } });
  await settle(whole.start, [done(1), done(2), done(3)]);
  assert.deepEqual(plain(whole.message.batch.answers).map(answer => answer.id), ['n1']);
  const part = await answered({ size: 3, notes: { n3: { summary: '' } } });
  await settle(part.start, [{ ...done(1), status: 'failed' }, done(2), done(3)]);
  assert.deepEqual(plain(part.message.batch.answers).map(answer => answer.id), ['n2']);
});
test('answer: the user\'s own summary is never told as the finding; the preview is', async () => {
  const { message, start } = await answered({ notes: { n1: { summary: 'Mine', summaryTextHash: 'manual', preview: 'What was found.' } } });
  await settle(start, [done(1)]);
  assert.equal(message.batch.answers[0].text, 'What was found.');
});
test('answer: asked to check the cards, the chat tells what the check came to, not the conclusion the card keeps', async () => {
  const { message, start } = await answered({ size: 3, notes: { n1: { summary: 'Kept conclusion.' }, n2: { summary: '' } } });
  await settle(start, [done(1, { answer: 'Two cards need correcting.' }), done(2, { answer: 'Nothing is wrong.' }), done(3)]);
  assert.deepEqual(plain(message.batch.answers).map(answer => answer.text), ['Two cards need correcting.', 'Nothing is wrong.', 'Finding of n3.']);
});
test('answer: the sentences without a source stand under their finding; the user has them looked up again or skips them, once', async () => {
  const clean = { fixed: 1, unverified: 0, unreadable: 0, unchanged: 0, noSources: false };
  const { instance, message, start, starts } = await answered({ size: 2, notes: { n2: { summary: 'About 700 by taxi.' } } });
  await settle(start, [done(1, { proof: clean }), done(2, { proof: { ...clean, unverified: 1, open: ['A taxi costs 700.', 'Prices of the two shops cannot be compared.'] } })]);
  assert.deepEqual(plain(message.batch.answers).map(answer => answer.open), [undefined, ['A taxi costs 700.']]);
  instance.chat.refreshBatch = () => {};
  // Pressing it starts the research of that card at once: no message to the chat's AI, so nothing to confirm.
  await begun(instance.chatTurns.research.lookUpAgain(message, 'n1'));
  assert.equal(starts.length, 1, 'nothing open there');
  await begun(instance.chatTurns.research.lookUpAgain(message, 'n2'));
  assert.equal(starts.length, 2);
  for (const part of ['Topic 2', 'A taxi costs 700.']) assert.ok(starts[1].request.requirements.includes(part), part);
  assert.equal(message.batch.answers[1].looking, true);
  assert.deepEqual(plain(starts[1].request.superseded), ['A taxi costs 700.'], 'a rewrite may drop just these sentences');
  assert.equal('superseded' in message.batch.request, false, 'only for this one run');
  assert.equal('noOwnRequest' in starts[1].request, false, 'the first request had words of the user, which still stand');
  await begun(instance.chatTurns.research.lookUpAgain(message, 'n2'));
  assert.equal(starts.length, 2, 'a second press does nothing');
  // A run that fails gives the choice back.
  await settle(starts[1], [{ ...done(2), status: 'failed' }]);
  assert.deepEqual(plain(message.batch.answers[1].open), ['A taxi costs 700.']);
  assert.equal('looking' in message.batch.answers[1], false);
  assert.ok(message.batch.succeeded.includes('n2'), 'the first finding still stands');
  assert.deepEqual(plain(message.batch.answers[1].outcome), { kind: 'failed' }, 'and the chat says so');
  // The next look-up still finds no source: it says so and does not send the user round again.
  await begun(instance.chatTurns.research.lookUpAgain(message, 'n2'));
  await settle(starts[2], [done(2, { proof: { ...clean, unverified: 1, open: ['A taxi costs 700.'] } })]);
  assert.equal(message.batch.answers[1].again, true);
  assert.equal('looking' in message.batch.answers[1], false);
  instance.chatTurns.research.skipOpen(message, 'n2');
  assert.equal(message.batch.answers[1].open, undefined);
  assert.equal(starts.length, 3, 'skip starts nothing');
});
test('answer: a look-up again that leaves nothing open says in one line what came of it', async () => {
  const { lookOutcome } = batchCore;
  assert.deepEqual(plain(lookOutcome('1.2 (taxi 1.5)', '1.2 (taxi 1.6)')), { kind: 'changed', was: '1.5', now: '1.6' });
  assert.deepEqual(plain(lookOutcome('單人約 1.2 萬元（計程車約 1.5 萬）', '單人約 1.2 萬元（計程車約 1.6 萬）')), { kind: 'changed', was: '1.5 萬', now: '1.6 萬' });
  assert.deepEqual(plain(lookOutcome('From 3 to 5', 'From 4 to 6')), { kind: 'changed' });
  assert.deepEqual(plain(lookOutcome('Same 1. ', 'Same 1.')), { kind: 'same' });
  // Another thing, or the same amount written another way, did not "become" the other.
  assert.deepEqual(plain(lookOutcome('每趟約 3.4 小時', '每月約 1.2 萬元')), { kind: 'changed' });
  assert.deepEqual(plain(lookOutcome('每月約 1.2 萬元', '每個月約 12,000 元')), { kind: 'changed' });
  assert.deepEqual(plain(lookOutcome('每月約 1.2 萬元', '每月約 13,000 元')), { kind: 'changed', was: '1.2 萬', now: '13,000' });
  for (const [was, now] of [['重 2 公斤', '重 2,000 公克'], ['要 2 週', '要 14 日'], ['Costs 700 dollars', 'Takes 30 minutes'], ['About 1.5k', 'About 1,500'], ['每月 1.5 萬元', '每年 18 萬元']])
    assert.deepEqual(plain(lookOutcome(was, now)), { kind: 'changed' }, was);
  const notes = { n1: { summary: 'About 1.5 by taxi.' } };
  const { instance, message, start, starts } = await answered({ notes });
  await settle(start, [done(1, { proof: { fixed: 0, unverified: 1, unreadable: 0, unchanged: 0, noSources: false, open: ['A taxi costs 1.5.'] } })]);
  instance.chat.refreshBatch = () => {};
  await begun(instance.chatTurns.research.lookUpAgain(message, 'n1'));
  notes.n1.summary = 'About 1.6 by taxi.';
  await settle(starts[1], [done(1, { proof: PROOF })]);
  assert.deepEqual(plain(message.batch.answers), [{ id: 'n1', title: 'Topic 1', text: 'About 1.6 by taxi.', outcome: { kind: 'changed', was: '1.5', now: '1.6' } }]);
  // The sentence left the note, yet the summary still gives its number (the log of the note does not count): it is still without a source.
  notes.n1 = { summary: 'About 1.6 by taxi.', detail: '### Costs\nNothing on taxis.\n\n### Update log\n- It was 1.6 by taxi.' };
  message.batch.answers[0].open = ['A taxi costs 1.6.'];
  await begun(instance.chatTurns.research.lookUpAgain(message, 'n1'));
  await settle(starts[2], [done(1, { proof: PROOF })]);
  assert.deepEqual(plain(message.batch.answers[0].open), ['A taxi costs 1.6.']);
  assert.equal(message.batch.answers[0].again, true);
  message.batch.answers = [{ id: 'n1', title: 'Topic 1', text: 'About 1.6 by taxi.', outcome: { kind: 'changed', was: '1.5', now: '1.6' } }];
  const shown = makePanel();
  shown.panel.refreshBatch(shown.panel.attachBatch({ ...batchOf(1, 1), answers: message.batch.answers }));
  assert.ok(dom.texts(shown.panel.logEl).join('|').includes(t('ui.map_chat_look_changed_0_1', '1.5', '1.6')));
});
const PROOF = { fixed: 0, unverified: 1, unreadable: 1, unchanged: 0, noSources: false };
test('answer: the finding itself is not called a guess when the note gives its numbers in sentences that have a source', async () => {
  const open = ['About 700 by taxi.'];
  const told = async (detail, summary = open[0]) => {
    const { message, start } = await answered({ notes: { n1: { summary, detail } } });
    await settle(start, [done(1, { proof: { ...PROOF, open } })]);
    return plain(message.batch.answers[0].open ?? []);
  };
  assert.deepEqual(await told('### Costs\nThe city lists 700 for a taxi [src](https://a.test).'), []);
  assert.deepEqual(await told('### Costs\nAbout 700 by taxi.'), open, 'only the doubted sentence says it');
  assert.deepEqual(await told('### Costs\nNothing.\n\n### Update log\n- It was 700.'), open, 'the log is no source');
  // One doubted number does not make the whole answer a guess when a sentence of its own already names it.
  open.splice(0, 9, 'A taxi costs 1.5.', '1.2 by bus (1.5 by taxi).');
  assert.deepEqual(await told('A bus is 1.2 [src](https://a.test). A taxi costs 1.5.', open[1]), [open[0]]);
});
test('answer: a number whose sentence was taken out of the note, but that the finding still gives, is named', async () => {
  const { message, start } = await answered({ notes: { n1: { summary: '1.2 by bus, 1.5 by taxi.', detail: '### Costs\nA bus is 1.2.' } } });
  await settle(start, [done(1, { proof: { ...PROOF, gone: ['A taxi costs 1.5.', 'A bike costs 9.'] } })]);
  assert.deepEqual(plain(message.batch.answers[0].open), ['A taxi costs 1.5.']);
});
test('answer: a look-up again whose sources were not checked keeps the sentences and says so; it never rewrites the whole note', async () => {
  const open = ['A taxi costs 700.'];
  for (const proof of [undefined, { ...PROOF, skipped: { phase: 'proof', reason: 'timeout' } }, { ...PROOF, noSources: true }]) {
    const notes = { n1: { summary: 'About 700 by taxi.', detail: 'A taxi costs 700.' } };
    const { instance, message, start, starts } = await answered({ notes });
    await settle(start, [done(1, { proof: { ...PROOF, open } })]);
    instance.chat.refreshBatch = () => {};
    message.batch.request.rewrite = true;
    await begun(instance.chatTurns.research.lookUpAgain(message, 'n1'));
    assert.equal(starts[1].request.rewrite, undefined, 'what the user wrote since stays');
    await settle(starts[1], [done(1, { proof })]);
    const [answer] = plain(message.batch.answers);
    assert.deepEqual([answer.open, answer.again, answer.outcome, answer.looking], [open, undefined, { kind: 'unchecked' }, undefined]);
  }
});
test('answer: another answer that nobody checked says what changed and can be looked up again', async () => {
  const notes = { n1: { summary: '計程車每月約 1.5 萬。', detail: '計程車每月約 1.5 萬。' } };
  const { instance, message, start, starts } = await answered({ notes });
  await settle(start, [done(1, { proof: { ...PROOF, open: ['計程車每月約 1.5 萬。'] } })]);
  instance.chat.refreshBatch = () => {};
  await begun(instance.chatTurns.research.lookUpAgain(message, 'n1'));
  notes.n1 = { summary: '計程車每月約 1.6 萬。', detail: '計程車每月約 1.6 萬。' };
  await settle(starts[1], [done(1, { proof: { ...PROOF, skipped: { phase: 'proof', reason: 'timeout' } } })]);
  const [answer] = plain(message.batch.answers);
  assert.deepEqual([answer.open, answer.again, answer.outcome], [['計程車每月約 1.6 萬。'], undefined, { kind: 'unchecked', was: '1.5 萬', now: '1.6 萬' }]);
  const shown = makePanel();
  shown.panel.refreshBatch(shown.panel.attachBatch({ ...batchOf(1, 1), answers: message.batch.answers }));
  assert.ok(dom.texts(shown.panel.logEl).join('|').includes(t('ui.map_chat_look_unchecked_0_1', '1.5 萬', '1.6 萬')));
});
/** The check of a card as the chat sees it (note-check-view.ts), and what was started. */
const checking = instance => {
  const seen = { started: [], check: undefined, rest: false, rests: [] };
  instance.noteCheckState = { start: (id, rest) => { seen.started.push(id); seen.rests.push(rest); return true; }, hasRest: () => seen.rest, ofAnswer: () => seen.check, render() {}, moved() {} };
  return seen;
};
test('answer: a quick research says its sources were not checked, and one press only checks them: no research starts', async () => {
  const notes = { n1: { summary: 'About 700 by taxi.', detail: 'A taxi costs 700.' } };
  const { instance, message, start, starts } = await answered({ notes });
  message.batch.request = { ...message.batch.request, researchDepth: 'fast' };
  await settle(start, [done(1)]);
  assert.equal(message.batch.answers[0].unproved, 'quick');
  const seen = checking(instance);
  const actions = instance.chatTurns.research.batchActions();
  const shown = makePanel();
  Object.assign(shown.panel.host, actions);
  shown.panel.handOffFocus = press => press();
  const row = () => dom.texts(shown.panel.logEl).join('|');
  const reply = shown.panel.attachBatch({ ...batchOf(1, 1), answers: message.batch.answers });
  shown.panel.refreshBatch(reply);
  assert.ok(row().includes(t('ui.map_chat_unproved_quick')) && row().includes(t('ui.map_chat_unproved_check')), row());
  dom.find(shown.panel.logEl, el => el.tag === 'button' && el.text === t('ui.map_chat_unproved_check')).fire('click', {});
  assert.deepEqual([seen.started, starts.length], [['n1'], 1], 'the card is checked, nothing is researched again');
  seen.rest = true;
  actions.checkSources(message, 'n1');
  assert.deepEqual(seen.rests, [false, true], 'a check that stopped halfway goes on where it was');
  seen.started.length = 1;
  // What it comes to stands in the place of the warning.
  seen.check = { text: t('ui.note_check_running'), running: true, whole: false, otherText: false };
  shown.panel.refreshBatch(reply);
  assert.ok(row().includes(t('ui.note_check_running')) && !row().includes(t('ui.map_chat_unproved_check')) && !row().includes(t('ui.map_chat_unproved_quick')), row());
  let opened = 0;
  seen.check = { text: t('ui.note_check_done_0', 2), running: false, whole: true, otherText: true, open: () => opened++ };
  shown.panel.refreshBatch(reply);
  assert.ok(row().includes(t('ui.note_check_done_0', 2)) && row().includes(t('ui.note_check_other_text')) && !row().includes(t('ui.map_chat_unproved_check')), row());
  dom.find(shown.panel.logEl, el => el.tag === 'button' && el.text === t('ui.note_check_see')).fire('click', {});
  assert.equal(opened, 1);
  seen.check = { text: 'x', running: false, whole: false, otherText: false };
  shown.panel.refreshBatch(reply);
  assert.ok(row().includes(t('ui.map_chat_unproved_check')), 'not finished: it can be pressed again');
});
test('answer: a quick research the user had proofread is told as a full one: checked, or that no source could be opened', async () => {
  const run = async proof => {
    const { message, start } = await answered({ notes: { n1: { summary: 'About 700 by taxi.', detail: 'A taxi costs 700.' } } });
    message.batch.request = { ...message.batch.request, researchDepth: 'fast' };
    await settle(start, [done(1, { proof: { ...PROOF, unverified: 0, ...proof } })]);
    return message.batch.answers[0].unproved;
  };
  assert.deepEqual([await run({}), await run({ noSources: true })], [undefined, 'unchecked']);
});
test('answer: with web research off the chat says nothing was looked up, and where to turn it on', async () => {
  const { instance, message, start, starts } = await answered({ web: false });
  // Turned on while the cards were researched: nothing was looked up all the same.
  instance.plugin.settings.webResearch = true;
  await settle(start, [done(1)]);
  instance.plugin.settings.webResearch = false;
  assert.equal(message.batch.answers[0].unproved, 'offline');
  const shown = makePanel();
  shown.panel.refreshBatch(shown.panel.attachBatch({ ...batchOf(1, 1), answers: message.batch.answers }));
  const text = dom.texts(shown.panel.logEl).join('|');
  assert.ok(text.includes(t('ui.map_chat_unproved_offline')) && text.includes(t('ui.map_chat_unproved_check')), text);
  instance.chat.refreshBatch = () => {};
  const seen = checking(instance);
  const { checkSources } = instance.chatTurns.research.batchActions();
  // The card is gone: nothing is left to check, and the button goes away.
  instance.map.nodes = instance.map.nodes.filter(node => node.id !== 'n1');
  checkSources(message, 'n1');
  assert.deepEqual([starts.length, seen.started, 'unproved' in message.batch.answers[0]], [1, [], false]);
});
test('answer: a card researched again outside the chat is told under the old answer, with the state of the new research', async () => {
  const notes = { n1: { summary: 'About 700 by taxi.', detail: 'A taxi costs 700.' }, n2: {} };
  const { instance, chat, message, start } = await answered({ notes, size: 2 });
  await settle(start, [done(1, { proof: { ...PROOF, open: ['A taxi costs 700.'] } }), done(2)]);
  assert.equal(message.batch.answers[0].open.length, 1);
  // The panel hands out copies of its messages; the batch in them is its own.
  chat.transcript = () => [{ role: 'user', text: 'q' }, { ...message }];
  const elsewhere = async (topics, quick = false, offline = false) => {
    instance.chatTurns.research.cardsResearched(topics, quick, offline);
    await new Promise(resolve => setTimeout(resolve, 5));
    return plain(message.batch.answers[0]);
  };
  assert.equal((await elsewhere([done(1, { status: 'failed' })])).open.length, 1, 'a run that failed changes nothing');
  notes.n1 = { summary: 'About 900 by taxi.', detail: 'A taxi costs 900.' };
  assert.deepEqual(await elsewhere([done(1, { proof: { ...PROOF, unverified: 0 } })]), { id: 'n1', title: 'Topic 1', text: 'About 700 by taxi.', now: 'About 900 by taxi.' });
  assert.equal(message.batch.answers.length, 2, 'the other answers stay');
  const shown = makePanel();
  shown.panel.refreshBatch(shown.panel.attachBatch({ ...batchOf(2, 2), answers: message.batch.answers }));
  assert.ok(dom.texts(shown.panel.logEl).join('|').includes(t('ui.map_chat_answer_now_0', 'About 900 by taxi.')));
  const live = shown.panel.transcript().at(-1);
  live.batch.answers[0].now = 'About 950 by taxi.';
  shown.panel.refreshBatch(live);
  assert.ok(dom.texts(shown.panel.logEl).join('|').includes('About 950 by taxi.'), 'a copy of the message repaints its row');
  assert.equal((await elsewhere([done(1)], true)).unproved, 'quick');
  notes.n1 = { summary: 'About 700 by taxi.', detail: 'A taxi costs 700.' };
  assert.deepEqual(await elsewhere([done(1, { proof: { ...PROOF, unverified: 0 } })]), { id: 'n1', title: 'Topic 1', text: 'About 700 by taxi.' });
  message.batch.running = true;
  notes.n1.summary = 'Something else.';
  assert.equal('now' in (await elsewhere([done(1)])), false, "the chat's own run tells its own");
});
test('answer: two answers about one card: the look-up again tells its own result under its own answer', async () => {
  const notes = { n1: { summary: 'About 700 by taxi.', detail: 'A taxi costs 700.' } };
  const { instance, chat, message, start, starts } = await answered({ notes });
  await settle(start, [done(1)]);
  const older = message;
  const newer = { lines: [], batch: { ...batchOf(1, 0), request: { ...message.batch.request, researchDepth: 'fast', model: 'worn-out', batchModel: 'worn-out' } } };
  await begun(instance.chatTurns.research.rerunChatBatch(newer));
  await settle(starts[1], [done(1, { proof: { ...PROOF, open: ['A taxi costs 700.'] } })]);
  assert.deepEqual(plain(newer.batch.answers[0].open), ['A taxi costs 700.']);
  chat.transcript = () => [{ ...older }, { ...newer }];
  await begun(instance.chatTurns.research.lookUpAgain(newer, 'n1'));
  assert.equal(starts[2].request.model, undefined);
  assert.notEqual(starts[2].request.batchModel, 'worn-out', 'the model chosen now, not the one that failed');
  const topics = [done(1, { proof: { ...PROOF, unverified: 0, skipped: { phase: 'proof', reason: 'timeout' } } })];
  // As the batch does: the earlier answers first, then the outcome.
  instance.chatTurns.research.cardsResearched(topics, false, false);
  await settle(starts[2], topics);
  assert.deepEqual(plain(newer.batch.answers[0]), { id: 'n1', title: 'Topic 1', text: 'About 700 by taxi.', open: ['A taxi costs 700.'], outcome: { kind: 'unchecked' } });
  // The error arrives as the sentence the run already made of it.
  const { plainFailure } = load('ai/plain-error.ts');
  let run = 3;
  for (const [raw, reason] of [['You have hit your usage limit', 'quota'], ["You've hit your limit · resets 3pm", 'quota'], ["You've hit your session limit", 'quota'], ['Not logged in. Please run /login', 'auth'], ['fetch failed', 'network']]) {
    await begun(instance.chatTurns.research.lookUpAgain(newer, 'n1'));
    await settle(starts[run++], [done(1, { status: 'failed', error: plainFailure('這張卡的 AI 步驟沒有完成', raw) })]);
    assert.equal(newer.batch.answers[0].outcome.reason, t(`error.plain_reason_${reason}`), raw);
  }
});
test('answer: a later research that checked nothing leaves the warning, keeps the open sentences, and takes no other answer away', async () => {
  const notes = { n1: { summary: 'About 700 by taxi.', detail: 'A taxi costs 700.' }, n2: {} };
  const { instance, chat, message, start } = await answered({ notes, size: 2 });
  message.batch.request = { ...message.batch.request, researchDepth: 'normal' };
  await settle(start, [done(1, { proof: { ...PROOF, open: ['A taxi costs 700.'] } }), done(2, { proof: { ...PROOF, skipped: { phase: 'proof', reason: 'timeout' } } })]);
  assert.equal(message.batch.answers[1].unproved, 'unchecked', 'a first research whose check did not happen says so too');
  const fixed = await answered({ notes });
  fixed.message.batch.request = message.batch.request;
  await settle(fixed.start, [done(1, { proof: { ...PROOF, skipped: { phase: 'fix', reason: 'refused' } } })]);
  assert.equal('unproved' in fixed.message.batch.answers[0], false, 'proofread, only the correction was not written');
  const whole = await answered({ notes, size: 2, parents: { n2: 'n1' } });
  whole.message.batch.request = message.batch.request;
  await settle(whole.start, [done(1), done(2, { proof: { ...PROOF, skipped: { phase: 'proof', reason: 'timeout' } } })]);
  assert.equal(whole.message.batch.answers[0].unproved, 'unchecked', 'a card written from unchecked ones');
  chat.transcript = () => [{ ...message }];
  instance.map.nodes = instance.map.nodes.filter(node => node.id !== 'n2');
  instance.chatTurns.research.cardsResearched([done(1, { proof: { ...PROOF, skipped: { phase: 'proof', reason: 'timeout' } } })], false, false);
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(plain(message.batch.answers[0].open), ['A taxi costs 700.']);
  assert.equal(message.batch.answers.length, 2);
});
test('answer: the folded record tells the look-up again after the first run, as its own', async () => {
  const { instance, message, start, starts } = await answered({ notes: { n1: { summary: 'About 700 by taxi.' } } });
  message.lines = [{ status: 'done', text: 'Searched the web 1 time.' }];
  await settle(start, [done(1, { proof: { ...PROOF, open: ['A taxi costs 700.'] } })], { searches: 9 });
  assert.equal(message.lines.length, 1, 'a rerun of the cards left over tells nothing more');
  instance.chat.refreshBatch = () => {};
  await begun(instance.chatTurns.research.lookUpAgain(message, 'n1'));
  await settle(starts[1], [done(1)], { searches: 2 });
  assert.deepEqual(plain(message.lines.map(line => line.text)), ['Searched the web 1 time.', t('ui.map_chat_record_again_0', t('ui.multi_research_searches_0', 2))]);
});
test('answer: a note that cannot be read after a look-up again gives the choice back', async () => {
  const { instance, message, start, starts } = await answered({ notes: { n1: { summary: 'About 700 by taxi.' } } });
  await settle(start, [done(1, { proof: { ...PROOF, open: ['A taxi costs 700.'] } })]);
  instance.chat.refreshBatch = () => {};
  await begun(instance.chatTurns.research.lookUpAgain(message, 'n1'));
  instance.plugin.repo.readNote = async () => { throw new Error('gone'); };
  instance.plugin.logs = { appendLog() {} };
  await settle(starts[1], [done(1)]);
  assert.equal('looking' in message.batch.answers[0], false);
  assert.deepEqual(plain(message.batch.answers[0].open), ['A taxi costs 700.']);
});
test('answer: a look-up again that found a source says so, the answer unchanged', async () => {
  const notes = { n1: { summary: 'About 700 by taxi.', detail: 'A taxi costs 700.' } };
  const { instance, message, start, starts } = await answered({ notes });
  await settle(start, [done(1, { proof: { ...PROOF, open: ['A taxi costs 700.'] } })]);
  instance.chat.refreshBatch = () => {};
  await begun(instance.chatTurns.research.lookUpAgain(message, 'n1'));
  await settle(starts[1], [done(1, { proof: { ...PROOF, unverified: 0 } })]);
  assert.deepEqual(plain(message.batch.answers[0].outcome), { kind: 'backed' });
});
test('answer: nothing is told in another conversation', async () => {
  const { instance, message, start } = await answered();
  instance.plugin.repo.readNote = async () => { instance.chatTurns.state.chatConversation = 2; return { title: 'T', summary: 'Late.', status: 'completed' }; };
  await settle(start, [done(1)]);
  assert.equal(message.batch.answers, undefined);
});
test('answer: the panel shows one finding as plain text, names the cards when there are several, and counts the rest', () => {
  const answersBox = panel => dom.find(panel.logEl, el => dom.hasCls(el, 'vam-map-chat-answers'));
  const finding = (n, extra = {}) => ({ id: `n${n}`, title: `Topic ${n}`, text: `**Finding** ${n}`, ...extra });
  const one = makePanel();
  one.panel.refreshBatch(one.panel.attachBatch({ ...batchOf(1, 1), answers: [finding(1)] }));
  const single = dom.texts(answersBox(one.panel)).join('|');
  assert.ok(single.includes('**Finding** 1'), 'text of a note, never markup');
  assert.ok(!single.includes('Topic 1'));
  const many = makePanel();
  many.panel.refreshBatch(many.panel.attachBatch({ ...batchOf(5, 5), answers: [finding(1, { open: ['No source here.'] }), finding(2), finding(3), finding(4), finding(5)] }));
  const text = dom.texts(answersBox(many.panel)).join('|');
  for (const part of ['Topic 1', 'Topic 3', 'No source here.', t('ui.map_chat_open_again'), t('ui.map_chat_open_skip'), t('ui.map_chat_answer_more_0', 2)]) assert.ok(text.includes(part), part);
  assert.ok(!text.includes('Topic 4'));
  const long = makePanel();
  long.panel.refreshBatch(long.panel.attachBatch({ ...batchOf(1, 1), answers: [finding(1, { open: ['S1.', 'S2.', 'S3.', 'S4.', 'S5.'] })] }));
  const listed = dom.texts(answersBox(long.panel)).join('|');
  assert.ok(listed.includes(t('ui.map_chat_open_more_0', 2)));
  const folded = dom.find(long.panel.logEl, el => el.tag === 'details' && dom.texts(el).join('|').includes('S4.'));
  assert.ok(folded && !dom.texts(folded).join('|').includes('S3.'), 'the rest opens in place');
  // While the sentences are looked up again there is nothing to press.
  const looking = makePanel();
  looking.panel.refreshBatch(looking.panel.attachBatch({ ...batchOf(1, 1), answers: [finding(1, { open: ['No source here.'], looking: true })] }));
  const now = dom.texts(answersBox(looking.panel)).join('|');
  assert.ok(now.includes(t('ui.map_chat_open_looking')));
  for (const gone of ['ui.map_chat_open_again', 'ui.map_chat_open_skip']) assert.ok(!now.includes(t(gone)), gone);
});
test('answer: a reopened conversation still has the finding; a broken line is ignored', () => {
  const batch = restore([
    startLine(1), endLine(1),
    ev(1, 'research_batch', { topics: ids(2), request: REQUEST }),
    ev(1, 'research_batch_topic', { id: 'n1', status: 'succeeded' }),
    ev(1, 'research_batch_end'),
    ev(1, 'research_batch_answer', { id: 'n1', text: 'x'.repeat(5000), open: ['a', 3, ' ', 'b'], unproved: 'quick', now: 'later' }),
    ev(1, 'research_batch_answer', { id: 'nope', text: 'y' }),
    ev(1, 'research_batch_answer', { id: 'n2', text: 7 })
  ]).turns[0].batch;
  assert.equal(batch.answers.length, 1);
  assert.equal(batch.answers[0].title, 'Topic 1');
  assert.equal(batch.answers[0].text.length, batchCore.CHAT_ANSWER_CHARS);
  assert.deepEqual(plain(batch.answers[0].open), ['a', 'b']);
  assert.equal(batch.answers[0].unproved, 'quick');
  assert.equal(batch.answers[0].now, 'later');
});

// ---- the line of a running batch says what its cards say ----
const running = (count, extra = {}) => batchOf(count, 0, { ended: false, running: true, ...extra });
function liveBatch(batch, open = false) {
  const made = makePanel(); const stages = {}; let now = 100000;
  made.panel.host.cardStage = id => stages[id] ?? null; made.panel.host.now = () => now;
  if (open) made.answer.linesOpen = true;
  made.panel.refreshBatch(made.panel.attachBatch(batch));
  const all = cls => dom.findAll(made.panel.logEl, el => dom.hasCls(el, cls));
  const words = el => el.text || el.children.map(words).join('');
  return { ...made, stages, at: ms => { now = ms; }, moved: () => made.panel.researchMoved(),
    line: () => words(all('vam-progress-disclosure-label')[0]), clock: () => words(all('vam-progress-disclosure-meta')[0]), cards: () => all('vam-map-chat-task-step').map(words) };
}
test('a running batch of one card: the chat line says the same as the card and moves with it', () => {
  const h = liveBatch(running(1));
  const idle = t('ui.map_chat_task_batch_running');
  assert.equal(h.line(), idle); assert.equal(h.clock(), '', 'no seconds before the card has begun');
  h.stages.n1 = { text: 'read 3', pages: 3, startedAt: 40000 }; h.moved();
  assert.equal(h.line(), 'read 3'); assert.equal(h.clock(), t('ui.map_chat_stage_elapsed_0', '1:00'));
  h.stages.n1 = { text: 'writing', pages: 0, startedAt: 40000 }; h.at(110000); h.moved();
  assert.equal(h.line(), 'writing'); assert.equal(h.clock(), t('ui.map_chat_stage_elapsed_0', '1:10'));
  delete h.stages.n1; h.moved(); assert.equal(h.line(), idle);
});
test('a running batch of several cards: the pages of all of them, none lost when a card goes on to write or fails; the open record says it card by card', () => {
  const batch = running(3); const h = liveBatch(batch, true); const idle = t('ui.map_chat_task_batch_running');
  const read = count => t('ui.research_step_with_stage_0_1', idle, t('ui.research_pages_read_0', count));
  h.stages.n1 = { text: 'searching', pages: 0, startedAt: 90000 }; h.moved();
  assert.equal(h.line(), idle, 'no page yet, no number');
  h.stages.n1 = { text: 'read 4', pages: 4, startedAt: 90000 }; h.stages.n2 = { text: 'read 2', pages: 2, startedAt: 95000 }; h.moved();
  assert.equal(h.line(), read(6));
  assert.deepEqual(h.cards(), ['「Topic 1」 read 4', '「Topic 2」 read 2', `「Topic 3」 ${t('ui.map_chat_task_batch_item_running')}`]);
  const slow = words => t('ui.research_step_with_stage_0_1', words, t('ui.research_slow_waiting'));
  h.stages.n1.slow = true; h.moved(); assert.equal(h.cards()[0], `「Topic 1」 ${slow('read 4')}`); assert.equal(h.line(), read(6), 'the other one goes on');
  h.stages.n2.slow = true; h.moved(); assert.equal(h.line(), slow(read(6)), 'nothing answers'); h.stages.n2.slow = false;
  h.stages.n1 = { text: 'writing', pages: 0, startedAt: 90000 }; h.moved();
  assert.equal(h.line(), read(6)); assert.equal(h.cards()[0], '「Topic 1」 writing');
  delete h.stages.n1; delete h.stages.n2; batch.succeeded = ['n1']; batch.failed = ['n2']; h.panel.refreshBatch(h.answer);
  assert.ok(h.line().startsWith(read(6)), 'a finished and a failed card did read their pages');
  assert.ok(h.line().includes(t('ui.map_chat_count_failed_0', 1)));
  assert.equal(h.cards()[0], `「Topic 1」 ${t('ui.map_chat_task_batch_item_done')}`);
  h.stages.n1 = { text: 'checking', pages: 0, startedAt: 90000 }; h.moved();
  assert.equal(h.cards()[0], '「Topic 1」 checking', 'its note is written and compared with the sources now, as the card says');
  delete h.stages.n1; h.moved(); assert.equal(h.cards()[0], `「Topic 1」 ${t('ui.map_chat_task_batch_item_done')}`);
  batch.running = false; batch.ended = true; h.panel.refreshBatch(h.answer);
  assert.ok(!h.line().includes(t('ui.research_pages_read_0', 6)), 'a batch that has ended says no number');
  h.stages.n3 = { text: 'late', pages: 9, startedAt: 0 }; const over = h.line(); h.moved(); assert.equal(h.line(), over);
  Object.assign(batch, { running: true, ended: false, failed: [] }); h.stages.n3 = { text: 'read 1', pages: 1, startedAt: 99000 }; h.panel.refreshBatch(h.answer);
  assert.equal(h.line(), read(1), 'run again, it counts anew');
});
