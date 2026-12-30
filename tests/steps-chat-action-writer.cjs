// ChatActionWriter (experiences/visual-map/chat-action-writer.ts) on its own: fake ports and a fake map, no view, no real waiting.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian, i18nSource } = require('./support.cjs');
const { ChatActionWriter, chatFailureReason } = load('experiences/visual-map/chat-action-writer.ts', { obsidian: {} });
const { t } = load('i18n.ts');
const { contentHash, buildMapChatContext } = load('core/map-chat-context.ts');
const { summaryTextHash } = load('core/detail-ai-hash.ts');

// The module runs in its own vm realm, so what it returns is compared as plain data.
const plain = value => JSON.parse(JSON.stringify(value));
const skippedOutcome = key => ({ status: 'skipped', reason: t(key) });
const node = (id, parentId = null) => ({ id, parentId, path: `${id}.md`, x: 0, y: 0, collapsed: false });

function world(options = {}) {
  const calls = [];
  const log = (name, ...args) => calls.push([name, ...args.map(arg => (arg === undefined ? null : plain(arg)))]);
  const map = {
    id: 'map', title: 'Map', version: 1, nodes: options.nodes ?? [node('a'), node('b'), node('c', 'a')],
    topicRelations: [], canvasItems: [], viewport: { x: 0, y: 0, zoom: 1 }
  };
  // What the vault has now for each card (the writer reads it again at apply time).
  const notes = new Map(Object.entries(options.notes ?? { a: { title: 'A' }, b: { title: 'B' }, c: { title: 'C' } })
    .map(([id, note]) => [id, { summary: '', detail: '', ...note }]));
  const files = new Map(Object.entries(options.files ?? {}));
  const history = [];
  const transactions = [];
  const state = { lock: null };
  const fileObject = path => ({ path });
  const app = {
    vault: {
      configDir: '.obsidian',
      getAbstractFileByPath: path => (files.has(path) ? fileObject(path) : null),
      process: async (file, change) => { log('process', file.path); files.set(file.path, change(files.get(file.path))); },
      create: async () => {}, createFolder: async () => {}
    },
    metadataCache: { getFileCache: () => ({ frontmatter: undefined }) },
    fileManager: { trashFile: async () => {} }
  };
  const plugin = {
    mermaidSyntax: undefined,
    repo: {
      writeTopicKind: async (path, kind) => log('writeTopicKind', path, kind),
      readNote: async path => ({ ...notes.get([...notes.keys()].find(id => `${id}.md` === path)) }),
      readNoteSnapshot: async path => { const note = notes.get([...notes.keys()].find(id => `${id}.md` === path)); return { note: { ...note }, content: `raw:${note.prompt ?? ''}` }; },
      // The guarded write: the same refusals as the repository (the text is not what was read, or an AI card), on what the note is at that moment.
      updateNoteGuarded: async (path, patch, options) => {
        const note = notes.get([...notes.keys()].find(id => `${id}.md` === path));
        state.beforeGuarded?.(note);
        if ((options.expectedContent !== undefined && options.expectedContent !== `raw:${note.prompt ?? ''}`) || (options.rejectAiCard && note.aiCard)) { log('guardedDiscarded', path, patch); return 'discarded'; }
        log('guardedWrite', path, patch); Object.assign(note, patch); return 'written';
      },
      // What a file edit keeps of the user's words is the repository's to say (steps-user-words-paths.cjs).
      userWords: { inEdit: (_path, _content, next) => next },
      lockedAbove: async () => false,
      writeTopicAppearance: async (path, change) => log('writeTopicAppearance', path, plain(change))
    }
  };
  const readChatFile = async path => (files.has(path) ? { file: fileObject(path), text: files.get(path), editor: null } : null);
  const ports = {
    map: () => map, bookOutline: () => !!options.bookOutline, path: () => 'map.md', plugin: () => plugin, notes: () => notes, history: () => ({ push: entry => history.push(entry) }),
    isMerging: () => false, onTab: () => false, relationsEnabled: () => true,
    topicKindOf: id => options.kinds?.[id] ?? 'topic', hypothesisLeaningOf: () => undefined, hypothesisStrengthOf: () => undefined,
    mapChange: async change => { log('mapChange'); change(map); },
    beginMapTransaction: () => {
      const transaction = {
        rewrites: [], edits: [], commits: [],
        rewriteNote(path, change) { transaction.rewrites.push([path, change]); return transaction; },
        editMap(path, change) { transaction.edits.push(path); change(map); return transaction; },
        async commit(commitOptions) {
          transaction.commits.push(commitOptions);
          for (const [path, change] of transaction.rewrites) await change(path, undefined, plugin.repo);
          return { undo: async () => {}, redo: async () => {}, label: commitOptions.label };
        }
      };
      transactions.push(transaction);
      return transaction;
    },
    app: () => app,
    aiLockReason: (...args) => { log('aiLockReason', args[0], args[1]); return state.lock; },
    freshNotes: async () => { log('freshNotes'); return notes; },
    freshNotesOf: async ids => { log('freshNotesOf', ids); return notes; },
    canonicalDetailOf: async () => detail => detail,
    topicState: (id, fresh) => {
      const found = map.nodes.find(item => item.id === id);
      return found ? { title: fresh?.title ?? found.path, summary: fresh?.summary ?? '', detail: fresh?.detail ?? '', parentId: found.parentId } : null;
    },
    addNode: async (...args) => {
      log('addNode', args[0]?.id, ...args.slice(1));
      map.nodes.push(node('n1', args[0]?.id ?? null));
      notes.set('n1', { title: args[1], summary: '', detail: '' });
    },
    noteChange: async (found, patch) => { log('noteChange', found.id, patch); Object.assign(notes.get(found.id), patch); return 'written'; },
    moveTopic: async (found, parent) => { log('moveTopic', found.id, parent.id); found.parentId = parent.id; },
    removeToUnassignedEntry: async (found, branch) => { log('removeToUnassignedEntry', found.id, branch); return { parkedPaths: () => [`Unassigned/${found.path}`] }; },
    removalHeldBy: () => null, setFolded: async () => {},
    chatMoveBefore: async () => true, chatReorderChildren: async () => {}, arrangeAll: () => {}, focusNode: () => {}, flushChatRender: () => {},
    readChatFile,
    chatFileText: async path => (await readChatFile(path))?.text ?? null,
    chatUndoRefusal: () => new Error('refused'),
    chatReadableNow: async () => false,
    attachedReadOnly: () => false,
    noteChatOwnFile: (path, text, created) => log('noteChatOwnFile', path, text, created),
    fileOf: path => (files.has(path) ? fileObject(path) : null)
  };
  const writer = new (options.Writer ?? ChatActionWriter)(ports);
  const nodeById = id => map.nodes.find(item => item.id === id);
  const baseline = (extra = {}) => ({
    mdHashes: {}, topicHashes: Object.fromEntries(map.nodes.map(item => [item.id, { title: notes.get(item.id)?.title, parentId: item.parentId }])),
    mapSourcePaths: [], ...extra
  });
  const run = () => ({ refs: new Map(), created: [], notes: new Set(), files: new Set(), parked: new Set() });
  const only = name => calls.filter(call => call[0] === name);
  return { writer, ports, map, notes, files, history, transactions, state, calls, only, nodeById, baseline, run };
}
const apply = (w, action, baseline = w.baseline(), run = w.run()) => w.writer.write(action, baseline, () => true, run).then(outcome => ({ outcome: plain(outcome), run }));

test('chat action writer: add_child passes the type, leaning and strength to addNode, records the new card and hands the summary to addNode (written with the note, not after it)', async () => {
  const w = world();
  const { outcome, run } = await apply(w, { kind: 'add_child', parentId: 'a', title: 'X1', ref: 'r1', summary: 'S1', topicKind: 'hypothesis', leaning: 'supported', strength: 'weak' });
  assert.deepEqual(outcome, { status: 'done' });
  assert.deepEqual(w.only('addNode'), [['addNode', 'a', 'X1', true, false, 'hypothesis', false, { leaning: 'supported', strength: 'weak' }, 'S1', null]]);
  assert.deepEqual(run.created, ['n1']);
  assert.equal(run.refs.get('r1'), 'n1');
  assert.deepEqual([...run.notes], ['n1']);
  assert.deepEqual(w.only('noteChange'), [], 'no second write of the note for the summary');
});

test('chat action writer: a final question creates its card with the brief handed to addNode in the same creation, no second write', async () => {
  const w = world();
  const { outcome } = await apply(w, { kind: 'add_child', parentId: '', title: 'Which district?', ref: 'q', summary: '', topicKind: 'conclusion', question: 'Budget 1M' });
  assert.deepEqual(outcome, { status: 'done' });
  const call = w.only('addNode')[0];
  assert.equal(call[5], 'conclusion'); assert.equal(call[call.length - 1], 'Budget 1M');
  assert.deepEqual(w.only('noteChange'), []);
});

test('chat action writer: rename_topic writes the title and moves the baseline; a card the user changed is skipped and not written', async () => {
  const w = world();
  const baseline = w.baseline();
  const { outcome } = await apply(w, { kind: 'rename_topic', nodeId: 'a', title: 'A2' }, baseline);
  assert.deepEqual(outcome, { status: 'done' });
  assert.deepEqual(w.only('noteChange'), [['noteChange', 'a', { title: 'A2' }]]);
  assert.equal(baseline.topicHashes.a.title, 'A2');
  const stale = world();
  const changed = stale.baseline();
  changed.topicHashes.a.title = 'What the model saw';
  const result = await apply(stale, { kind: 'rename_topic', nodeId: 'a', title: 'A2' }, changed);
  assert.deepEqual(result.outcome, skippedOutcome('ui.map_chat_skip_topic_changed'));
  assert.deepEqual(stale.only('noteChange'), []);
});

test('chat action writer: D1-x2 - a note write the guarded commit discarded is skipped as stale, and the baseline does not move', async () => {
  for (const action of [{ kind: 'rename_topic', nodeId: 'a', title: 'A2' }, { kind: 'update_summary', nodeId: 'a', summary: 'S2' }, { kind: 'edit_topic_note', nodeId: 'a', detail: 'D2' }]) {
    const w = world();
    w.ports.noteChange = async (found, patch) => { w.calls.push(['noteChange', found.id, plain(patch)]); return 'discarded'; };
    const baseline = w.baseline();
    baseline.topicHashes.a.detailHash = contentHash('');
    const before = JSON.stringify(baseline.topicHashes);
    const { outcome } = await apply(w, action, baseline);
    assert.deepEqual(outcome, skippedOutcome('ui.map_chat_skip_stale'), action.kind);
    assert.equal(JSON.stringify(baseline.topicHashes), before, action.kind);
  }
});

test('chat action writer: move_topic moves the card and follows it in the baseline; a move under its own descendant is a cycle', async () => {
  const w = world();
  const baseline = w.baseline();
  const { outcome } = await apply(w, { kind: 'move_topic', nodeId: 'c', newParentId: 'b' }, baseline);
  assert.deepEqual(outcome, { status: 'done' });
  assert.deepEqual(w.only('moveTopic'), [['moveTopic', 'c', 'b']]);
  assert.equal(baseline.topicHashes.c.parentId, 'b');
  const cycle = world();
  const result = await apply(cycle, { kind: 'move_topic', nodeId: 'a', newParentId: 'c' });
  assert.deepEqual(result.outcome, skippedOutcome('ui.map_chat_skip_cycle'));
  assert.deepEqual(cycle.only('moveTopic'), []);
});

test('chat action writer: delete_topic removes the card to Unassigned and keeps the parked paths of the reply', async () => {
  const w = world();
  const { outcome, run } = await apply(w, { kind: 'delete_topic', nodeId: 'b', branch: false });
  assert.deepEqual(outcome, { status: 'done' });
  assert.deepEqual(w.only('removeToUnassignedEntry'), [['removeToUnassignedEntry', 'b', false]]);
  assert.deepEqual([...run.parked], ['Unassigned/b.md']);
});

test('chat action writer: add_relation and remove_relation change Map.md through mapChange; a self link and a missing relation are skipped', async () => {
  const w = world();
  const added = await apply(w, { kind: 'add_relation', fromId: 'a', toId: 'b', relationKind: 'related' });
  assert.deepEqual(added.outcome, { status: 'done' });
  assert.deepEqual(plain(w.map.topicRelations ?? []), [{ kind: 'related', from: 'a', to: 'b' }]);
  const removed = await apply(w, { kind: 'remove_relation', fromId: 'b', toId: 'a' });
  assert.deepEqual(removed.outcome, { status: 'done' });
  assert.deepEqual(plain(w.map.topicRelations ?? []), []);
  assert.equal(w.only('mapChange').length, 2);
  const self = await apply(w, { kind: 'add_relation', fromId: 'a', toId: 'a', relationKind: 'related' });
  assert.deepEqual(self.outcome, skippedOutcome('ui.map_chat_skip_relation_not_allowed'));
  const missing = await apply(w, { kind: 'remove_relation', fromId: 'a', toId: 'b' });
  assert.deepEqual(missing.outcome, skippedOutcome('ui.map_chat_skip_relation_missing'));
  assert.equal(w.only('mapChange').length, 2, 'a refused one writes nothing');
});

test('chat action writer: a relation to a reference is re-checked at write time: reference removed between plan and write is skipped, two references are refused', async () => {
  const kr = (id, extra = {}) => ({ id, mapId: 'other', nodeId: 'n1', parentId: 'a', x: 1, y: 1, pathHint: 'O/Map.md', ...extra });
  const w = world();
  w.map.knowledgeRefs = [kr('ref-1'), kr('ref-2')];
  const ok = await apply(w, { kind: 'add_relation', fromId: 'a', toId: 'ref-1', relationKind: 'supports' });
  assert.deepEqual(ok.outcome, { status: 'done' });
  assert.deepEqual(plain(w.map.topicRelations), [{ kind: 'supports', from: 'a', to: 'ref-1' }]);
  const both = await apply(w, { kind: 'add_relation', fromId: 'ref-1', toId: 'ref-2', relationKind: 'related' });
  assert.deepEqual(both.outcome, skippedOutcome('ui.map_chat_skip_relation_not_allowed'));
  // The reference is removed after the check on the screen map but before the write: the second check on the map being edited sees it gone.
  const w2 = world();
  w2.map.knowledgeRefs = [kr('ref-1')];
  const real = w2.ports.mapChange;
  w2.ports.mapChange = async change => { w2.map.knowledgeRefs = []; return real(change); };
  const gone = await apply(w2, { kind: 'add_relation', fromId: 'a', toId: 'ref-1', relationKind: 'supports' });
  assert.deepEqual(gone.outcome, skippedOutcome('ui.map_chat_skip_topic_gone'));
  assert.deepEqual(plain(w2.map.topicRelations ?? []), []);
  // Already gone when the item is applied: skipped before any write.
  const w3 = world();
  const early = await apply(w3, { kind: 'add_relation', fromId: 'a', toId: 'ref-1', relationKind: 'supports' });
  assert.deepEqual(early.outcome, skippedOutcome('ui.map_chat_skip_topic_gone'));
  assert.equal(w3.only('mapChange').length, 0);
});

test('chat action writer: set_appearance writes only the cards whose appearance changes, in one transaction and one history step', async () => {
  const w = world({ notes: { a: { title: 'A' }, b: { title: 'B', color: 'red' }, c: { title: 'C' } } });
  const { outcome, run } = await apply(w, { kind: 'set_appearance', nodeIds: ['a', 'b'], color: 'red' });
  assert.deepEqual(outcome, { status: 'done' });
  assert.equal(w.transactions.length, 1);
  assert.deepEqual(w.transactions[0].rewrites.map(([path]) => path), ['a.md']);
  assert.deepEqual(w.transactions[0].edits, ['map.md']);
  assert.deepEqual(plain(w.transactions[0].commits), [{ deferRebuild: true, label: t('ui.topic_appearance') }]);
  assert.deepEqual(w.only('writeTopicAppearance'), [['writeTopicAppearance', 'a.md', { color: 'red', addMarkers: [], removeMarkers: [], addStyles: [], removeStyles: [] }]]);
  assert.equal(w.history.length, 1);
  assert.equal(w.history[0].label, t('ui.topic_appearance'));
  assert.deepEqual([...run.notes], ['a']);
});

test('chat action writer: edit_md_file writes through vault.process, records one undo step that restores and redoes, and moves the hash', async () => {
  const w = world({ files: { 'notes/x.md': 'hello world' } });
  const baseline = w.baseline({ mdHashes: { 'notes/x.md': contentHash('hello world') } });
  const { outcome, run } = await apply(w, { kind: 'edit_md_file', path: 'notes/x.md', find: 'world', replace: 'there' }, baseline);
  assert.deepEqual(outcome, { status: 'done' });
  assert.equal(w.files.get('notes/x.md'), 'hello there');
  assert.deepEqual(w.only('process'), [['process', 'notes/x.md']]);
  assert.equal(baseline.mdHashes['notes/x.md'], contentHash('hello there'));
  assert.deepEqual([...run.files], ['notes/x.md']);
  assert.deepEqual(w.only('noteChatOwnFile'), [['noteChatOwnFile', 'notes/x.md', 'hello there', false]]);
  assert.equal(w.history.length, 1);
  await w.history[0].undo();
  assert.equal(w.files.get('notes/x.md'), 'hello world');
  await w.history[0].redo();
  assert.equal(w.files.get('notes/x.md'), 'hello there');
  w.files.set('notes/x.md', 'typed by the user');
  await assert.rejects(() => w.history[0].undo(), /refused/);
  assert.equal(w.files.get('notes/x.md'), 'typed by the user');
});

test('chat action writer: undo and redo refuse a write queued behind an external edit', async () => {
  for (const direction of ['undo', 'redo']) {
    const path = 'notes/x.md';
    const w = world({ files: { [path]: 'hello world' } });
    const baseline = w.baseline({ mdHashes: { [path]: contentHash('hello world') } });
    assert.equal((await apply(w, { kind: 'edit_md_file', path, find: 'world', replace: 'there' }, baseline)).outcome.status, 'done');
    const entry = w.history[0];
    if (direction === 'redo') await entry.undo();
    const vault = w.ports.app().vault;
    const original = vault.process;
    vault.process = async (file, change) => {
      w.files.set(path, 'new user text');
      return original(file, change);
    };
    await assert.rejects(() => entry[direction](), /refused/);
    assert.equal(w.files.get(path), 'new user text');
  }
});

test('chat action writer: undo refuses newer live editor content even when the read snapshot still matches', async () => {
  const path = 'notes/x.md';
  const w = world({ files: { [path]: 'hello world' } });
  const baseline = w.baseline({ mdHashes: { [path]: contentHash('hello world') } });
  assert.equal((await apply(w, { kind: 'edit_md_file', path, find: 'world', replace: 'there' }, baseline)).outcome.status, 'done');
  const original = w.ports.readChatFile;
  let editorText = 'new unsaved user text';
  w.ports.readChatFile = async name => ({
    ...(await original(name)),
    editor: { getValue: () => editorText, setValue: value => { editorText = value; } }
  });
  await assert.rejects(() => w.history[0].undo(), /refused/);
  assert.equal(editorText, 'new unsaved user text');
  assert.equal(w.files.get(path), 'hello there');
});

test('chat action writer: raw edits and creates hand the Repository YAML parser to the guard, so an escaped legacy ai-card key is refused', async () => {
  // "ai-card" is the key ai-card to a YAML parser but not to the guard's line pattern; only the real parser sees it.
  const { ChatActionWriter: Parsing } = load('experiences/visual-map/chat-action-writer.ts', { obsidian: { parseYaml: obsidian.parseYaml } });
  const card = '---\n"ai\\u002dcard": true\n---\nhello world';
  const refused = { status: 'skipped', reason: t('ui.ai_locked_notice') };
  const w = world({ Writer: Parsing, files: { 'notes/x.md': card } });
  const baseline = w.baseline({ mdHashes: { 'notes/x.md': contentHash(card) } });
  assert.deepEqual((await apply(w, { kind: 'edit_md_file', path: 'notes/x.md', find: 'world', replace: 'there' }, baseline)).outcome, refused);
  assert.equal(w.files.get('notes/x.md'), card);
  assert.deepEqual((await apply(w, { kind: 'create_md_file', path: 'notes/new.md', content: card }, baseline)).outcome, refused);
  const plain = world({ Writer: Parsing, files: { 'notes/y.md': '---\ntitle: y\n---\nhello world' } });
  const base = plain.baseline({ mdHashes: { 'notes/y.md': contentHash('---\ntitle: y\n---\nhello world') } });
  assert.deepEqual((await apply(plain, { kind: 'edit_md_file', path: 'notes/y.md', find: 'world', replace: 'there' }, base)).outcome, { status: 'done' });
});

test('chat action writer: a card or file that is a data source of the map is refused for rename_topic and edit_md_file, nothing written', async () => {
  const w = world({ files: { 'a.md': 'source text' } });
  const baseline = w.baseline({ mapSourcePaths: ['a.md'], mdHashes: { 'a.md': contentHash('source text') } });
  const refused = { status: 'skipped', reason: t('ui.map_chat_guard_map_source') };
  const rename = await apply(w, { kind: 'rename_topic', nodeId: 'a', title: 'A2' }, baseline);
  assert.deepEqual(rename.outcome, refused);
  const edit = await apply(w, { kind: 'edit_md_file', path: 'a.md', find: 'source', replace: 'changed' }, baseline);
  assert.deepEqual(edit.outcome, refused);
  assert.deepEqual(w.only('noteChange'), []);
  assert.deepEqual(w.only('process'), []);
  assert.equal(w.files.get('a.md'), 'source text');
});

test('chat action writer: a card locked for the AI is refused at apply time, read from disk for that card (its parent, subtree and related cards too for a delete or move)', async () => {
  const w = world();
  w.state.lock = { reason: 'locked' };
  const rename = await apply(w, { kind: 'rename_topic', nodeId: 'a', title: 'A2' });
  assert.deepEqual(rename.outcome, skippedOutcome('ui.ai_locked_notice'));
  assert.deepEqual(w.only('freshNotesOf'), [['freshNotesOf', ['a']]]);
  assert.deepEqual(w.only('noteChange'), []);
  const removed = await apply(w, { kind: 'delete_topic', nodeId: 'b', branch: false });
  assert.deepEqual(removed.outcome, skippedOutcome('ui.ai_locked_notice'));
  assert.deepEqual(w.only('freshNotesOf')[1], ['freshNotesOf', ['b']]);
  assert.deepEqual(w.only('freshNotes'), [], 'the other cards of the map are not read');
  assert.deepEqual(w.only('removeToUnassignedEntry'), []);
});

test('chat action writer: the lock check of a move or delete reads every card the rule can refuse for, each time, and no other', async () => {
  const nodes = [node('top'), node('a', 'top'), node('kid', 'a'), node('deep', 'kid'), node('far'), node('farKid', 'far'), node('other', 'top')];
  const w = world({ nodes, notes: Object.fromEntries(nodes.map(item => [item.id, { title: item.id }])) });
  w.map.topicRelations.push({ id: 'r', from: 'farKid', to: 'deep' });
  w.state.lock = { reason: 'locked' };
  const read = () => w.only('freshNotesOf').map(call => [...call[1]].sort());
  await apply(w, { kind: 'delete_topic', nodeId: 'a', branch: true });
  await apply(w, { kind: 'move_topic', nodeId: 'a', newParentId: 'far' });
  await apply(w, { kind: 'move_topic', nodeId: 'a', newParentId: 'far' });
  assert.deepEqual(read(), [['a', 'deep', 'far', 'farKid', 'kid', 'top'], ['a', 'far', 'top'], ['a', 'far', 'top']]);
});

// ---- edit_book_plan (the chief editor's apply path, book-plan-chat.ts) ----

const { applyBookPlanEdit, applyBookThreadEdit, applyBookStructureEdit, bookPlanChatInput } = load('experiences/visual-map/book-plan-chat.ts', { obsidian: {} });
const machine = load('core/book-pipeline/machine.ts');
const planText = load('core/book-pipeline/plan-text.ts');

function planWorld(options = {}) {
  const writes = [];
  const calls = [];
  const brief = (covers, extra = {}) => planText.composeCardPrompt({
    role: 'body', kind: 'chapter', covers, points: ['p1'], entry: 'e', handoff: 'h',
    checklist: [{ id: 'C1', type: 'structure', text: 'c1' }], ...extra
  }, 'en');
  const prompts = {
    r: brief('root covers'),
    a: brief('old a', { next: { position: 2, title: 'B', summary: 'old b' } }),
    b: brief('old b', { previous: { position: 1, title: 'A', summary: 'old a' }, next: { position: 3, title: 'C', summary: 'old c' } }),
    c: brief('old c', { previous: { position: 2, title: 'B', summary: 'old b' } })
  };
  const cards = new Map(Object.entries(prompts).map(([id, prompt]) => [`${id}.md`, {
    path: `${id}.md`, title: id.toUpperCase(), summary: '', prompt, detail: '', raw: id === 'r' && options.rootRaw ? options.rootRaw : `raw-${id}`, fields: { bookRole: 'body' }, settings: {}
  }]));
  const data = machine.newBookPipeline({ runId: 'run-1', order: ['r', 'a', 'b', 'c'], now: '2026-11-16T00:00:00.000Z' });
  delete data.trial; data.phase = 'gate1'; data.planReview = true;
  const doc = {
    id: 'map', title: 'Book', version: 1, topicRelations: [], canvasItems: [], viewport: { x: 0, y: 0, zoom: 1 },
    nodes: ['r', 'a', 'b', 'c'].map(id => node(id, id === 'r' ? null : 'r')), bookPipeline: JSON.parse(JSON.stringify(data))
  };
  const state = { memory: doc, locked: new Set(options.locked ?? []) };
  const deps = {
    map: () => state.memory,
    readMap: async () => doc,
    readCard: async path => ({ ...cards.get(path) }),
    updateNoteGuarded: async (path, patch, guard) => {
      const card = cards.get(path);
      if (!guard.authorize() || guard.expectedContent !== card.raw) return 'discarded';
      writes.push(path); card.prompt = patch.prompt; if (patch.summary !== undefined) card.summary = patch.summary;
      return 'written';
    },
    language: () => 'en',
    updateNoteRawGuarded: async (path, transform, guard) => {
      const card = cards.get(path);
      if (!guard.authorize() || guard.expectedContent !== card.raw) return 'discarded';
      writes.push(path); card.raw = transform(card.raw);
      return 'written';
    },
    editStructure: async (ops, expect, opening) => {
      calls.push({ ops, expect, opening });
      if (options.structureThrows) throw Object.assign(new Error('x'), { name: 'BookPipelineRunError', code: options.structureThrows });
      return options.structureResult ?? { applied: ops.map(op => op.id), refused: [], affected: 1 };
    }
  };
  const nodes = ['r', 'a', 'b', 'c'].map(id => ({ id, parentId: id === 'r' ? null : 'r', title: id.toUpperCase() }));
  const baselineOf = (ids, extra = {}) => ({
    runId: 'run-1', phaseStartedAt: doc.bookPipeline.phaseStartedAt, unlocked: ids, thread: options.thread ?? '', nodes, busy: false, ...extra, prompts: Object.fromEntries(ids.map(id => [id, { path: `${id}.md`, prompt: prompts[id], kind: 'chapter' }]))
  });
  return { deps, doc, cards, writes, calls, state, baselineOf, prompts };
}
const bookAction = changes => ({ kind: 'edit_book_plan', changes });

test('edit_book_plan: writes the composed Prompt, follows covers into the summary and refreshes the previous card next line', async () => {
  const w = planWorld();
  const outcome = plain(await applyBookPlanEdit(w.deps, bookAction([{ id: 'b', covers: 'new b', checklist: [{ type: 'fact', text: 'who pays' }] }]), { bookPlan: w.baselineOf(['b']) }));
  assert.equal(outcome.status, 'done');
  assert.deepEqual(w.writes, ['b.md', 'a.md']);
  assert.match(w.cards.get('b.md').prompt, /new b/);
  assert.match(w.cards.get('b.md').prompt, /who pays/);
  assert.equal(w.cards.get('b.md').summary, 'new b');
  assert.match(w.cards.get('a.md').prompt, /new b/, 'the card before still says what comes next');
  assert.doesNotMatch(w.cards.get('a.md').prompt, /old b/);
});

test('edit_book_plan: a Prompt changed after the proposal is skipped and said so; the others are still written', async () => {
  const w = planWorld();
  w.cards.get('b.md').prompt += '\nthe reader added a line';
  const outcome = plain(await applyBookPlanEdit(w.deps, bookAction([
    { id: 'b', entry: 'new entry' }, { id: 'c', entry: 'other entry' }
  ]), { bookPlan: w.baselineOf(['b', 'c']) }));
  assert.equal(outcome.status, 'done');
  assert.match(outcome.note, /tell the chief editor/);
  assert.match(outcome.note, /1 cards left/);
  assert.equal(outcome.label, t('ui.map_chat_do_edit_book_plan_0', 1), 'the line counts the cards written, not the 2 proposed');
  assert.deepEqual(w.writes, ['c.md']);
  const all = plain(await applyBookPlanEdit(w.deps, bookAction([{ id: 'b', entry: 'x' }]), { bookPlan: w.baselineOf(['b']) }));
  assert.deepEqual(all, skippedOutcome('ui.map_chat_skip_book_cards'));
});

test('edit_book_plan: a change that would not change the Prompt is skipped; nothing is written', async () => {
  const w = planWorld();
  const same = plain(await applyBookPlanEdit(w.deps, bookAction([{ id: 'b', entry: 'e' }]), { bookPlan: w.baselineOf(['b']) }));
  assert.deepEqual(same, skippedOutcome('ui.map_chat_skip_book_cards'));
  assert.deepEqual(w.writes, []);
});

test('edit_book_plan: a locked card is refused (not in the proposal, or hand-edited by now)', async () => {
  const w = planWorld();
  const notProposed = plain(await applyBookPlanEdit(w.deps, bookAction([{ id: 'b', entry: 'x' }]), { bookPlan: w.baselineOf([]) }));
  assert.equal(notProposed.status, 'skipped');
  w.cards.get('b.md').raw = '---\ntitle: B\n---\n\n<!-- visual-agent-map:detail:start -->\nhand text here\n<!-- visual-agent-map:detail:end -->\n';
  const handEdited = plain(await applyBookPlanEdit(w.deps, bookAction([{ id: 'b', entry: 'x' }]), { bookPlan: w.baselineOf(['b']) }));
  assert.equal(handEdited.status, 'skipped');
  assert.deepEqual(w.writes, []);
});

test('edit_book_plan: nothing is written once the run has left the plan review, or is another run', async () => {
  for (const change of [
    w => { w.doc.bookPipeline.phase = 'writing'; },
    w => { w.doc.bookPipeline.planReview = false; },
    w => { w.doc.bookPipeline.status = 'stopped'; },
    w => { w.doc.bookPipeline.runId = 'run-2'; },
    // The same run back at gate 1 a second time: a proposal made at the earlier gate is not applied to it.
    w => { w.doc.bookPipeline.phaseStartedAt = '2026-11-18T00:00:00.000Z'; }
  ]) {
    const w = planWorld();
    const baseline = w.baselineOf(['b']);
    change(w);
    const outcome = plain(await applyBookPlanEdit(w.deps, bookAction([{ id: 'b', entry: 'x' }]), { bookPlan: baseline }));
    assert.deepEqual(outcome, skippedOutcome('ui.map_chat_skip_book_started'));
    assert.deepEqual(w.writes, []);
  }
  const w = planWorld();
  assert.deepEqual(plain(await applyBookPlanEdit(w.deps, bookAction([{ id: 'b', entry: 'x' }]), {})), skippedOutcome('ui.map_chat_skip_book_started'), 'no bookPlan in the baseline: not worded as a switched or closed map');
});

test('edit_book_plan: a Summary the reader changed since the proposal stays, while the Prompt is still written; an unchanged one follows the covers', async () => {
  const w = planWorld();
  w.cards.get('b.md').summary = 'my own words';
  const baseline = w.baselineOf(['b', 'c']);
  baseline.prompts.b.summary = 'old b'; baseline.prompts.c.summary = '';
  const outcome = plain(await applyBookPlanEdit(w.deps, bookAction([{ id: 'b', covers: 'new b', checklist: [{ id: 'C1', type: 'structure', text: 'n' }] }, { id: 'c', covers: 'new c', checklist: [{ id: 'C1', type: 'structure', text: 'n' }] }]), { bookPlan: baseline }));
  assert.equal(outcome.status, 'done');
  assert.match(w.cards.get('b.md').prompt, /new b/, 'the Prompt is written');
  assert.equal(w.cards.get('b.md').summary, 'my own words', 'the reader\'s Summary is not overwritten');
  assert.equal(w.cards.get('c.md').summary, 'new c', 'an untouched Summary follows the covers');
});

test('edit_book_plan: the view memory leaving the review mid-write stops the write (authorize)', async () => {
  const w = planWorld();
  const guarded = w.deps.updateNoteGuarded;
  w.deps.updateNoteGuarded = async (...args) => { w.state.memory = { ...w.doc, bookPipeline: { ...w.doc.bookPipeline, phase: 'writing' } }; return guarded(...args); };
  const outcome = plain(await applyBookPlanEdit(w.deps, bookAction([{ id: 'b', entry: 'x' }, { id: 'c', entry: 'y' }]), { bookPlan: w.baselineOf(['b', 'c']) }));
  assert.equal(outcome.status, 'skipped');
  assert.deepEqual(w.writes, []);
});

test('chat action writer: edit_book_plan goes to the port with the baseline', async () => {
  const w = world();
  const seen = [];
  const writer = new ChatActionWriter({ ...w.ports, applyBookPlanEdit: async (action, baseline) => { seen.push([action.kind, baseline.bookPlan.runId]); return { status: 'done' }; } });
  const outcome = plain(await writer.write(bookAction([{ id: 'x', entry: 'y' }]), w.baseline({ bookPlan: { runId: 'run-1', unlocked: [], prompts: {} } }), () => true, w.run()));
  assert.deepEqual(outcome, { status: 'done' });
  assert.deepEqual(seen, [['edit_book_plan', 'run-1']]);
});

test('book plan by chat beside a research tree: the book tree\'s plan is offered and edited, the research cards are not; beside a second book tree it stays the open book\'s plan', async () => {
  const w = planWorld();
  w.doc.nodes = [node('research', null), node('finding', 'research'), ...w.doc.nodes.map(n => (n.id === 'r' ? { ...n, treeKind: 'book' } : n))];
  const input = await bookPlanChatInput(w.deps);
  assert.ok(input, 'the plan is offered to the chat');
  assert.deepEqual(plain(input).cards.map(card => card.id), ['r', 'a', 'b', 'c'], 'only the book\'s cards');
  const outcome = plain(await applyBookPlanEdit(w.deps, bookAction([{ id: 'b', covers: 'new b' }]), { bookPlan: w.baselineOf(['b']) }));
  assert.equal(outcome.status, 'done');
  assert.deepEqual(w.writes, ['b.md', 'a.md'], 'no research note is written');
  w.doc.nodes.push({ ...node('r2', null), treeKind: 'book' });
  assert.deepEqual(plain(await bookPlanChatInput(w.deps)).cards.map(card => card.id), ['r', 'a', 'b', 'c'], 'a second book tree: still the open book, and only its cards');
});

test('bookPlanChatInput: only in the plan review; cards in reading order with the proposal baseline; locked marked', async () => {
  const w = planWorld();
  const input = plain(await bookPlanChatInput(w.deps));
  assert.equal(input.runId, 'run-1');
  assert.deepEqual(input.cards.map(card => card.id), ['r', 'a', 'b', 'c']);
  assert.equal(input.prompts.b.prompt, w.prompts.b);
  assert.equal(input.prompts.b.kind, 'chapter');
  assert.equal(input.prompts.b.title, 'B');
  w.doc.bookPipeline.phase = 'writing';
  assert.equal(await bookPlanChatInput(w.deps), undefined);
  const none = planWorld();
  none.state.memory = null;
  assert.equal(await bookPlanChatInput(none.deps), undefined);
});

test('P3 bookPlanChatInput: with a length plan each card carries its own point range (the preface keeps 3 to 6); without one, none', async () => {
  const lp = load('core/book-pipeline/length-plan.ts');
  const w = planWorld();
  assert.ok(plain(await bookPlanChatInput(w.deps)).cards.every(card => card.pointsRange === undefined));
  w.doc.bookPipeline.lengthPlan = { minutes: 30, unit: '字', total: 7500, weights: { a: 3, c: 1 }, round: 0 };
  const input = plain(await bookPlanChatInput(w.deps));
  const shape = lp.lengthShapeOf(['r', 'a', 'b', 'c'].map(id => ({ id, parentId: id === 'r' ? null : 'r', title: id })), 'r');
  const ceilings = lp.cardCeilings({ total: 7500, unit: '字', weights: { a: 3, c: 1 } }, shape);
  const by = Object.fromEntries(input.cards.map(card => [card.id, card.pointsRange]));
  assert.equal(by.r, '3 to 6', 'the preface');
  for (const id of ['a', 'b', 'c']) { const { min, max } = lp.pointsRange(ceilings[id], '字'); assert.equal(by[id], `${min} to ${max}`, id); }
  assert.ok(ceilings.a > ceilings.c);
});

test('bookPlanChatInput: ranges are the plan editor\'s own per-card points range with a length plan, and absent without one', async () => {
  const lp = load('core/book-pipeline/length-plan.ts');
  const w = planWorld();
  assert.equal(plain(await bookPlanChatInput(w.deps)).ranges, undefined);
  w.doc.bookPipeline.lengthPlan = { minutes: 30, unit: '字', total: 7500, weights: { a: 3, c: 1 }, round: 0 };
  const input = plain(await bookPlanChatInput(w.deps));
  const shape = lp.lengthShapeOf(['r', 'a', 'b', 'c'].map(id => ({ id, parentId: id === 'r' ? null : 'r', title: id })), 'r');
  const ceilings = lp.cardCeilings({ total: 7500, unit: '字', weights: { a: 3, c: 1 } }, shape);
  for (const id of ['a', 'b', 'c']) assert.deepEqual(input.ranges[id], plain(lp.pointsRange(ceilings[id], '字')), id);
  assert.deepEqual(input.ranges.r, { min: 3, max: 6 }, 'the preface');
  for (const card of input.cards) assert.equal(card.pointsRange, `${input.ranges[card.id].min} to ${input.ranges[card.id].max}`, 'the text the model sees is the same range');
});

test('edit_book_plan: skipped cards are named with the reason (locked / changed since the proposal); a no-change card is only counted', async () => {
  const w = planWorld();
  w.cards.get('b.md').prompt += '\nthe reader added a line';
  const changed = plain(await applyBookPlanEdit(w.deps, bookAction([
    { id: 'b', entry: 'new entry' }, { id: 'c', entry: 'other entry' }
  ]), { bookPlan: w.baselineOf(['b', 'c']) }));
  assert.match(changed.note, /\(1 cards left as they are\): B \(changed since the proposal\)$/);
  const lockedWorld = planWorld();
  const locked = plain(await applyBookPlanEdit(lockedWorld.deps, bookAction([
    { id: 'b', entry: 'x' }, { id: 'c', entry: 'other entry' }
  ]), { bookPlan: lockedWorld.baselineOf(['c']) }));
  assert.match(locked.note, /\(1 cards left as they are\): b \(locked\)$/, 'a card outside the proposal falls back to its id');
  const same = planWorld();
  const noChange = plain(await applyBookPlanEdit(same.deps, bookAction([
    { id: 'b', entry: 'e' }, { id: 'c', entry: 'other entry' }
  ]), { bookPlan: same.baselineOf(['b', 'c']) }));
  assert.match(noChange.note, /\(1 cards left as they are\)$/);
  assert.doesNotMatch(noChange.note, /B/);
});

// ---- bookPlanDiff (the plan card's before / after) ----

const { bookPlanDiff, bookThreadDiff, bookStructureCard } = load('experiences/visual-map/book-plan-diff.ts', { obsidian: {} });

test('bookPlanDiff: only the changed fields are shown, with the card title; points and checklist are joined', () => {
  const w = planWorld();
  const baseline = { bookPlan: { ...w.baselineOf(['b']), prompts: { b: { path: 'b.md', prompt: w.prompts.b, kind: 'chapter', title: 'B' } } } };
  const cards = plain(bookPlanDiff(bookAction([
    { id: 'b', entry: 'new entry', handoff: 'h', points: ['p1', 'p2'], checklist: [{ type: 'fact', text: 'who pays' }] }
  ]), baseline));
  assert.equal(cards.length, 1);
  assert.equal(cards[0].title, 'B');
  assert.deepEqual(cards[0].fields.map(f => f.label), [t('ui.map_chat_book_field_entry'), t('ui.map_chat_book_field_points'), t('ui.map_chat_book_field_checklist')]);
  assert.deepEqual(cards[0].fields.map(f => [f.before, f.after]), [['e', 'new entry'], ['p1', 'p1, p2'], ['c1', 'who pays']]);
});

test('bookPlanDiff: an unknown id is skipped, a card with no real change is dropped, nothing left returns undefined', () => {
  const w = planWorld();
  const baseline = { bookPlan: w.baselineOf(['b', 'c']) };
  const cards = plain(bookPlanDiff(bookAction([{ id: 'zzz', entry: 'x' }, { id: 'b', entry: 'e' }, { id: 'c', entry: 'new' }]), baseline));
  assert.equal(cards.length, 1);
  assert.equal(cards[0].title, 'c', 'a card without a title falls back to its id');
  assert.equal(bookPlanDiff(bookAction([{ id: 'zzz', entry: 'x' }, { id: 'b', entry: 'e' }]), baseline), undefined);
  assert.equal(bookPlanDiff(bookAction([{ id: 'b', entry: 'x' }]), undefined), undefined);
  assert.equal(bookPlanDiff(bookAction([{ id: 'b', entry: 'x' }]), {}), undefined);
});

test('bookPlanDiff: a field that is empty before shows an empty before', () => {
  const empty = planText.composeCardPrompt({ role: 'body', kind: 'chapter', covers: 'c', points: [], entry: '', handoff: 'h', checklist: [] }, 'en');
  const baseline = { bookPlan: { runId: 'run-1', unlocked: ['b'], prompts: { b: { path: 'b.md', prompt: empty, kind: 'chapter', title: 'B' } } } };
  const cards = plain(bookPlanDiff(bookAction([{ id: 'b', entry: 'fresh', points: ['p1', 'p2'] }]), baseline));
  assert.deepEqual(cards[0].fields.map(f => [f.before, f.after]), [['', 'fresh'], ['', 'p1, p2']]);
});

test('diffParts: a long list that only gains an item at the front keeps the rest; a full rewrite has no kept part', () => {
  const { diffParts } = load('experiences/visual-map/book-plan-diff.ts', { obsidian: {} });
  const before = '選一個決定、列出選項、估機率、算期望值';
  assert.deepEqual(plain(diffParts(before, '先接受不完美、' + before)), [{ kind: 'ins', text: '先接受不完美、' }, { kind: 'same', text: before }]);
  assert.deepEqual(plain(diffParts('甲。乙。丙。', '甲。改。丙。')), [{ kind: 'same', text: '甲。' }, { kind: 'del', text: '乙。' }, { kind: 'ins', text: '改。' }, { kind: 'same', text: '丙。' }]);
  assert.equal(diffParts('', 'x'), undefined);
  const w = planWorld();
  const baseline = { bookPlan: { ...w.baselineOf(['b']), prompts: { b: { path: 'b.md', prompt: w.prompts.b, kind: 'chapter', title: 'B' } } } };
  const fields = plain(bookPlanDiff(bookAction([{ id: 'b', entry: 'new entry', points: ['p1', 'p2'] }]), baseline))[0].fields;
  assert.equal(fields[0].parts, undefined, 'nothing kept: shown whole');
  assert.deepEqual(fields[1].parts.map(p => p.kind), ['same', 'ins']);
});

// ---- edit_book_thread / edit_book_structure (P4: the apply paths) ----

const sections = load('core/book-pipeline/note-sections.ts');
const threadRoot = thread => sections.replaceBookPlanSection('# Root\n\nintro\n', planText.composeBookPlan({ thread, decisions: {}, materials: [] }, 'en').replace(/^## .*\n\n?/, ''));
const threadAction = content => ({ kind: 'edit_book_thread', content });
const structAction = items => ({ kind: 'edit_book_structure', items });

test('edit_book_thread: writes only the thread lines of the root note; 0 pipeline calls', async () => {
  const raw = threadRoot('old thread');
  const w = planWorld({ rootRaw: raw, thread: 'old thread' });
  const outcome = plain(await applyBookThreadEdit(w.deps, threadAction('a new thread'), { bookPlan: w.baselineOf(['a']) }));
  assert.equal(outcome.status, 'done', JSON.stringify(outcome));
  const now = w.cards.get('r.md').raw;
  assert.equal(planText.parseBookPlanBody(now).thread, 'a new thread');
  assert.equal(now, planText.replaceBookPlanThread(raw, 'a new thread'), 'nothing but the thread lines changed');
  assert.deepEqual(w.writes, ['r.md']);
  assert.deepEqual(w.calls, []);
});

test('edit_book_thread: a thread changed since the proposal, a run that left the review, a busy baseline, a note with no thread: skipped, nothing written', async () => {
  const changed = planWorld({ rootRaw: threadRoot('typed by the author'), thread: 'old thread' });
  assert.deepEqual(plain(await applyBookThreadEdit(changed.deps, threadAction('x'), { bookPlan: changed.baselineOf([]) })), skippedOutcome('ui.map_chat_skip_book_thread_changed'));
  const left = planWorld({ rootRaw: threadRoot('old thread'), thread: 'old thread' });
  left.doc.bookPipeline.phase = 'writing';
  assert.deepEqual(plain(await applyBookThreadEdit(left.deps, threadAction('x'), { bookPlan: left.baselineOf([]) })), skippedOutcome('ui.map_chat_skip_book_started'));
  const busy = planWorld({ rootRaw: threadRoot('old thread'), thread: 'old thread' });
  assert.deepEqual(plain(await applyBookThreadEdit(busy.deps, threadAction('x'), { bookPlan: busy.baselineOf([], { busy: true }) })), skippedOutcome('ui.map_chat_skip_book_started'));
  assert.deepEqual(plain(await applyBookThreadEdit(busy.deps, threadAction('x'), {})), skippedOutcome('ui.map_chat_skip_book_started'));
  const none = planWorld({ rootRaw: '# Root\n\nno callout', thread: '' });
  assert.deepEqual(plain(await applyBookThreadEdit(none.deps, threadAction('x'), { bookPlan: none.baselineOf([]) })), skippedOutcome('ui.map_chat_skip_book_thread_none'));
  for (const w of [changed, left, busy, none]) assert.deepEqual(w.writes, []);
});

test('edit_book_thread: the run leaves the review between the read and the write: the write is discarded', async () => {
  const w = planWorld({ rootRaw: threadRoot('old thread'), thread: 'old thread' });
  const raw = w.deps.updateNoteRawGuarded;
  w.deps.updateNoteRawGuarded = async (...args) => { w.doc.bookPipeline.phase = 'writing'; return raw(...args); };
  assert.deepEqual(plain(await applyBookThreadEdit(w.deps, threadAction('x'), { bookPlan: w.baselineOf([]) })), skippedOutcome('ui.map_chat_skip_book_started'));
  assert.deepEqual(w.writes, []);
});

test('edit_book_structure: the runner is called once with the proposal-time run, tree and the ops; the result line names the cards and calls', async () => {
  const w = planWorld({ structureResult: { applied: ['x'], refused: [], affected: 2 } });
  const baseline = { bookPlan: w.baselineOf(['a', 'b', 'c']) };
  const outcome = plain(await applyBookStructureEdit(w.deps, structAction([
    { kind: 'move', nodeId: 'c', newParentId: 'r', beforeId: 'a' },
    { kind: 'rename', nodeId: 'b', title: 'B2' }
  ]), baseline));
  assert.equal(w.calls.length, 1);
  assert.deepEqual(plain(w.calls[0].expect), plain({ runId: 'run-1', phaseStartedAt: w.doc.bookPipeline.phaseStartedAt, nodes: baseline.bookPlan.nodes }));
  assert.deepEqual(plain(w.calls[0].ops).map(op => op.kind), ['move', 'rename']);
  assert.equal('after' in w.calls[0].ops[0], false, 'before a, the first child: no previous sibling');
  assert.equal(w.calls[0].opening(1), t('ui.map_chat_opening_book_struct_0', 1), 'the opening line is built from the count the runner gives it');
  assert.equal(w.calls[0].opening(0), t('ui.map_chat_opening_book_struct_none'));
  assert.deepEqual(outcome, { status: 'done', loud: true, label: t('ui.map_chat_do_edit_book_structure_0', 1), note: t('ui.map_chat_line_book_struct_0_1', 2, 2) });
  assert.deepEqual(w.writes, [], 'no card is written by the generic path');
});

test('edit_book_structure: 0 re-planned cards gets the no-AI line', async () => {
  const w = planWorld({ structureResult: { applied: ['x'], refused: [], affected: 0 } });
  const outcome = plain(await applyBookStructureEdit(w.deps, structAction([{ kind: 'rename', nodeId: 'b', title: 'B2' }]), { bookPlan: w.baselineOf(['b']) }));
  assert.deepEqual(outcome, { status: 'done', loud: true, label: t('ui.map_chat_do_edit_book_structure_0', 1), note: t('ui.map_chat_line_book_struct_none') });
  assert.equal(w.calls[0].opening(0), t('ui.map_chat_opening_book_struct_none'));
});

test('edit_book_structure: refusals map to the owner-readable lines (stale, not_gate1, busy, locked, has children, over the cap)', async () => {
  const items = [{ kind: 'remove', nodeId: 'b' }];
  const run = async options => {
    const w = planWorld(options);
    return plain(await applyBookStructureEdit(w.deps, structAction(items), { bookPlan: w.baselineOf(['b']) }));
  };
  assert.deepEqual(await run({ structureThrows: 'stale' }), skippedOutcome('ui.map_chat_skip_book_stale'));
  assert.deepEqual(await run({ structureThrows: 'not_gate1' }), skippedOutcome('ui.map_chat_skip_book_started'));
  assert.deepEqual(await run({ structureThrows: 'busy' }), skippedOutcome('ui.map_chat_skip_book_busy'));
  const refused = code => ({ structureResult: { applied: [], refused: [{ id: 'will-not-match', code }], affected: 0 } });
  const w = planWorld(refused('x'));
  w.deps.editStructure = async ops => ({ applied: [], refused: [{ id: ops[0].id, code: 'locked' }], affected: 0 });
  assert.deepEqual(plain(await applyBookStructureEdit(w.deps, structAction(items), { bookPlan: w.baselineOf(['b']) })), { status: 'skipped', reason: t('ui.map_chat_skip_book_struct_locked_0', 'B') });
  w.deps.editStructure = async ops => ({ applied: [], refused: [{ id: ops[0].id, code: 'has_children' }], affected: 0 });
  assert.deepEqual(plain(await applyBookStructureEdit(w.deps, structAction(items), { bookPlan: w.baselineOf(['b']) })), { status: 'skipped', reason: t('ui.map_chat_skip_book_struct_children_0', 'B') });
  w.deps.editStructure = async () => ({ applied: [], refused: [], affected: 0 });
  assert.deepEqual(plain(await applyBookStructureEdit(w.deps, structAction(items), { bookPlan: w.baselineOf(['b']) })), { status: 'skipped', reason: t('ui.book_struct_over_cap') });
  w.deps.editStructure = async ops => ({ applied: [ops[0].id], refused: [{ id: ops[1].id, code: 'locked' }], affected: 0 });
  const part = plain(await applyBookStructureEdit(w.deps, structAction([{ kind: 'rename', nodeId: 'a', title: 'A2' }, { kind: 'remove', nodeId: 'c' }]), { bookPlan: w.baselineOf(['a', 'c']) }));
  assert.equal(part.status, 'done'); assert.match(part.note, /C/);
  assert.equal(part.label, t('ui.map_chat_do_edit_book_structure_0', 1), 'the line counts what was applied, not the 2 proposed');
  // A card the card's own rule shows as the author's: the refusal is said, and the runner is not asked for it.
  const mine = planWorld();
  assert.deepEqual(plain(await applyBookStructureEdit(mine.deps, structAction(items), { bookPlan: mine.baselineOf([]) })), { status: 'skipped', reason: t('ui.map_chat_skip_book_struct_locked_0', 'B') });
  assert.equal(mine.calls.length, 0);
  const other = planWorld({ structureThrows: 'missing' });
  await assert.rejects(applyBookStructureEdit(other.deps, structAction(items), { bookPlan: other.baselineOf(['b']) }), /x/);
});

test('edit_book_structure: no plan, a busy plan or a run that left the review: the runner is not called', async () => {
  const w = planWorld();
  const items = [{ kind: 'remove', nodeId: 'b' }];
  assert.deepEqual(plain(await applyBookStructureEdit(w.deps, structAction(items), {})), skippedOutcome('ui.map_chat_skip_book_started'));
  assert.deepEqual(plain(await applyBookStructureEdit(w.deps, structAction(items), { bookPlan: w.baselineOf([], { busy: true }) })), skippedOutcome('ui.map_chat_skip_book_started'));
  w.doc.bookPipeline.phase = 'writing';
  assert.deepEqual(plain(await applyBookStructureEdit(w.deps, structAction(items), { bookPlan: w.baselineOf([]) })), skippedOutcome('ui.map_chat_skip_book_started'));
  assert.deepEqual(w.calls, []);
});

test('chat action writer: edit_book_thread and edit_book_structure go to their ports with the baseline (thread, then plan, then structure is the reply order)', async () => {
  const w = world();
  const seen = [];
  const ports = { ...w.ports,
    applyBookThreadEdit: async (action, baseline) => { seen.push(['thread', baseline.bookPlan.thread]); return { status: 'done' }; },
    applyBookPlanEdit: async () => { seen.push(['plan']); return { status: 'done' }; },
    applyBookStructureEdit: async (action, baseline) => { seen.push(['structure', baseline.bookPlan.nodes.length]); return { status: 'done' }; } };
  const writer = new ChatActionWriter(ports);
  const baseline = w.baseline({ bookPlan: { runId: 'run-1', unlocked: [], thread: 'T', nodes: [{ id: 'r', parentId: null, title: 'R' }], busy: false, prompts: {} } });
  for (const action of [threadAction('x'), bookAction([{ id: 'x', entry: 'y' }]), structAction([{ kind: 'remove', nodeId: 'b' }])])
    assert.deepEqual(plain(await writer.write(action, baseline, () => true, w.run())), { status: 'done' });
  assert.deepEqual(seen, [['thread', 'T'], ['plan'], ['structure', 1]]);
});

test('bookPlanChatInput: thread, nodes in reading order (the shape the runner compares) and busy while the plan is planned again', async () => {
  const w = planWorld({ rootRaw: threadRoot('old thread') });
  const input = plain(await bookPlanChatInput(w.deps));
  assert.equal(input.thread, 'old thread');
  assert.equal(input.busy, false);
  assert.deepEqual(input.nodes, [{ id: 'r', parentId: null, title: 'R' }, { id: 'a', parentId: 'r', title: 'A' }, { id: 'b', parentId: 'r', title: 'B' }, { id: 'c', parentId: 'r', title: 'C' }]);
  w.doc.bookPipeline.phase = 'planning'; w.doc.bookPipeline.planEdited = true;
  const busy = plain(await bookPlanChatInput(w.deps));
  assert.equal(busy.busy, true); assert.deepEqual(busy.cards, []); assert.equal(busy.thread, 'old thread');
  delete w.doc.bookPipeline.planEdited;
  assert.equal(await bookPlanChatInput(w.deps), undefined, 'planning without an edit is not a chat state');
});

// ---- bookThreadDiff / bookStructureCard (the plan card's thread and structure parts) ----

const tree = (unlocked = ['ch1', 'ch2', 'sec']) => ({ bookPlan: { runId: 'r', unlocked, thread: 'old', prompts: {}, nodes: [
  { id: 'root', parentId: null, title: 'Book' }, { id: 'ch1', parentId: 'root', title: 'One' },
  { id: 'sec', parentId: 'ch1', title: 'Sec' }, { id: 'ch2', parentId: 'root', title: 'Two' }] } });
const structure = items => ({ kind: 'edit_book_structure', items });
const lineTexts = card => card.lines.map(l => l.text);

test('bookThreadDiff: old and new thread, the note; nothing when unchanged or no baseline', () => {
  const card = plain(bookThreadDiff({ kind: 'edit_book_thread', content: 'new' }, tree()));
  assert.equal(card.title, t('ui.map_chat_book_thread_title')); assert.equal(card.place, 'first');
  assert.deepEqual(card.fields, [{ label: '', before: 'old', after: 'new' }]); assert.equal(card.note, t('ui.map_chat_book_thread_note'));
  assert.equal(bookThreadDiff({ kind: 'edit_book_thread', content: 'old' }, tree()), undefined);
  assert.equal(bookThreadDiff({ kind: 'edit_book_thread', content: 'x' }, undefined), undefined);
});

test('bookStructureCard: add, move, rename, remove lines; the cost equals the runner rule (reviewAffected on the simulation)', () => {
  const add = plain(bookStructureCard(structure([{ kind: 'add', parentId: 'root', title: 'New', summary: 's' }]), tree()));
  assert.equal(add.title, t('ui.map_chat_book_struct_title')); assert.equal(add.place, 'last');
  assert.deepEqual(lineTexts(add), [t('ui.book_struct_add_chapter_0_1', t('ui.book_struct_place_chapter_0', 3), 'New')]);
  assert.equal(add.note, t('ui.map_chat_book_struct_cost_0_1', 1, 1));
  const move = plain(bookStructureCard(structure([{ kind: 'move', nodeId: 'ch2', newParentId: 'root', beforeId: 'ch1' }]), tree()));
  assert.deepEqual(lineTexts(move), [t('ui.book_struct_move_0_1_2', 'Two', t('ui.book_struct_place_chapter_0', 2), t('ui.book_struct_place_chapter_0', 1))]);
  assert.equal(move.note, t('ui.map_chat_book_struct_cost_0_1', 1, 1));
  const rename = plain(bookStructureCard(structure([{ kind: 'rename', nodeId: 'ch2', title: 'Deux' }]), tree()));
  assert.deepEqual(lineTexts(rename), [t('ui.book_struct_rename_0_1', 'Two', 'Deux')]); assert.equal(rename.note, t('ui.map_chat_book_struct_cost_none'));
  const remove = plain(bookStructureCard(structure([{ kind: 'remove', nodeId: 'ch2' }]), tree()));
  assert.deepEqual(lineTexts(remove), [t('ui.book_struct_remove_0_1', 'Two', t('ui.book_struct_place_chapter_0', 2)), t('ui.map_chat_book_struct_leftout_note')]);
  assert.equal(remove.lines[1].small, true); assert.equal(remove.note, t('ui.map_chat_book_struct_cost_none'));
});

test('bookStructureCard: refusals the rules already predict (locked, over the cap); a chapter now takes its sections and no cost when nothing applies', () => {
  const locked = plain(bookStructureCard(structure([{ kind: 'rename', nodeId: 'ch2', title: 'X' }]), tree(['ch1', 'sec'])));
  assert.deepEqual(lineTexts(locked), [t('ui.map_chat_skip_book_struct_locked_0', 'Two')]); assert.equal(locked.note, undefined);
  // A chapter with sections is no longer refused: it goes with its sections, and the line says how many (stays on the map, not archived).
  const kids = plain(bookStructureCard(structure([{ kind: 'remove', nodeId: 'ch1' }]), tree()));
  assert.deepEqual(lineTexts(kids), [t('ui.book_struct_remove_sections_0_1_2', 'One', t('ui.book_struct_place_chapter_0', 1), 1), t('ui.map_chat_book_struct_leftout_note')]);
  const branch = plain(bookStructureCard(structure([{ kind: 'remove', nodeId: 'ch1', branch: true }]), tree()));
  assert.equal(branch.lines.length, 2, JSON.stringify(branch)); // one remove that takes the subtree, then the note (was a remove per card)
  const many = plain(bookStructureCard(structure(Array.from({ length: 7 }, () => ({ kind: 'rename', nodeId: 'ch2', title: 'Z' }))), tree()));
  assert.deepEqual(lineTexts(many), [t('ui.map_chat_book_struct_over_cap_0', 7)]); assert.equal(many.note, undefined);
  assert.equal(bookStructureCard(structure([]), { bookPlan: { ...tree().bookPlan, nodes: [] } }), undefined);
  assert.equal(bookStructureCard(structure([]), undefined), undefined);
});

// ---- the shared AI write gate (V3.3 #02) ----

test('AI write gate (chat): a lock that lands after the lock check is still refused at the write, nothing written', async () => {
  for (const action of [{ kind: 'rename_topic', nodeId: 'a', title: 'A2' }, { kind: 'update_summary', nodeId: 'a', summary: 'S2' }, { kind: 'edit_topic_note', nodeId: 'a', detail: 'D2' }]) {
    const w = world();
    const baseline = w.baseline();
    baseline.topicHashes.a.detailHash = contentHash('');
    // The lock check passed (no reason), then the card was locked on disk before the write read it again.
    w.notes.get('a').aiLocked = true;
    const { outcome } = await apply(w, action, baseline);
    assert.deepEqual(outcome, skippedOutcome('ui.ai_locked_notice'), action.kind);
    assert.deepEqual(w.only('noteChange'), [], action.kind);
    assert.equal(w.history.length, 0, action.kind);
  }
});

test('AI write gate (chat): partial apply skips only the changed card, keeps the earlier write and runs nothing again (chat-data)', async () => {
  const w = world();
  const baseline = w.baseline();
  baseline.topicHashes.b.title = 'What the model saw';
  const actions = [{ kind: 'rename_topic', nodeId: 'a', title: 'A2' }, { kind: 'rename_topic', nodeId: 'b', title: 'B2' }, { kind: 'rename_topic', nodeId: 'c', title: 'C2' }];
  const run = w.run();
  const outcomes = [];
  for (const action of actions) outcomes.push((await apply(w, action, baseline, run)).outcome);
  assert.deepEqual(outcomes, [{ status: 'done' }, skippedOutcome('ui.map_chat_skip_topic_changed'), { status: 'done' }]);
  assert.deepEqual(w.only('noteChange'), [['noteChange', 'a', { title: 'A2' }], ['noteChange', 'c', { title: 'C2' }]]);
  assert.equal(w.notes.get('a').title, 'A2', 'the succeeded action is not rolled back');
  assert.equal(w.notes.get('b').title, 'B', 'the skipped card is as the user left it');
  assert.deepEqual([...run.notes].sort(), ['a', 'c']);
});

test('AI write gate (chat): an injected or invalid action cannot change a topic identity, unlock a card or reach an unknown card', async () => {
  const note = '---\nagent-map-node: true\nnode-id: a\n---\nbody';
  const w = world({ files: { 'notes/x.md': note, 'notes/l.md': 'plain' } });
  const baseline = w.baseline({ mdHashes: { 'notes/x.md': contentHash(note), 'notes/l.md': contentHash('plain') } });
  const before = JSON.stringify([...w.files]);
  const identity = await apply(w, { kind: 'edit_md_file', path: 'notes/x.md', find: 'node-id: a', replace: 'node-id: evil' }, baseline);
  assert.deepEqual(identity.outcome.status, 'skipped');
  const unlock = await apply(w, { kind: 'edit_md_file', path: 'notes/l.md', find: 'plain', replace: '---\nai-locked: false\n---\nplain' }, baseline);
  assert.deepEqual(unlock.outcome.status, 'skipped');
  const ghost = await apply(w, { kind: 'rename_topic', nodeId: 'ghost', title: 'X' }, baseline);
  assert.deepEqual(ghost.outcome, skippedOutcome('ui.map_chat_skip_topic_gone'));
  assert.equal(JSON.stringify([...w.files]), before, 'every file byte for byte as before');
  assert.deepEqual(w.only('process'), []);
  assert.deepEqual(w.only('noteChange'), []);
  assert.equal(w.history.length, 0);
});

// ai-flows §AI 鎖定: the book plan chat leaves a note with `ai-locked: true` as it is and says why (the locked reason, not "changed").
test('book plan chat, AI lock: a locked card is left as it is and named locked; a locked book card refuses the thread edit; nothing written there', async () => {
  const w = planWorld();
  w.cards.get('b.md').aiLocked = true;
  const outcome = plain(await applyBookPlanEdit(w.deps, bookAction([{ id: 'b', entry: 'new entry' }, { id: 'c', entry: 'other entry' }]), { bookPlan: w.baselineOf(['b', 'c']) }));
  assert.equal(outcome.status, 'done', JSON.stringify(outcome));
  assert.match(outcome.note, /\(1 cards left as they are\): B \(locked\)$/);
  assert.ok(!w.writes.includes('b.md'));
  const root = planWorld({ rootRaw: threadRoot('old thread'), thread: 'old thread' });
  root.cards.get('r.md').aiLocked = true;
  assert.deepEqual(plain(await applyBookThreadEdit(root.deps, threadAction('x'), { bookPlan: root.baselineOf([]) })), skippedOutcome('ui.ai_locked_notice'));
  assert.deepEqual(root.writes, []);
});

// The result line of a failed chat action must not show an internal code (e.g. "changed-target"); the code stays in the exchange log only.
test('a failed chat action line shows plain words, never an internal code, in all three languages', () => {
  const codes = ['changed-target', 'changed-target-identity', 'changed-configuration', 'changed-source-identity', 'changed-source-resolution',
    'missing-target', 'stale-base', 'base-mismatch', 'stale-or-cancelled-write', 'stale-generation', 'locked-target', 'missing-or-locked-target',
    'unauthorized-source', 'missing-source', 'invalid-source', 'ambiguous-source', 'empty-prompt', 'self-reference', 'living-node-cycle',
    'living-node-busy', 'map-file-source', 'target-unavailable', 'some-future-code'];
  for (const code of codes) {
    const reason = chatFailureReason(new Error(code));
    assert.ok(reason && !reason.includes(code) && !/\b[a-z0-9]+(-[a-z0-9]+)+\b/.test(reason), `${code} -> ${reason}`);
  }
  assert.equal(chatFailureReason(new Error('The disk is full')), 'The disk is full'); // a real sentence is kept
  for (const language of ['en', 'zh-TW', 'zh-CN']) {
    const source = i18nSource(language);
    for (const key of ['ui.map_chat_fail_changed', 'ui.map_chat_fail_unknown']) assert.match(source, new RegExp(`"${key}": "[^"]+"`), `${language} ${key}`);
  }
});

test('chat action writer: P2.10-c c5 - a card the model saw only in the outline: the owner edits its summary while the reply is pending, update_summary is skipped as stale, the other action still runs', async () => {
  const w = world({ notes: { a: { title: 'A', summary: 'S0' }, b: { title: 'B', summary: 'B0' }, c: { title: 'C' } } });
  // The real context builder decides the baseline: no card is selected or referenced, so a is in the outline only.
  const outline = w.map.nodes.map(item => ({ id: item.id, title: w.notes.get(item.id).title, summary: w.notes.get(item.id).summary, parentId: item.parentId, depth: item.parentId ? 1 : 0 }));
  const context = buildMapChatContext({ mapTitle: 'Map', outline, selected: [], references: [], snippets: [], files: [], activeFile: null, history: [] });
  const baseline = { mdHashes: {}, topicHashes: context.topicHashes, mapSourcePaths: [] };
  w.notes.get('a').summary = 'OWNER-EDIT'; // the owner edits the note after the send, before the reply is applied
  const first = await apply(w, { kind: 'update_summary', nodeId: 'a', summary: 'STALE-WRITE2' }, baseline);
  assert.deepEqual(first.outcome, skippedOutcome('ui.map_chat_skip_topic_changed'));
  assert.equal(w.notes.get('a').summary, 'OWNER-EDIT');
  assert.deepEqual(w.only('noteChange'), []);
  const second = await apply(w, { kind: 'update_summary', nodeId: 'b', summary: 'B1' }, baseline);
  assert.deepEqual(second.outcome, { status: 'done', summaryCard: 'b' });
  assert.equal(w.notes.get('b').summary, 'B1');
});

// P2.1-b: a reply that arrives late, in the order of the live run: send (context built) -> owner edit -> reply -> apply.
// Contract chat-data.md: "stale: a target changed during the reply is skipped"; for topic actions the baseline is the title, summary,
// Detail hash and parentId of the card at send time. Position (x/y), the preview section and other cards are not part of it.
function sent(w, selectedIds) {
  const outline = w.map.nodes.map(item => ({ id: item.id, title: w.notes.get(item.id).title, summary: w.notes.get(item.id).summary, parentId: item.parentId, depth: item.parentId ? 1 : 0 }));
  const selected = selectedIds.map(id => ({ id, title: w.notes.get(id).title, summary: w.notes.get(id).summary, detail: w.notes.get(id).detail, path: `${id}.md` }));
  const context = buildMapChatContext({ mapTitle: 'Map', outline, selected, references: [], snippets: [], files: [], activeFile: null, history: [] });
  return { mdHashes: {}, topicHashes: context.topicHashes, mapSourcePaths: [] };
}
const lateWorld = () => world({ notes: { a: { title: 'A', summary: 'S0', detail: 'D0', preview: 'P0' }, b: { title: 'B', summary: 'B0' }, c: { title: 'C' } } });

test('chat action writer: the outline of a book is the book tree from its first card (a new root, or an empty title); any other map keeps its kind (owner 2026-12-23)', async () => {
  const add = async (options, parentId, extra = {}) => {
    const w = world({ bookOutline: true, ...options });
    await apply(w, { kind: 'add_child', parentId, title: 'X', ref: 'r1', summary: '', ...extra });
    return w.map.nodes.map(n => n.treeKind ?? '-').join('');
  };
  assert.equal(await add({ nodes: [], notes: {} }, ''), 'book' );
  assert.equal(await add({ nodes: [], notes: {} }, '', { question: 'Q' }), 'book', 'a brief does not make it a question tree');
  const title = () => ({ nodes: [node('a')], notes: { a: { title: 'A' } } });
  assert.equal(await add(title(), 'a'), 'book-');
  assert.equal(await add({ ...title(), bookOutline: false }, 'a'), '--');
  assert.equal(await add({ ...title(), notes: { a: { title: 'A', detail: 'my text' } } }, 'a'), '--', 'a card with text is research');
  assert.equal(await add({ nodes: [node('a'), node('b', 'a')], notes: { a: { title: 'A' }, b: { title: 'B' } } }, 'a'), '---', 'a tree that has cards already');
  assert.equal(await add({ nodes: [{ ...node('a'), treeKind: 'book' }], notes: { a: { title: 'A' } } }, ''), 'book-', 'one book a map');
});

test('chat action writer: P2.1-b (i) map chat add_child under a, the owner moved another card (Map.md x) while the reply was pending: the position is not a baseline field, the child is written', async () => {
  const w = lateWorld();
  const baseline = sent(w, []);
  w.nodeById('b').x = 37; // Map.md edit made while the reply was pending: a position, not title/summary/detail/parentId
  const { outcome } = await apply(w, { kind: 'add_child', parentId: 'a', title: 'X1', summary: 'late' }, baseline);
  assert.deepEqual(outcome, { status: 'done' });
  assert.equal(w.only('addNode').length, 1);
});

test('chat action writer: P2.1-b (i) the same reply when the owner changed what the baseline holds (the other card moved to another parent): that card is skipped as stale, nothing is written to it', async () => {
  const w = lateWorld();
  const baseline = sent(w, []);
  w.nodeById('b').parentId = 'c'; // Map.md edit while the reply was pending: parentId of b
  const { outcome } = await apply(w, { kind: 'update_summary', nodeId: 'b', summary: 'B1' }, baseline);
  assert.deepEqual(outcome, skippedOutcome('ui.map_chat_skip_topic_changed'));
  assert.deepEqual(w.only('noteChange'), []);
});

test('chat action writer: P2.1-b (ii) topic chat add_child under a, the owner appended to a.md outside Summary/Detail while pending: the parent is unchanged by the baseline rule, the child is written and the owner text kept', async () => {
  const w = lateWorld();
  const baseline = sent(w, ['a']);
  w.notes.get('a').preview += '\nOWNER-EDIT'; // appended to the note, before "## Detail": not title, summary or Detail
  const { outcome } = await apply(w, { kind: 'add_child', parentId: 'a', title: 'X1', summary: 'late' }, baseline);
  assert.deepEqual(outcome, { status: 'done' });
  assert.equal(w.only('addNode').length, 1);
  assert.equal(w.notes.get('a').preview, 'P0\nOWNER-EDIT');
});

test('chat action writer: P2.1-b (iii) topic chat update_summary on a, the owner edited outside Summary/Detail while pending: written, owner text kept; edited the Detail, the Summary or the title: skipped with its reason, nothing overwritten', async () => {
  const w = lateWorld();
  const baseline = sent(w, ['a']);
  w.notes.get('a').preview += '\nOWNER-EDIT';
  const { outcome } = await apply(w, { kind: 'update_summary', nodeId: 'a', summary: 'AI' }, baseline);
  assert.deepEqual(outcome, { status: 'done', summaryCard: 'a' });
  assert.equal(w.notes.get('a').summary, 'AI');
  assert.equal(w.notes.get('a').preview, 'P0\nOWNER-EDIT');
  for (const field of ['detail', 'summary', 'title']) {
    const late = lateWorld();
    const sentBaseline = sent(late, ['a']);
    late.notes.get('a')[field] = 'OWNER-EDIT';
    const result = await apply(late, { kind: 'update_summary', nodeId: 'a', summary: 'AI' }, sentBaseline);
    assert.deepEqual(result.outcome, skippedOutcome('ui.map_chat_skip_topic_changed'), field);
    assert.deepEqual(late.only('noteChange'), [], field);
    assert.equal(late.notes.get('a')[field], 'OWNER-EDIT', field);
  }
});

// Picture addresses in chat writes: a web picture the model wrote stays only when the program gave its address.
const EVIL = 'https://evil.example/?q=PRIVATE';
const ESC = '!\u200b[';
const WIKI = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/F.jpg';
const baseInput = { mapTitle: 'Map', outline: [], selected: [], references: [], snippets: [], files: [], history: [] };
const given = (...urls) => new Set(urls);

test('chat givenMedia: typed words and notes count, assistant turns and conversation summaries do not, and the prompt JSON is the same', () => {
  const GIVEN = 'https://typed.example/a.png';
  const LIVE = 'https://live.example/b.png';
  const PLAIN = 'https://plainlink.example/c.png';
  const input = {
    ...baseInput,
    outline: [{ id: 'a', title: 'A', summary: `![s](${LIVE})`, parentId: null, depth: 0 }],
    history: [{ role: 'user', text: `see ${GIVEN}` }, { role: 'assistant', text: 'use https://assistant.example/x.png' }],
    userTexts: [{ id: 't', parentId: null, text: 'node https://usertext.example/u.png' }],
    summaries: [{ id: 's', parentId: 'a', members: ['a'], text: 'https://bracket.example/s.png' }],
    files: [{ path: 'f.md', content: `[l](${PLAIN})` }]
  };
  const context = buildMapChatContext({ ...input, message: 'now https://message.example/m.png' });
  const has = url => context.givenMedia?.has(url) === true;
  assert.ok(has(GIVEN), 'a user turn');
  assert.ok(has('https://usertext.example/u.png'), 'a text node');
  assert.ok(has('https://message.example/m.png'), 'the current message');
  assert.ok(has(LIVE), 'a live picture in an outline summary');
  assert.equal(has(PLAIN), false, 'a plain link in a file');
  assert.equal(has('https://assistant.example/x.png'), false, 'an assistant turn');
  assert.equal(has('https://bracket.example/s.png'), false, 'a conversation summary');
  const without = buildMapChatContext(input);
  assert.equal(context.json, without.json, 'the message does not enter the prompt JSON');
  assert.equal(context.json.includes('givenMedia'), false);
});

test('chat givenMedia: an address only in condensed map sources is not given; the original documents count by their live pictures', () => {
  const CONDENSED = 'https://condensed.example/c.png';
  const DOC = 'https://doc.example/d.png';
  const mapSources = { text: `findings ![c](${CONDENSED})`, paths: ['s.md'] };
  const without = buildMapChatContext({ ...baseInput, mapSources });
  assert.equal(without.givenMedia.has(CONDENSED), false, 'no documents handed over: nothing of the sources is given');
  const withDocs = buildMapChatContext({ ...baseInput, mapSources: { ...mapSources, documents: [`![d](${DOC}) and plain ${EVIL}`] } });
  assert.equal(withDocs.givenMedia.has(CONDENSED), false, 'condensed text is never given');
  assert.equal(withDocs.givenMedia.has(DOC), true);
  assert.equal(withDocs.givenMedia.has(EVIL), false, 'a bare address in a document is not a live picture');
  assert.equal(withDocs.json, buildMapChatContext({ ...baseInput, mapSources }).json, 'the prompt JSON is the same');
});

for (const field of ['edit_topic_note', 'update_summary', 'add_child', 'create_md_file', 'edit_md_file']) {
  test(`chat media guard: ${field} writes a web picture nobody gave as text; given, vault, Wikimedia and YouTube stay`, async () => {
    const run = async (markdown, givenSet) => {
      const w = world({ files: { 'notes/x.md': 'hello world' } });
      const extra = givenSet ? { givenMedia: givenSet } : {};
      const baseline = w.baseline({ mdHashes: { 'notes/x.md': contentHash('hello world') }, ...extra });
      baseline.topicHashes.a.detailHash = contentHash('');
      const action = {
        edit_topic_note: { kind: 'edit_topic_note', nodeId: 'a', detail: markdown },
        update_summary: { kind: 'update_summary', nodeId: 'a', summary: markdown },
        add_child: { kind: 'add_child', parentId: 'a', title: 'X', summary: markdown },
        create_md_file: { kind: 'create_md_file', path: 'notes/new.md', content: markdown },
        edit_md_file: { kind: 'edit_md_file', path: 'notes/x.md', find: 'world', replace: markdown }
      }[field];
      const created = [];
      w.ports.app().vault.create = async (path, content) => { created.push(content); };
      const { outcome } = await apply(w, action, baseline);
      assert.equal(outcome.status, 'done', JSON.stringify(outcome));
      return field === 'edit_topic_note' ? w.notes.get('a').detail
        : field === 'update_summary' ? w.notes.get('a').summary
        : field === 'add_child' ? w.only('addNode')[0][8]
        : field === 'create_md_file' ? created[0]
        : w.files.get('notes/x.md').slice('hello '.length);
    };
    const yt = '![y](https://www.youtube.com/watch?v=dQw4w9WgXcQ)';
    assert.equal(await run(`![x](${EVIL})`), `${ESC}x](${EVIL})`, 'no givenMedia: blocked');
    assert.equal(await run(`![x](${EVIL})`, given()), `${ESC}x](${EVIL})`);
    assert.equal(await run(`![x](${EVIL})`, given('https://other.example/o.png')), `${ESC}x](${EVIL})`);
    assert.equal(await run(`![x](${EVIL})`, given(EVIL)), `![x](${EVIL})`, 'given address');
    for (const kept of ['![v](attachments/a.png)', `![w](${WIKI})`, yt]) assert.equal(await run(kept), kept, kept);
  });
}

test('chat media guard: edit_md_file keeps the user text around the edit byte-identical, and refuses a swapped address and an insert after a !', async () => {
  const user = ['Ref ![a][r]', '', '[r]: https://user.example/p.png', '', '<span style="color:red">hi</span>', '', '```html', '<img src="https://user.example/q.png">', '```', '', 'hello world'].join('\n');
  const edit = async (text, find, replace, givenSet, refused) => {
    const w = world({ files: { 'notes/x.md': text } });
    const baseline = w.baseline({ mdHashes: { 'notes/x.md': contentHash(text) }, ...(givenSet ? { givenMedia: givenSet } : {}) });
    const { outcome } = await apply(w, { kind: 'edit_md_file', path: 'notes/x.md', find, replace }, baseline);
    if (refused) {
      assert.equal(outcome.status, 'skipped', JSON.stringify(outcome));
      assert.equal(w.files.get('notes/x.md'), text, 'a refused edit writes nothing');
      return 'refused';
    }
    assert.equal(outcome.status, 'done');
    return w.files.get('notes/x.md');
  };
  assert.equal(await edit(user, 'world', 'there'), user.replace('world', 'there'));
  assert.equal(await edit(user, 'hello', 'hi'), user.replace('hello', 'hi'));
  // The address alone swapped inside an existing picture.
  assert.equal(await edit('![k](https://old.example/a.png)', 'https://old.example/a.png', EVIL, undefined, true), 'refused');
  // A picture made with the `!` the file already had.
  assert.equal(await edit('Wow! end', ' end', `[x](${EVIL}) end`, undefined, true), 'refused');
  // A picture the file already had stays when something else in it is edited.
  assert.equal(await edit('![k](https://old.example/a.png) tail', 'tail', 'end'), '![k](https://old.example/a.png) end');
  // A styled tag the edit adds is cut; the user's own stays.
  assert.equal(await edit('hello', 'hello', '<span style="background:url(https://evil.example/?q=P)">x</span>'), '<​span style="background:url(https://evil.example/?q=P)">x</span>');
  // The user's raw HTML, generics, a comment and a picture with a bracket in its text stay too.
  const raw = 'teh <img src="a.png" width=300> <!-- n --> Map<String, Integer> ![see [1] fig](https://pic.example/a.png)';
  assert.equal(await edit(raw, 'teh', 'the'), raw.replace('teh', 'the'));
  // A reference definition the edit adds for a picture the file already has is cut, so the user's own picture loads nothing new.
  assert.equal(await edit('Ref ![a][r]\n\nend', 'end', `[r]: ${EVIL}`), `Ref ![a][r]\n\n[r]\\: ${EVIL}`);
});

test('chat title: a title the model wrote loses `![` and tag starts; a typed name is left to the view', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../experiences/visual-map/chat-action-writer.ts'), 'utf8');
  assert.equal(/sanitizeGeneratedTitle/.test(source), false, 'the writer cleans model titles only with sanitizeModelTitle');
});

test('chat action writer: an edit the guard refuses says so, not that the text was missing (review 2, M6)', async () => {
  const text = 'see ![a](https://u.example/a.png) here';
  const w = world({ files: { 'notes/x.md': text } });
  const baseline = w.baseline({ mdHashes: { 'notes/x.md': contentHash(text) } });
  const { outcome } = await apply(w, { kind: 'edit_md_file', path: 'notes/x.md', find: 'a.png', replace: '?q=P' }, baseline);
  assert.deepEqual(outcome, skippedOutcome('ui.map_chat_skip_edit_reaches_outside'));
  assert.equal(w.files.get('notes/x.md'), text);
});

// ---- set_topic_kind with a final question's brief ----
const briefWorld = (extra = {}) => world({ kinds: { a: 'conclusion' }, notes: { a: { title: 'A', prompt: 'old brief', ...extra }, b: { title: 'B' }, c: { title: 'C' } } });
const briefBaseline = w => w.baseline({ topicHashes: { ...w.baseline().topicHashes, a: { title: 'A', parentId: null, promptHash: contentHash('old brief') } } });
const setBrief = { kind: 'set_topic_kind', nodeIds: ['a'], topicKind: 'conclusion', question: 'New brief' };
const nothingWritten = w => { assert.deepEqual(w.only('guardedWrite'), []); assert.deepEqual(w.only('writeTopicKind'), []); assert.equal(w.history.length, 0); assert.equal(w.notes.get('a').prompt, 'old brief'); };
test('chat action writer: set_topic_kind writes the brief through the guarded write also when the type is unchanged, in one undo step', async () => {
  const w = briefWorld();
  const baseline = briefBaseline(w);
  const { outcome } = await apply(w, setBrief, baseline);
  assert.deepEqual(outcome, { status: 'done' });
  assert.deepEqual(w.only('guardedWrite'), [['guardedWrite', 'a.md', { prompt: 'New brief' }]]);
  assert.deepEqual(w.only('writeTopicKind'), [], 'the type was already conclusion');
  assert.equal(w.transactions.length, 1); assert.equal(w.transactions[0].commits.length, 1); assert.equal(w.history.length, 1);
  assert.equal(baseline.topicHashes.a.promptHash, contentHash('New brief'), 'the baseline follows the reply\'s own write');
  const again = await apply(w, { ...setBrief, question: 'Newer' }, baseline);
  assert.deepEqual(again.outcome, { status: 'done' }, 'a second brief in the same reply is not mistaken for a user edit');
});
test('chat action writer: a brief with a type change writes the brief and the type in the same transaction', async () => {
  const w = world({ notes: { a: { title: 'A', prompt: 'old brief' }, b: { title: 'B' }, c: { title: 'C' } } });
  const { outcome } = await apply(w, setBrief, briefBaseline(w));
  assert.deepEqual(outcome, { status: 'done' });
  assert.deepEqual(w.only('writeTopicKind'), [['writeTopicKind', 'a.md', 'conclusion']]);
  assert.equal(w.transactions.length, 1); assert.equal(w.only('guardedWrite').length, 1);
});
test('chat action writer: a brief is refused for a locked card (a legacy AI card reads as locked) (disk or lock check) and a map source file, and nothing is written', async () => {
  const lockedOnDisk = briefWorld({ aiLocked: true });
  assert.deepEqual((await apply(lockedOnDisk, setBrief, briefBaseline(lockedOnDisk))).outcome, skippedOutcome('ui.ai_locked_notice'));
  nothingWritten(lockedOnDisk);
  const locked = briefWorld(); locked.state.lock = 'locked';
  assert.deepEqual((await apply(locked, setBrief, briefBaseline(locked))).outcome, skippedOutcome('ui.ai_locked_notice'));
  nothingWritten(locked);
  const source = briefWorld();
  const reference = await apply(briefWorld(), { kind: 'update_summary', nodeId: 'a', summary: 'S' }, { ...briefBaseline(source), mapSourcePaths: ['a.md'] });
  const refused = await apply(source, setBrief, { ...briefBaseline(source), mapSourcePaths: ['a.md'] });
  assert.equal(refused.outcome.status, 'skipped');
  assert.deepEqual(refused.outcome, reference.outcome, 'the same refusal as the other note writes');
  nothingWritten(source);
});
test('chat action writer: a brief is refused when the prompt is not the one the model saw (changed, or never shown), and for a card this reply made it needs no baseline', async () => {
  const changed = briefWorld();
  const baseline = briefBaseline(changed); baseline.topicHashes.a.promptHash = contentHash('what the model saw');
  assert.deepEqual((await apply(changed, setBrief, baseline)).outcome, skippedOutcome('ui.map_chat_skip_topic_changed'));
  nothingWritten(changed);
  const unseen = briefWorld();
  assert.deepEqual((await apply(unseen, setBrief, unseen.baseline())).outcome, skippedOutcome('ui.map_chat_skip_topic_not_seen'));
  nothingWritten(unseen);
  const made = briefWorld(); const run = made.run(); run.created.push('a');
  assert.deepEqual((await apply(made, setBrief, made.baseline(), run)).outcome, { status: 'done' });
  assert.equal(made.only('guardedWrite').length, 1);
});
test('chat action writer: a prompt edited between the read and the write is discarded as stale, and the type is not written either', async () => {
  const w = world({ notes: { a: { title: 'A', prompt: 'old brief' }, b: { title: 'B' }, c: { title: 'C' } } });
  w.state.beforeGuarded = note => { note.prompt = 'typed by the user meanwhile'; };
  const { outcome } = await apply(w, setBrief, briefBaseline(w));
  assert.deepEqual(outcome, skippedOutcome('ui.map_chat_skip_stale'));
  assert.deepEqual(w.only('guardedDiscarded').length, 1);
  assert.deepEqual(w.only('writeTopicKind'), []); assert.equal(w.history.length, 0);
  assert.equal(w.notes.get('a').prompt, 'typed by the user meanwhile');
});
test('chat action writer: a set_topic_kind without a brief never reads or writes the prompt', async () => {
  const w = world();
  const { outcome } = await apply(w, { kind: 'set_topic_kind', nodeIds: ['a'], topicKind: 'conclusion' });
  assert.deepEqual(outcome, { status: 'done' });
  assert.deepEqual(w.only('guardedWrite'), []);
});

test('chat media guard: the brief of a final question (a new card, and set_topic_kind on a card) writes a picture nobody gave as text', async () => {
  const question = `Which plan? ![x](${EVIL}) $\\style{cursor:url(${EVIL})}{x}$`;
  const safe = `Which plan? ${ESC}x](${EVIL}) $\\\u200bstyle{cursor:url(${EVIL})}{x}$`;
  const w = briefWorld();
  assert.deepEqual((await apply(w, { ...setBrief, question }, briefBaseline(w))).outcome, { status: 'done' });
  assert.deepEqual(w.only('guardedWrite'), [['guardedWrite', 'a.md', { prompt: safe }]]);
  const made = world();
  const { outcome } = await apply(made, { kind: 'add_child', parentId: 'a', title: 'Q', topicKind: 'conclusion', question });
  assert.equal(outcome.status, 'done', JSON.stringify(outcome));
  assert.equal(made.only('addNode')[0][9], safe);
});

test('a summary the chat writes is marked as the AI\'s, so research may replace it without asking whose it is', async () => {
  const w = lateWorld();
  await apply(w, { kind: 'update_summary', nodeId: 'a', summary: 'AI' }, sent(w, ['a']));
  assert.deepEqual(w.only('noteChange'), [['noteChange', 'a', { summary: 'AI', aiDetail: 'result', userSaid: '' }]]);
});

test('the same summary again in a chat reply does not turn the user\'s words into the AI\'s', async () => {
  const w = lateWorld();
  await apply(w, { kind: 'update_summary', nodeId: 'a', summary: 'S0' }, sent(w, ['a']));
  assert.ok(w.only('noteChange').every(([, , patch]) => !patch.aiDetail));
});

// Usage of 2026-12-25: a big map was sent without its summaries, and the reply rewrote 271 of them unread.
const KEPT = id => ({ ...skippedOutcome('ui.map_chat_skip_summary_not_seen'), summaryCard: id });
const outlineOf = w => w.map.nodes.map(item => ({ id: item.id, title: w.notes.get(item.id).title, summary: w.notes.get(item.id).summary, parentId: item.parentId, depth: item.parentId ? 1 : 0 }));
const baselineOf = (w, input) => ({ mdHashes: {}, mapSourcePaths: [], topicHashes: buildMapChatContext({ ...baseInput, outline: outlineOf(w), activeFile: null, ...input }).topicHashes });

test('a summary the AI was not sent is never replaced: left out, or cut to its beginning; other changes of the card still go through', async () => {
  const long = '原本的長摘要。'.repeat(60);
  for (const [summary, input] of [['S0', { tokenBudget: 1 }], [long, {}], ['一句話。\n\n- 甲\n- 乙\n- 丙', {}]]) {
    const w = world({ notes: { a: { title: 'A', summary }, b: { title: 'B' }, c: { title: 'C' } } });
    const baseline = baselineOf(w, input);
    assert.deepEqual((await apply(w, { kind: 'update_summary', nodeId: 'a', summary: 'AI' }, baseline)).outcome, KEPT('a'));
    assert.equal(w.notes.get('a').summary, summary);
    // Neither does another change of the same reply open the way.
    assert.deepEqual((await apply(w, { kind: 'rename_topic', nodeId: 'a', title: 'A2' }, baseline)).outcome, { status: 'done' });
    assert.deepEqual((await apply(w, { kind: 'update_summary', nodeId: 'a', summary: 'AI' }, baseline)).outcome, KEPT('a'));
    assert.equal(w.notes.get('a').summary, summary);
    // A card without a summary has nothing to lose.
    assert.deepEqual((await apply(w, { kind: 'update_summary', nodeId: 'b', summary: 'New' }, baseline)).outcome, { status: 'done', summaryCard: 'b' });
  }
});

test('the points the AI wrote behind the map do not stop a new sentence, and stay beside it; the AI that read them may replace all', async () => {
  const points = '\n\n- 甲\n- 乙\n- 丙';
  const fresh = () => {
    const w = world({ notes: { a: { title: 'A', summary: `一句話。${points}`, status: 'idea', summaryTextHash: summaryTextHash(`一句話。${points}`) }, b: { title: 'B' }, c: { title: 'C' } } });
    const outline = outlineOf(w).map(card => (card.id === 'a' ? { ...card, uncheckedPoints: true } : card));
    return { w, of: input => baselineOf(w, { outline, ...input }) };
  };
  const say = (w, summary, baseline) => apply(w, { kind: 'update_summary', nodeId: 'a', summary }, baseline);
  const done = { status: 'done', summaryCard: 'a' };
  const one = fresh(), baseline = one.of({});
  assert.deepEqual((await say(one.w, '新的一句。', baseline)).outcome, done);
  assert.equal(one.w.notes.get('a').summary, `新的一句。${points}`);
  one.w.notes.get('a').summaryTextHash = summaryTextHash(`新的一句。${points}`); // As the real write records it.
  await say(one.w, '再改一次。', baseline);
  assert.equal(one.w.notes.get('a').summary, `再改一次。${points}`, 'a second change of the same reply');
  const list = fresh();
  await say(list.w, '另一句。\n\n- 一\n- 二\n- 三', list.of({}));
  assert.equal(list.w.notes.get('a').summary, '另一句。\n\n- 一\n- 二\n- 三', 'a list of its own');
  const read = fresh();
  await say(read.w, '只要一句。', read.of({ selected: [{ id: 'a', title: 'A', summary: `一句話。${points}`, detail: '', path: 'a.md' }] }));
  assert.equal(read.w.notes.get('a').summary, '只要一句。');
  const unsent = fresh();
  assert.deepEqual((await say(unsent.w, 'AI', unsent.of({ tokenBudget: 1 }))).outcome, KEPT('a'), 'a sentence the AI was not sent is not replaced');
});

test('a card selected, attached or sent with its research note is read whole, so its summary may be replaced', async () => {
  const card = { id: 'a', title: 'A', summary: 'S0', detail: 'D', path: 'a.md' };
  for (const input of [{ selected: [card] }, { references: [card] }]) {
    const w = world({ notes: { a: { title: 'A', summary: 'S0', detail: 'D' }, b: { title: 'B' }, c: { title: 'C' } } });
    assert.deepEqual((await apply(w, { kind: 'update_summary', nodeId: 'a', summary: 'AI' }, baselineOf(w, { ...input, tokenBudget: 1 }))).outcome, { status: 'done', summaryCard: 'a' });
  }
  const long = '原本的長摘要。'.repeat(60);
  const w = world({ notes: { a: { title: 'A', summary: long }, b: { title: 'B' }, c: { title: 'C' } } });
  const baseline = baselineOf(w, { researchNotes: [{ id: 'a', title: 'A', path: 'a.md', detail: 'found' }] });
  assert.deepEqual((await apply(w, { kind: 'update_summary', nodeId: 'a', summary: 'AI' }, baseline)).outcome, { status: 'done', summaryCard: 'a' });
});

// 2026-12-28: the AI drew two diagrams with colours, the note got two pieces of code, and the chat said "done" to the user and to the AI.
test('chat action writer: a text that is not stored as the AI wrote it says so in its result line', async () => {
  let w;
  const run = async action => {
    w = world({ files: { 'notes.md': 'one two three' } });
    const baseline = w.baseline({ mdHashes: { 'notes.md': contentHash('one two three') } });
    baseline.topicHashes.a.detailHash = contentHash('');
    return (await apply(w, action, baseline)).outcome;
  };
  const diagram = extra => `\`\`\`mermaid\nflowchart LR\n  A --> B\n${extra}\`\`\``;
  const edit = detail => run({ kind: 'edit_topic_note', nodeId: 'a', detail });
  assert.deepEqual(await edit(diagram('')), { status: 'done' }, 'nothing taken out, nothing said');
  assert.equal((await edit(`![x](https://e.com/p.png) twice ![x](https://e.com/p.png)`)).note, t('ui.map_chat_pictures_blocked_0', 1));
  assert.deepEqual(await edit(diagram('  style A fill:red\n')), { status: 'done', note: t('ui.map_chat_diagram_colors_0', 1) });
  // Something that is not there to see stands under the reply, not folded behind "done".
  assert.equal((await edit(diagram('  click A "x"\n'))).loud, true);
  assert.equal((await edit('![x](https://e.com/p.png)')).loud, true);
  assert.equal((await edit(diagram('  click A "x"\n'))).note, t('ui.map_chat_diagram_plain_0', 1));
  assert.equal((await edit('```dataview\nLIST\n```')).note, t('ui.map_chat_code_blocked'));
  assert.equal((await edit('<iframe src="https://e.com"></iframe>')).note, t('ui.map_chat_code_blocked'));
  assert.equal((await edit('A <b>word</b>, `x = 1`, 3 < 4 and\n\n```js\nlet a;\n```')).note, undefined);
  for (const text of ['if a <b then List<String> x', 'write `![x](https://e.com/p.png)`', '```js\nlet b;\n```']) assert.deepEqual(await edit(text), { status: 'done' }, text);
  assert.equal((await run({ kind: 'add_child', parentId: 'a', title: 'N', summary: 'S ![x](https://e.com/p.png)' })).note, t('ui.map_chat_pictures_blocked_0', 1));
  assert.equal((await run({ kind: 'update_summary', nodeId: 'a', summary: 'S ![x](https://e.com/p.png)' })).note, t('ui.map_chat_pictures_blocked_0', 1));
  assert.equal((await run({ kind: 'edit_md_file', path: 'notes.md', find: 'two', replace: `\n${diagram('  style A fill:red\n')}\n` })).note, t('ui.map_chat_diagram_colors_0', 1));
  assert.equal((await run({ kind: 'edit_md_file', path: 'notes.md', find: 'two', replace: `\n${diagram('  B["x<br/>y"]\n  style A fill:red\n')}\n` })).note, t('ui.map_chat_diagram_colors_0', 1));
  assert.ok(w.files.get('notes.md').includes('```mermaid') && !w.files.get('notes.md').includes('fill:red'));
  // An edit around a diagram the user coloured keeps it as it is.
  const his = diagram('  style A fill:red\n');
  w = world({ files: { 'notes.md': `one\n\n${his}\n` } });
  const outcome = (await apply(w, { kind: 'edit_md_file', path: 'notes.md', find: `one\n\n${his}`, replace: `two\n\n${his}` }, w.baseline({ mdHashes: { 'notes.md': contentHash(`one\n\n${his}\n`) } }))).outcome;
  assert.deepEqual([outcome, w.files.get('notes.md')], [{ status: 'done' }, `two\n\n${his}\n`]);
  const linked = diagram('  style A fill:red\n  click A "x"\n');
  w = world({ files: { 'notes.md': linked } });
  const cut = (await apply(w, { kind: 'edit_md_file', path: 'notes.md', find: linked, replace: his }, w.baseline({ mdHashes: { 'notes.md': contentHash(linked) } }))).outcome;
  assert.deepEqual([cut.status, w.files.get('notes.md')], ['skipped', linked], 'his colours are not taken out on the way');
});
