// Map chat with a selected canvas image, P3 (A5 and the Critical Path): the view's write path for add_anchor and link_anchor,
// the picture selection of the chat, and how a send reads, fits and carries the picture. A fake runner returns fixed replies;
// the contract (parser, plan rules) is tested in steps-map-chat-image.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { load, fixture, DEFAULT_SETTINGS, normalizeReasoningLevel, obsidian, core, plain, withExpansionCoordinator, deferred, until } = require('./support.cjs');
const dom = require('./support-dom.cjs');

const MAP = 'Agent Workspace/Topics/map-a/Map.md';
const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
const DATA_URL = /data:image\//;
const anchorOf = (id, x = 0.5, y = 0.5, note) => ({ id, at: { kind: 'image-2d', x, y }, ...(note ? { note } : {}) });
const ANNOTATED = (over = {}) => ({ id: 'img1', kind: 'annotated-image', path: 'attachments/a.png', x: 100, y: 50, w: 200, h: 100, note: 'Cow cuts', anchors: [], ...over });
const PLAIN = (over = {}) => ({ id: 'img2', kind: 'image', path: 'attachments/b.png', x: 0, y: 300, w: 200, h: 100, ...over });

/** A fake chat panel: the calls the send makes, recorded, with the busy state a real turn has. */
function fakeChat(control) {
  const chat = {
    draft: '', isBusy: false, marks: [], calls: [], turnsList: [], plans: [], lines: [], transcriptList: [], transcript: () => chat.transcriptList,
    attachments: () => [], currentNote: () => null, turns: () => [], pendingPlan: () => chat.plans.find(p => p.state === 'pending') ?? null,
    begin(message, origin, again, stage) { chat.isBusy = true; const turn = { message, origin, assistant: {} }; chat.turnsList.push(turn); chat.transcriptList.push({ role: 'user', text: message, origin }); chat.calls.push(['begin', message, stage]); return turn; },
    hasTurn: turn => chat.turnsList.includes(turn),
    retract(turn, draft) { if (!chat.turnsList.includes(turn)) return false; chat.turnsList.splice(chat.turnsList.indexOf(turn), 1); chat.isBusy = false; chat.calls.push(['retract', draft]); if (draft !== undefined) chat.draft = draft; return true; },
    setStage: stage => chat.calls.push(['stage', stage]), clearSlow() {}, showSlow() {}, refreshSpeaker() {}, addOpening() {}, restartWaiting() {}, streamReply() {},
    finish(reply, lines) { chat.isBusy = false; chat.lines.push(lines); chat.transcriptList.push({ role: 'assistant', text: reply, lines }); chat.calls.push(['finish', reply]); },
    fail(text) { chat.isBusy = false; chat.calls.push(['fail', text]); },
    markStopped() { chat.isBusy = false; chat.calls.push(['stopped']); },
    showPlan(card) { chat.plans.push(card); chat.calls.push(['plan']); },
    settlePlan(card, state, lines) { card.state = state; chat.calls.push(['settle', state]); if (lines) chat.lines.push(lines); },
    markTurn(extra) { chat.marks.push(extra); }, refreshReplyUndo() {}, setReplyBasis() {},
    completedTurns: () => [], conversationId: undefined,
    takeQueued: () => [], takeSteerTexts: () => [], addSteer: () => ({}), setSteerState() {}, restoreDraft(texts) { chat.calls.push(['restore', texts]); },
    setApplying() {}, focusInput() {}, reset() {},
    // The continuation hooks of the panel (P3): this fake only has to take the calls.
    hasQueuedSteers: () => false, setChainWaiting() {}, endChain() {}, settleBookOffer() {}, beginAutoRound(_round, _max, _remaining, origin) { return chat.begin('auto', origin, false, 'preparing'); }
  };
  return chat;
}

async function harness({ items, caps = { imageInput: { maxEdgePx: 1568, maxBytes: 5 * 1024 * 1024 } }, uuids = [] } = {}) {
  const { repo, app, contents, files } = fixture('en');
  const settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'claude:sonnet', mapChatRecords: false };
  repo.settings = settings;
  const doc = { id: 'map-a', title: 'Cuts', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(doc));
  const ids = {};
  const add = async (key, title, parent) => {
    const n = await repo.createNote(title, 'gpt-6-luna', doc, MAP, parent ? 'inherited' : 'workspace');
    Object.assign(n, { parentId: parent ? ids[parent] : null, x: parent ? 400 : 80, y: 80 + doc.nodes.length * 200 });
    doc.nodes.push(n); ids[key] = n.id;
  };
  await add('root', 'Beef'); await add('a', 'Ribeye', 'root'); await add('b', 'Filet', 'root');
  doc.canvasItems = items ?? [ANNOTATED({ anchors: [anchorOf('old1', 0.1, 0.1, 'Chuck')] }), PLAIN()];
  await repo.saveMap(MAP, doc);
  await repo.rebuildDerivedData();
  const control = { reads: 0, readGate: null, missing: new Set(), requests: [], confirms: 0, calls: [], reply: async () => ({ reply: 'ok', actions: [], rejected: [] }), caps, capModels: [], queue: [...uuids] };
  for (const path of ['attachments', 'attachments/a.png', 'attachments/b.png']) {
    if (path.endsWith('.png')) await app.vault.createBinary(path, PNG.buffer);
    else await app.vault.createFolder(path);
  }
  app.vault.readBinary = async file => { control.reads++; if (control.readGate) await control.readGate; if (control.readFails) throw new Error('disk gone'); return PNG.buffer; };
  const notices = [];
  const fakeCrypto = { ...crypto, randomUUID: () => control.queue.length ? control.queue.shift() : crypto.randomUUID() };
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Notice: dom.makeNotice(notices) }, 'node:crypto': fakeCrypto }, {
    createSvg: dom.createSvg, requestAnimationFrame: run => { run(); return 1; }, cancelAnimationFrame() {},
    // A picture that always loads, 4 x 4, so fitImageForInput leaves a small data URL alone.
    createEl: tag => tag === 'img' ? { set src(v) { this._src = v; Promise.resolve().then(() => control.imageBroken ? this.onerror?.() : this.onload?.()); }, naturalWidth: 4, naturalHeight: 4 } : { getContext: () => null }
  });
  let queue = Promise.resolve();
  const plugin = withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, syncOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    activeTasks: new Map(), quickExpandPending: new Set(), abortChartJobs() {}, addChartsAfterWrite() {}, views: () => [], modelLabel: id => id,
    currentModelChoice() { return { model: this.settings.cliModel, reasoning: normalizeReasoningLevel(this.settings.cliReasoning) }; },
    aiCalls: { capabilitiesFor: model => { control.capModels.push(model); return control.caps; } },
    // Like main.ts: a write made inside mutate() raises `writing`, and a vault modify event is passed to the view only when it is 0.
    writing: 0,
    mutate(work) { queue = queue.then(async () => { plugin.writing++; try { await work(); } finally { plugin.writing--; } }); return queue; },
    confirmAiUsage: async (model, run) => { control.confirms++; control.calls.push('confirm'); await run(); return true; },
    // A reply here is one the user asked for (decision 2026-11-28-vam-v3-3#33); a reply that says otherwise keeps its own flag.
    mapChat: { chat: async (request, signal, onReply, onProgress) => { control.calls.push('chat'); control.requests.push(request); return { changeRequested: true, ...(await control.reply(request, signal, onReply, onProgress)) }; } }
  });
  const view = new VisualAgentMapView({ app }, plugin);
  // The outside-edit path of the view (changed() reloads the map and clears the history), recorded instead of run.
  control.outsideEdits = [];
  view.mapSync.changed = file => control.outsideEdits.push(file.path);
  for (const name of ['modify', 'process']) {
    const original = app.vault[name]?.bind(app.vault);
    if (original) app.vault[name] = async (file, ...rest) => { const result = await original(file, ...rest); if (!plugin.writing) view.mapSync.changed(file); return result; };
  }
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = dom.element('div'); view.mapCanvas.stageEl = dom.element('div');
  view.render = () => {}; view.mapCamera.focusNode = () => {}; view.edgeLayer.drawEdges = () => {}; view.historyTravel.updateHistoryButtons = () => {}; view.mapCamera.fit = () => {}; view.chatWindow.relocateMapChat = () => {};
  const chat = fakeChat(control);
  view.chat = chat;
  await view.mapWrite.hydrate();
  const saved = async () => repo.readMap(MAP);
  /** Changes the canvas items on disk and in the view (an edit made outside the chat, before it applies). */
  const edit = async change => { const next = await repo.readMap(MAP); next.canvasItems = change(next.canvasItems); await repo.saveMap(MAP, next); view.map = await repo.readMap(MAP); };
  const image = async (id = 'img1') => (await saved()).canvasItems.find(i => i.id === id);
  const apply = async actions => (await view.chatTurns.replyLoop.applyMapChatActions({ actions, rejected: [] }, { mdHashes: {}, topicHashes: {} }));
  const select = id => { view.chatPicture.chatImageId = id; };
  const send = async text => { chat.draft = text; await view.chatTurns.control.sendMapChat(); };
  return { repo, app, contents, files, doc, ids, control, view, chat, plugin, notices, saved, edit, image, apply, select, send };
}

const statuses = lines => plain(lines.map(l => l.status));
const addAnchor = (ref, x, y, note = '', imageId = 'img1') => ({ kind: 'add_anchor', imageId, ref, x, y, note });
const link = (anchorId, nodeId, relationKind = 'related', extra = {}, imageId = 'img1') => ({ kind: 'link_anchor', imageId, anchorId, nodeId, relationKind, ...extra });

test('A5 write: add_anchor and link_anchor place anchors with view-made ids, create new:<ref> topics first, link from the anchor to the topic', async () => {
  const h = await harness();
  const lines = await h.apply([
    addAnchor('p1', 0.2, 0.3, 'Ribeye cap'),
    addAnchor('p2', 0.7, 0.8),
    { kind: 'add_child', parentId: h.ids.root, title: 'Marbling', ref: 'n1' },
    link('anchor:p1', 'new:n1'),
    link('anchor:p2', h.ids.a, 'supports', { description: 'same cut' }),
    link('old1', h.ids.b, 'verifies')
  ]);
  assert.deepEqual(statuses(lines), ['done', 'done', 'done', 'done', 'done', 'done'], JSON.stringify(lines));
  const img = await h.image();
  assert.equal(img.anchors.length, 3);
  const [, p1, p2] = img.anchors;
  assert.match(p1.id, /^anc-[0-9a-f]{8}$/); assert.match(p2.id, /^anc-[0-9a-f]{8}$/); assert.notEqual(p1.id, p2.id);
  assert.deepEqual(plain(p1), { id: p1.id, at: { kind: 'image-2d', x: 0.2, y: 0.3 }, note: 'Ribeye cap' });
  assert.equal(p2.note, undefined, 'an empty note is no note');
  const marbling = (await h.saved()).nodes.find(n => n.id !== h.ids.root && ![h.ids.a, h.ids.b].includes(n.id));
  assert.ok(marbling, 'the new topic was created');
  assert.deepEqual(plain(img.relations), [
    { kind: 'related', from: p1.id, to: marbling.id },
    { kind: 'supports', from: p2.id, to: h.ids.a, description: 'same cut' },
    { kind: 'verifies', from: 'old1', to: h.ids.b }
  ]);
});

test('A5 undo: the whole reply is one step labelled "AI chat reply"; undo removes anchors, relations and the new topic, redo brings all back; a reopened map still has them', async () => {
  const h = await harness();
  const before = plain(await h.saved());
  h.view.history.push({ undo: async () => {}, redo: async () => {}, label: 'earlier' });
  await h.apply([addAnchor('p1', 0.2, 0.3, 'A'), addAnchor('p2', 0.4, 0.4, 'B'), { kind: 'add_child', parentId: h.ids.root, title: 'Marbling', ref: 'n1' }, link('anchor:p1', 'new:n1'), link('anchor:p2', h.ids.a)]);
  const after = plain(await h.saved());
  assert.equal(h.view.history.undoEntry.label, 'AI chat reply');
  assert.equal(h.view.chatTurns.undo.isNewestUndoStep(h.view.chatTurns.undo.chatReplyEntry()), true, 'the reply step is the newest undo step');
  // Reopen: what is on disk parses back with the anchors and relations (parseMap and sanitize keep them).
  const reopened = await h.repo.readMap(MAP);
  assert.equal(reopened.canvasItems.find(i => i.id === 'img1').anchors.length, 3);
  assert.equal(reopened.canvasItems.find(i => i.id === 'img1').relations.length, 2);
  await h.view.historyTravel.travel(false);
  assert.deepEqual(plain(await h.saved()), before, 'one undo takes back anchors, relations and the topic');
  assert.equal(h.view.history.undoEntry.label, 'earlier', 'only the reply was undone');
  await h.view.historyTravel.travel(true);
  assert.deepEqual(plain(await h.saved()), after, 'redo brings every part back');
});

test('A5 skip: a picture that was deleted, turned back into an ordinary one, a full picture, an existing pair and a topic that was never created skip only their own item', async () => {
  // deleted
  let h = await harness();
  await h.edit(items => items.filter(i => i.id !== 'img1'));
  let lines = await h.apply([addAnchor('p1', 0.2, 0.2, 'A'), { kind: 'add_child', parentId: h.ids.root, title: 'Kept', ref: 'n1' }, link('anchor:p1', h.ids.a)]);
  assert.deepEqual(statuses(lines), ['skipped', 'done', 'skipped'], JSON.stringify(lines));
  assert.match(lines[0].text, /no longer on the canvas/); assert.match(lines[2].text, /no longer on the canvas/);
  assert.equal((await h.saved()).nodes.length, 4, 'the topic of the same reply was still made');
  // turned back into an ordinary image
  h = await harness();
  await h.edit(items => items.map(i => i.id === 'img1' ? { id: 'img1', kind: 'image', path: i.path, x: i.x, y: i.y, w: i.w, h: i.h } : i));
  lines = await h.apply([addAnchor('p1', 0.2, 0.2, 'A'), link('old1', h.ids.a)]);
  // Image question 1A (2026-12-20): any picture takes anchors; an ordinary one becomes one with anchors in the same write.
  assert.deepEqual(statuses(lines), ['done', 'skipped'], JSON.stringify(lines));
  assert.equal((await h.image()).kind, 'annotated-image');
  assert.equal((await h.image()).anchors.length, 1, 'only the new anchor: the old one went with the earlier change');
  // full
  h = await harness({ items: [ANNOTATED({ anchors: Array.from({ length: 200 }, (_, i) => anchorOf(`f${i}`, 0.5, 0.5)) })] });
  lines = await h.apply([addAnchor('p1', 0.2, 0.2, 'A'), link('f0', h.ids.a)]);
  assert.deepEqual(statuses(lines), ['skipped', 'done'], JSON.stringify(lines)); assert.match(lines[0].text, /most anchors/);
  assert.equal((await h.image()).anchors.length, 200);
  // a pair that already has a relation (either direction), then a topic of this reply that was never created
  h = await harness({ items: [ANNOTATED({ anchors: [anchorOf('old1', 0.1, 0.1, 'Chuck')] })] });
  await h.edit(items => items.map(i => ({ ...i, relations: [{ kind: 'related', from: h.ids.a, to: 'old1' }] })));
  lines = await h.apply([link('old1', h.ids.a, 'supports'), { kind: 'add_child', parentId: 'gone-parent', title: 'Lost', ref: 'n9' }, link('old1', 'new:n9'), link('old1', h.ids.b)]);
  assert.deepEqual(statuses(lines), ['skipped', 'skipped', 'skipped', 'done'], JSON.stringify(lines));
  assert.match(lines[0].text, /does not allow that relation/);
  assert.equal((await h.image()).relations.length, 2, 'only the last link was written');
});

test('A5 skip: an anchor of this reply that was skipped cannot be linked; an unknown anchor id is skipped', async () => {
  const h = await harness({ items: [ANNOTATED({ anchors: Array.from({ length: 200 }, (_, i) => anchorOf(`f${i}`)) })] });
  const lines = await h.apply([addAnchor('p1', 0.2, 0.2, 'A'), link('anchor:p1', h.ids.a), link('nope', h.ids.a)]);
  assert.deepEqual(statuses(lines), ['skipped', 'skipped', 'skipped'], JSON.stringify(lines));
  assert.match(lines[1].text, /anchor is no longer/);
});

test('A5 ids: a made id that collides with a topic id or an anchor of the picture is not used', async () => {
  const h = await harness({ uuids: ['old10000-x', 'aaaaaaaa-x', 'aaaaaaaa-x', 'bbbbbbbb-x'] });
  // The first candidate is an anchor that is there already, the second is used by p1, so p2 draws it again and must take the third.
  await h.edit(items => items.map(i => i.id === 'img1' ? { ...i, anchors: [...i.anchors, anchorOf('anc-old10000', 0.3, 0.3, 'taken')] } : i));
  await h.apply([addAnchor('p1', 0.2, 0.2, 'A'), addAnchor('p2', 0.4, 0.4, 'B')]);
  const ids = plain((await h.image()).anchors.map(a => a.id));
  assert.deepEqual(ids, ['old1', 'anc-old10000', 'anc-aaaaaaaa', 'anc-bbbbbbbb'], 'the taken candidate and the repeated one were both skipped');
});

test('A5 lock: link_anchor to an AI-locked topic is skipped, the anchor itself is still placed', async () => {
  const h = await harness();
  await h.view.aiLockControl.setAiLock([h.view.map.nodes.find(n => n.id === h.ids.a)], true);
  const lines = await h.apply([addAnchor('p1', 0.2, 0.2, 'A'), link('anchor:p1', h.ids.a), link('anchor:p1', h.ids.b)]);
  assert.deepEqual(statuses(lines), ['done', 'skipped', 'done'], JSON.stringify(lines));
  assert.equal((await h.image()).relations.length, 1);
});

// ---- the send: reading the picture, the request, the abandon paths ----------------------------------------------------

const asked = h => h.control.calls.filter(c => c === 'chat' || c === 'confirm');
const anchorAction = [addAnchor('p1', 0.25, 0.5, 'Ribeye')];

test('send: no picture selected, the request is the one it is today (no selectedImage in the context, no imageDataUrl, no image read)', async () => {
  const h = await harness();
  await h.send('hello');
  const request = h.control.requests[0];
  assert.equal(h.control.reads, 0);
  assert.equal('imageDataUrl' in request, false);
  assert.equal(request.context.selectedImage, undefined);
  assert.equal(request.context.json.includes('selectedImage'), false);
  assert.equal('imageId' in h.chat.transcriptList[0].origin, false, 'origin has no picture');
});

const SENT_PLAIN = { id: 'img2', kind: 'annotated-image', note: '', noteWrittenByUser: false, anchors: [], relations: [], imageAttached: true };
test('send: a selected annotated image goes with its words in the context and its picture as imageDataUrl; origin keeps only the id', async () => {
  const h = await harness();
  h.select('img1');
  await h.send('place anchors');
  const request = h.control.requests[0];
  assert.match(request.imageDataUrl, /^data:image\/png;base64,/);
  const sent = JSON.parse(request.context.json).selectedImage;
  assert.deepEqual(plain(sent), { id: 'img1', kind: 'annotated-image', note: 'Cow cuts', noteWrittenByUser: true, anchors: [{ id: 'old1', x: 0.1, y: 0.1, note: 'Chuck' }], relations: [], imageAttached: true });
  assert.equal(request.context.json.includes('data:image'), false, 'the picture is not in the prompt text');
  assert.equal(h.chat.transcriptList[0].origin.imageId, 'img1');
  assert.equal(JSON.stringify(h.chat.transcriptList[0].origin).includes('data:image'), false);
  assert.equal(request.context.selectedImage.kind, 'annotated');
});

test('records: a turn that sent a picture writes the words and the context to the chat record, never the picture itself', async () => {
  const h = await harness();
  h.plugin.settings.mapChatRecords = true;
  const writers = [];
  h.plugin.registerMapChatRecordWriter = writer => { writers.push(writer); writer.setEnabled(true); return () => {}; };
  h.select('img1');
  await h.send('place anchors');
  assert.match(h.control.requests[0].imageDataUrl, /^data:image\/png;base64,/, 'the picture went to the AI');
  for (const writer of writers) await writer.idle();
  const paths = [...h.contents.keys()].filter(path => path.includes('/Chats/records/'));
  assert.equal(paths.length, 1, 'one record file');
  const written = h.contents.get(paths[0]);
  assert.match(written, /turn_start/, 'the turn was recorded');
  assert.match(written, /Cow cuts/, 'the words of the picture are in the context');
  assert.equal(written.includes('base64,'), false, 'no picture bytes in the record');
  assert.equal(written.includes('imageDataUrl'), false);
});

// Image question 1A (2026-12-20): any picture can be asked about; a plain one goes as it is, with no note yet.
test('send: a selected ordinary image goes as a picture too, with no note and no anchors; the map is not changed by asking', async () => {
  const h = await harness();
  const before = plain(await h.saved());
  h.select('img2');
  await h.send('what is this');
  const request = h.control.requests[0];
  assert.equal(h.control.reads, 1);
  assert.match(request.imageDataUrl, /^data:image\/png;base64,/);
  assert.deepEqual(plain(JSON.parse(request.context.json).selectedImage), SENT_PLAIN);
  assert.deepEqual(plain(await h.saved()), before, 'asking alone writes nothing');
});

test('send D5: a picture that cannot be read abandons the turn with a Notice: no AI call, the draft is back', async () => {
  const h = await harness();
  h.select('img1'); h.control.readFails = true;
  await h.send('place anchors');
  assert.deepEqual(asked(h), [], 'no usage notice and no request');
  assert.equal(h.chat.draft, 'place anchors', 'the draft is back in the field');
  assert.equal(h.chat.isBusy, false);
  assert.equal(h.chat.turnsList.length, 0, 'the messages were taken back');
  assert.deepEqual(plain(h.notices), ['The selected picture could not be read. Nothing was sent.']);
  // A file that is not there at all
  const g = await harness(); g.select('img1'); g.files.delete('attachments/a.png');
  await g.send('x'); assert.deepEqual(asked(g), []); assert.equal(g.chat.draft, 'x');
});

test('send (G05): a runtime without image input says so at selection time and refuses to send: nothing read, no AI call, no Notice, the draft stays', async () => {
  const h = await harness({ caps: {} });
  assert.equal(h.view.chatPicture.chatImageNotice(), null, 'no picture chosen: nothing to say');
  h.select('img1');
  assert.equal(h.view.chatPicture.chatImageNotice(), 'This model cannot read pictures. Pick another model or select no picture. Nothing was sent.');
  await h.send('place anchors');
  assert.deepEqual(asked(h), []); assert.equal(h.control.requests.length, 0); assert.equal(h.control.reads, 0); assert.equal(h.chat.draft, 'place anchors');
  assert.deepEqual(plain(h.notices), [], 'the explanation is on screen already, no late Notice');
  h.select('img2');
  assert.equal(h.view.chatPicture.chatImageNotice(), 'This model cannot read pictures. Pick another model or select no picture. Nothing was sent.', 'an ordinary picture is sent too, so the model matters');
});

test('send (G05): with image input there is no explanation and the picture goes', async () => {
  const h = await harness();
  h.select('img1');
  assert.equal(h.view.chatPicture.chatImageNotice(), null);
  await h.send('place anchors');
  assert.equal(h.control.requests.length, 1);
});

test('send: Stop while the picture is being prepared abandons the turn: no AI call, draft back, the late read changes nothing', async () => {
  const h = await harness();
  h.select('img1');
  const gate = deferred(); h.control.readGate = gate.promise;
  h.chat.draft = 'place anchors';
  const sending = h.view.chatTurns.control.sendMapChat();
  await until(() => h.control.reads === 1);
  h.view.chatTurns.conversation.stopMapChat();
  assert.equal(h.chat.draft, 'place anchors', 'taken back at once');
  gate.resolve();
  await sending;
  assert.deepEqual(asked(h), [], 'no usage notice, no request');
  assert.deepEqual(plain(h.notices), [], 'Stop is the user\'s own act: no Notice');
  assert.equal(h.chat.calls.filter(c => c[0] === 'retract').length, 1);
});

test('send: a reply that arrives after Stop writes nothing', async () => {
  const h = await harness();
  h.select('img1');
  const reply = deferred(); h.control.reply = () => reply.promise;
  h.chat.draft = 'place anchors';
  const sending = h.view.chatTurns.control.sendMapChat();
  await until(() => h.control.requests.length === 1);
  h.view.chatTurns.conversation.stopMapChat();
  reply.resolve({ reply: 'done', actions: anchorAction, rejected: [] });
  await sending;
  assert.equal((await h.image()).anchors.length, 1, 'no anchor was written');
  assert.equal(h.chat.plans.length, 0, 'and no plan was offered');
});

test('send (M9): Stop, then a second message at once, then the first reply comes back late: the first writes nothing and offers no plan; the second is untouched', async () => {
  for (const imageMode of ['direct', 'preview']) {
    const h = await harness();
    h.plugin.settings.mapChatImageMode = imageMode;
    h.select('img1');
    const replies = [deferred(), deferred()];
    h.control.reply = () => replies[h.control.requests.length - 1].promise;
    h.chat.draft = 'first';
    const first = h.view.chatTurns.control.sendMapChat();
    await until(() => h.control.requests.length === 1);
    h.view.chatTurns.conversation.stopMapChat();
    h.chat.draft = 'second';
    const second = h.view.chatTurns.control.sendMapChat();
    await until(() => h.control.requests.length === 2);
    replies[0].resolve({ reply: 'late', actions: [...anchorAction, link('anchor:p1', h.ids.a)], rejected: [] });
    await first;
    assert.equal((await h.image()).anchors.length, 1, `${imageMode}: the first reply wrote no anchor`);
    assert.equal(h.chat.plans.length, 0, `${imageMode}: and offered no plan`);
    assert.equal(h.view.history.undoEntry, undefined, `${imageMode}: no undo step`);
    assert.equal(h.chat.calls.some(c => c[0] === 'finish' && c[1] === 'late'), false, 'the late text is not shown');
    replies[1].resolve({ reply: 'second answer', actions: [], rejected: [] });
    await second;
    assert.equal(h.chat.calls.some(c => c[0] === 'finish' && c[1] === 'second answer'), true, 'the second message finishes normally');
  }
});

test('send: a retry reads the picture again (origin carries only the id)', async () => {
  const h = await harness();
  h.select('img1');
  await h.send('place anchors');
  const origin = h.chat.transcriptList[0].origin;
  h.view.chatPicture.chatImageId = null; // the selection moved on; the retry is about the same picture
  await h.view.chatTurns.control.sendMapChat(origin);
  assert.equal(h.control.reads, 2);
  assert.match(h.control.requests[1].imageDataUrl, /^data:image\//);
});

test('send (G05): a retry after switching to a model without image input is still refused by the read backstop: nothing read, no AI call, a Notice', async () => {
  const h = await harness();
  h.select('img1');
  await h.send('place anchors');
  const origin = h.chat.transcriptList[0].origin;
  h.control.caps = {};
  await h.view.chatTurns.control.sendMapChat(origin);
  assert.equal(h.control.reads, 1, 'only the first send read the picture');
  assert.equal(h.control.requests.length, 1, 'the retry made no AI call');
  assert.deepEqual(plain(h.notices), ['This model cannot read pictures. Pick another model or select no picture. Nothing was sent.']);
});

// ---- plan and mode -------------------------------------------------------------------------------------------------

test('plan: "show me first" offers a plan for anchors and writes nothing; Apply writes them; the picture and its data URL are in no card, line or transcript', async () => {
  const h = await harness();
  h.select('img1');
  h.control.reply = async () => ({ reply: 'Here are anchors', actions: [...anchorAction, { kind: 'add_child', parentId: h.ids.root, title: 'Marbling', ref: 'n1' }, link('anchor:p1', 'new:n1')], rejected: [] });
  await h.send('place anchors');
  assert.equal(h.chat.plans.length, 1);
  const card = h.chat.plans[0];
  assert.deepEqual(plain(card.reasons), ['Places or links anchors on the picture']);
  assert.equal((await h.image()).anchors.length, 1, 'nothing written yet');
  card.apply();
  await until(() => h.chat.calls.filter(c => c[0] === 'settle').length >= 2);
  assert.equal((await h.image()).anchors.length, 2);
  assert.equal((await h.image()).relations.length, 1);
  for (const part of [h.chat.transcriptList, h.chat.plans.map(c => ({ ...c, apply: undefined, cancel: undefined })), h.chat.lines, h.chat.calls]) assert.equal(DATA_URL.test(JSON.stringify(part)), false);
  assert.equal(DATA_URL.test(JSON.stringify(h.view.history.undoEntry)), false);
});

test('plan: "apply at once" writes at once when the reply only places anchors', async () => {
  const h = await harness();
  h.select('img1'); h.view.chatTurns.control.chatImageMode = () => 'direct';
  h.control.reply = async () => ({ reply: 'Placed', actions: anchorAction, rejected: [] });
  await h.send('place anchors');
  assert.equal(h.chat.plans.length, 0);
  assert.equal((await h.image()).anchors.length, 2);
  assert.equal(h.view.history.undoEntry.label, 'AI chat reply');
});

test('plan A4 (counter-example): a turn that sent a picture and also asks for delete_topic or edit_md_file gets a plan even in "apply at once"; a turn without a picture does not', async () => {
  for (const [action, reason] of [[{ kind: 'delete_topic', nodeId: 'x', branch: false }, 'image_other_actions'], [{ kind: 'rename_topic', nodeId: 'x', title: 'No' }, 'image_other_actions']]) {
    const h = await harness();
    h.select('img1'); h.view.chatTurns.control.chatImageMode = () => 'direct';
    h.control.reply = async () => ({ reply: 'r', actions: [{ ...action, nodeId: h.ids.a }], rejected: [] });
    await h.send('go');
    assert.equal(h.chat.plans.length, 1, action.kind);
    assert.match(h.chat.plans[0].reasons[0], /came with a picture/);
    assert.equal((await h.saved()).nodes.find(n => n.id === h.ids.a) !== undefined, true, 'nothing was changed');
  }
  const h = await harness();
  h.view.chatTurns.control.chatImageMode = () => 'direct';
  h.control.reply = async () => ({ reply: 'r', actions: [{ kind: 'rename_topic', nodeId: h.ids.a, title: 'Rib' }], rejected: [] });
  await h.send('go');
  assert.equal(h.chat.plans.length, 0, 'no picture sent: the rule of today (applied at once)');
});

test('plan: a picture deleted while the plan waits skips its anchors on Apply, the rest of the plan still runs', async () => {
  const h = await harness();
  h.select('img1');
  h.control.reply = async () => ({ reply: 'plan', actions: [...anchorAction, { kind: 'add_child', parentId: h.ids.root, title: 'Marbling', ref: 'n1' }, link('anchor:p1', 'new:n1')], rejected: [] });
  await h.send('place');
  const card = h.chat.plans[0];
  await h.edit(items => items.filter(i => i.id !== 'img1'));
  card.apply();
  await until(() => h.chat.calls.filter(c => c[0] === 'settle').length >= 2);
  const lines = h.chat.lines.at(-1);
  assert.deepEqual(statuses(lines.filter(l => l.text.startsWith('Skipped') || l.text.startsWith('Done'))), ['skipped', 'done', 'skipped'], JSON.stringify(lines));
  assert.equal((await h.saved()).nodes.length, 4, 'the new topic was made');
});

// ---- the picture selection of the chat (D7) -----------------------------------------------------------------------

test('D7 selection: chatImage() names the selected picture; a card choice, Esc, a delete and a map switch clear it; a listener hears each change', async () => {
  const h = await harness();
  const heard = []; const stop = h.view.chatPicture.watchChatImage(() => heard.push(h.view.chatPicture.chatImage()?.id ?? null));
  h.view.chatPicture.setChatImage('img1');
  assert.deepEqual(plain(h.view.chatPicture.chatImage()), { id: 'img1', note: 'Cow cuts', name: 'a.png' });
  h.view.chatPicture.setChatImage('img2');
  assert.deepEqual(plain(h.view.chatPicture.chatImage()), { id: 'img2', note: '', name: 'b.png' });
  h.view.selectionState.applySelectionChange({ touched: [h.ids.a], multiSelectModeChanged: false, relationChanged: false });
  assert.equal(h.view.chatPicture.chatImage(), null, 'choosing a card clears it');
  h.view.chatPicture.setChatImage('img1'); h.view.chatPicture.clearChatImage();
  assert.equal(h.view.chatPicture.chatImage(), null);
  h.view.chatPicture.setChatImage('img2');
  await h.view.canvasItemEdits.removeCanvasItem('img2');
  assert.equal(h.view.chatPicture.chatImage(), null, 'deleting the picture clears it');
  h.view.chatPicture.setChatImage('img1');
  await h.edit(items => items.filter(i => i.id !== 'img1'));
  assert.equal(h.view.chatPicture.chatImage(), null, 'a picture that is gone from the map is not selected');
  stop(); h.view.chatPicture.setChatImage('img1'); h.view.chatPicture.clearChatImage();
  assert.deepEqual(plain(heard), ['img1', 'img2', null, 'img1', null, 'img2', null, 'img1'].slice(0, heard.length));
  assert.ok(heard.length >= 6);
});

test('D7 selection: a picture that is gone when the message is sent is simply not part of the request', async () => {
  const h = await harness();
  h.select('img1');
  await h.edit(items => items.filter(i => i.id !== 'img1'));
  await h.send('hello');
  assert.equal(h.control.reads, 0); assert.equal(h.control.requests[0].context.selectedImage, undefined);
});

// ---- P4a: the chat panel's switch, "AI looked at this picture" and "Undo this reply" (the view side) ----------------------------
const placeAnchor = [addAnchor('p1', 0.6, 0.6, 'Brisket')];

test('P4a mode: chatImageMode reads the setting (preview unless "direct"); the host switch remembers it at once', async () => {
  const h = await harness();
  let saves = 0; h.plugin.saveSettings = async () => { saves++; };
  const host = h.view.chatHost();
  assert.equal(host.imageMode(), 'preview');
  host.setImageMode('direct');
  assert.equal(h.plugin.settings.mapChatImageMode, 'direct'); assert.equal(saves, 1, 'saved right after the switch');
  assert.equal(host.imageMode(), 'direct');
  host.setImageMode('direct'); assert.equal(saves, 1, 'no change, no save');
  h.plugin.settings.mapChatImageMode = 'rubbish'; assert.equal(host.imageMode(), 'preview', 'an unknown value reads as the default');
  h.select('img1'); assert.equal(host.image().id, 'img1');
});

test('P4a seen: only a turn that really sent a picture is marked "seen", with the words (or the file name when there are none); the next turn without a picture is not', async () => {
  const h = await harness();
  h.control.reply = async () => ({ reply: 'No change', actions: [], rejected: [] });
  h.select('img1'); await h.send('look');
  assert.deepEqual(plain(h.chat.marks), [{ seenImage: { note: 'Cow cuts' } }], 'preview mode: seen only, no undo button');
  await h.edit(items => items.map(i => i.id === 'img1' ? { ...i, note: '' } : i));
  await h.send('look again');
  assert.deepEqual(plain(h.chat.marks.at(-1)), { seenImage: { note: 'a.png' } });
  h.select('img2'); await h.send('ordinary'); // image question 1A: an ordinary picture is sent too
  assert.deepEqual(plain(h.chat.marks.at(-1)), { seenImage: { note: 'b.png' } });
  h.view.chatPicture.clearChatImage(); await h.send('no picture');
  assert.equal(h.chat.marks.length, 3, 'no picture: no seen line');
});

test('P4a undo: "apply at once" writes one step for its reply, which the button beside it takes back; "show me first" and a reply that wrote nothing write none', async () => {
  const h = await harness();
  h.plugin.settings.mapChatImageMode = 'direct'; h.select('img1');
  h.control.reply = async () => ({ reply: 'Placed', actions: placeAnchor, rejected: [] });
  await h.send('place');
  const step = h.view.history.undoEntry;
  assert.equal(h.view.chatHost().replyUndoState(step), 'top');
  h.control.reply = async () => ({ reply: 'Nothing to do', actions: [], rejected: [] });
  await h.send('again');
  assert.equal(h.view.history.undoEntry, step, 'a reply that wrote nothing adds no step');
  const p = await harness(); p.select('img1');
  p.control.reply = async () => ({ reply: 'Placed', actions: placeAnchor, rejected: [] });
  await p.send('place');
  assert.equal(p.chat.plans.length, 1);
  assert.equal(p.view.history.undoEntry, undefined);
});

test('P4a undo (counter-example): the button undoes one step only while the reply is the newest step; otherwise nothing changes and a Notice says how', async () => {
  const h = await harness();
  h.plugin.settings.mapChatImageMode = 'direct'; h.select('img1');
  h.control.reply = async () => ({ reply: 'Placed', actions: placeAnchor, rejected: [] });
  await h.send('place');
  const host = h.view.chatHost(); const token = h.view.history.undoEntry;
  const placed = plain(await h.saved());
  h.view.history.push({ undo: async () => {}, redo: async () => {}, label: 'later edit' });
  assert.equal(host.replyUndoState(token), 'other');
  assert.equal(await host.undoReply(token), 'later');
  assert.deepEqual(plain(await h.saved()), placed, 'data is unchanged');
  assert.equal(h.view.history.undoEntry.label, 'later edit', 'no undo step was taken');
  assert.deepEqual(plain(h.notices), ['Other changes came after this reply. Press Cmd/Ctrl+Z to undo them in order.']);
  // The later step goes away by hand: now the reply is on top and the button works.
  await h.view.historyTravel.travel(false);
  assert.equal(host.replyUndoState(token), 'top');
  assert.equal(await host.undoReply(token), 'undone');
  assert.equal((await h.image()).anchors.length, 1, 'the anchor of the reply is gone');
  assert.equal(host.replyUndoState(token), 'undone', 'undone: the button is disabled');
  assert.equal(await host.undoReply(token), 'later'); assert.equal(h.notices.length, 1, 'a second press does nothing and says nothing more');
  await h.view.historyTravel.travel(true);
  assert.equal(host.replyUndoState(token), 'top', 'redo brings the button back');
  assert.equal((await h.image()).anchors.length, 2);
});

test('F-a B2 undo button goes through the write queue: the save raises no outside-edit reload, so the history survives, redo works and the button is disabled', async () => {
  const h = await harness();
  h.plugin.settings.mapChatImageMode = 'direct'; h.select('img1');
  h.control.reply = async () => ({ reply: 'Placed', actions: placeAnchor, rejected: [] });
  await h.send('place');
  const host = h.view.chatHost(); const token = h.view.history.undoEntry;
  h.control.outsideEdits.length = 0;
  assert.equal(await host.undoReply(token), 'undone');
  assert.equal((await h.image()).anchors.length, 1, 'the anchor of the reply is gone');
  assert.deepEqual(plain(h.control.outsideEdits), [], 'the undo save is VAM\'s own write: no modify event reaches changed(), which would clear the history');
  assert.equal(h.view.history.canRedo, true, 'the history is intact, so redo is possible');
  assert.equal(host.replyUndoState(token), 'undone', 'the button is disabled');
  await h.plugin.mutate(async () => { await h.view.historyTravel.travel(true); });
  assert.equal(host.replyUndoState(token), 'top', 'redo brings the button back');
  assert.equal((await h.image()).anchors.length, 2);
});

test('F-a B2 the top-of-stack check runs inside the queue: a step pushed while the undo waits is not undone', async () => {
  const h = await harness();
  h.plugin.settings.mapChatImageMode = 'direct'; h.select('img1');
  h.control.reply = async () => ({ reply: 'Placed', actions: placeAnchor, rejected: [] });
  await h.send('place');
  const host = h.view.chatHost(); const token = h.view.history.undoEntry;
  const gate = deferred();
  const busy = h.plugin.mutate(() => gate.promise);
  const pressed = host.undoReply(token);
  h.view.history.push({ undo: async () => {}, redo: async () => {}, label: 'later edit' });
  gate.resolve(); await busy;
  assert.equal(await pressed, 'later');
  assert.equal(h.view.history.undoEntry.label, 'later edit');
  assert.equal((await h.image()).anchors.length, 2, 'the reply was not undone');
});

test('F-a M1 a follow-up that waited is sent with the picture the chip still shows', async () => {
  const h = await harness(); h.select('img1');
  h.chat.takeQueued = () => h.chat.pendingSteers.splice(0);
  h.chat.pendingSteers = ['and the brisket?'];
  h.view.chatTurns.conversation.flushSteers(true);
  await until(() => h.control.requests.length === 1);
  assert.equal(h.chat.turnsList.at(-1).origin.imageId, 'img1', 'the origin carries the picture');
  assert.match(h.control.requests[0].imageDataUrl ?? '', DATA_URL, 'the model gets the picture');
  assert.equal(h.control.requests[0].context.selectedImage.id, 'img1');
  // No chip, no picture.
  const g = await harness();
  g.chat.takeQueued = () => g.chat.pendingSteers.splice(0);
  g.chat.pendingSteers = ['plain follow-up'];
  g.view.chatTurns.conversation.flushSteers(true);
  await until(() => g.control.requests.length === 1);
  assert.equal('imageId' in g.chat.turnsList.at(-1).origin, false);
  assert.equal(g.control.requests[0].imageDataUrl, undefined);
});

// ---- P4b: the dashed preview dots on the canvas ------------------------------------------------------------------------
/** Draws the canvas into a stage the test can read (the harness stubs render), and returns the annotated picture's element. */
function canvas(h) {
  h.view.mapCanvas.stageEl = dom.element('div'); h.app.vault.getResourcePath = () => 'app://x';
  h.view.canvasImageLayer.renderCanvasItems();
  return () => dom.find(h.view.mapCanvas.stageEl, i => i.hasClass?.('vam-canvas-image') && i.dataset.itemId === 'img1');
}
const dots = el => dom.findAll(el, i => i.hasClass?.('is-preview'));
const solid = el => dom.findAll(el, i => i.hasClass?.('vam-anchor') && !i.hasClass('is-preview'));
const countText = el => dom.find(el, i => i.hasClass?.('vam-annotated-count')).text;
const threeAnchors = [addAnchor('p1', 0.1, 0.2, 'A'), addAnchor('p2', 0.5, 0.5, 'B'), addAnchor('p3', 1, 0, 'C')];
async function planned(actions = threeAnchors) {
  const h = await harness(); const el = canvas(h); h.select('img1');
  h.control.reply = async () => ({ reply: 'Plan', actions, rejected: [] });
  await h.send('place');
  return { h, el, card: h.chat.plans[0] };
}

test('P4b preview: one dashed dot per add_anchor, drawn without changing the map or the undo stack; the bar and the group name say how many', async () => {
  const { h, el, card } = await planned();
  assert.equal(h.chat.plans.length, 1);
  assert.equal(dots(el()).length, 3, 'one dot per add_anchor');
  assert.equal(solid(el()).length, 1, 'the real anchor is still the only solid one');
  assert.equal(countText(el()), '1 anchor(s) · 3 in preview');
  assert.equal(el().attrs['aria-label'], 'Image: Cow cuts. 3 anchor(s) in the plan preview.');
  for (const dot of dots(el())) { assert.equal(dot.tag, 'span'); assert.equal(dot.attrs['aria-hidden'], 'true'); assert.equal(dot.children.length, 0, 'a fixed span: nothing inside'); assert.match(dot.style.left, /^[\d.]+%$/); assert.match(dot.style.top, /^[\d.]+%$/); }
  assert.deepEqual(plain(dots(el()).map(d => [d.style.left, d.style.top])), [['10%', '20%'], ['50%', '50%'], ['100%', '0%']]);
  assert.ok(dom.find(el(), i => i.hasClass('vam-anchor-preview-note')), 'the ghost note is there');
  assert.equal((await h.image()).anchors.length, 1, 'the map is untouched');
  assert.equal(h.view.history.undoEntry, undefined, 'and nothing went on the undo stack');
  h.view.mapCanvas.stageEl = dom.element('div'); h.view.canvasImageLayer.renderCanvasItems();
  assert.equal(dots(dom.find(h.view.mapCanvas.stageEl, i => i.hasClass('is-annotated'))).length, 3, 'a full redraw keeps the preview');
  assert.deepEqual(plain(card.groups ?? []).map(g => g.label), ['Add or create (3)']);
});

test('P4b preview: no add_anchor in the plan, no dots; another picture gets none of the dots', async () => {
  const h = await harness(); const el = canvas(h); h.select('img1');
  h.control.reply = async () => ({ reply: 'Plan', actions: [{ kind: 'add_child', parentId: h.ids.root, title: 'T', ref: 'n1' }], rejected: [] });
  await h.send('x');
  assert.equal(dots(el()).length, 0); assert.equal(countText(el()), '1 anchor(s)');
  const o = await planned([addAnchor('p1', 0.3, 0.3, 'Z', 'img2')]);
  assert.equal(dots(o.el()).length, 0, 'an ordinary picture has no anchors to preview on');
});

test('P4b preview (counter-example): Apply, Cancel, the next message, abort, a picture change and a map switch each take every dot away', async () => {
  // Apply: the dots give way to solid anchors.
  let o = await planned();
  o.card.apply(); await until(() => o.h.chat.calls.filter(c => c[0] === 'settle').length >= 2);
  assert.equal(dots(o.el()).length, 0, 'applied'); assert.equal((await o.h.image()).anchors.length, 4);
  o.h.view.mapCanvas.stageEl = dom.element('div'); o.h.view.canvasImageLayer.renderCanvasItems();
  assert.equal(solid(dom.find(o.h.view.mapCanvas.stageEl, i => i.hasClass('is-annotated'))).length, 4); assert.equal(countText(dom.find(o.h.view.mapCanvas.stageEl, i => i.hasClass('is-annotated'))), '4 anchor(s)');
  // Cancel.
  o = await planned(); o.card.cancel();
  assert.equal(dots(o.el()).length, 0, 'cancelled'); assert.equal(countText(o.el()), '1 anchor(s)'); assert.equal(o.el().attrs['aria-label'], 'Image: Cow cuts');
  assert.equal((await o.h.image()).anchors.length, 1);
  // Superseded by the next message.
  o = await planned(); o.h.chat.isBusy = false;
  o.h.control.reply = async () => ({ reply: 'No change', actions: [], rejected: [] });
  await o.h.send('and then?');
  assert.equal(dots(o.el()).length, 0, 'superseded');
  // Abort (view closing).
  o = await planned(); o.h.view.chatTurns.control.abortMapChat();
  assert.equal(dots(o.el()).length, 0, 'aborted');
  // Another picture is chosen: the plan card can still be applied, so its dots stay (F-b M2); Apply then takes them away.
  o = await planned(); o.h.view.chatPicture.setChatImage('img2');
  assert.equal(dots(o.el()).length, 3, 'picture changed: the plan is still pending, the dots stay');
  o.card.apply(); await until(() => o.h.chat.calls.filter(c => c[0] === 'settle').length >= 2);
  assert.equal(dots(o.el()).length, 0, 'applied after a picture change');
  assert.equal((await o.h.image()).anchors.length, 4);
  // Map switch: the chat of another map starts empty.
  o = await planned();
  o.h.view.map = { ...o.h.view.map, id: 'map-b' }; o.h.view.chatWindow.placeChatPanel = () => {}; o.h.view.chatWindow.syncChatNarrow = () => {};
  o.h.view.mountMapChat(dom.element('div'), dom.element('div'));
  assert.equal(dots(o.el()).length, 0, 'map switched');
  assert.equal(o.h.view.planPreview.current, null, 'no orphan state');
});

test('P4b preview (counter-example): the plan has priority over the dots: a stale preview whose plan is gone is never drawn', async () => {
  const { h, el } = await planned();
  h.view.chatTurns.conversation.planToken++;
  h.view.mapCanvas.stageEl = dom.element('div'); h.view.canvasImageLayer.renderCanvasItems();
  assert.equal(dots(dom.find(h.view.mapCanvas.stageEl, i => i.hasClass('is-annotated'))).length, 0);
  void el;
});

test('P4b preview whitelist (counter-example): a note of <img onerror> is no element and no attribute on the canvas; positions are numbers in 0-100%', async () => {
  const evil = '<img src=x onerror=alert(1)>"><script>';
  const { h, el } = await planned([addAnchor('p1', 0, 1, evil), addAnchor('p2', 0.5, 0.5, evil)]);
  const all = dom.findAll(el(), () => true);
  assert.equal(all.filter(i => i.tag === 'img' || i.tag === 'script').length <= 1, true, 'at most the picture itself');
  for (const node of all) { if (node.hasClass('is-preview') || node.hasClass('vam-anchor-preview-note')) { assert.equal(JSON.stringify([node.text, node.attrs, node.style.left, node.style.top]).includes('onerror'), false); } }
  assert.equal(JSON.stringify([el().attrs, countText(el())]).includes('onerror'), false);
  // Extreme or broken numbers still stay inside the picture; non-numbers are not drawn.
  h.view.planPreview.current = { token: h.view.chatTurns.conversation.planToken, anchors: [{ imageId: 'img1', x: 5, y: -3, note: '' }, { imageId: 'img1', x: Number.NaN, y: 0.5, note: '' }, { imageId: 'img1', x: Infinity, y: 0, note: '' }] };
  h.view.planPreview.syncImages();
  assert.equal(dots(el()).length, 1, 'only the finite one is drawn');
  assert.deepEqual(plain([dots(el())[0].style.left, dots(el())[0].style.top]), ['100%', '0%'], 'clamped to 0-100%');
});

// ---- F-b: B4, M7, M2 -----------------------------------------------------------------------------------------------------
test('F-b B4 (counter-example): clicking a card that is already selected still ends the picture selection; the chip is gone and the next send carries no picture', async () => {
  const h = await harness();
  const node = h.view.map.nodes.find(n => n.id === h.ids.a);
  h.view.selectionState.applySelectionChange(h.view.selection.selectIfChanged(node.id));
  h.view.chatPicture.setChatImage('img1');
  // Root cause: choosing the card that is already chosen touches nothing, so the old `if (touched.length)` never fired.
  assert.equal(h.view.selection.selectIfChanged(node.id).touched.length, 0);
  h.view.selectionState.selectMapNode(node);
  assert.equal(h.view.chatPicture.chatImage(), null, 'the click cleared the picture');
  h.control.reply = async () => ({ reply: 'ok', actions: [], rejected: [] });
  await h.send('hello');
  assert.equal(h.control.requests[0].imageDataUrl, undefined);
  assert.equal(h.control.requests[0].context.selectedImage, undefined);
});

test('F-b F2 (counter-example): pressing the title of a card that is already selected, through the real pointer handler, ends the picture selection', async () => {
  const h = await harness();
  const node = h.view.map.nodes.find(n => n.id === h.ids.a);
  h.view.selectionState.applySelectionChange(h.view.selection.selectIfChanged(node.id));
  h.view.chatPicture.setChatImage('img1');
  const events = new Map();
  const titleEl = { closest: () => null };
  const card = { style: {}, offsetLeft: 0, offsetTop: 0, offsetWidth: 300, offsetHeight: 100, setPointerCapture() {}, addEventListener: (name, fn) => events.set(name, fn), removeEventListener: name => events.delete(name) };
  // The real plain-click callback; the title field itself is not what is under test, so the editor start is recorded.
  h.chat.setDropHighlight = () => {}; h.chat.hitTest = () => false;
  const edits = [];
  // The editor's repaint can hand focus back to the picture that had it, which selects the picture again (its focus listener).
  h.view.cardTextEdit.startCardTitleEdit = (n, at) => { edits.push([n.id, at]); h.view.chatPicture.setChatImage('img1'); };
  h.view.cardTextEdit.cardTextEditable = () => true; h.view.notes.set(node.id, h.view.notes.get(node.id) ?? { title: 'Ribeye' });
  card.querySelector = sel => sel === '.vam-card-title' ? { isConnected: true, contains: () => false, getBoundingClientRect: () => ({ left: 0, right: 300, top: 0, bottom: 100 }) } : null;
  h.view.cardTextEdit.caretOffsetAt = () => 0;
  h.view.enableDrag(card, node, (point, wasSelected) => h.view.cardTextEdit.openCardTextEditor(point, card, node, wasSelected));
  events.get('pointerdown')({ target: titleEl, button: 0, pointerId: 1, clientX: 5, clientY: 5 });
  events.get('pointerup')({ type: 'pointerup', target: titleEl, clientX: 5, clientY: 5 });
  assert.equal(edits.length, 0, 'a single click on the title no longer opens the title field (double-click, Enter or F2 do)');
  assert.equal(h.view.chatPicture.chatImage(), null, 'the press on the selected card cleared the picture');
});

test('F-b Esc (counter-example): Esc on a focused picture clears the chip and moves focus to the map, so no focus ring is left; Esc elsewhere leaves focus alone', async () => {
  const h = await harness();
  const doc = h.view.contentEl.ownerDocument = { activeElement: null, querySelector: () => null };
  const focused = []; h.view.contentEl.getAttribute = () => '0'; h.view.contentEl.contains = () => true; h.view.contentEl.querySelectorAll = () => [];
  h.view.contentEl.focus = opts => { focused.push(opts); doc.activeElement = h.view.contentEl; };
  const pic = { tagName: 'DIV', getAttribute: () => null, classList: { contains: c => c === 'vam-canvas-image', item: () => null }, closest: () => null, isConnected: true };
  doc.activeElement = pic;
  h.view.chatPicture.setChatImage('img1');
  const esc = target => { let stopped = 0; h.view.onMapKeydown({ key: 'Escape', target, defaultPrevented: false, preventDefault() {}, stopPropagation() { stopped++; } }); return stopped; };
  assert.equal(esc(pic), 1);
  assert.equal(h.view.chatPicture.chatImage(), null, 'the chip is gone');
  assert.equal(focused.length, 1, 'focus moved off the picture to the map');
  assert.equal(doc.activeElement, h.view.contentEl);
  // Another focused element (a card) keeps its focus: only a picture without a chip must lose its ring.
  const card = { tagName: 'DIV', getAttribute: () => null, classList: { contains: () => false, item: () => null }, closest: () => null };
  doc.activeElement = card;
  esc(card);
  assert.equal(focused.length, 1, 'no extra focus move');
});

test('F-b M7: clicking or focusing a picture selects it again after Esc cleared it, and the outline follows the chip', async () => {
  const h = await harness(); const el = canvas(h);
  const fire = (target, name) => { for (const fn of target.listeners[name] ?? []) fn({ target }); };
  fire(el(), 'focus');
  assert.equal(h.view.chatPicture.chatImage()?.id, 'img1'); assert.ok(el().hasClass('is-selected'));
  h.view.chatPicture.clearChatImage();
  assert.equal(h.view.chatPicture.chatImage(), null); assert.equal(el().hasClass('is-selected'), false, 'no chip, no outline');
  fire(el(), 'click');
  assert.equal(h.view.chatPicture.chatImage()?.id, 'img1', 'the same picture, still focused, comes back with a click');
  assert.ok(el().hasClass('is-selected'));
  h.view.chatPicture.setChatImage('img2');
  assert.equal(el().hasClass('is-selected'), false, 'another picture: the first one loses the outline');
  // A full redraw keeps the outline where the chip is.
  h.view.chatPicture.setChatImage('img1'); h.view.mapCanvas.stageEl = dom.element('div'); h.view.canvasImageLayer.renderCanvasItems();
  assert.ok(dom.find(h.view.mapCanvas.stageEl, i => i.dataset?.itemId === 'img1').hasClass('is-selected'));
  assert.equal(dom.find(h.view.mapCanvas.stageEl, i => i.dataset?.itemId === 'img2').hasClass('is-selected'), false);
});

test('F-b M2 (counter-example): a pending plan keeps its dots when the picture selection changes, Esc, an empty-canvas press or a card choice; only the plan ends them', async () => {
  const o = await planned(); const v = o.h.view;
  v.chatPicture.setChatImage('img2'); assert.equal(dots(o.el()).length, 3, 'picture change');
  v.chatPicture.clearChatImage(); assert.equal(dots(o.el()).length, 3, 'cleared');
  const node = v.map.nodes.find(n => n.id === o.h.ids.a);
  v.chatPicture.setChatImage('img1'); v.selectionState.selectMapNode(node); assert.equal(dots(o.el()).length, 3, 'card chosen');
  assert.ok(v.planPreview.current, 'the preview state is still there');
  o.card.cancel(); assert.equal(dots(o.el()).length, 0, 'cancelling ends them');
});

// ---- P5 (image centre layout): a reply that links new top-level topics to anchors makes a ring ----
const replayRing = require('./support-replay.cjs').load('experiences/visual-map/image-ring.ts');
const replayRoot = require('./support-replay.cjs').load('experiences/visual-map/image-root.ts');
const topChild = (ref, title = ref) => ({ kind: 'add_child', parentId: '', title, ref });
const fresh = (h, before) => h.view.map.nodes.filter(n => !before.has(n.id));
const relationsOf = async h => ((await h.image()).relations ?? []);
const ringClean = (h, imageId = 'img1') => {
  const map = h.view.map;
  const image = map.canvasItems.find(i => i.id === imageId);
  const cards = [];
  for (const r of image.relations ?? []) {
    if (r.ring !== true) continue;
    const n = map.nodes.find(x => x.id === r.to);
    const at = image.anchors.find(a => a.id === r.from).at;
    cards.push({ id: n.id, x: n.x, y: n.y, w: n.width ?? 280, h: h.view.mapLayout.cardHeightOf(n.id) ?? 120, anchorX: at.x, anchorY: at.y });
  }
  return { cards, violations: replayRing.ringViolations({ x: image.x, y: image.y, w: image.w, h: image.h }, cards, { memberCount: cards.length }) };
};
const manyActions = n => [
  ...Array.from({ length: n }, (_, i) => topChild(`t${i}`, `Part ${i}`)),
  ...Array.from({ length: n }, (_, i) => addAnchor(`p${i}`, 0.05 + (i % 6) * 0.17, i < 6 ? 0.2 : 0.75, `n${i}`)),
  ...Array.from({ length: n }, (_, i) => link(`anchor:p${i}`, `new:t${i}`))
];

test('P5 A13: 12 top-level add_child + 12 add_anchor + 12 link_anchor make 12 ring members, a clean ring, one undo step', async () => {
  const h = await harness();
  const before = new Set(h.view.map.nodes.map(n => n.id));
  const beforeSaved = plain(await h.saved());
  h.view.history.push({ undo: async () => {}, redo: async () => {}, label: 'earlier' });
  const lines = await h.apply(manyActions(12));
  assert.ok(lines.every(l => l.status === 'done'), JSON.stringify(lines));
  const made = fresh(h, before);
  assert.equal(made.length, 12);
  assert.ok(made.every(n => n.parentId === null), '12 top-level topics');
  const rels = await relationsOf(h);
  assert.equal(rels.filter(r => r.ring === true).length, 12, 'every new link is marked ring');
  const { cards, violations } = ringClean(h);
  assert.equal(cards.length, 12);
  assert.deepEqual(plain(violations), [], 'ringViolations: none');
  assert.equal(h.view.history.undoEntry.label, 'AI chat reply');
  await h.view.historyTravel.travel(false);
  assert.deepEqual(plain(await h.saved()), beforeSaved, 'one undo takes the whole reply back');
  assert.equal(h.view.history.undoEntry.label, 'earlier');
});

test('P5 (counter-example): 5+ new cards with an existing map never move an existing card (no whole-map layout)', async () => {
  const h = await harness();
  const old = plain(h.view.map.nodes.map(n => ({ id: n.id, x: n.x, y: n.y })));
  await h.apply(manyActions(6));
  const now = plain(h.view.map.nodes.filter(n => old.some(o => o.id === n.id)).map(n => ({ id: n.id, x: n.x, y: n.y })));
  assert.deepEqual(now, old, 'existing nodes keep every x, y');
  assert.equal(ringClean(h).cards.length, 6);
});

test('P5 (counter-example): old-style reply (root + children) marks no ring and lays out as before', async () => {
  const h = await harness();
  const lines = await h.apply([
    addAnchor('p1', 0.2, 0.3), addAnchor('p2', 0.7, 0.8),
    topChild('root', 'Cuts'),
    { kind: 'add_child', parentId: 'new:root', title: 'Rib', ref: 'c1' },
    { kind: 'add_child', parentId: 'new:root', title: 'Loin', ref: 'c2' },
    link('anchor:p1', 'new:c1'), link('anchor:p2', 'new:c2')
  ]);
  assert.ok(lines.every(l => l.status === 'done'), JSON.stringify(lines));
  assert.equal((await relationsOf(h)).filter(r => r.ring).length, 0);
  assert.equal(h.view.map.nodes.filter(n => n.parentId === null).length, 2, 'the old root plus the new one');
});

test('P5 (counter-example): only add_anchor writes no ring and no card moves', async () => {
  const h = await harness();
  const old = plain(h.view.map.nodes.map(n => [n.id, n.x, n.y]));
  const lines = await h.apply([addAnchor('p1', 0.2, 0.3), addAnchor('p2', 0.7, 0.8)]);
  assert.deepEqual(statuses(lines), ['done', 'done']);
  assert.equal((await relationsOf(h)).length, 0);
  assert.deepEqual(plain(h.view.map.nodes.map(n => [n.id, n.x, n.y])), old);
});

test('P5 (counter-example): links to an existing topic, or to a new topic under an existing parent, are not ring; new top-level ones are', async () => {
  const h = await harness();
  const lines = await h.apply([
    addAnchor('p1', 0.2, 0.3), addAnchor('p2', 0.5, 0.5), addAnchor('p3', 0.8, 0.8), addAnchor('p4', 0.8, 0.2),
    topChild('top', 'Top'),
    { kind: 'add_child', parentId: h.ids.root, title: 'Under', ref: 'u' },
    link('anchor:p1', h.ids.a), link('anchor:p2', 'new:u'), link('anchor:p3', 'new:top'), link('anchor:p4', h.ids.root)
  ]);
  assert.ok(lines.every(l => l.status === 'done'), JSON.stringify(lines));
  const rels = await relationsOf(h);
  const ringed = rels.filter(r => r.ring === true);
  assert.equal(ringed.length, 1, 'only the new top-level topic is a ring member');
  assert.equal(h.view.map.nodes.find(n => n.id === ringed[0].to).parentId, null);
  assert.equal(rels.filter(r => !r.ring).length, 3);
});

test('P5 (counter-example): Stop between add_child and link_anchor: linked cards form the ring, the rest are placed by placeChatCards, nothing is lost, one undo step', async () => {
  const h = await harness();
  const before = new Set(h.view.map.nodes.map(n => n.id));
  const old = plain(h.view.map.nodes.map(n => [n.id, n.x, n.y]));
  const alive = () => ((h.view.map.canvasItems.find(i => i.id === 'img1').relations ?? []).filter(r => r.ring === true).length < 3);
  const lines = await h.view.chatTurns.replyLoop.applyMapChatActions({ actions: manyActions(6), rejected: [] }, { mdHashes: {}, topicHashes: {} }, alive);
  assert.ok(lines.some(l => l.status === 'skipped'), 'the rest is skipped');
  const made = fresh(h, before);
  assert.equal(made.length, 6, 'every card written before the stop is kept');
  assert.equal((await relationsOf(h)).filter(r => r.ring === true).length, 3);
  assert.deepEqual(plain(ringClean(h).violations), []);
  assert.deepEqual(plain(h.view.map.nodes.filter(n => before.has(n.id)).map(n => [n.id, n.x, n.y])), old, 'existing cards stay');
  // No card of the reply covers another.
  const box = n => ({ x: n.x, y: n.y, w: n.width ?? 280, h: h.view.mapLayout.cardHeightOf(n.id) ?? 120 });
  const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (let i = 0; i < made.length; i++) for (let j = i + 1; j < made.length; j++) assert.ok(!hit(box(made[i]), box(made[j])), `cards ${i} and ${j} apart`);
  assert.equal(h.view.history.undoEntry.label, 'AI chat reply');
});

test('DX-orphan: a reply that adds many cards stages nothing until startup adoption (plugin.orphansAdopted) has settled', async () => {
  const h = await harness();
  let release;
  h.view.plugin.orphansAdopted = new Promise(resolve => { release = resolve; });
  const before = h.view.map.nodes.length, filesBefore = h.files.size;
  const actions = Array.from({ length: 5 }, (_, i) => topChild(`t${i}`, `Part ${i}`));
  const run = h.view.chatTurns.replyLoop.applyMapChatActions({ actions, rejected: [] }, { mdHashes: {}, topicHashes: {} }, () => true);
  for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.view.chatMapBatch, null, 'no batch is staging while adoption is pending');
  assert.equal((await h.saved()).nodes.length, before, 'Map.md lists no new card yet');
  assert.equal(h.files.size, filesBefore, 'and the vault has no new note file');
  release();
  await run;
  assert.equal((await h.saved()).nodes.length, before + 5, 'once adoption settled, the five cards are written');
});

test('P5 (counter-example): the picture deleted before the reply applies: no ring, no throw, topics kept', async () => {
  const h = await harness();
  await h.edit(items => items.filter(i => i.id !== 'img1'));
  const lines = await h.apply(manyActions(3));
  assert.equal(lines.filter(l => l.status === 'done').length, 3, 'the topics are made');
  assert.ok(lines.slice(3).every(l => l.status === 'skipped'));
  assert.equal((h.view.map.canvasItems ?? []).some(i => i.kind === 'annotated-image'), false);
});

test('P5: an explicit auto_layout in the reply lays the whole map out and the ring is solved again', async () => {
  const h = await harness();
  const lines = await h.apply([...manyActions(3), { kind: 'auto_layout' }]);
  assert.ok(lines.every(l => l.status === 'done'), JSON.stringify(lines));
  assert.equal(ringClean(h).cards.length, 3);
  assert.deepEqual(plain(ringClean(h).violations), []);
});

// ---- P5b: a picture that already has a ring keeps its cards when a later reply adds members ----
const partActions = (from, n) => [
  ...Array.from({ length: n }, (_, i) => topChild(`t${from + i}`, `Part ${from + i}`)),
  ...Array.from({ length: n }, (_, i) => addAnchor(`p${from + i}`, 0.1 + ((from + i) % 6) * 0.15, (from + i) < 3 ? 0.2 : 0.75, `n${from + i}`)),
  ...Array.from({ length: n }, (_, i) => link(`anchor:p${from + i}`, `new:t${from + i}`))
];
const boxOf = (h, n) => ({ x: n.x, y: n.y, w: n.width ?? 280, h: h.view.mapLayout.cardHeightOf(n.id) ?? 120 });
const hitBox = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('P5b: a ring that existed before the reply keeps its cards (one dragged by hand); only the 2 new members are placed', async () => {
  const h = await harness();
  assert.ok((await h.apply(partActions(0, 3))).every(l => l.status === 'done'));
  const ringIds = (await relationsOf(h)).filter(r => r.ring === true).map(r => r.to);
  assert.equal(ringIds.length, 3);
  { const disk = await h.repo.readMap(MAP); const d = disk.nodes.find(n => n.id === ringIds[1]); d.y -= 40; await h.repo.saveMap(MAP, disk); h.view.map = await h.repo.readMap(MAP); }
  const old = plain(ringIds.map(id => { const n = h.view.map.nodes.find(x => x.id === id); return [id, n.x, n.y]; }));
  { const ls = await h.apply(partActions(3, 2)); assert.ok(ls.every(l => l.status === 'done'), JSON.stringify(ls)); }
  const rels = (await relationsOf(h)).filter(r => r.ring === true);
  assert.equal(rels.length, 5, 'two more ring members');
  assert.deepEqual(plain(ringIds.map(id => { const n = h.view.map.nodes.find(x => x.id === id); return [id, n.x, n.y]; })), old, 'old members keep their x, y');
  const image = h.view.map.canvasItems.find(i => i.id === 'img1');
  for (const r of rels.filter(r => !ringIds.includes(r.to))) {
    const n = h.view.map.nodes.find(x => x.id === r.to);
    assert.ok(!hitBox(boxOf(h, n), { x: image.x, y: image.y, w: image.w, h: image.h }), 'new card does not cover the picture');
    for (const id of ringIds) assert.ok(!hitBox(boxOf(h, n), boxOf(h, h.view.map.nodes.find(x => x.id === id))), 'new card does not cover an old member');
  }
});

test('P5b A7/A13: a new sub-topic under a ring member lands outside that card and never covers the picture', async () => {
  const h = await harness();
  assert.ok((await h.apply(partActions(0, 4))).every(l => l.status === 'done'));
  const ringIds = (await relationsOf(h)).filter(r => r.ring === true).map(r => r.to);
  const image = h.view.map.canvasItems.find(i => i.id === 'img1');
  const imageBox = { x: image.x, y: image.y, w: image.w, h: image.h };
  const before = new Set(h.view.map.nodes.map(n => n.id));
  const actions = ringIds.map((id, i) => ({ kind: 'add_child', parentId: id, title: `Sub ${i}`, ref: `s${i}` }));
  assert.ok((await h.apply(actions)).every(l => l.status === 'done'));
  const subs = fresh(h, before);
  assert.equal(subs.length, ringIds.length);
  for (const sub of subs) {
    const parent = h.view.map.nodes.find(n => n.id === sub.parentId);
    assert.ok(ringIds.includes(parent.id));
    assert.ok(!hitBox(boxOf(h, sub), imageBox), 'sub-topic does not cover the picture');
    assert.ok(!hitBox(boxOf(h, sub), boxOf(h, parent)), 'sub-topic does not cover its parent');
    for (const id of ringIds) assert.ok(!hitBox(boxOf(h, sub), boxOf(h, h.view.map.nodes.find(x => x.id === id))), 'does not cover a ring card');
  }
});

// Review round 1, R2: a selected card dims every other line of the picture to 25%, so a reply that makes a ring selects nothing.
test('R2: after a reply that makes a ring no card is selected (what addNode selected is cleared too); an old-style reply still selects its branch root', async () => {
  const h = await harness();
  await h.apply(manyActions(3));
  assert.equal(h.view.selection.state.selected, null, 'no selected card');
  assert.equal(h.view.selection.state.multiSelected.length ?? h.view.selection.state.multiSelected.size, 0);
  const old = await harness();
  await old.apply([
    addAnchor('p1', 0.2, 0.3), topChild('root', 'Cuts'),
    { kind: 'add_child', parentId: 'new:root', title: 'Rib', ref: 'c1' },
    link('anchor:p1', 'new:c1')
  ]);
  assert.ok(old.view.selection.state.selected, 'the reply that made no ring keeps selecting its new branch root');
});

test('R2/M1 style: the anchor lines are heavier and in the accent colour; a quiet ring label is hidden unless expanded', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'styles.css'), 'utf8');
  assert.match(css, /\.vam-view \.vam-relation\[data-anchor-relation\]:not\(\.vam-relation-derives_from\) \{ --vam-relation-width: 2\.25px; \}/);
  assert.match(css, /\.vam-view \.vam-relation\[data-anchor-relation\]:not\(\.is-selected\) \{ stroke: var\(--interactive-accent\); \}/);
  assert.match(css, /\.vam-view \.vam-relation-label\.is-ring-quiet:not\(\.is-expanded\) \{ display: none; \}/);
});

// place_image (canvas picture): source-level checks of the view wiring, and the wording of the line and the result block.
const fsOf = require('node:fs'), pathOf = require('node:path');
const VIEW_SRC = fsOf.readFileSync(pathOf.join(__dirname, '..', 'experiences', 'visual-map', 'view.ts'), 'utf8');
const TURNS_SRC = fsOf.readFileSync(pathOf.join(__dirname, '..', 'experiences', 'visual-map', 'chat-turns.ts'), 'utf8');
const IMAGE_START_SRC = fsOf.readFileSync(pathOf.join(__dirname, '..', 'experiences', 'visual-map', 'chat-images-start.ts'), 'utf8');
const REPLY_LOOP_SRC = fsOf.readFileSync(pathOf.join(__dirname, '..', 'experiences', 'visual-map', 'chat-reply-loop.ts'), 'utf8');
const CONTROL_SRC = fsOf.readFileSync(pathOf.join(__dirname, '..', 'experiences', 'visual-map', 'chat-controller.ts'), 'utf8');
const CHAT_SRC = fsOf.readFileSync(pathOf.join(__dirname, '..', 'experiences', 'visual-map', 'map-chat.ts'), 'utf8');
const CHAT_TYPES_SRC = fsOf.readFileSync(pathOf.join(__dirname, '..', 'experiences', 'visual-map', 'map-chat-types.ts'), 'utf8');
const CHAT_IMAGES_SRC = fsOf.readFileSync(pathOf.join(__dirname, '..', 'experiences', 'visual-map', 'chat-images.ts'), 'utf8');
/** The text of one method of the view: from its signature line to the next method at the same indent. */
const methodOf = (src, name) => {
  const start = src.search(new RegExp(`\\n  (?:private |async )*${name}\\(`));
  assert.ok(start >= 0, `${name} exists`);
  const next = src.slice(start + 1).search(/\n  (?:\/\*\*|private |async |public )/);
  return src.slice(start, next < 0 ? undefined : start + 1 + next);
};

test('place_image: the dispatch goes to chatPlaceCanvasImage and hands the id promise to work.canvasImage; no placeholder is left', () => {
  const dispatch = REPLY_LOOP_SRC.slice(REPLY_LOOP_SRC.indexOf('if (action.kind === "place_image")'));
  const branch = dispatch.slice(0, dispatch.indexOf('continue;', dispatch.indexOf('chatPlaceCanvasImage')) + 10);
  assert.match(branch, /await this\.chatImageStart\.chatPlaceCanvasImage\(\s*action\.direction,\s*options\.work,\s*result\.message\s*\)/);
  assert.doesNotMatch(branch, /skip_unavailable/, 'no placeholder for place_image');
  assert.match(methodOf(IMAGE_START_SRC, 'chatPlaceCanvasImage'), /work\.canvasImage = found\.placed/);
  assert.match(methodOf(IMAGE_START_SRC, 'chatPlaceCanvasImage'), /findCanvas\(/);
  const labels = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences', 'visual-map', 'chat-action-label.ts'), 'utf8');
  assert.match(labels, /case "place_image":\s*return t\("ui\.map_chat_do_place_image_0"/);
});

test('place_image: the chain ports carry imageExists and the finder ports carry the canvas seams', () => {
  assert.match(methodOf(TURNS_SRC, 'chainPorts'), /imageExists: id => !!findAnnotatedImage\(map\.session\(\)\.map\?\.canvasItems \?\? \[\], id\)/);
  assert.match(TURNS_SRC, /canvasPreflight: \(block, model\) => this\.images\.canvasRefusal\(block\)/);
  assert.match(TURNS_SRC, /writeCanvas: \(block, _candidate, file, alive\) => this\.images\.writeCanvas\(block, file, alive\)/);
});

// The picture writes live in chat-image-writes.ts: one write frame (soloStep) for the canvas picture and the card picture.
const WRITES_SRC = fsOf.readFileSync(pathOf.join(__dirname, '..', 'experiences', 'visual-map', 'chat-image-writes.ts'), 'utf8');
test('place_image: the canvas write is one plugin.mutate, one pushSolo, with the web note, and is fenced before and inside the write', () => {
  const write = methodOf(WRITES_SRC, 'writeCanvas');
  const frame = methodOf(WRITES_SRC, 'soloStep');
  assert.equal((write.match(/this\.soloStep\(/g) ?? []).length, 1, 'one write frame');
  assert.equal((frame.match(/\.mutate\(/g) ?? []).length, 1);
  assert.equal((frame.match(/\.pushSolo\(/g) ?? []).length, 1);
  assert.equal((write.match(/\.commit\(/g) ?? []).length, 1);
  assert.match(write, /t\("ui\.canvas_image_web_note_0", block\.query\)/);
  assert.match(write, /convertToAnnotatedImage\(/);
  assert.equal((write.match(/stale\(\)/g) ?? []).length >= 2, true, 'checked before and inside the write');
  assert.match(write, /canvasImageSpot\(/);
  assert.match(methodOf(WRITES_SRC, 'canvasRefusal'), /canEditItems\(\)/);
  assert.match(VIEW_SRC, /canEditItems: \(\) => this\.canvasItemEdits\.canEditCanvasItems\(\)/);
});

test('place_image: settledLine words a canvas block as the canvas picture, not as cards', () => {
  const { settledLine } = load('experiences/visual-map/map-chat.ts', { obsidian: { ...obsidian, Keymap: {}, setIcon() {} } });
  const { t } = load('i18n.ts');
  const block = over => ({ query: 'barn', nodeId: '', nodeTitle: '', canvas: true, state: 'ready', items: [{ candidate: { url: 'https://e.org/a.png', title: 'A' }, inserted: 'A' }], ...over });
  const line = blocks => ({ status: 'done', text: 'x', imageGroup: blocks });
  const done = settledLine(line([block()]));
  assert.equal(done.status, 'done');
  assert.equal(done.text, t('ui.map_chat_line_canvas_image_done'));
  const missed = settledLine(line([block({ state: 'empty', items: [] })]));
  assert.equal(missed.status, 'skipped');
  assert.equal(missed.text, t('ui.map_chat_line_canvas_image_missed'));
  const stopped = settledLine(line([block({ state: 'stopped', items: [] })]));
  assert.equal(stopped.status, 'skipped');
  for (const file of ['zh-TW', 'en', 'zh-CN']) assert.match(require('node:fs').readFileSync(`i18n/${file}.ts`, 'utf8'), /"ui\.map_chat_note_images_stopped"/, file);
  assert.equal(stopped.text, t('ui.map_chat_note_images_stopped'), 'a stopped canvas search does not say nothing was found');
  assert.notEqual(stopped.text, missed.text);
  assert.equal(settledLine(line([block({ state: 'failed', items: [] })])).status, 'failed');
  const cards = settledLine(line([block({ canvas: undefined, nodeId: 'a', nodeTitle: 'A' })]));
  assert.notEqual(cards.text, t('ui.map_chat_line_canvas_image_done'), 'a card block keeps the card wording');
  assert.equal(settledLine(line([block({ state: 'searching', items: [] })])).status, 'done', 'still searching: progress line');
});

test('place_image: buildImageResult says the canvas wording in the head and shows the words, not a card title', () => {
  const build = methodOf(CHAT_IMAGES_SRC, 'buildImageResult');
  assert.match(build, /blocks\.every\(block => block\.canvas\)\s*\?\s*placed\s*\?\s*t\("ui\.map_chat_images_canvas_done"\)\s*:\s*\(imageCheckWords\(blocks\[0\]\) \?\? t\(canvasMissedKey\(blocks\)\)\)/);
  assert.match(build, /block\.canvas \? block\.query : block\.nodeTitle/);
  assert.match(build, /current\.nodeTitle \|\| current\.query/, 'a searching canvas block names its words');
});

test('place_image write (behaviour): one transaction adds an annotated image with the web note; one undo takes it back, redo returns it; a stale map or a dead alive() writes nothing', async () => {
  const h = await harness();
  const before = plain(await h.saved());
  h.view.history.push({ undo: async () => {}, redo: async () => {}, label: 'earlier' });
  const block = { query: 'red barn', nodeId: '', nodeTitle: '', canvas: true, mapPath: MAP, mapId: 'map-a', state: 'searching', items: [] };
  const file = { name: 'barn.png', data: PNG.buffer.slice(0) };
  const stale = await h.view.chatTurns.images.writeCanvas({ ...block, mapId: 'other' }, file, () => true);
  assert.equal(stale.ok, false);
  const dead = await h.view.chatTurns.images.writeCanvas(block, file, () => false);
  assert.equal(dead.ok, false);
  assert.deepEqual(plain(await h.saved()), before, 'a refused write leaves the map as it was');
  const written = await h.view.chatTurns.images.writeCanvas(block, file, () => true);
  assert.equal(written.ok, true);
  const added = (await h.saved()).canvasItems.find(i => i.id === written.id);
  assert.equal(added.kind, 'annotated-image');
  assert.match(added.note, /red barn/);
  assert.equal(h.view.history.undoEntry.label, 'AI picture on the canvas');
  await h.view.historyTravel.travel(false);
  assert.deepEqual(plain(await h.saved()), before, 'one undo step takes the picture back');
  assert.equal(h.view.history.undoEntry.label, 'earlier');
  await h.view.historyTravel.travel(true);
  assert.ok((await h.saved()).canvasItems.some(i => i.id === written.id), 'redo brings it back');
});

for (const [name, flag] of [['paired region with the flag', true], ['converted paired region (no flag)', false]])
  test(`map chat picture placement refuses a Living Node card (${name}): no detail write, bytes unchanged`, async () => {
    const h = await harness();
    const node = h.view.map.nodes.find(n => n.id === h.ids.a);
    let text = h.contents.get(node.path);
    if (flag) text = text.replace(/^---\n/, '---\nai-card: true\n');
    h.contents.set(node.path, `${text.replace(/\s*$/, '\n')}\n<!-- vam-living-node:begin v1 -->\nregion\n<!-- vam-living-node:end v1 -->\n`);
    const before = h.contents.get(node.path);
    const block = { query: 'q', nodeId: node.id, nodeTitle: node.title, canvas: false, mapPath: MAP, mapId: 'map-a', state: 'searching', items: [] };
    const candidate = { url: 'https://example.org/a.png', title: 'A', source: 'https://example.org' };
    const placed = await h.view.chatTurns.images.placeNow(block, candidate, () => true);
    assert.equal(placed.ok, false);
    assert.equal(h.contents.get(node.path), before, 'the detail write is refused');
  });

// ---- G06a: move_anchor is a plan, written once on confirmation -----------------------------------------------------------

const moveAnchor = (anchorId, x, y, imageId = 'img1') => ({ kind: 'move_anchor', imageId, anchorId, x, y });
const settled = h => until(() => h.chat.calls.filter(c => c[0] === 'settle').length >= 2);
const posOf = async (h, id = 'old1') => plain((await h.image()).anchors.find(a => a.id === id)?.at);

test('G06a: a suggested move waits as a plan, writes nothing (map file, undo stack) until Apply, then moves the anchor once', async () => {
  const h = await harness(); h.select('img1');
  h.control.reply = async () => ({ reply: 'Chuck is lower', actions: [moveAnchor('old1', 0.6, 0.7)], rejected: [] });
  const fileBefore = h.contents.get(MAP);
  await h.send('the Chuck anchor is misplaced');
  assert.equal(h.chat.plans.length, 1);
  assert.equal(h.chat.plans[0].reasons.length, 1);
  assert.deepEqual(await posOf(h), { kind: 'image-2d', x: 0.1, y: 0.1 }, 'pending: not moved');
  assert.equal(h.contents.get(MAP), fileBefore, 'pending: Map.md is untouched');
  assert.equal(h.view.history.undoEntry, undefined, 'pending: nothing on the undo stack');
  h.chat.plans[0].apply(); await settled(h);
  assert.deepEqual(await posOf(h), { kind: 'image-2d', x: 0.6, y: 0.7 });
  assert.equal((await h.image()).anchors.length, 1);
  assert.equal(h.chat.lines.at(-1).filter(l => l.status === 'failed').length, 0);
});

test('G06a: Cancel on a suggested move writes nothing', async () => {
  const h = await harness(); h.select('img1');
  h.control.reply = async () => ({ reply: 'r', actions: [moveAnchor('old1', 0.6, 0.7)], rejected: [] });
  await h.send('x');
  const fileBefore = h.contents.get(MAP);
  h.chat.plans[0].cancel();
  assert.deepEqual(await posOf(h), { kind: 'image-2d', x: 0.1, y: 0.1 });
  assert.equal(h.contents.get(MAP), fileBefore);
  assert.equal(h.view.history.undoEntry, undefined);
});

test('G06a (counter-example): move_anchor is never applied directly: "apply at once" and auto-apply both still wait for confirmation', async () => {
  for (const mode of ['direct', 'auto']) {
    const h = await harness(); h.select('img1');
    if (mode === 'direct') h.view.chatTurns.control.chatImageMode = () => 'direct'; else h.view.chatTurns.state.chatAutoApply = true;
    h.control.reply = async () => ({ reply: 'r', actions: [moveAnchor('old1', 0.6, 0.7)], rejected: [] });
    await h.send('x');
    assert.equal(h.chat.plans.length, 1, mode);
    assert.deepEqual(await posOf(h), { kind: 'image-2d', x: 0.1, y: 0.1 }, mode);
    assert.equal(h.view.history.undoEntry, undefined, mode);
  }
});

test('G06a: the applied move is one undo step: undo restores the old position, redo moves it again', async () => {
  const h = await harness(); h.select('img1');
  h.view.history.push({ undo: async () => {}, redo: async () => {}, label: 'earlier' });
  h.control.reply = async () => ({ reply: 'r', actions: [moveAnchor('old1', 0.6, 0.7)], rejected: [] });
  await h.send('x');
  const before = plain(await h.saved());
  h.chat.plans[0].apply(); await settled(h);
  const after = plain(await h.saved());
  assert.equal(h.view.history.undoEntry.label, 'AI chat reply');
  await h.view.historyTravel.travel(false);
  assert.deepEqual(plain(await h.saved()), before, 'one undo restores the old position');
  assert.equal(h.view.history.undoEntry.label, 'earlier');
  await h.view.historyTravel.travel(true);
  assert.deepEqual(plain(await h.saved()), after);
});

test('G06a (counter-example): an anchor deleted, an image deleted or an image turned plain while the plan waits is stale: Apply writes nothing', async () => {
  const cases = {
    'anchor deleted': items => items.map(i => i.id === 'img1' ? { ...i, anchors: [] } : i),
    'image deleted': items => items.filter(i => i.id !== 'img1'),
    'image turned plain': items => items.map(i => i.id === 'img1' ? { id: 'img1', kind: 'image', path: i.path, x: i.x, y: i.y, w: i.w, h: i.h } : i)
  };
  for (const [name, change] of Object.entries(cases)) {
    const h = await harness(); h.select('img1');
    h.control.reply = async () => ({ reply: 'r', actions: [moveAnchor('old1', 0.6, 0.7)], rejected: [] });
    await h.send('x');
    await h.edit(change);
    const fileBefore = h.contents.get(MAP);
    h.view.history.undoEntry = undefined;
    h.chat.plans[0].apply(); await settled(h);
    assert.equal(h.contents.get(MAP), fileBefore, `${name}: Map.md is not written`);
    assert.equal(h.view.history.undoEntry, undefined, `${name}: no undo step`);
    assert.deepEqual(statuses(h.chat.lines.at(-1).filter(l => /^(Skipped|Done)/.test(l.text))), ['skipped'], name);
  }
});

test('G06a (counter-example): the picture replaced by another file under the same id while the plan waits is stale: Apply writes nothing', async () => {
  const h = await harness(); h.select('img1');
  h.control.reply = async () => ({ reply: 'r', actions: [{ ...moveAnchor('old1', 0.6, 0.7), imageRef: 'attachments/a.png' }], rejected: [] });
  await h.send('x');
  await h.edit(items => items.map(i => i.id === 'img1' ? { ...i, path: 'attachments/b.png' } : i));
  const fileBefore = h.contents.get(MAP);
  h.chat.plans[0].apply(); await settled(h);
  assert.equal(h.contents.get(MAP), fileBefore, 'Map.md is not written');
  assert.equal(h.view.history.undoEntry, undefined, 'no undo step');
  assert.deepEqual(await posOf(h), { kind: 'image-2d', x: 0.1, y: 0.1 });
  assert.deepEqual(statuses(h.chat.lines.at(-1).filter(l => /^(Skipped|Done)/.test(l.text))), ['skipped']);
});

test('G06a (counter-example): an anchor that has no 2D position is skipped, never "done" without moving', async () => {
  const items = [ANNOTATED({ anchors: [{ id: 'old1', at: { kind: 'image-3d', x: 1, y: 2, z: 3 }, note: 'Chuck' }] }), PLAIN()];
  const h = await harness({ items });
  const lines = await h.apply([{ kind: 'move_anchor', imageId: 'img1', anchorId: 'old1', x: 0.6, y: 0.7 }]);
  assert.deepEqual(statuses(lines), ['skipped'], JSON.stringify(lines));
  assert.equal(h.view.history.undoEntry, undefined);
});

// ---- G06b: the on-canvas preview of a suggested move_anchor ------------------------------------------------------------
const movePlanned = async (action = moveAnchor('old1', 0.6123, 0.7)) => {
  const h = await harness(); const el = canvas(h); h.select('img1');
  h.control.reply = async () => ({ reply: 'Chuck is lower', actions: [action], rejected: [] });
  await h.send('the Chuck anchor is misplaced');
  return { h, el, card: h.chat.plans[0] };
};
const moveTargets = el => dom.findAll(el, i => i.hasClass?.('is-move-target'));
const moveLinks = el => dom.findAll(el, i => i.hasClass?.('vam-anchor-move-link'));
const lineOf = el => dom.findAll(moveLinks(el)[0], i => i.tag === 'line')[0]?.attrs;

test('G06b preview: a pending move_anchor draws a dashed marker at the suggested spot and a light link to the unmoved anchor, with a text equivalent', async () => {
  const { h, el } = await movePlanned();
  assert.equal(moveTargets(el()).length, 1, 'one dashed marker');
  const [mark] = moveTargets(el());
  assert.equal(mark.tag, 'span'); assert.ok(mark.hasClass('is-preview')); assert.equal(mark.children.length, 0, 'a fixed span');
  assert.deepEqual(plain([mark.style.left, mark.style.top]), ['61.23%', '70%']);
  assert.equal(moveLinks(el()).length, 1, 'one link');
  assert.deepEqual(plain(lineOf(el())), { x1: '10', y1: '10', x2: '61.23', y2: '70' });
  const real = solid(el());
  assert.equal(real.length, 1); assert.deepEqual(plain([real[0].style.left, real[0].style.top]), ['10%', '10%'], 'the real anchor stays where it is');
  assert.equal(countText(el()), '1 anchor(s)', 'a move adds no anchor to the count');
  assert.equal(el().attrs['aria-label'], 'Image: Cow cuts. Plan preview: 1 anchor(s) would move.');
  assert.deepEqual(await posOf(h), { kind: 'image-2d', x: 0.1, y: 0.1 }, 'the data is not moved');
  assert.equal(h.view.history.undoEntry, undefined);
  h.view.mapCanvas.stageEl = dom.element('div'); h.view.canvasImageLayer.renderCanvasItems();
  const again = dom.find(h.view.mapCanvas.stageEl, i => i.hasClass?.('is-annotated'));
  assert.equal(moveTargets(again).length, 1, 'a full redraw keeps the preview'); assert.equal(moveLinks(again).length, 1);
});

test('G06b apply: Apply takes the preview away and moves the anchor once; one undo restores it', async () => {
  const { h, el, card } = await movePlanned();
  h.view.history.push({ undo: async () => {}, redo: async () => {}, label: 'earlier' });
  const before = plain(await h.saved());
  card.apply(); await settled(h);
  assert.equal(moveTargets(el()).length, 0); assert.equal(moveLinks(el()).length, 0); assert.equal(h.view.planPreview.current, null);
  assert.deepEqual(await posOf(h), { kind: 'image-2d', x: 0.6123, y: 0.7 });
  assert.equal(el().attrs['aria-label'], 'Image: Cow cuts');
  await h.view.historyTravel.travel(false);
  assert.deepEqual(plain(await h.saved()), before, 'one undo restores the old position');
  assert.equal(h.view.history.undoEntry.label, 'earlier');
});

test('G06b (counter-example): Cancel, the next message, abort and a map switch clear the preview with zero writes; a picture change keeps it', async () => {
  let o = await movePlanned(); let file = o.h.contents.get(MAP);
  o.card.cancel();
  assert.equal(moveTargets(o.el()).length + moveLinks(o.el()).length, 0, 'cancelled'); assert.equal(o.h.contents.get(MAP), file); assert.equal(o.h.view.history.undoEntry, undefined);
  o = await movePlanned(); file = o.h.contents.get(MAP); o.h.chat.isBusy = false;
  o.h.control.reply = async () => ({ reply: 'No change', actions: [], rejected: [] });
  await o.h.send('and then?');
  assert.equal(moveTargets(o.el()).length + moveLinks(o.el()).length, 0, 'next message'); assert.equal(o.h.contents.get(MAP), file); assert.equal(o.h.view.history.undoEntry, undefined);
  o = await movePlanned(); file = o.h.contents.get(MAP); o.h.view.chatTurns.control.abortMapChat();
  assert.equal(moveTargets(o.el()).length + moveLinks(o.el()).length, 0, 'aborted'); assert.equal(o.h.contents.get(MAP), file);
  o = await movePlanned(); file = o.h.contents.get(MAP);
  o.h.view.map = { ...o.h.view.map, id: 'map-b' }; o.h.view.chatWindow.placeChatPanel = () => {}; o.h.view.chatWindow.syncChatNarrow = () => {};
  o.h.view.mountMapChat(dom.element('div'), dom.element('div'));
  assert.equal(moveTargets(o.el()).length + moveLinks(o.el()).length, 0, 'map switched'); assert.equal(o.h.view.planPreview.current, null); assert.equal(o.h.contents.get(MAP), file);
  o = await movePlanned(); o.h.view.chatPicture.setChatImage('img2');
  assert.equal(moveTargets(o.el()).length, 1, 'picture change: the plan is still pending');
});

test('G06b (counter-example): the anchor deleted while the preview is up: no marker, no link, nothing throws; Apply is skipped and writes nothing', async () => {
  const { h, el, card } = await movePlanned();
  await h.edit(items => items.map(i => i.id === 'img1' ? { ...i, anchors: [] } : i));
  h.view.mapCanvas.stageEl = dom.element('div'); h.view.canvasImageLayer.renderCanvasItems(); h.view.planPreview.syncImages();
  const again = dom.find(h.view.mapCanvas.stageEl, i => i.hasClass?.('is-annotated'));
  assert.equal(moveTargets(again).length, 0); assert.equal(moveLinks(again).length, 0);
  assert.equal(again.attrs['aria-label'], 'Image: Cow cuts', 'no phantom move in the text');
  const file = h.contents.get(MAP);
  card.apply(); await settled(h);
  assert.equal(h.contents.get(MAP), file); assert.equal(h.view.history.undoEntry, undefined);
  assert.equal(h.view.planPreview.current, null); void el;
});

test('G06b (counter-example): the preview is a drawing only: the map, file, share snapshot and export hold no marker, link or suggested position; a hostile coordinate stays a clamped number', async () => {
  const { h, el } = await movePlanned();
  const has = value => /0\.6123|is-move-target|vam-anchor-move-link/.test(JSON.stringify(value ?? null));
  assert.equal(has(h.view.map), false, 'map');
  await h.view.mapWrite.persist(); assert.equal(has([...h.contents.values()]), false, 'files on disk');
  const snapshot = h.view.mapExport.shareSnapshot();
  assert.equal(has({ map: snapshot.map, notes: [...snapshot.notes.values()].map(n => n.title) }), false, 'share');
  const source = h.view.mapExport.mapExportSource();
  assert.equal(has([...source.texts()].map(t => dom.texts(t))), false, 'export');
  h.view.planPreview.current = { token: h.view.chatTurns.conversation.planToken, anchors: [], moves: [{ imageId: 'img1', anchorId: 'old1', x: 9, y: -4 }, { imageId: 'img1', anchorId: 'old1', x: Number.NaN, y: 0 }] };
  h.view.planPreview.syncImages();
  assert.equal(moveTargets(el()).length, 1, 'only the finite one is drawn');
  assert.deepEqual(plain([moveTargets(el())[0].style.left, moveTargets(el())[0].style.top]), ['100%', '0%']);
});

test('G06b (counter-example): the picture file replaced while the preview is up: no marker, no link and no mention in the label, as Apply would skip it', async () => {
  const { h } = await movePlanned({ ...moveAnchor('old1', 0.6123, 0.7), imageRef: 'attachments/a.png' });
  assert.equal(moveTargets(dom.find(h.view.mapCanvas.stageEl, i => i.hasClass?.('is-annotated'))).length, 1, 'same file: drawn');
  await h.edit(items => items.map(i => i.id === 'img1' ? { ...i, path: 'attachments/other.png' } : i));
  h.view.mapCanvas.stageEl = dom.element('div'); h.view.canvasImageLayer.renderCanvasItems();
  const again = dom.find(h.view.mapCanvas.stageEl, i => i.hasClass?.('is-annotated'));
  assert.equal(moveTargets(again).length, 0); assert.equal(moveLinks(again).length, 0);
  assert.equal(again.attrs['aria-label'], 'Image: Cow cuts');
});

// ---- A4 wiring: the picture check of a place_image (port, wording of the codes, retry, the estimate) ----
test('A4 port: the view looks at a picture with the user message as the request, builds the data URL without Buffer, and a provider error rejects', async () => {
  const h = await harness();
  const asked = [];
  h.plugin.checkImageSuitability = async (request, run) => { asked.push({ request, run }); return { fits: true }; };
  const findArgs = [];
  h.view.chatTurns.imageFinder.findCanvas = async (...args) => { findArgs.push(args); return { skipped: 'ui.map_chat_skip_unavailable' }; };
  await h.view.chatTurns.imagesStart.chatPlaceCanvasImage('back muscles anatomy', undefined, 'show the back muscles so I can name each one');
  assert.equal(findArgs[0][5], 'show the back muscles so I can name each one', 'this search carries its own message through findCanvas');
  // After research or the sources were read, a button's sentence (the model wrote it) is not taken for the user's; a typed one is.
  for (const flag of ['chatStartedResearch', 'chatReadsSources']) {
    const { state } = h.view.chatTurns; state[flag] = true; state.typedWords.clear();
    const request = async () => { await h.view.chatTurns.imagesStart.chatPlaceCanvasImage('back muscles anatomy', undefined, 'show the back'); return findArgs.at(-1)[5]; };
    assert.equal(await request(), ''); state.typedWords.add('show the back'); assert.equal(await request(), 'show the back'); state[flag] = false;
  }
  const signal = new AbortController().signal;
  const verdict = await h.view.chatTurns.images.look({ query: 'back muscles anatomy', request: 'show the back muscles so I can name each one', model: 'claude:confirmed', mime: 'image/png', data: PNG.buffer.slice(0), signal });
  assert.deepEqual(plain(verdict), { fits: true });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].request.query, 'back muscles anatomy');
  assert.equal(asked[0].request.request, 'show the back muscles so I can name each one', 'the purpose is the user message, not the search words');
  assert.equal(asked[0].request.usageMapPath, MAP);
  assert.match(asked[0].request.imageDataUrl, /^data:image\/png;base64,/);
  assert.equal(asked[0].run.signal, signal);
  h.plugin.checkImageSuitability = async () => { throw new Error('provider down'); };
  await assert.rejects(() => h.view.chatTurns.images.look({ query: 'q', request: 'q', model: 'claude:confirmed', mime: 'image/png', data: PNG.buffer.slice(0), signal }), /provider down/);
  assert.doesNotMatch(methodOf(WRITES_SRC, 'look'), /(?<!Array)Buffer/);
});

test('L3: a downloaded picture that cannot be decoded is unreadable (the next one is tried); a Stop still rejects and a provider error still rejects', async () => {
  const h = await harness();
  let asked = 0;
  h.plugin.checkImageSuitability = async () => { asked++; return { fits: true }; };
  const look = signal => h.view.chatTurns.images.look({ query: 'q', request: 'q', model: 'claude:confirmed', mime: 'image/png', data: PNG.buffer.slice(0), signal });
  h.control.imageBroken = true;
  assert.deepEqual(plain(await look(new AbortController().signal)), { unreadable: true });
  assert.equal(asked, 0, 'no call is made for a picture that cannot be read');
  h.control.imageBroken = false;
  const stopped = new AbortController(); stopped.abort();
  await assert.rejects(() => look(stopped.signal), /cancelled/);
  assert.equal(asked, 0);
  h.plugin.checkImageSuitability = async () => { throw new Error('provider down'); };
  await assert.rejects(() => look(new AbortController().signal), /provider down/);
});

test('A4 port: a model that cannot read pictures is told so before the search, with zero calls', async () => {
  const h = await harness({ caps: { imageInput: undefined } });
  let calls = 0;
  h.plugin.checkImageSuitability = async () => { calls++; return { fits: true }; };
  const refusal = h.view.chatTurns.images.lookRefusal('claude:confirmed');
  assert.equal(refusal, require('./support.cjs').load('i18n.ts').t('ui.map_chat_image_look_unsupported'));
  assert.equal(h.view.chatTurns.imageFinder.ports.canvasPreflight({ mapPath: MAP, mapId: 'map-a' }, 'claude:confirmed'), refusal, 'the finder preflight (before the search) carries it');
  await assert.rejects(() => h.view.chatTurns.images.look({ query: 'q', request: 'q', model: 'claude:confirmed', mime: 'image/png', data: PNG.buffer.slice(0), signal: new AbortController().signal }));
  assert.equal(calls, 0);
  const capable = await harness();
  assert.equal(capable.view.chatTurns.images.lookRefusal('claude:confirmed'), null);
});

test('A4 model: a look and the preflight use the model that was confirmed, not the one the chat shows now', async () => {
  const h = await harness();
  const asked = [];
  h.plugin.checkImageSuitability = async request => { asked.push(request); return { fits: true }; };
  h.plugin.settings.cliModel = 'claude:changed-later';
  h.control.capModels.length = 0;
  const signal = new AbortController().signal;
  await h.view.chatTurns.images.look({ query: 'q', request: 'r', model: 'claude:confirmed', mime: 'image/png', data: PNG.buffer.slice(0), signal });
  assert.equal(asked[0].model, 'claude:confirmed');
  assert.deepEqual(h.control.capModels, ['claude:confirmed'], 'the capability lookup is for the confirmed model too');
  h.control.capModels.length = 0;
  h.view.chatTurns.images.lookRefusal('claude:confirmed');
  assert.deepEqual(h.control.capModels, ['claude:confirmed']);
});

test('A4 wording: each code of a canvas search has its own sentence, in the line, the head, the row and the record', () => {
  const { settledLine, imageCheckWords } = load('experiences/visual-map/map-chat.ts', { obsidian: { ...obsidian, Keymap: {}, setIcon() {} } });
  const { t } = load('i18n.ts');
  const block = over => ({ query: 'back', nodeId: '', nodeTitle: '', canvas: true, state: 'empty', items: [], ...over });
  const line = blocks => ({ status: 'done', text: 'x', imageGroup: blocks });
  const zh = require('node:fs').readFileSync('i18n/zh-TW.ts', 'utf8');
  const zhText = key => JSON.parse(zh.match(new RegExp(`"${key}":\\s*(".*")`))[1]);
  assert.equal(settledLine(line([block({ code: 'none-fits', looked: 3 })])).text, t('ui.map_chat_images_none_fit_0', 3));
  assert.equal(zhText('ui.map_chat_images_none_fit_0'), '看了 {0} 張圖，都看不清楚需要的部位，所以沒有放圖。可以換個說法再找，或貼上你自己的圖。');
  assert.equal(settledLine(line([block({ code: 'none-fits' })])).text, t('ui.map_chat_images_none_fit'), 'no count known: wording without a number');
  assert.doesNotMatch(t('ui.map_chat_images_none_fit'), /\d/);
  const timeout = settledLine(line([block({ state: 'failed', code: 'check-timeout' })]));
  assert.equal(timeout.text, t('ui.map_chat_images_check_timeout'));
  assert.equal(timeout.status, 'failed');
  assert.equal(zhText('ui.map_chat_images_check_timeout'), '確認圖片時等太久，沒有放圖。');
  assert.equal(settledLine(line([block({ state: 'failed', code: 'check-failed' })])).text, t('ui.map_chat_images_check_failed'));
  assert.equal(zhText('ui.map_chat_images_check_failed'), '確認圖片時發生錯誤，沒有放圖。');
  assert.equal(settledLine(line([block({ state: 'empty' })])).text, t('ui.map_chat_line_canvas_image_missed'), 'no code: as before');
  assert.equal(imageCheckWords(block({})), undefined);
  assert.equal(zhText('ui.map_chat_images_looking'), '正在確認圖片看不看得清楚各部位…');
  for (const file of ['zh-TW', 'zh-CN', 'en'])
    for (const key of ['image_look_unsupported', 'images_looking', 'images_none_fit_0', 'images_none_fit', 'images_check_timeout', 'images_check_failed'])
      assert.match(require('node:fs').readFileSync(`i18n/${file}.ts`, 'utf8'), new RegExp(`"ui\\.map_chat_${key}"`), `${file} ${key}`);
  // The failed row and the saved record use the same words; the code and the looking flag are kept by settle and drawn.
  assert.match(methodOf(CHAT_IMAGES_SRC, 'buildImageResult'), /imageCheckWords\(block\)/);
  assert.match(methodOf(CHAT_IMAGES_SRC, 'buildImageResult'), /current\.looking\s*\?\s*t\("ui\.map_chat_images_looking"\)/);
  assert.match(methodOf(CHAT_SRC, 'settleImages'), /patch: ImagePatch\)[\s\S]*settleImages\(block, patch\)/);
  assert.match(fsOf.readFileSync(pathOf.join(__dirname, '..', 'experiences', 'visual-map', 'chat-search-blocks.ts'), 'utf8'), /type ImagePatch = [^;]*"code"[\s\S]*Object\.assign\(block, patch\)/);
  assert.match(fsOf.readFileSync(pathOf.join(__dirname, '..', 'experiences', 'visual-map', 'map-chat-turn-record.ts'), 'utf8'), /imageCheckWords\(block\)/);
  assert.match(methodOf(CONTROL_SRC, 'settleChatImages'), /"code"/);
});

test('A4 retry: the two retryable codes give the message the existing retry button; none-fits and a restored (stale) message do not', () => {
  const src = methodOf(fsOf.readFileSync(pathOf.join(__dirname, '..', 'experiences', 'visual-map', 'chat-task-detail.ts'), 'utf8'), 'canRetry');
  assert.match(src, /retryableCheck\(message\)/);
  const check = CHAT_TYPES_SRC.match(/const retryableCheck = [\s\S]*?;\n/)[0];
  assert.match(check, /!message\.stale/);
  assert.match(check, /check-timeout/);
  assert.match(check, /check-failed/);
  assert.doesNotMatch(check, /none-fits/);
});

// ---- image root: the picture is a root topic, its parts are its children, the purpose stays on the root ----
const rootActions = (extra = {}, count = 3) => [
  { kind: 'add_child', parentId: '', title: 'Back muscles', summary: '', ref: 'root', imageId: 'img1', question: 'WRITTEN BY THE MODEL', ...extra },
  ...Array.from({ length: count }, (_, i) => `t${i + 1}`).map(ref => ({ kind: 'add_child', parentId: 'new:root', title: `Part ${ref}`, summary: '', ref })),
  addAnchor('p1', 0.2, 0.3, 'one'), addAnchor('p2', 0.7, 0.3, 'two'),
  link('anchor:p1', 'new:t1'), link('anchor:p2', 'new:t2')
];
const PURPOSE = 'Teach me the back muscles for rowing';
const applyRoot = (h, actions = rootActions(), message = PURPOSE) => h.view.chatTurns.replyLoop.applyMapChatActions({ actions, rejected: [], message }, { mdHashes: {}, topicHashes: {} });

test('image root: a reply with the picture card, three parts (one without an anchor), anchors and links makes one root with the parts as children, the purpose on the root, docked and a clean ring', async () => {
  const h = await harness();
  const before = new Set(h.view.map.nodes.map(n => n.id));
  const lines = await applyRoot(h);
  assert.ok(lines.every(l => l.status === 'done'), JSON.stringify(lines));
  const made = fresh(h, before);
  assert.equal(made.length, 4);
  const image = await h.image();
  const root = made.find(n => n.id === image.topicId);
  assert.ok(root, 'image.topicId is the root');
  assert.equal(made.filter(n => n.parentId === null).length, 1, 'one root node');
  assert.equal(root.parentId, null);
  const parts = made.filter(n => n.parentId === root.id);
  assert.equal(parts.length, 3, 'the parts are its children');
  assert.equal(h.view.notes.get(root.id).prompt, PURPOSE, 'the purpose is the user\'s own message');
  assert.ok(!JSON.stringify(plain(h.view.notes.get(root.id))).includes('WRITTEN BY THE MODEL'), 'never what the model wrote');
  const bar = replayRoot.imageRootBar(image);
  assert.deepEqual([root.x, root.y], [bar.x, bar.y], 'the root is docked on the picture');
  const imageBox = { x: image.x, y: image.y, w: image.w, h: image.h };
  const members = replayRing.ringMembers(h.view.map.canvasItems, h.view.map.nodes);
  assert.deepEqual(plain(members.map(m => m.topicId).sort()), plain(parts.map(n => n.id).sort()), 'every part is a ring member, the root is not');
  for (const part of parts) assert.ok(!hitBox(boxOf(h, part), imageBox), 'a part does not cover the picture');
  const cards = members.map(m => { const n = h.view.map.nodes.find(x => x.id === m.topicId); return { id: n.id, x: n.x, y: n.y, w: n.width ?? 280, h: h.view.mapLayout.cardHeightOf(n.id) ?? 120, anchorX: m.x, anchorY: m.y }; });
  assert.deepEqual(plain(replayRing.ringViolations(imageBox, cards, { memberCount: cards.length })), [], 'ringViolations: none');
});

test('image root: one undo takes the whole reply back (root, parts, topicId, anchors) and redo brings it back', async () => {
  const h = await harness();
  const beforeSaved = plain(await h.saved());
  h.view.history.push({ undo: async () => {}, redo: async () => {}, label: 'earlier' });
  // Four parts: five new cards are a held batch; two to four new cards cannot be undone in this harness at all (see the report).
  assert.ok((await applyRoot(h, [...rootActions({}, 4), addAnchor('p3', 0.4, 0.8, 'three'), link('anchor:p3', 'new:t3')])).every(l => l.status === 'done'));
  const afterSaved = plain(await h.saved());
  assert.ok(afterSaved.canvasItems.find(i => i.id === 'img1').topicId);
  assert.equal(h.view.history.undoEntry.label, 'AI chat reply');
  await h.view.historyTravel.travel(false);
  assert.deepEqual(plain(await h.saved()), beforeSaved, 'one undo restores the map');
  assert.equal(h.view.history.undoEntry.label, 'earlier');
  await h.view.historyTravel.travel(true);
  assert.deepEqual(plain(await h.saved()), afterSaved, 'redo brings it back');
});

test('image root: a picture that got a root meanwhile skips the action and overwrites nothing', async () => {
  const h = await harness();
  await h.edit(items => items.map(i => i.id === 'img1' ? { ...i, topicId: h.ids.a } : i));
  const nodesBefore = h.view.map.nodes.length;
  const lines = await applyRoot(h, [rootActions()[0]]);
  assert.equal(lines[0].status, 'skipped', JSON.stringify(lines));
  assert.equal((await h.image()).topicId, h.ids.a, 'the first root is kept');
  assert.equal((await h.saved()).nodes.length, nodesBefore, 'no card was made');
  assert.equal(h.view.notes.get(h.ids.a).prompt === PURPOSE, false, 'its note is not overwritten');
});

test('image root: on a picture that already has an anchor link, the map in memory is the text that is read back (another key order would look like an outside edit and clear the undo history)', async () => {
  const h = await harness();
  await h.edit(items => items.map(i => i.id === 'img1' ? { ...i, relations: [{ kind: 'related', from: 'old1', to: h.ids.a }] } : i));
  assert.equal((await applyRoot(h, [rootActions()[0]]))[0].status, 'done');
  const image = await h.image();
  assert.ok(image.topicId && image.relations.length === 1);
  assert.equal(JSON.stringify(h.view.map.canvasItems.find(i => i.id === 'img1')), JSON.stringify(image));
});
