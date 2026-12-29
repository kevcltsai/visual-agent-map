'use strict';
// Whole map chat turns without a view: a real MapSession on a real (in-memory) vault, the real map writes and undo steps, an AI that
// answers what the test says, and a panel that only notes what it is told. A part of the map that a turn has no business with
// is `untouched`: reaching for it fails the test by its name.

const { load, fixture, until, DEFAULT_SETTINGS, normalizeReasoningLevel, obsidian, core } = require('./support.cjs');
const { loadSource } = require('./support-replay.cjs');
const dom = require('./support-dom.cjs');
const { fakeChat } = require('./support-chat-harness.cjs');

const MAP = 'Agent Workspace/Topics/map-a/Map.md';
const { buildMapChatContext } = load('core/map-chat-context.ts');
/** A question to the user is answered with its cautious choice, as in the old harness. */
class AnswersLocal { constructor(app) { this.app = app; } open() { if (typeof this.resolve === 'function' && this.local) this.resolve(this.local); } close() {} }
let modules;
const product = () => (modules ??= loadSource(
  ['chat-turns', 'session/map-session', 'map-write', 'topic-create', 'topic-move', 'topic-removal', 'topic-selection', 'map-layout', 'height-ledger', 'cross-map-paste', 'history-travel', 'run-availability', 'card-task-context']
    .map(name => `export * from './experiences/visual-map/${name}';`).join('\n') + `\nexport { contentHash } from './core/map-chat-context';`,
  { obsidian: { ...obsidian, Notice: dom.makeNotice([]), Modal: AnswersLocal } },
  { window: { setTimeout, clearTimeout, setInterval, clearInterval } }
));

/** A part no turn of these tests may need: any use of it throws its name. */
const untouched = name => new Proxy({}, { get(_, key) { if (typeof key === 'symbol' || key === 'then') return undefined; throw new Error(`the turn reached for ${name}.${String(key)}`); } });

const STEAK = { title: 'Steak', cards: [['root', 'Beef', null], ['a', 'Ribeye', 'root'], ['b', 'Filet', 'root']], files: {} };
/** Four cards in three levels, and notes of the user's outside the map. */
const SLEEP = {
  title: 'Sleep map', cards: [['root', 'Sleep', null], ['a', 'Body', 'root'], ['b', 'Mind', 'root'], ['c', 'REM', 'a']],
  files: { 'Notes/Research.md': '# Research\n\nSleep needs darkness.\nSleep needs quiet.\n', 'Notes/Other.md': 'Other note about naps.\n', '.obsidian/plugins/x.md': 'config text\n' }
};

/** A map open in a session of its own, and its chat turns. `ids` names its cards by the keys of `start`. */
async function turnWorld(start = STEAK) {
  const P = product();
  const { repo, app, contents, files } = fixture('en');
  app.vault.configDir = '.obsidian';
  app.workspace = { getLeavesOfType: () => [], getActiveViewOfType: () => null };
  // The step behind a new map (key points) needs an AI of its own: tests/steps-quick-points.cjs turns it on and has one.
  const settings = { ...DEFAULT_SETTINGS, quickPoints: false, language: 'en', cliModel: 'claude:haiku', mapChatRecords: false };
  repo.settings = settings;
  const doc = { id: 'map-a', title: start.title, version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(doc));
  const ids = {};
  for (const [key, title, parent] of start.cards) {
    const node = await repo.createNote(title, 'gpt-6-luna', doc, MAP, parent ? 'inherited' : 'workspace');
    Object.assign(node, { parentId: parent ? ids[parent] : null, x: parent ? 400 : 80, y: 80 + doc.nodes.length * 200 });
    doc.nodes.push(node); ids[key] = node.id;
  }
  await repo.saveMap(MAP, doc);
  await repo.rebuildDerivedData();
  for (const [file, text] of Object.entries(start.files)) {
    const folder = file.split('/').slice(0, -1).join('/');
    for (const part of [folder.split('/')[0], folder]) if (!files.has(part)) await app.vault.createFolder(part);
    await app.vault.create(file, text);
  }

  const session = new P.MapSession();
  session.open(MAP, await repo.readMap(MAP));
  const ai = { requests: [], mutates: 0, nested: 0, depth: 0, reply: async () => ({ reply: 'ok', actions: [] }), tasks: new Map() };
  const shown = { notices: [], failed: [], renders: 0, backups: [] };
  const chat = fakeChat();
  let queue = Promise.resolve(), closed = false;
  const plugin = {
    app, repo, settings, running: new Set(), logs: { appendLog() {} }, orphansAdopted: Promise.resolve(), activeTasks: ai.tasks,
    views: () => [], modelLabel: id => id, mermaidSyntax: async () => null, getBookPipelineProgress: () => undefined, availableModels: () => [],
    rebuildDerivedData: (_scope, scoped) => (scoped ?? repo).rebuildDerivedData(), releaseOutline() {}, syncOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    currentModelChoice: () => ({ model: settings.cliModel, reasoning: normalizeReasoningLevel(settings.cliReasoning) }),
    confirmAiUsage: async (_model, run) => { await run(); return true; },
    registerMapChatRecordWriter: () => () => {},
    quickExpandPending: new Set(), topicRuns: { noteRuns: { holds: () => false }, stopTask() {}, textChanged() {} },
    // Like the real one: a queue that is not re-entrant, after which the open map reads its notes back unless a reply is being applied.
    mutate(work) {
      ai.mutates++; if (ai.depth) ai.nested++;
      const result = queue.then(async () => {
        ai.depth++;
        try { await work(); if (disk.syncHold) disk.syncPending = true; else await write.hydrate(); } finally { ai.depth--; }
      });
      queue = result.catch(() => {});
      return result;
    }
  };
  const disk = { syncHold: 0, syncPending: false };
  const render = () => { shown.renders++; };
  const cardFit = { heights: { last: new Map() }, settleAgain() {}, settleCardHeights() {} };
  const canvas = { cardEls: new Map(), stageEl: null, viewportEl: null };
  const camera = { focusNode() {}, fitCards() {}, wholeZoom: () => 1 };
  const selection = new P.TopicSelection();
  // No card was ever drawn: every card has its assumed height.
  const heights = new P.HeightLedger({ map: () => session.map, owner: () => plugin, inTheWay: () => false });
  const layout = new P.MapLayout({ session: () => session, selection: () => selection, mapCanvas: () => canvas, zonesAllowed: () => true, textAnchoredX: (_id, from) => from, heights: () => heights });
  const turns = {};
  const readFile = async path => { const file = app.vault.getAbstractFileByPath(path); return file ? { file, text: await app.vault.read(file), editor: null } : null; };
  const cards = new P.CardTaskContext({
    app: () => app, plugin: () => plugin, map: () => session.map, notes: () => session.notes, path: () => session.path,
    mapChange: (...args) => write.mapChange(...args), externalScope: () => untouched('externalScope'), keepOwnNotes: () => untouched('keepOwnNotes'), imagePurposeAbove: () => undefined,
    chooseTopicStyle: async () => {}, nodeById: id => session.map?.nodes.find(node => node.id === id)
  });
  const crossMapPaste = new P.CrossMapPaste({
    session: () => session, plugin, app: () => app, selection: () => selection, runAvailability: () => locks, mapWrite: () => write, mapLayout: () => layout,
    clipboardReadOnly: () => false, offTab: () => false, render, focusNode: () => untouched('mapCamera').focusNode, moveBranches: (...args) => move.moveBranches(...args), paintCutMarks() {}, otherViews: () => []
  });
  const write = new P.MapWrite({
    crossMapPaste: () => crossMapPaste,
    session: () => session, plugin: () => plugin, treeAlignment: () => ({ takeAlignBaseline() {} }), mapSourcesControl: () => ({ loadForMap() {} }),
    cardContext: () => cards, app: () => app, closed: () => closed, keptViewport: () => null, syncHold: () => 0, syncPending: () => false,
    render, updateHistoryButtons() {}, captureViewSession: () => { const { path } = session; return () => !closed && session.path === path; }
  });
  const create = new P.TopicCreate({
    session: () => session, plugin: () => plugin, cardTextEdit: () => ({ inlineName: null }), cardContext: () => cards, selection: () => selection,
    mapWrite: () => write, mapQueue: () => untouched('mapQueue'), mapLayout: () => layout, mapCamera: () => camera, mapCanvas: () => untouched('mapCanvas'),
    keyboardNav: () => untouched('keyboardNav'), whenEditing: run => run(), readingId: () => null
  });
  const removal = new P.TopicRemoval({
    app: () => app, session: () => session, plugin: () => plugin, runAvailability: () => locks, mapWrite: () => write, mergeFlow: () => mergeFlow,
    crossMapPaste: () => crossMapPaste, mapLayout: () => layout, selection: () => selection, mapCanvas: () => canvas, mapQueue: () => untouched('mapQueue'),
    closed: () => closed, render, travel: redo => history.travel(redo)
  });
  const mergeFlow = { merging: new Set(), isMerging: () => false, mergeDrafts: { isRunning: () => false, isMerging: () => false } };
  const move = new P.TopicMove({
    session: () => session, plugin: () => plugin, runAvailability: () => locks, mapWrite: () => write, mapLayout: () => layout, mapCanvas: () => canvas,
    mapCamera: () => camera, selection: () => selection, paintSelection() {}, noteLoading: () => ({ notesLoading: () => false }), mapQueue: () => untouched('mapQueue'),
    topicRemoval: () => removal, crossMapPaste: () => untouched('crossMapPaste'), presentationSession: () => ({ presentation: null }), offTab: () => false
  });
  const locks = new P.RunAvailability({
    plugin: () => plugin, session: () => session, cards: () => cards, mergeFlow: () => mergeFlow,
    researchAllRuns: () => untouched('researchAllRuns'), chatChain: () => turns.current.round
  });
  const history = new P.HistoryTravel({
    whenShown: work => work(),
    session: () => session, plugin: () => plugin, mapWrite: () => write, cardFit: () => cardFit, render, chat: () => chat, contentEl: () => null,
    enqueue: work => { void plugin.mutate(work); }, followDone() {}, noteStyles: () => cards.noteStyles, cardContext: () => cards,
    chatTurns: () => turns.current, looseNotes: () => untouched('looseNotes')
  });
  /** What a test may replace: the copy of a note kept before an AI write, and the start of a research. */
  const noteRecord = { writebackHooks: () => ({ backupNote: async path => { shown.backups.push(path); return { ok: true }; } }) };
  const multiResearch = { startMultiResearch: () => untouched('multiResearch').startMultiResearch };
  const picture = { chatImageId: null, chatImageNotice: () => null, chatSelectedImage: () => null, readChatImage: async () => null };
  turns.current = new P.ChatTurns({
    map: {
      session: () => session, closed: () => closed, notesLoading: () => false, app: () => app, store: () => plugin, write: () => write, cards: () => cards,
      tree: () => ({ addNode: (...args) => create.addNode(...args), moveTopic: (...args) => move.moveTopic(...args), chatMoveBefore: (...args) => move.chatMoveBefore(...args), chatReorderChildren: (...args) => move.chatReorderChildren(...args), removeToUnassignedEntry: (...args) => removal.removeToUnassignedEntry(...args), removalHeldBy: (...args) => removal.removalHeldBy(...args), setFolded: async (id, folded) => { await write.mapChange(map => { const n = map.nodes.find(item => item.id === id); if (n) n.collapsed = folded(n); }); } }), locks: () => locks, history: () => history, planBlock: () => null, readFile,
      onTab: () => false, insideMapFolder: key => key.startsWith(`${MAP.slice(0, -'/Map.md'.length).toLowerCase()}/`), refResolved: () => new Map(), onScreenSiblingOrder: map => layout.onScreenSiblingOrder(map), maps: untouched('maps'), canvas: untouched('canvas'),
      gate: { cardsOnTab: () => new Set(), writebackHooks: () => noteRecord.writebackHooks() }, book: { bookPlanChatDeps: () => untouched('bookPlanChatDeps'), bookGate1Confirm: () => null, bookProgressAnswer: () => null }
    },
    ai: {
      requestChat: async (...args) => { ai.requests.push(args[0]); return { changeRequested: true, rejected: [], ...(await ai.reply(...args)) }; },
      confirmAiUsage: (...args) => plugin.confirmAiUsage(...args), modelChoice: plugin.currentModelChoice, usageNoticePending: () => false, aiBlocked: () => false,
      taskKey: () => 'turn', registerTask: (key, controller) => ai.tasks.set(key, controller), unregisterTask: key => ai.tasks.delete(key),
      searchImages: async () => untouched('searchImages'), stopResearch() {}, drafts: () => plugin,
      // No card has an answer to roll up here; the rest of the card work is not started by these turns.
      work: { cardRuns: () => ({ holds: () => false }), outlineAi: () => untouched('outlineAi'), selectionSynthesis: () => untouched('selectionSynthesis'), mergeFlow: () => untouched('mergeFlow'), owner: () => null, startSynthesis: () => untouched('work').startSynthesis, startMultiResearch: (...args) => multiResearch.startMultiResearch(...args), integrate: () => untouched('work').integrate }
    },
    show: {
      panel: () => chat, preview: () => ({ show() {}, clear() {} }), view: { mapDiskSync: disk }, render, flushRender() {},
      layout: () => layout, camera: () => camera, selection: () => selection, relocate() {}, noteCheck: () => ({ start: () => true, ofAnswer: () => undefined }), notice: text => shown.notices.push(text),
      failed: error => shown.failed.push(error), refLabel: () => null, pickKind: async () => {},
      canSelectTopics: () => true, presentation: () => null, highlight: () => ({ selectReply() {}, showChatAddedHint() {}, chatSelect() {}, chatTargetIds: ids => [...ids] }), picture: () => picture
    }
  });
  await write.hydrate();
  const panel = turns.current.forPanel();
  /** Waits until no turn is prepared, answered or applied. */
  const over = () => until(() => !turns.current.busy);
  const path = id => session.map.nodes.find(node => node.id === ids[id]).path;
  return {
    ids, ai, chat, shown, session, repo, app, contents, files, plugin, turns: turns.current, panel, selection, cards, write, move, layout, noteRecord, multiResearch,
    get map() { return session.map; },
    set map(map) { session.map = map; },
    get notes() { return session.notes; },
    history: session.history,
    over,
    /** Types `text` and presses Send. */
    send: async text => { chat.draft = text; panel.send(); await over(); },
    /** Undo (false) or redo (true), as the buttons do. */
    travel: redo => history.travel(redo),
    close: () => { closed = true; },
    hashes: (...paths) => Object.fromEntries(paths.map(file => [file, P.contentHash(contents.get(file))])),
    /** A card as the map has it, its note as the vault has it, and all cards of the saved map. */
    node: key => session.map.nodes.find(node => node.id === ids[key]),
    note: async key => repo.readNote(path(key)),
    saved: async () => (await repo.readMap(MAP)).nodes,
    /** What the vault holds: the titles under the root, and Map.md as text. */
    children: async () => { const map = await repo.readMap(MAP); return Promise.all(map.nodes.filter(node => node.parentId === ids.root).map(async node => (await repo.readNote(node.path)).title)); },
    file: () => app.vault.read(app.vault.getAbstractFileByPath(MAP))
  };
}

/** The line under a reply that wrote cards and also started AI work. */
const NOT_UNDOABLE = 'Undo takes back this reply’s changes and stops the AI work it started that is still running (research, expand, synthesize, merge, picture search). What that work has written already stays and has its own undo steps. Once it writes to these cards, this reply can no longer be undone.';
// The two below take a world of this file as well as a whole view of the old harness (tests/suites/map-chat.cjs).
const partsOf = h => h.view ? { turns: h.view.chatTurns, map: h.view.map } : h;
/** What the AI is told of the cards right now, every card in full (selected) unless `full` is false: only a change after this is stale. */
const topicBaseline = (h, { full = true } = {}) => {
  const { turns, map } = partsOf(h), { chatTopicState: state } = turns.forCardChat();
  const outline = map.nodes.map(n => ({ id: n.id, title: state(n.id).title, summary: state(n.id).summary, parentId: n.parentId, depth: 0 }));
  const selected = full ? map.nodes.map(n => ({ id: n.id, ...state(n.id), path: n.path })) : [];
  return buildMapChatContext({ mapTitle: 'm', outline, selected, references: [], snippets: [], files: [], history: [] }).topicHashes;
};
/**
 * Applies `actions` as an answer of the AI and gives their result lines. The closing "cannot be undone" line is left out and told as
 * `.notice`. The selection is what it is now, as a send fixes it. `extra.message`: the user's words the answer is to.
 */
const applyReply = async (h, actions, hashes = {}, alive, topicHashes, { message, ...extra } = {}) => {
  const { turns } = partsOf(h);
  const all = await turns.apply({ actions, rejected: [], message }, { mdHashes: hashes, topicHashes: topicHashes ?? topicBaseline(h), selectedIds: turns.forPanel().selectedIds(), ...extra }, alive);
  const lines = all.filter(line => line.text !== NOT_UNDOABLE);
  lines.notice = lines.length !== all.length;
  return lines;
};

module.exports = { turnWorld, SLEEP, MAP, NOT_UNDOABLE, topicBaseline, applyReply };
