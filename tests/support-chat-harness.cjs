'use strict';
// A real map view with a chat panel that only notes what it is told: what the AI answers is `control.reply`.

const { load, fixture, DEFAULT_SETTINGS, normalizeReasoningLevel, obsidian, core, withExpansionCoordinator } = require('./support.cjs');
const dom = require('./support-dom.cjs');

const MAP = 'Agent Workspace/Topics/map-a/Map.md';

function fakeChat() {
  const chat = {
    draft: '', isBusy: false, calls: [], turnsList: [], plans: [], lines: [], transcriptList: [], transcript: () => chat.transcriptList,
    attachments: () => [], currentNote: () => null, turns: () => [], pendingPlan: () => chat.plans.find(p => p.state === 'pending') ?? null,
    begin(message, origin) { chat.isBusy = true; const turn = { message, origin, assistant: {} }; chat.turnsList.push(turn); chat.transcriptList.push({ role: 'user', text: message, origin }); chat.calls.push(['begin', message]); return turn; },
    hasTurn: turn => chat.turnsList.includes(turn),
    retract(turn) { chat.isBusy = false; return chat.turnsList.includes(turn); },
    setStage() {}, clearSlow() {}, showSlow() {}, refreshSpeaker() {}, addOpening() {}, restartWaiting() {}, streamReply() {},
    finish(reply, lines) { chat.isBusy = false; chat.lines.push(lines); chat.transcriptList.push({ role: 'assistant', text: reply, lines }); chat.calls.push(['finish', reply]); },
    fail(text) { chat.isBusy = false; chat.calls.push(['fail', text]); },
    markStopped() { chat.isBusy = false; },
    showPlan(card) { chat.plans.push(card); chat.calls.push(['plan']); },
    settlePlan(card, state, lines) { card.state = state; chat.calls.push(['settle', state]); if (lines) chat.lines.push(lines); },
    refreshPlan() { chat.calls.push(['refreshPlan']); },
    markTurn() {}, refreshReplyUndo() {}, setReplyBasis() {}, completedTurns: () => [], conversationId: undefined,
    takeQueued: () => [], takeSteerTexts: () => [], addSteer: () => ({}), setSteerState() {}, restoreDraft() {},
    setApplying() {}, dropLines() {}, focusInput() {}, reset() {},
    hasQueuedSteers: () => false, setChainWaiting() {}, endChain() {}, settleBookOffer() {}, beginAutoRound(_r, _m, _rem, origin) { return chat.begin('auto', origin); }
  };
  return chat;
}

/** A map of three cards (root, a, b) and its chat. */
async function chatHarness() {
  const { repo, app } = fixture('en');
  // The step behind a new map (key points) needs an AI of its own: tests/steps-quick-points.cjs turns it on and has one.
  const settings = { ...DEFAULT_SETTINGS, quickPoints: false, language: 'en', cliModel: 'claude:sonnet', mapChatRecords: false };
  repo.settings = settings;
  const doc = { id: 'map-a', title: 'Steak', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(doc));
  const ids = {};
  const add = async (key, title, parent) => {
    const n = await repo.createNote(title, 'gpt-6-luna', doc, MAP, parent ? 'inherited' : 'workspace');
    Object.assign(n, { parentId: parent ? ids[parent] : null, x: parent ? 400 : 80, y: 80 + doc.nodes.length * 200 });
    doc.nodes.push(n); ids[key] = n.id;
  };
  await add('root', 'Beef'); await add('a', 'Ribeye', 'root'); await add('b', 'Filet', 'root');
  await repo.saveMap(MAP, doc);
  await repo.rebuildDerivedData();
  app.workspace = { getLeavesOfType: () => [] };
  const control = { reply: async () => ({ reply: 'ok', actions: [], rejected: [] }) };
  const notices = [];
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Notice: dom.makeNotice(notices) } }, { requestAnimationFrame: run => { run(); return 1; }, cancelAnimationFrame() {}, setInterval, clearInterval });
  let queue = Promise.resolve();
  const plugin = withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: (scope, scoped = repo) => scoped.rebuildDerivedData(Array.isArray(scope) ? { roots: [], paths: scope } : scope), expansionBatches: new Map(), releaseOutline() {}, syncOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    activeTasks: new Map(), quickExpandPending: new Set(), abortChartJobs() {}, addChartsAfterWrite() {}, views: () => [], modelLabel: id => id,
    currentModelChoice() { return { model: this.settings.cliModel, reasoning: normalizeReasoningLevel(this.settings.cliReasoning) }; },
    aiCalls: { capabilitiesFor: () => ({}) },
    writing: 0,
    mutate(work) { queue = queue.then(async () => { plugin.writing++; try { await work(); } finally { plugin.writing--; } }); return queue; },
    confirmAiUsage: async (model, run) => { await run(); return true; },
    // A reply here is one the user asked for (decision 2026-11-28-vam-v3-3#33); a reply that says otherwise keeps its own flag.
    mapChat: { chat: async request => ({ changeRequested: true, ...(await control.reply(request)) }) }
  });
  const view = new VisualAgentMapView({ app }, plugin);
  view.mapSync.changed = () => {};
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = dom.element('div'); view.mapCanvas.stageEl = dom.element('div');
  view.render = () => {}; view.mapCamera.focusNode = () => {}; view.edgeLayer.drawEdges = () => {}; view.historyTravel.updateHistoryButtons = () => {}; view.mapCamera.fit = () => {}; view.chatWindow.relocateMapChat = () => {};
  const chat = fakeChat();
  view.chat = chat;
  await view.mapWrite.hydrate();
  const send = async text => { chat.draft = text; await view.chatTurns.control.sendMapChat(); };
  return { repo, app, ids, control, view, chat, send, notices, saved: () => repo.readMap(MAP), file: () => app.vault.read(app.vault.getAbstractFileByPath(MAP)) };
}

module.exports = { chatHarness, fakeChat, MAP };
