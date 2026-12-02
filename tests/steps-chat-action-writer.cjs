// ChatActionWriter (experiences/visual-map/chat-action-writer.ts) on its own: fake ports and a fake map, no view, no real waiting.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian, i18nSource } = require('./support.cjs');
const { ChatActionWriter, chatFailureReason } = load('experiences/visual-map/chat-action-writer.ts', { obsidian: {} });
const { t } = load('i18n.ts');
const { contentHash, buildMapChatContext } = load('core/map-chat-context.ts');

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
      readNote: async path => ({ ...notes.get([...notes.keys()].find(id => `${id}.md` === path)) }),
      writeTopicAppearance: async (path, change) => log('writeTopicAppearance', path, plain(change))
    }
  };
  const readChatFile = async path => (files.has(path) ? { file: fileObject(path), text: files.get(path), editor: null } : null);
  const ports = {
    map: () => map, path: () => 'map.md', plugin: () => plugin, notes: () => notes, history: () => ({ push: entry => history.push(entry) }),
    isMerging: () => false, relationsEnabled: () => true,
    topicKindOf: () => 'topic', hypothesisLeaningOf: () => undefined, hypothesisStrengthOf: () => undefined,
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
  assert.deepEqual(w.only('addNode'), [['addNode', 'a', 'X1', true, false, 'hypothesis', false, { leaning: 'supported', strength: 'weak' }, 'S1']]);
  assert.deepEqual(run.created, ['n1']);
  assert.equal(run.refs.get('r1'), 'n1');
  assert.deepEqual([...run.notes], ['n1']);
  assert.deepEqual(w.only('noteChange'), [], 'no second write of the note for the summary');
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

test('chat action writer: raw edits and creates hand the Repository YAML parser to the guard, so an escaped Living Node key is refused', async () => {
  // "ai-card" is the key ai-card to a YAML parser but not to the guard's line pattern; only the real parser sees it.
  const { ChatActionWriter: Parsing } = load('experiences/visual-map/chat-action-writer.ts', { obsidian: { parseYaml: obsidian.parseYaml } });
  const card = '---\n"ai\\u002dcard": true\n---\nhello world';
  const refused = { status: 'skipped', reason: t('ui.living_node_use_run_card') };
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

test('chat action writer: a card locked for the AI is refused at apply time, read from disk for that card (all cards for a delete)', async () => {
  const w = world();
  w.state.lock = { reason: 'locked' };
  const rename = await apply(w, { kind: 'rename_topic', nodeId: 'a', title: 'A2' });
  assert.deepEqual(rename.outcome, skippedOutcome('ui.ai_locked_notice'));
  assert.deepEqual(w.only('freshNotesOf'), [['freshNotesOf', ['a']]]);
  assert.deepEqual(w.only('noteChange'), []);
  const removed = await apply(w, { kind: 'delete_topic', nodeId: 'b', branch: false });
  assert.deepEqual(removed.outcome, skippedOutcome('ui.ai_locked_notice'));
  assert.equal(w.only('freshNotes').length, 1);
  assert.deepEqual(w.only('removeToUnassignedEntry'), []);
});

test('diffParts: a long list that only gains an item at the front keeps the rest; a full rewrite has no kept part', () => {
  const { diffParts } = load('experiences/visual-map/book-ui-chat.ts');
  const before = '選一個決定、列出選項、估機率、算期望值';
  assert.deepEqual(plain(diffParts(before, '先接受不完美、' + before)), [{ kind: 'ins', text: '先接受不完美、' }, { kind: 'same', text: before }]);
  assert.deepEqual(plain(diffParts('甲。乙。丙。', '甲。改。丙。')), [{ kind: 'same', text: '甲。' }, { kind: 'del', text: '乙。' }, { kind: 'ins', text: '改。' }, { kind: 'same', text: '丙。' }]);
  assert.equal(diffParts('', 'x'), undefined);
});

test('chat action writer: edit_book_plan and edit_book_structure go to their ports with the baseline', async () => {
  const w = world();
  const seen = [];
  const writer = new ChatActionWriter({ ...w.ports,
    applyBookPlanEdit: async (action, baseline) => { seen.push(['plan', action.edits.length, baseline.bookPlan.runId]); return { status: 'done' }; },
    applyBookStructureEdit: async (action, baseline) => { seen.push(['structure', action.items.length, baseline.bookPlan.runId]); return { status: 'done' }; } });
  const baseline = w.baseline({ bookPlan: { runId: 'run-1', rootId: 'r', nodes: [], locked: [], unlocked: [], busy: false } });
  for (const action of [{ kind: 'edit_book_plan', edits: [{ kind: 'book', through: 'x' }] }, { kind: 'edit_book_structure', items: [{ kind: 'remove', nodeId: 'b' }] }])
    assert.deepEqual(plain(await writer.write(action, baseline, () => true, w.run())), { status: 'done' });
  assert.deepEqual(seen, [['plan', 1, 'run-1'], ['structure', 1, 'run-1']]);
});

test('Living Node chat: configured creation never falls back to ordinary addNode on a refusal', async () => {
  const w = world();
  const action = { kind: 'add_child', parentId: 'a', title: 'Tracker', summary: '', ref: 'tracker', livingPrompt: 'Track news' };
  w.ports.createLivingNode = async (parent, request, rebuild, current, allowSource) => {
    assert.equal(parent.id, 'a');
    assert.equal(request.livingPrompt, 'Track news');
    assert.equal(current(), true);
    assert.equal(allowSource('b.md'), true);
    assert.equal(allowSource('.obsidian/private.md'), false);
    assert.equal(allowSource('private.md'), false);
    return undefined;
  };
  const refused = await apply(w, action);
  assert.equal(refused.outcome.status, 'skipped');
  assert.deepEqual(w.only('addNode'), []);
  assert.deepEqual(refused.run.created, []);
  w.ports.createLivingNode = async () => node('configured', 'a');
  const done = await apply(w, action);
  assert.equal(done.outcome.status, 'done');
  assert.equal(done.run.refs.get('tracker'), 'configured');
  assert.deepEqual(w.only('addNode'), []);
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
  assert.deepEqual(second.outcome, { status: 'done' });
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
  assert.deepEqual(outcome, { status: 'done' });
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
