// The words the user wrote on a summary bracket outlive every way cards leave their parent: a move by the AI chat or a suggestion,
// a merge, a branch that becomes a map of its own, a parent card taken away. Cut, copy and drag: steps-clipboard-cross-cut.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { harness, MAP_A } = require('./support-two-maps.cjs');

const WORDS = 'These two matter most';
const plain = value => JSON.parse(JSON.stringify(value));
/** Top holds P and Z; P holds Q (with a card below it), R and S. A bracket and a frame stand over Q and R, a text block hangs on Q. */
const start = async () => {
  const h = await harness();
  for (const [title, parent, x, y] of [['R', 'p', 700, 300], ['S', 'p', 700, 600], ['Z', 'top', 400, 1200], ['Z1', 'z', 700, 1200], ['Q1', 'q', 1060, 0]]) {
    const note = await h.repo.createNote(title, 'gpt-6-luna', await h.repo.readMap(MAP_A), MAP_A, 'inherited');
    h.ids[title.toLowerCase()] = note.id;
    await h.repo.updateMap(MAP_A, map => { map.nodes.push({ ...note, parentId: h.ids[parent], x, y }); });
  }
  await h.repo.updateMap(MAP_A, map => { map.canvasItems = [
    { id: 'sum-1', kind: 'summary', parentId: h.ids.p, members: [h.ids.q, h.ids.r], text: WORDS },
    { id: 'frame-1', kind: 'boundary', members: [h.ids.q, h.ids.r], label: 'Old town' },
    { id: 'txt-1', kind: 'text', text: 'Book early', x: 1060, y: 200, parentId: h.ids.q }
  ]; });
  const view = h.viewA;
  view.map = await h.repo.readMap(MAP_A); await view.mapWrite.hydrate(); view.render();
  h.node = key => view.map.nodes.find(node => node.id === h.ids[key]);
  h.items = async () => plain((await h.repo.readMap(MAP_A)).canvasItems ?? []);
  h.said = async kind => (await h.items()).filter(item => item.kind === kind);
  h.back = async change => {
    const before = h.contents.get(MAP_A);
    await change(); await h.idle();
    assert.deepEqual(h.errors, []);
    const after = await h.items(), said = [...h.notices];
    await view.historyTravel.travel(false); await h.idle();
    assert.equal(h.contents.get(MAP_A), before, 'undo gives the map back');
    await view.historyTravel.travel(true); await h.idle();
    assert.deepEqual(await h.items(), after, 'redo does the same again');
    return { after, said, bracket: after.filter(item => item.kind === 'summary').map(({ parentId, members, text }) => ({ parentId, members, text })), words: after.filter(item => item.kind === 'text' && item.text === WORDS), frame: after.find(item => item.kind === 'boundary') };
  };
  return h;
};
const snapshot = (h, keys, target = null) => ({ path: MAP_A, mapId: h.viewA.map.id, parentId: null, targetId: target && h.ids[target], sources: [...(target ? [target] : []), ...keys].map(key => { const { id, path } = h.node(key); return { id, path }; }) });

test('cards moved one by one under another card take the bracket along, over all of them again', async () => {
  const h = await start(), { topicMove } = h.viewA;
  await topicMove.moveTopic(h.node('q'), h.node('z')); await h.idle();
  assert.deepEqual((await h.said('summary'))[0].members, [h.ids.r], 'the card that stays keeps it for now');
  const { bracket, said } = await h.back(() => topicMove.moveTopic(h.node('r'), h.node('z')));
  assert.deepEqual(bracket, [{ parentId: h.ids.z, members: [h.ids.q, h.ids.r], text: WORDS }]);
  assert.deepEqual(said, []);
});

test('a chat move in front of a card, and several moves in one change, take it along too', async () => {
  const h = await start(), { topicMove } = h.viewA;
  await topicMove.chatMoveBefore(h.node('q'), h.node('z'), h.node('z1'));
  const first = await h.back(() => topicMove.chatMoveBefore(h.node('r'), h.node('z'), h.node('z1')));
  assert.deepEqual(first.bracket, [{ parentId: h.ids.z, members: [h.ids.q, h.ids.r], text: WORDS }]);
  const g = await start();
  const both = await g.back(() => g.viewA.mapWrite.mapChange(map => { for (const key of ['q', 'r']) g.viewA.topicMove.moveWithin(map, g.ids[key], g.ids.z); }));
  assert.deepEqual(both.bracket, [{ parentId: g.ids.z, members: [g.ids.q, g.ids.r], text: WORDS }]);
});

test('cards that part ways: the words stay on their old card as a text block, and VAM says which', async () => {
  const h = await start();
  const { bracket, words, said } = await h.back(() => h.viewA.mapWrite.mapChange(map => { h.viewA.topicMove.moveWithin(map, h.ids.q, h.ids.z); h.viewA.topicMove.moveWithin(map, h.ids.r, h.ids.s); }));
  assert.deepEqual(bracket, []);
  assert.deepEqual(words.map(item => item.parentId), [h.ids.p]);
  assert.equal(said.length, 1); assert.ok(said[0].includes(WORDS));
});

test('cards that go one at a time to different places part ways as well, and the words stay where the last one stood', async () => {
  for (const move of ['moveTopic', 'moveBranches']) {
    const h = await start(), { topicMove } = h.viewA;
    const go = (key, to) => move === 'moveTopic' ? topicMove.moveTopic(h.node(key), h.node(to)) : topicMove.moveBranches([h.node(key)], h.node(to));
    await go('q', 'z'); await h.idle();
    const stood = h.node('r'), p = h.node('p');
    const { bracket, words, said } = await h.back(() => go('r', 's'));
    assert.deepEqual(bracket, []);
    assert.deepEqual(words.map(item => item.parentId), [h.ids.p]);
    const away = { x: stood.x + h.node('p').x - p.x, y: stood.y + h.node('p').y - p.y };
    assert.ok(Math.hypot(words[0].x - away.x, words[0].y - away.y) < 400, `${move}: ${words[0].x},${words[0].y} is near ${away.x},${away.y}`);
    assert.equal(said.length, 1); assert.ok(said[0].includes(WORDS) && /no longer under the card/.test(said[0]), said[0]);
  }
});

test('a card that came back under its old parent before the rest left does not hold the bracket back', async () => {
  const h = await start(), { topicMove } = h.viewA;
  await topicMove.moveTopic(h.node('q'), h.node('z')); await h.idle();
  await topicMove.moveTopic(h.node('q'), h.node('p')); await h.idle();
  const { bracket } = await h.back(() => topicMove.moveTopic(h.node('r'), h.node('s')));
  assert.deepEqual(bracket, [{ parentId: h.ids.s, members: [h.ids.r], text: WORDS }]);
  const again = await h.back(() => topicMove.moveTopic(h.node('r'), h.node('z')));
  assert.deepEqual(again.bracket, [{ parentId: h.ids.z, members: [h.ids.r], text: WORDS }], 'nor the next time');
});

test('words that stay keep their distance from the card they hang on when the change pushes that card away', async () => {
  const h = await start(), { mapWrite, topicMove } = h.viewA;
  await mapWrite.mapChange(map => {
    for (const [from, to] of [['q', 'z'], ['r', 's']]) topicMove.moveWithin(map, h.ids[from], h.ids[to]);
    map.nodes = map.nodes.map(node => node.id === h.ids.p ? { ...node, y: node.y + 5000 } : node);
  });
  const [words] = await h.said('text').then(texts => texts.filter(item => item.text === WORDS));
  assert.ok(Math.abs(words.y - h.node('p').y) < 1500, `${words.y} is near ${h.node('p').y}`);
});

test('cards merged into a new one: the bracket, the frame and the text block hold that one', async () => {
  const h = await start();
  const { bracket, after, frame } = await h.back(() => h.viewA.mergeFlow.mergeSelected('Both', snapshot(h, ['q', 'r'])));
  const merged = (await h.repo.readMap(MAP_A)).nodes.find(node => !Object.values(h.ids).includes(node.id));
  assert.deepEqual(bracket, [{ parentId: h.ids.p, members: [merged.id], text: WORDS }]);
  assert.deepEqual(frame.members, [merged.id]);
  assert.equal(after.find(item => item.id === 'txt-1').parentId, merged.id);
});

test('cards merged into the card above: the words stay on it, and VAM says which', async () => {
  const h = await start();
  const { bracket, words, said, frame } = await h.back(() => h.viewA.mergeFlow.mergeSelected('P', snapshot(h, ['q', 'r'], 'p')));
  assert.deepEqual(bracket, []);
  assert.deepEqual(words.map(item => item.parentId), [h.ids.p]);
  assert.ok(said.some(text => text.includes(WORDS)));
  assert.deepEqual(frame.members, [h.ids.p]);
});

test('the card above goes, its cards stay as trees: the words stay beside them, and VAM says which', async () => {
  const h = await start();
  const { bracket, words, said } = await h.back(() => h.viewA.topicRemoval.removeToUnassignedEntry(h.node('p'), false));
  assert.deepEqual(bracket, []);
  assert.deepEqual(words.map(item => ({ parentId: item.parentId, links: item.links })), [{ parentId: undefined, links: [h.ids.q, h.ids.r] }]);
  assert.ok(said.some(text => text.includes(WORDS)));
});

test('the card above goes and another takes its cards: the bracket goes to that one', async () => {
  const h = await start();
  const { bracket } = await h.back(() => h.viewA.topicRemoval.removeToUnassignedEntry(h.node('p'), false, h.ids.z));
  assert.deepEqual(bracket, [{ parentId: h.ids.z, members: [h.ids.q, h.ids.r], text: WORDS }]);
});

test('cards that are removed take their bracket along, as before', async () => {
  const h = await start();
  await h.viewA.topicRemoval.removeToUnassignedEntry(h.node('q'), true);
  const { bracket, words } = await h.back(() => h.viewA.topicRemoval.removeToUnassignedEntry(h.node('r'), true));
  assert.deepEqual([bracket, words], [[], []]);
});

test('the only card under a bracket becomes a map of its own: the words stay on the old map, and VAM says which', async () => {
  const h = await start();
  await h.repo.updateMap(MAP_A, map => { map.canvasItems = [{ ...map.canvasItems[0], members: [h.ids.q] }]; });
  h.viewA.map = await h.repo.readMap(MAP_A); await h.viewA.mapWrite.hydrate();
  h.viewA.knowledgeRefLayer.split.start(h.node('q'));
  for (let i = 0; i < 40; i++) await h.idle();
  assert.deepEqual(h.errors, []);
  const map = await h.repo.readMap(MAP_A);
  assert.ok(!map.nodes.some(node => node.id === h.ids.q), 'the branch left');
  assert.deepEqual(plain(map.canvasItems ?? []).map(({ kind, parentId, text }) => ({ kind, parentId, text })), [{ kind: 'text', parentId: h.ids.p, text: WORDS }]);
  assert.ok(h.notices.some(text => String(text).includes(WORDS)));
});
