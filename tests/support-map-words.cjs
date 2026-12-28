// The words a user wrote on a map (a bracket, a frame, a text block, a picture and its points) outlive every change of the cards: moved,
// merged, cut, split off, removed. Seven changes in a row each forgot them on another way (PRs 950 and 951), so this is not one test of
// one way: `fixture()` of support.cjs looks at every write of every test, also of a way that is made later. A test in which cards
// change places while such words are in no file of the vault any more fails at its end, whatever it asserts itself.
// Not seen: a write in a test that has no such words on its map (tests/steps-map-write-paths.cjs asks each new way for one that has),
// a word that also stands somewhere else in the vault, an item the user deletes while the cards stay, and whether the words stand in a sensible place.
// It also sees a place that is no number: JSON writes NaN as null, and a map with one is not read again (found before the merge of PR 965).
const assert = require('node:assert/strict');
const { afterEach } = require('node:test');

const documentOf = text => { try { return JSON.parse(/```agent-map\s*([\s\S]*?)```/.exec(text)[1]); } catch { return null; } };
const wordsOf = map => (map?.canvasItems ?? []).flatMap(item => [
  item.kind === 'boundary' ? item.label : ['text', 'summary'].includes(item.kind) ? item.text : undefined,
  item.note, ...(item.anchors ?? []).map(anchor => anchor.note)
]).filter(word => typeof word === 'string' && word.trim());
const placeless = map => [...(map?.nodes ?? []), ...(map?.canvasItems ?? [])].filter(item => item?.x === null || item?.y === null).map(item => item.id);
const cardsOf = map => JSON.stringify((map?.nodes ?? []).map(node => [node.id, node.parentId]).sort());
const stateOf = map => JSON.stringify([map?.nodes, map?.canvasItems]);

/** Watches the files of one vault (path -> text). `wrote` is told every write of a map, `lost` gives what is gone for good. */
function watchMapWords(contents) {
  const seen = new Map(), waiting = [], gone = [], nowhere = [];
  const inVault = word => { const text = JSON.stringify(word).slice(1, -1); return [...contents.values()].some(file => typeof file === 'string' && file.includes(text)); };
  const settle = path => { for (let i = waiting.length; i--;) if (path === undefined || (waiting[i].path === path && waiting[i].settled)) { const [{ word, path: at }] = waiting.splice(i, 1); if (!inVault(word)) gone.push(`"${word}" of ${at}`); } };
  return {
    wrote(path, was, now) {
      const before = documentOf(was), after = documentOf(now), were = placeless(before);
      for (const id of placeless(after)) if (!were.includes(id)) nowhere.push(`${id} of ${path}`);
      if (typeof was !== 'string' || was === now) return;
      if (!before || !after) return;
      const states = seen.get(path) ?? seen.set(path, new Set()).get(path);
      states.add(stateOf(before));
      // Undo and redo give a map back that was there before; a change over two maps is judged when both are written.
      if (states.has(stateOf(after)) || cardsOf(before) === cardsOf(after)) return;
      for (const word of wordsOf(before)) if (!inVault(word)) { const entry = { path, word, settled: false }; waiting.push(entry); setImmediate(() => { entry.settled = true; }); }
    },
    before: settle,
    nowhere: () => nowhere.splice(0),
    lost() { settle(); return gone.splice(0); }
  };
}

const vaults = new Set();
/** The watch of `fixture()`: its loss fails the test that is running. */
function guardMapWords(contents) { const watch = watchMapWords(contents); vaults.add(watch); return watch; }
afterEach(() => {
  const lost = [...vaults].flatMap(watch => watch.lost()), nowhere = [...vaults].flatMap(watch => watch.nowhere());
  vaults.clear();
  assert.deepEqual(nowhere, [], 'written with a place that is no number, so the whole map can not be read any more');
  assert.deepEqual(lost, [], 'words the user wrote on the map are in no file any more after its cards changed places; carry them along (carryMarks in cross-map-paste.ts) or keep them as a text block');
});
module.exports = { watchMapWords, guardMapWords };
