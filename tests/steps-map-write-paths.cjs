// Every way that writes the map file is listed here, with what it does to the cards. The words of the user on a bracket, a frame or a
// text block were forgotten on one way after the other (PRs 950 and 951 the same morning), because nobody had the list. A new
// write fails here until it says which; one that moves or removes cards names a scene below, which plays it on a map with such words.
// core/card-store.ts writes the file too, but only what the map keeps of its cards, never a card.
// The scenes do not look for the words themselves: the guard of every fixture (support-map-words.cjs) does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { markedMap, plain, WORDS, MIME, MAP_A, clipboardEvent } = require('./support-two-maps.cjs');
const { watchMapWords } = require('./support-map-words.cjs');

const root = path.resolve(__dirname, '..');
const MAP = 'experiences/visual-map/';
/** `scene`: cards move or leave. `adds`: only new cards. `same`: no card comes, goes or gets another parent. `back`: gives an earlier map back. `door`: passes on the change of its caller. */
const WAYS = {
  'core/interrupted-move.ts': ['same: paths'],
  'core/own-data.ts': ['same: what the map keeps of its cards', 'same: a note', 'same: the page around the map', 'same: a note'],
  'core/parent-links.ts': ['same: the page around the map'],
  'core/repository-folder-moves.ts': ['same: paths'],
  [`${MAP}book-note-jobs.ts`]: ['same: the state of the book'],
  [`${MAP}book-pipeline-run.ts`]: ['same: the state of the book', 'same: the state of the book', 'same: the state of the book', 'same: the state of the book', 'same: the state of the book'],
  [`${MAP}book-rewrite-undo.ts`]: ['same: the marks of a chapter'],
  [`${MAP}book-structure-panel.ts`]: ['same: the state of the book'],
  [`${MAP}book-structure-port.ts`]: ['scene: the structure of a book'],
  [`${MAP}book-tree-removal.ts`]: ['scene: giving up a book tree'],
  [`${MAP}book-v2.ts`]: ['same: the state of the book'],
  [`${MAP}branch-split/branch-split.ts`]: ['adds: the new map', 'scene: a branch becomes a map'],
  [`${MAP}chat-action-writer.ts`]: ['same: the viewport', 'same: the viewport'],
  [`${MAP}chat-image-writes.ts`]: ['same: a picture'],
  [`${MAP}chat-reply-batch.ts`]: ['door: a whole reply of the chat, made of the ways below'],
  [`${MAP}cross-map-paste.ts`]: ['adds: the pasted cards', 'scene: cut into another map', 'adds: a card from a list'],
  [`${MAP}follow-name.ts`]: ['same: paths'],
  [`${MAP}image-drop.ts`]: ['same: the viewport'],
  [`${MAP}map-copy/copy-map.ts`]: ['same: a note of a copy that was cut off'],
  [`${MAP}map-transaction.ts`]: ['door: commit', 'back: a commit that failed', 'back: undo and redo'],
  [`${MAP}map-write.ts`]: ['same: what is on the screen', 'door: changeStored', 'same: places of cards', 'same: places of cards', 'same: places of cards', 'door: mapChange', 'door: notes in one step'],
  [`${MAP}merge-flow.ts`]: ['scene: merge into a new card', 'scene: merge into the card above'],
  [`${MAP}merged-card-relink.ts`]: ['same: paths'],
  [`${MAP}outline-import-run.ts`]: ['adds: an outline'],
  [`${MAP}outline-import.ts`]: ['adds: a new map'],
  [`${MAP}rebase-maps.ts`]: ['same: paths'],
  [`${MAP}recently-removed.ts`]: ['adds: a branch that comes back'],
  [`${MAP}research-run.ts`]: ['same: places of cards'],
  [`${MAP}session/map-file.ts`]: ['back: undo of a rename'],
  [`${MAP}topic-move.ts`]: ['adds: a card from a list'],
  [`${MAP}topic-removal.ts`]: ['scene: remove a card, its cards stay', 'scene: remove branches', 'same: paths'],
  'main.ts': ['same: the state of the book', 'same: the state of the book'],
  'repository.ts': ['door: updateMap', 'same: paths', 'adds: a note no map holds', 'same: paths', 'same: paths', 'door: updateMap']
};
const snapshot = (h, keys, target = null) => ({ path: MAP_A, mapId: h.viewA.map.id, parentId: null, targetId: target && h.ids[target], sources: [...(target ? [target] : []), ...keys].map(key => { const { id, path: at } = h.node(key); return { id, path: at }; }) });
const choose = (view, ...ids) => { view.selection.setSelected(null); view.selection.replaceMulti(ids); };
const cutAndPaste = async (h, key, view, target) => {
  const event = clipboardEvent();
  choose(h.viewA, h.ids[key]); h.viewA.mapClipboard.onClipboardEvent('cut', event); await h.idle();
  view.selection.setSelected(h.ids[target]); view.selection.replaceMulti([]);
  view.mapClipboard.onClipboardEvent('paste', clipboardEvent({ [MIME]: event.clipboardData.store.get(MIME) }));
};
/** Each plays one way on `markedMap`: words on a bracket, a frame and a text block. */
const SCENES = {
  'cut into another map': h => cutAndPaste(h, 'p', h.viewB, 'anchor'),
  'cut and paste within a map': h => cutAndPaste(h, 'p', h.viewA, 'z'),
  'one card after the other under another card': async h => { await h.viewA.topicMove.moveTopic(h.node('q'), h.node('z')); await h.idle(); await h.viewA.topicMove.moveTopic(h.node('r'), h.node('z')); },
  'cards part': h => h.viewA.mapWrite.mapChange(map => { h.viewA.topicMove.moveWithin(map, h.ids.q, h.ids.z); h.viewA.topicMove.moveWithin(map, h.ids.r, h.ids.s); }),
  'several branches at once': h => h.viewA.topicMove.moveBranches([h.node('q'), h.node('r')], h.node('z')),
  'merge into a new card': h => h.viewA.mergeFlow.mergeSelected('Both', snapshot(h, ['q', 'r'])),
  'merge into the card above': h => h.viewA.mergeFlow.mergeSelected('P', snapshot(h, ['q', 'r'], 'p')),
  'remove a card, its cards stay': h => h.viewA.topicRemoval.removeToUnassignedEntry(h.node('p'), false),
  'remove a card with its cards': h => h.viewA.topicRemoval.removeToUnassignedEntry(h.node('p'), true),
  'remove branches': h => { choose(h.viewA, h.ids.q, h.ids.r); return h.viewA.topicRemoval.removeSelected(); },
  'a branch becomes a map': async h => { h.viewA.knowledgeRefLayer.split.start(h.node('p')); for (let i = 0; i < 40; i++) await h.idle(); }
};
/** Scenes that stand in another file, with the name of the test. */
const ELSEWHERE = {
  'the structure of a book': ['tests/steps-book-pipeline-run.cjs', 'a structure change takes the brackets along with the chapters it moves, and keeps the words of those it parts'],
  'giving up a book tree': ['tests/steps-book-give-up.cjs', 'giving up a book keeps the words the user wrote over its chapters']
};

/** The calls that write a map, per file, in the order they stand. */
function writes() {
  const found = {}, skipped = new Set(['node_modules', 'tests', 'i18n', 'scripts', 'dist', 'docs', 'assets']);
  const look = dir => { for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const at = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) { if (!entry.name.startsWith('.') && !skipped.has(entry.name)) look(at); continue; }
    if (!/\.ts$/.test(at) || /\.d\.ts$|generated/.test(at)) continue;
    const code = fs.readFileSync(path.join(root, at), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const count = [...code.matchAll(/(?:\.(?:editMap|updateMap|saveMap)|\bcards\.writeFile)\??\.?\(/g)].length;
    if (count) found[at] = count;
  } };
  look('.');
  return found;
}

test('every place that writes a map says here what it does to the cards', () => {
  const listed = Object.fromEntries(Object.entries(WAYS).map(([file, ways]) => [file, ways.length]));
  assert.deepEqual(writes(), Object.fromEntries(Object.entries(listed).sort(([a], [b]) => (a < b ? -1 : 1)).sort(([a], [b]) => Object.keys(writes()).indexOf(a) - Object.keys(writes()).indexOf(b))),
    'a write of a map was added or taken away: list it in WAYS, in the order it stands in its file. When it moves, merges or removes cards, write "scene: <name>" and play it in SCENES.');
  const played = [];
  for (const [file, ways] of Object.entries(WAYS)) for (const way of ways) {
    const [, kind, what] = /^(scene|adds|same|back|door): (.+)$/.exec(way) ?? [];
    assert.ok(kind, `${file}: "${way}" says no kind`);
    if (kind === 'scene') { assert.ok(SCENES[what] || ELSEWHERE[what], `${file}: no scene "${what}"`); played.push(what); }
  }
  for (const [scene, [file, name]] of Object.entries(ELSEWHERE)) {
    assert.ok(played.includes(scene), `${scene} belongs to no write`);
    assert.ok(fs.readFileSync(path.join(root, file), 'utf8').includes(`test('${name}'`), `${file} has no test "${name}"`);
  }
});

for (const [name, play] of Object.entries(SCENES)) test(`the words on the map outlive: ${name}`, async () => {
  const h = await markedMap(), placed = async () => plain((await h.repo.readMap(MAP_A)).nodes.map(node => [node.id, node.parentId]));
  const before = await placed(), text = h.contents.get(MAP_A);
  await play(h); await h.idle();
  assert.deepEqual(h.errors, []);
  assert.notDeepEqual(await placed(), before, 'the cards did change places');
  assert.notEqual(h.contents.get(MAP_A), text);
  // The guard looks at the words when this test ends; here only that it had some to look at.
  assert.ok(text.includes(WORDS) && text.includes('Old town') && text.includes('Book early'));
});

test('the guard sees words that go when cards move, and lets undo, an edit and a change over two maps pass', async () => {
  const file = (nodes, items) => `\`\`\`agent-map\n${JSON.stringify({ nodes: nodes.map(([id, parentId]) => ({ id, parentId })), canvasItems: items })}\n\`\`\`\n`;
  const said = [{ id: 's', kind: 'summary', text: 'Mine' }, { id: 'f', kind: 'boundary', label: 'Frame' }, { id: 'i', kind: 'image', note: 'Look', anchors: [{ id: 'a', note: 'Here' }] }];
  const play = async (...steps) => {
    const contents = new Map(), watch = watchMapWords(contents);
    for (const [at, text] of steps) { await new Promise(done => setImmediate(done)); watch.before(at); const was = contents.get(at); contents.set(at, text); watch.wrote(at, was, text); }
    return watch.lost().sort();
  };
  const [apart, under] = [[['a', null], ['b', null]], [['a', null], ['b', 'a']]];
  assert.deepEqual(await play(['A', file(apart, said)], ['A', file(under, [])]), ['"Frame" of A', '"Here" of A', '"Look" of A', '"Mine" of A']);
  assert.deepEqual(await play(['A', file(apart, said)], ['A', file(under, [])], ['A', file(under, said)]), ['"Frame" of A', '"Here" of A', '"Look" of A', '"Mine" of A'], 'a later write does not hide it');
  assert.deepEqual(await play(['A', file(apart, said)], ['A', file(apart, [])]), [], 'the user deleted them');
  assert.deepEqual(await play(['A', file(apart, [])], ['A', file(under, said)], ['A', file(apart, [])]), [], 'undo');
  assert.deepEqual(await play(['A', file(apart, said)], ['B', file([], [])], ['A', file([['a', null]], [])], ['B', file([['b', null]], said)]), [], 'cut into another map');
  assert.deepEqual(await play(['A', file(apart, said)], ['A', file(under, [{ id: 't', kind: 'text', text: 'Mine Frame Look Here' }])]), [], 'kept as a text block');
});

test('the guard sees a card or a text block written at a place that is no number', () => {
  const watch = watchMapWords(new Map()), file = (x, y) => `\`\`\`agent-map\n${JSON.stringify({ nodes: [{ id: 'a', x, y: 0 }], canvasItems: [{ id: 't', kind: 'text', x: 0, y }] })}\n\`\`\`\n`;
  watch.wrote('A', file(0, 0), file(NaN, 0)); assert.deepEqual(watch.nowhere(), ['a of A']);
  watch.wrote('A', undefined, file(0, Infinity)); assert.deepEqual(watch.nowhere(), ['t of A'], 'in a new map too');
  watch.wrote('A', file(NaN, 0), file(NaN, 0)); watch.wrote('A', file(0, 0), file(5, 5)); assert.deepEqual(watch.nowhere(), []);
});
