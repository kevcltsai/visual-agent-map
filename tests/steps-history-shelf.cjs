// B15: the undo steps of a map stay with it. Switching to another map or closing the tab used to throw them away without a word.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const { MapSession } = load('experiences/visual-map/session/map-session.ts', { obsidian });
const { HistoryShelf, historyShelfOf, clearHistoryElsewhere } = load('experiences/visual-map/session/history-shelf.ts', { obsidian });

const tab = shelf => new MapSession(() => shelf);
const doc = (id, titles) => ({ id, viewport: { x: 0, y: 0, zoom: 1 }, nodes: titles.map(title => ({ id: title, title })) });
// The file on disk: what a tab reads when it opens the map.
const disk = files => ({ files, read: path => JSON.parse(JSON.stringify(files[path])) });
// An edit as the map view makes it: it changes the open map and the file, and its undo works through the session it was made in.
const add = (session, d, title) => {
  const write = change => { change(session.map); d.files[session.path] = JSON.parse(JSON.stringify(session.map)); };
  const redo = async () => write(map => map.nodes.push({ id: title, title }));
  const undo = async () => write(map => { map.nodes = map.nodes.filter(n => n.id !== title); });
  void redo();
  session.history.push({ undo, redo, label: title });
};
const show = (session, d, path) => { session.open(path, d.read(path)); return session.resumeHistory(); };
const titles = map => map.nodes.map(n => n.title).join(' ');

test('A → B → A in one tab: undo and redo are as they were, and B never saw them', async () => {
  const d = disk({ A: doc('a', ['1']), B: doc('b', ['x']) }), s = tab(new HistoryShelf());
  show(s, d, 'A'); add(s, d, '2'); add(s, d, '3');
  await s.history.undo().undo();
  assert.equal(titles(d.files.A), '1 2');
  assert.equal(show(s, d, 'B'), false);
  assert.equal(s.history.canUndo, false); assert.equal(s.history.canRedo, false);
  assert.equal(show(s, d, 'A'), true);
  await s.history.redo().redo(); assert.equal(titles(d.files.A), '1 2 3');
  await s.history.undo().undo(); await s.history.undo().undo();
  assert.equal(titles(d.files.A), '1'); assert.equal(titles(d.files.B), 'x');
});

test('the tab is closed and the map opened in a new one: undo works on what the new tab shows', async () => {
  const d = disk({ A: doc('a', ['1']) }), shelf = new HistoryShelf(), first = tab(shelf);
  show(first, d, 'A'); add(first, d, '2'); first.end();
  const second = tab(shelf);
  assert.equal(show(second, d, 'A'), true);
  await second.history.undo().undo();
  assert.equal(titles(second.map), '1', 'the open map changed, not the one of the closed tab');
  assert.equal(titles(d.files.A), '1');
  add(second, d, '4'); second.end();
  const third = tab(shelf);
  assert.equal(show(third, d, 'A'), true); assert.equal(titles(third.map), '1 4');
  await third.history.undo().undo(); assert.equal(titles(third.map), '1');
});

test('steps of a closed tab obey the write guards of the tab that shows the map now', () => {
  const d = disk({ A: doc('a', ['1']) }), shelf = new HistoryShelf(), first = tab(shelf);
  show(first, d, 'A'); add(first, d, '2'); first.end();
  const second = tab(shelf); show(second, d, 'A');
  second.addWriteGuard(() => { throw new Error('locked'); });
  assert.throws(() => first.assertWritable('note.md'), /locked/); assert.equal(first.guarded, true);
});

test('a map changed elsewhere meanwhile comes back without steps; a moved camera is no change', () => {
  const d = disk({ A: doc('a', ['1']), B: doc('b', ['x']) }), s = tab(new HistoryShelf());
  show(s, d, 'A'); add(s, d, '2'); show(s, d, 'B');
  d.files.A.viewport = { x: 900, y: -40, zoom: 0.5 };
  assert.equal(show(s, d, 'A'), true); show(s, d, 'B');
  d.files.A.nodes[0].title = 'changed on the phone';
  assert.equal(show(s, d, 'A'), false); assert.equal(s.history.canUndo, false);
  show(s, d, 'B'); d.files.A.nodes[0].title = '1';
  assert.equal(show(s, d, 'A'), false, 'steps that did not fit once are gone');
});

test('a tab that is open on another map keeps its steps to itself: a second tab does not run them', () => {
  const d = disk({ A: doc('a', ['1']), B: doc('b', ['x']) }), shelf = new HistoryShelf(), first = tab(shelf), second = tab(shelf);
  show(first, d, 'A'); add(first, d, '2'); show(first, d, 'B');
  assert.equal(show(second, d, 'A'), false);
  assert.equal(first.path, 'B'); assert.equal(titles(second.map), '1 2');
  show(second, d, 'B'); // looked at A, changed nothing
  assert.equal(show(first, d, 'A'), true, 'they wait for the tab they were made in');
});

test('an AI run wrote a note of a map that is not open: that map forgets its steps, as an open one does; the others keep theirs', () => {
  const d = disk({ A: doc('a', ['1']), B: doc('b', ['x']), C: doc('c', ['y']) }), shelf = new HistoryShelf(), s = tab(shelf);
  d.files.A.nodes[0].path = 'A/Card "1".md';
  show(s, d, 'A'); add(s, d, '2'); show(s, d, 'B'); add(s, d, 'z'); show(s, d, 'C');
  shelf.forgetNote('A/Card "1".md');
  assert.equal(show(s, d, 'B'), true); assert.equal(show(s, d, 'A'), false);
  add(s, d, '3'); show(s, d, 'C'); shelf.forget('A'); assert.equal(show(s, d, 'A'), false);
});

test('a rename undone after the tab was closed is claimed in the tab that has the map now', () => {
  const d = disk({ A: doc('a', ['1']) }), shelf = new HistoryShelf(), first = tab(shelf);
  show(first, d, 'A'); add(first, d, '2'); first.end();
  const second = tab(shelf); show(second, d, 'A'); second.followedFrom = 'Old';
  first.followedFrom = null; assert.equal(second.followedFrom, null);
});

test('a chat reply still being written is not kept as steps', () => {
  const d = disk({ A: doc('a', ['1']), B: doc('b', ['x']) }), s = tab(new HistoryShelf());
  show(s, d, 'A'); add(s, d, '2'); s.history.openGroup();
  show(s, d, 'B');
  assert.equal(show(s, d, 'A'), false);
});

test('the five maps left last keep their steps', () => {
  const names = ['A', 'B', 'C', 'D', 'E', 'F'], d = disk(Object.fromEntries([...names, 'Z'].map(n => [n, doc(n, ['1'])])));
  const s = tab(new HistoryShelf());
  for (const name of names) { show(s, d, name); add(s, d, '2'); }
  show(s, d, 'Z');
  assert.deepEqual(names.map(name => show(s, d, name)), [false, true, true, true, true, true]);
});

test('one shelf for each plugin instance', () => {
  const plugin = {};
  assert.equal(historyShelfOf(plugin), historyShelfOf(plugin)); assert.notEqual(historyShelfOf(plugin), historyShelfOf({}));
});

test('an AI run wrote a note: every open view but its own forgets its steps, and so does a closed map that shows the note, not another', () => {
  const cleared = [], view = name => ({ historyTravel: { clearUndoHistory: () => cleared.push(name) } });
  const own = view('own'), plugin = { views: () => [own, view('second'), view('third')] };
  const d = disk({ A: doc('a', ['1']), B: doc('b', ['x']), Z: doc('z', ['z']) }), s = tab(historyShelfOf(plugin));
  d.files.A.nodes[0].path = 'A/Card "1".md'; d.files.B.nodes[0].path = 'B/Other.md';
  for (const path of ['A', 'B']) { show(s, d, path); add(s, d, '2'); }
  show(s, d, 'Z');
  clearHistoryElsewhere(plugin, own, 'A/Card "1".md');
  assert.deepEqual(cleared, ['second', 'third']);
  assert.equal(show(s, d, 'A'), false, 'its steps no longer fit the note');
  assert.equal(show(s, d, 'B'), true, 'a map without that note keeps its steps');
});
