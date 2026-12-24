'use strict';
// Whole map chat turns without a view: a real MapSession on a real (in-memory) vault, the real map writes and undo steps, an AI that
// answers what the test says, and a panel that only notes what it is told. A part of the map that a turn has no business with
// is `untouched`: reaching for it fails the test by its name.

const { fixture, DEFAULT_SETTINGS, normalizeReasoningLevel, obsidian, core } = require('./support.cjs');
const { loadSource } = require('./support-replay.cjs');
const dom = require('./support-dom.cjs');
const { fakeChat } = require('./support-chat-harness.cjs');

const MAP = 'Agent Workspace/Topics/map-a/Map.md';
let modules;
const product = () => (modules ??= loadSource(
  ['chat-turns', 'session/map-session', 'map-write', 'topic-create', 'history-travel', 'run-availability', 'card-task-context']
    .map(name => `export * from './experiences/visual-map/${name}';`).join('\n'),
  { obsidian: { ...obsidian, Notice: dom.makeNotice([]) } },
  { window: { setTimeout, clearTimeout, setInterval, clearInterval } }
));

/** A part no turn of these tests may need: any use of it throws its name. */
const untouched = name => new Proxy({}, { get(_, key) { if (typeof key === 'symbol' || key === 'then') return undefined; throw new Error(`the turn reached for ${name}.${String(key)}`); } });

/** A map of three cards (root, a, b), open in a session of its own, and its chat turns. */
async function turnWorld() {
  const P = product();
  const { repo, app } = fixture('en');
  const settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'claude:haiku', mapChatRecords: false };
  repo.settings = settings;
  const doc = { id: 'map-a', title: 'Steak', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(doc));
  const ids = {};
  for (const [key, title, parent] of [['root', 'Beef', null], ['a', 'Ribeye', 'root'], ['b', 'Filet', 'root']]) {
    const node = await repo.createNote(title, 'gpt-6-luna', doc, MAP, parent ? 'inherited' : 'workspace');
    Object.assign(node, { parentId: parent ? ids[parent] : null, x: parent ? 400 : 80, y: 80 + doc.nodes.length * 200 });
    doc.nodes.push(node); ids[key] = node.id;
  }
  await repo.saveMap(MAP, doc);
  await repo.rebuildDerivedData();

  const session = new P.MapSession();
  session.open(MAP, await repo.readMap(MAP));
  const ai = { requests: [], reply: async () => ({ reply: 'ok', actions: [] }), tasks: new Map() };
  const shown = { notices: [], failed: [], renders: 0, backups: [] };
  const chat = fakeChat();
  let queue = Promise.resolve(), closed = false;
  const plugin = {
    app, repo, settings, running: new Set(), logs: { appendLog() {} }, orphansAdopted: Promise.resolve(), activeTasks: ai.tasks,
    views: () => [], modelLabel: id => id, mermaidSyntax: async () => null, getBookPipelineProgress: () => undefined, availableModels: () => [],
    rebuildDerivedData: (_scope, scoped) => (scoped ?? repo).rebuildDerivedData(), releaseOutline() {}, syncOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    currentModelChoice: () => ({ model: settings.cliModel, reasoning: normalizeReasoningLevel(settings.cliReasoning) }),
    registerMapChatRecordWriter: () => () => {},
    mutate(work) { const result = queue.then(work); queue = result.catch(() => {}); return result; }
  };
  const render = () => { shown.renders++; };
  const cardFit = { heights: { last: new Map() }, settleAgain() {}, settleCardHeights() {} };
  const layout = { placesLocally: () => true, cardHeightOf: () => 120, cardWidthOf: () => 240, arrangeBranch() {}, arrangeBranchNodes() {}, arrangeAll() {}, placeRingMember() {}, solveRingsIn() {}, cardsGrewLate() {} };
  const camera = { focusNode() {}, fitCards() {}, wholeZoom: () => 1 };
  const selection = { state: { selected: null, multiSelected: new Set() }, setSelected() {} };
  const turns = {};
  const readFile = async path => { const file = app.vault.getAbstractFileByPath(path); return file ? { file, text: await app.vault.read(file), editor: null } : null; };
  const cards = new P.CardTaskContext({
    app: () => app, plugin: () => plugin, map: () => session.map, notes: () => session.notes, path: () => session.path,
    mapChange: (...args) => write.mapChange(...args), externalScope: () => untouched('externalScope'), imagePurposeAbove: () => undefined,
    chooseTopicStyle: async () => {}, nodeById: id => session.map?.nodes.find(node => node.id === id)
  });
  const write = new P.MapWrite({
    session: () => session, plugin: () => plugin, treeAlignment: () => ({ takeAlignBaseline() {} }), mapSourcesControl: () => ({ loadForMap() {} }),
    cardContext: () => cards, app: () => app, closed: () => closed, keptViewport: () => null, syncHold: () => 0, syncPending: () => false,
    render, updateHistoryButtons() {}, captureViewSession: () => { const { path } = session; return () => !closed && session.path === path; }
  });
  const create = new P.TopicCreate({
    session: () => session, plugin: () => plugin, cardTextEdit: () => ({ inlineName: null }), cardContext: () => cards, selection: () => selection,
    mapWrite: () => write, mapQueue: () => untouched('mapQueue'), mapLayout: () => layout, mapCamera: () => camera, mapCanvas: () => untouched('mapCanvas'),
    keyboardNav: () => untouched('keyboardNav'), whenEditing: run => run(), readingId: () => null
  });
  const locks = new P.RunAvailability({
    plugin: () => plugin, session: () => session, cards: () => cards, mergeFlow: () => ({ merging: new Set(), isMerging: () => false }),
    researchAllRuns: () => untouched('researchAllRuns'), chatChain: () => turns.current.chain.current
  });
  const history = new P.HistoryTravel({
    session: () => session, plugin: () => plugin, mapWrite: () => write, cardFit: () => cardFit, render, chat: () => chat, contentEl: () => null,
    enqueue: work => { void plugin.mutate(work); }, followDone() {}, noteStyles: () => cards.noteStyles, cardContext: () => cards,
    chatUndo: () => turns.current.undo, looseNotes: () => untouched('looseNotes')
  });
  const picture = { chatImageId: null, chatImageNotice: () => null, chatSelectedImage: () => null, readChatImage: async () => null };
  turns.current = new P.ChatTurns({
    map: {
      session: () => session, closed: () => closed, notesLoading: () => false, app: () => app, store: () => plugin, write: () => write, cards: () => cards,
      tree: () => ({ addNode: (...args) => create.addNode(...args) }), locks: () => locks, history: () => history, planBlock: () => null, readFile,
      onTab: () => false, insideMapFolder: () => false, refResolved: () => new Map(), onScreenSiblingOrder: map => map.nodes, maps: untouched('maps'), canvas: untouched('canvas'),
      gate: { cardsOnTab: () => new Set(), writebackHooks: () => ({ backupNote: async path => { shown.backups.push(path); return { ok: true }; } }) }, book: { bookPlanChatDeps: () => untouched('bookPlanChatDeps'), bookGate1Confirm: () => null, bookProgressAnswer: () => null }
    },
    ai: {
      requestChat: async (...args) => { ai.requests.push(args[0]); return { changeRequested: true, rejected: [], ...(await ai.reply(...args)) }; },
      confirmAiUsage: async (_model, run) => { await run(); return true; }, modelChoice: plugin.currentModelChoice, usageNoticePending: () => false, aiBlocked: () => false,
      taskKey: () => 'turn', registerTask: (key, controller) => ai.tasks.set(key, controller), unregisterTask: key => ai.tasks.delete(key),
      searchImages: async () => untouched('searchImages'), stopResearch() {}, drafts: () => plugin,
      // No card has an answer to roll up here; the rest of the card work is not started by these turns.
      work: { cardRuns: () => ({ holds: () => false }), outlineAi: () => untouched('outlineAi'), selectionSynthesis: () => untouched('selectionSynthesis'), mergeFlow: () => untouched('mergeFlow'), owner: () => null, startSynthesis: () => untouched('work').startSynthesis, startMultiResearch: () => untouched('work').startMultiResearch, integrate: () => untouched('work').integrate }
    },
    show: {
      panel: () => chat, preview: () => ({ show() {}, clear() {} }), view: { mapDiskSync: { syncHold: 0, syncPending: false } }, render, flushRender() {},
      layout: () => layout, camera: () => camera, selection: () => selection, relocate() {}, notice: text => shown.notices.push(text),
      failed: error => shown.failed.push(error), refLabel: () => null, pickKind: async () => {},
      canSelectTopics: () => true, presentation: () => null, highlight: () => ({ selectReply() {}, showChatAddedHint() {}, chatSelect() {}, chatTargetIds: () => [] }), picture: () => picture
    }
  });
  await write.hydrate();
  return {
    ids, ai, chat, shown, session, repo, app, turns: turns.current, history,
    send: async text => { chat.draft = text; await turns.current.control.sendMapChat(); },
    close: () => { closed = true; },
    /** What the vault holds: the titles under the root, and Map.md as text. */
    children: async () => { const map = await repo.readMap(MAP); return Promise.all(map.nodes.filter(node => node.parentId === ids.root).map(async node => (await repo.readNote(node.path)).title)); },
    file: () => app.vault.read(app.vault.getAbstractFileByPath(MAP))
  };
}

module.exports = { turnWorld };
