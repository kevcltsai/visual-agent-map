const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const context = load('experiences/visual-map/map-context-readers.ts');
const plan = load('experiences/visual-map/research-plan-input.ts');
const targets = load('experiences/visual-map/chat-action-targets.ts');
const plain = value => JSON.parse(JSON.stringify(value));
const node = (id, parentId, extra = {}) => ({ id, parentId, x: 0, y: 0, path: id + '.md', collapsed: false, ...extra });
const map = (nodes, canvasItems = []) => ({ id: 'm', version: 1, title: 'Map', nodes, canvasItems, viewport: { x: 0, y: 0, zoom: 1 } });
const text = (id, parentId, value, extra = {}) => ({ kind: 'text', id, parentId, text: value, x: 0, y: 0, ...extra });
const run = { refs: new Map([['ref', 'made']]), created: ['made'] };

test('text followers include descendants without including the parent', () => {
  const m = map([node('p', null), node('a', 'p', { afterTextId: 't' }), node('b', 'a'), node('c', 'p')]);
  assert.deepEqual([...context.followersOf(m, 't')], ['a', 'b']);
  assert.equal(context.followersOf(m, 'missing').size, 0);
});

test('ancestors run root-first and terminate on missing nodes or a cycle', () => {
  const p = node('p', null), a = node('a', 'p'), b = node('b', 'a');
  assert.deepEqual(Array.from(context.ancestorChain(map([p, a, b]), b), n => n.id), ['p', 'a']);
  assert.equal(context.ancestorChain(null, b).length, 0);
  p.parentId = 'b';
  assert.deepEqual(Array.from(context.ancestorChain(map([p, a, b]), b), n => n.id), ['p', 'a']);
});

test('research context reads preceding text first, preserves multiline formatting, ignores orphans', () => {
  const m = map([node('p', null), node('a', 'p', { afterTextId: 'before' })], [
    text('own', 'a', 'one\ntwo'), text('before', 'p', 'first'), text('orphan', 'missing', 'ignored')
  ]);
  assert.equal(context.userTextContext(m, 'a'), '- first\n- one\n  two');
  assert.equal(context.userTextContext(null, 'a'), '');
});

test('chat summaries expand intervening siblings and omit stale ranges', () => {
  const m = map([node('p', null), node('a', 'p'), node('b', 'p'), node('c', 'p')], [
    { kind: 'summary', id: 's', parentId: 'p', members: ['a', 'c'], text: 'summary' },
    { kind: 'summary', id: 'bad', parentId: 'p', members: ['gone'], text: 'stale' }
  ]);
  assert.deepEqual(plain(context.chatSummaries(m)), [{ id: 's', parentId: 'p', members: ['a', 'b', 'c'], text: 'summary' }]);
  assert.equal(context.chatSummaries(map([])), undefined);
});

test('chat text includes links and ordered followers, normalizes a missing parent', () => {
  const m = map([node('p', null), node('a', 'p', { afterTextId: 't' }), node('b', 'p', { afterTextId: 't' })], [
    text('t', 'p', 'body', { links: ['a'] }), text('free', 'gone', 'free')
  ]);
  assert.deepEqual(plain(context.chatUserTexts(m)), [
    { id: 't', parentId: 'p', text: 'body', links: ['a'], followedBy: ['a', 'b'] },
    { id: 'free', parentId: null, text: 'free' }
  ]);
  assert.equal(context.chatUserTexts(null).length, 0);
});

test('final question must be a root conclusion, not an AI card or book map', () => {
  const m = map([node('p', null), node('a', 'p')]);
  const note = { topicKind: 'conclusion', prompt: 'why?', sourcePaths: [] };
  const notes = new Map([['p', note], ['a', note]]);
  assert.equal(plan.isFinalQuestionOf(m, notes, 'p'), true);
  assert.equal(plan.isFinalQuestionOf(m, notes, 'a'), false);
  assert.equal(plan.isFinalQuestionOf({ ...m, bookPipeline: {} }, notes, 'p'), false);
  note.aiCard = true;
  assert.equal(plan.isFinalQuestionOf(m, notes, 'p'), false);
});

test('plan input retains map order, unloaded fallback, research status and overview', () => {
  const m = map([node('p', null), node('a', 'p'), node('b', 'p')]);
  const notes = new Map([['p', { title: 'P', summary: 'summary', status: 'done', researchOverview: true }], ['a', { title: 'A', summary: '', status: 'error' }]]);
  assert.deepEqual(plain(plan.planNodesOf(m, notes)), [
    { id: 'p', parentId: null, title: 'P', summary: 'summary', researched: true, overview: true },
    { id: 'a', parentId: 'p', title: 'A', summary: '', researched: false },
    { id: 'b', parentId: 'p', title: 'b.md', summary: '', researched: false }
  ]);
});

test('prompt note projection preserves true flags and omits false or absent ones', () => {
  const notes = new Map([['a', { prompt: 'run', aiCard: true, aiLocked: false }], ['b', { prompt: 'locked', aiLocked: true }]]);
  assert.deepEqual(plain(plan.promptNoteOf(notes, 'a')), { prompt: 'run', aiCard: true });
  assert.deepEqual(plain(plan.promptNoteOf(notes, 'b')), { prompt: 'locked', aiLocked: true });
  assert.equal(plan.promptNoteOf(notes, 'missing'), undefined);
});

test('chat result line resolves a new reference, an added child, and single target only', () => {
  const line = { status: 'done', text: 'done' };
  assert.equal(targets.chatTargetLine(line, { kind: 'add_child' }, run, 0).nodeId, 'made');
  assert.equal(targets.chatTargetLine(line, { kind: 'select_topics', nodeIds: ['new:ref'] }, run, 0).nodeId, 'made');
  assert.equal(targets.chatTargetLine(line, { kind: 'select_topics', nodeIds: ['a', 'b'] }, run, 0), line);
  assert.equal(targets.chatTargetLine(line, { kind: 'select_topics', nodeIds: ['new:missing'] }, run, 0), line);
});

test('chat action targets reject vanished lists and partial living-card runs', () => {
  assert.deepEqual(plain(targets.chatResolveTargets({ kind: 'select_topics', nodeIds: ['new:ref', 'existing', 'new:missing'] }, run)), { action: { kind: 'select_topics', nodeIds: ['made', 'existing'] } });
  assert.equal(targets.chatResolveTargets({ kind: 'select_topics', nodeIds: ['new:missing'] }, run), null);
  assert.equal(targets.chatResolveTargets({ kind: 'run_map_action', action: 'run_living_card', nodeIds: ['existing', 'new:missing'] }, run), null);
  const all = { kind: 'select_topics', all: true, nodeIds: [] };
  assert.equal(targets.chatResolveTargets(all, run).action, all);
});
