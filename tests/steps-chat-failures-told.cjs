// Failures of the chats that used to pass in silence: a step of a subtree run, a reply without an undo step, sources and records that
// cannot be read. Each is logged or told, and the rest of the work goes on. Also: the lock check reads the notes a few at a time.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian, DEFAULT_SETTINGS } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const plain = value => JSON.parse(JSON.stringify(value));
const withNotices = () => { const notices = []; return { notices, modules: { obsidian: { ...obsidian, Notice: dom.makeNotice(notices) } } }; };
const { t } = load('i18n.ts');

test('subtree run: a step that throws or ends without a result is logged and named, and the next steps still run', async () => {
  const { TopicChatWork } = load('experiences/visual-map/topic-chat-work.ts', { obsidian });
  const ids = ['a', 'b', 'c', 'd'];
  const nodes = [{ id: 'root', parentId: null, path: 'root.md' }, ...ids.map(id => ({ id, parentId: 'root', path: `${id}.md` }))];
  const logs = [], ran = [];
  const work = new TopicChatWork({
    session: () => ({ map: { nodes }, notes: new Map(ids.map(id => [id, { title: `Card ${id}` }])) }),
    plugin: () => ({ repo: { readNote: async () => ({}) }, logs: { appendLog: (level, line) => logs.push(line) } }),
    cardContext: () => ({ subtreePlanNodes: () => nodes.map(node => ({ ...node, researched: false })) }),
    runAvailability: () => ({ aiLockReason: () => null }), cardRuns: () => ({ holds: () => false }),
    topicChatRequest: () => ({ notifyTopicChat() {} }), hydrate: async () => {}
  });
  work.runTopicChatResearch = async node => {
    ran.push(node.id);
    if (node.id === 'a') throw new Error('disk full');
    if (node.id === 'c') return { failure: 'quota', media: '' };
    return { result: {}, media: '' };
  };
  const outcome = await work.runSubtreeChain({ session: {} }, nodes[0], 'en', new AbortController(), { live() {} }, 'quick', () => true, {}, {});
  assert.deepEqual(ran, ids);
  assert.equal(outcome.done, 2); assert.equal(outcome.halt, null);
  assert.deepEqual(plain(outcome.unfinished), ['Card a', 'Card c']);
  assert.deepEqual(logs, ['Topic chat research of "Card a" did not finish: disk full', 'Topic chat research of "Card c" did not finish: quota']);
});

test('reply undo: when the check of the written files fails the user is told that Undo cannot take the reply back', async () => {
  const { notices, modules } = withNotices();
  const { ChatUndo } = load('experiences/visual-map/chat-undo.ts', modules);
  const logs = [], pushed = [];
  const undo = new ChatUndo({
    session: () => ({ path: 'Map.md', history: { closeGroup: () => [{ undo() {}, redo() {} }], pushSolo: entry => pushed.push(entry) } }),
    chatTurn: () => ({}), closed: () => false, plugin: () => ({ logs: { appendLog: (level, line) => logs.push(line) } })
  });
  undo.chatReplyFingerprint = async () => { throw new Error('unreadable'); };
  await undo.closeReply({}, 'Map.md', new Set(), null, true, true);
  assert.equal(pushed.length, 0);
  assert.deepEqual(logs, ['Map chat reply has no undo step: unreadable']);
  assert.deepEqual(notices.map(String), [t('ui.map_chat_undo_missing')]);
});

test('roll-up: an answer built without the map sources says so once; a stop says nothing', async () => {
  const { notices, modules } = withNotices();
  const { ChatRollup } = load('experiences/visual-map/chat-rollup.ts', modules);
  const given = [];
  const rollup = new ChatRollup({
    session: { map: { id: 'm', nodes: [{ id: 'a' }, { id: 'b' }] }, path: 'Map.md' }, runs: { holds: () => false }, closed: () => false, locked: () => false,
    readSources: async () => { throw new Error('source gone'); },
    integrate: async (id, signal, groups) => { given.push([id, groups.length]); return 'written'; }
  });
  const { signal } = new AbortController();
  assert.equal(await rollup.card('a', signal), 'written');
  assert.equal(await rollup.card('b', signal), 'written');
  assert.deepEqual(given, [['a', 0], ['b', 0]]);
  assert.deepEqual(notices.map(String), [t('ui.map_chat_rollup_no_sources_0', 'source gone')]);
  const stopped = new AbortController(); stopped.abort();
  assert.equal(await rollup.card('a', stopped.signal), 'skipped');
  assert.equal(notices.length, 1);
});

test('resume summary: records that cannot be read are told as that, not as "no record"', async () => {
  const { ChatRecords } = load('experiences/visual-map/chat-records.ts', { obsidian });
  const { ChatResume } = load('experiences/visual-map/chat-resume.ts', { obsidian });
  const summary = await ChatRecords.prototype.resumeSummary.call({
    map: { id: 'm' }, path: 'Agent Workspace/Topics/a/Map.md', session: { readAll: async () => { throw new Error('denied'); } },
    plugin: { settings: { ...DEFAULT_SETTINGS, mapChatRecords: true }, repo: { topicRoot: () => 'x' }, logs: { appendLog() {} } }
  });
  assert.equal(summary.state, 'failed');
  const shown = new ChatResume({ built: () => true, resumeSummarizer: () => async () => summary });
  shown.resumeEl = dom.element('div');
  await shown.openResume();
  assert.equal(shown.resumeEl.querySelector('.vam-map-chat-resume-empty').text, t('ui.map_chat_resume_failed'));
});

test('fresh notes: read from disk on every call, at most eight at a time; a missing note is left out', async () => {
  const { RunAvailability } = load('experiences/visual-map/run-availability.ts', { obsidian });
  const nodes = Array.from({ length: 40 }, (_, i) => ({ id: `n${i}`, path: `${i}.md` }));
  let running = 0, most = 0, reads = 0, locked = false;
  const readNote = async path => { reads++; most = Math.max(most, ++running); await new Promise(resolve => setTimeout(resolve, 1)); running--; if (path === '3.md') throw new Error('gone'); return { aiLocked: locked }; };
  const runs = new RunAvailability({ plugin: () => ({ repo: { readNote } }), session: () => ({ map: { nodes } }) });
  const first = await runs.freshNotes();
  assert.equal(first.size, 39); assert.equal(first.has('n3'), false); assert.equal(most, 8);
  locked = true;
  const again = await runs.freshNotesOf(['n1', 'n2', 'n1', 'nowhere']);
  assert.deepEqual([...again.keys()].sort(), ['n1', 'n2']);
  assert.equal(again.get('n1').aiLocked, true, 'a lock set after the first read is seen');
  assert.equal(reads, 42);
});
