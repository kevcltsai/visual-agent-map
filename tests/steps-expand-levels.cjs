// Expand one level at a time (Kevin 2026-12-20, option A): the program decides how many levels an AI expand adds; the map chat
// reads the user's named levels from its `levels` field; no number in the words keeps the default.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { requestedLevels, levelsFromAction, expandDepth, withinLevels } = load('core/expand-levels.ts');
const { parseMapChat, MAP_CHAT_SCHEMA } = load('core/steps/map-chat/step.ts');
const { buildMapChatContext } = load('core/map-chat-context.ts');

test('requestedLevels: a named number of levels, the whole branch, or nothing named', () => {
  assert.equal(requestedLevels('展開兩層'), 2);
  assert.equal(requestedLevels('把財務展开两层'), 2);
  assert.equal(requestedLevels('長 3 層'), 3);
  assert.equal(requestedLevels('expand two levels'), 2);
  assert.equal(requestedLevels('Expand 4 levels please'), 4);
  assert.equal(requestedLevels('拆到底'), 'full');
  assert.equal(requestedLevels('把這張卡長完整'), 'full');
  assert.equal(requestedLevels('break it down all the way down'), 'full');
  assert.equal(requestedLevels('9 層'), 'full', 'more than five levels reads as the whole branch');
  assert.equal(requestedLevels('「財務」每支再長一層'), 1);
  // The expand tab's default sentence names no depth.
  assert.equal(requestedLevels('把這張卡片拆成子卡片往下探索，每個子卡片要能各自研究。'), undefined);
  assert.equal(requestedLevels('Break this card into subcards to explore further; each subcard should be researchable on its own.'), undefined);
  assert.equal(requestedLevels('再多一點'), undefined);
  // "Level after level" is a way of going down, not one level (the logic-tree and Why-Why method sentences).
  assert.equal(requestedLevels('用邏輯樹把這張卡片拆成達成它的做法，一層一層往下。'), undefined);
  assert.equal(requestedLevels('用 Why-Why 連續追問為什麼，把這張卡片拆成一層層的根本原因。'), undefined);
  assert.equal(requestedLevels('一层一层往下拆'), undefined);
  assert.equal(requestedLevels(''), undefined);
});

test('levelsFromAction: 0 or missing = not named, -1 = whole branch, N = N (at most five)', () => {
  assert.equal(levelsFromAction(undefined), undefined);
  assert.equal(levelsFromAction(0), undefined);
  assert.equal(levelsFromAction(-1), 'full');
  assert.equal(levelsFromAction(2), 2);
  assert.equal(levelsFromAction(7), 'full');
  assert.equal(levelsFromAction(1.5), undefined);
});

test('expandDepth: root card and picture book stay whole; a card with a parent grows one level; asked levels and named words win', () => {
  assert.equal(expandDepth({ direction: '', isRoot: true, inBook: false }), 'full');
  assert.equal(expandDepth({ direction: '', isRoot: false, inBook: true }), 'full');
  assert.equal(expandDepth({ direction: '', isRoot: false, inBook: false }), 1);
  assert.equal(expandDepth({ direction: '展開兩層', isRoot: false, inBook: false }), 2);
  assert.equal(expandDepth({ direction: '拆到底', isRoot: false, inBook: false }), 'full');
  assert.equal(expandDepth({ asked: 1, direction: '拆到底', isRoot: true, inBook: false }), 1);
  assert.equal(expandDepth({ asked: 'full', direction: '', isRoot: false, inBook: false }), 'full');
});

test('withinLevels keeps only the asked levels below the root, whatever the model wrote', () => {
  const items = [
    { key: '1', parentKey: '', title: 'A' },
    { key: '2', parentKey: '1', title: 'A1' },
    { key: '3', parentKey: '2', title: 'A1a' },
    { key: '4', parentKey: '', title: 'B' },
    { key: '5', parentKey: '4', title: 'B1' }
  ];
  assert.deepEqual(withinLevels(items, 1).map(i => i.title), ['A', 'B']);
  assert.deepEqual(withinLevels(items, 2).map(i => i.title), ['A', 'A1', 'B', 'B1']);
  assert.deepEqual(withinLevels(items, 'full').map(i => i.title), ['A', 'A1', 'A1a', 'B', 'B1']);
});

test('map chat: expand reads `levels` (missing or not a whole number = not named; -1 = whole branch; more than 5 = whole branch); other actions ignore it', () => {
  const outline = [
    { id: 'r', title: 'Root', summary: '', parentId: null, depth: 0 },
    { id: 'a', title: 'A', summary: '', parentId: 'r', depth: 1 }
  ];
  const context = buildMapChatContext({ mapTitle: 'M', outline, selected: [], references: [], snippets: [], files: [], activeFile: null, history: [] });
  const run = fields => JSON.parse(JSON.stringify(parseMapChat(JSON.stringify({ reply: 'ok', actions: [{ kind: 'run_map_action', imagesOff: false, nodeIds: ['a'], ...fields }] }), context))).actions[0];
  assert.equal(run({ action: 'expand', levels: 2 }).levels, 2);
  assert.equal(run({ action: 'expand', levels: -1 }).levels, -1);
  assert.equal(run({ action: 'expand', levels: 40 }).levels, -1, 'more than five levels reads as the whole branch');
  assert.equal('levels' in run({ action: 'expand' }), false);
  assert.equal('levels' in run({ action: 'expand', levels: 0 }), false);
  assert.equal('levels' in run({ action: 'expand', levels: '2' }), false, 'a string is not a number of levels, and the action is kept');
  assert.equal('levels' in run({ action: 'research_standard', levels: 2 }), false);
  assert.equal('each' in run({ action: 'expand', each: true }), false, 'only the program marks a grow-each run');
  assert.equal(MAP_CHAT_SCHEMA.properties.actions.items.properties.levels.type, 'number');
});
