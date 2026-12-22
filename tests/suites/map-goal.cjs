const assert = require('node:assert/strict');
const { test, load, core, map, plain } = require('../support.cjs');
const goalLib = () => load('core/map-goal.ts');
// A replay map: root r with three branches (a, b, c), each with two children, and one deeper card under a1.
const nodes = () => [
  ['r', null], ['a', 'r'], ['b', 'r'], ['c', 'r'], ['a1', 'a'], ['a2', 'a'], ['b1', 'b'], ['b2', 'b'], ['c1', 'c'], ['c2', 'c'], ['a11', 'a1']
].map(([id, parentId]) => ({ id, parentId, collapsed: false }));
const P = x => JSON.parse(JSON.stringify(x));
const collapsedIds = list => list.filter(n => n.collapsed).map(n => n.id).sort();

test('goal: no goal changes nothing and marks nothing', () => {
  const { goalLines, clearGoal } = goalLib();
  const list = nodes();
  assert.equal(goalLines(list, undefined).size, 0);
  clearGoal(list, undefined);
  assert.deepEqual(collapsedIds(list), []);
});
test('goal: folds every other first-layer branch, keeps the nearest and the second, remembers what it folded', () => {
  const { applyGoal } = goalLib();
  const list = nodes();
  const goal = applyGoal(list, undefined, { text: '  learn   drums ', focus: 'a', second: 'b' });
  assert.equal(goal.text, 'learn drums');
  assert.deepEqual(collapsedIds(list), ['c']);
  assert.deepEqual(P(goal.folded), ['c']);
});
test('goal: lines are primary for the nearest branch and its cards, secondary for the second, nothing else', () => {
  const { applyGoal, goalLines } = goalLib();
  const list = nodes();
  const goal = applyGoal(list, undefined, { text: 'x', focus: 'a', second: 'b' });
  const lines = goalLines(list, goal);
  assert.deepEqual(P([...lines]).sort(), [['a', 'primary'], ['a1', 'primary'], ['a11', 'primary'], ['a2', 'primary'], ['b', 'secondary'], ['b1', 'secondary'], ['b2', 'secondary']]);
});
test('goal: changing the goal gives back the old folds and folds the new ones', () => {
  const { applyGoal } = goalLib();
  const list = nodes();
  const first = applyGoal(list, undefined, { text: 'x', focus: 'a' });
  assert.deepEqual(collapsedIds(list), ['b', 'c']);
  const second = applyGoal(list, first, { text: 'y', focus: 'c' });
  assert.deepEqual(collapsedIds(list), ['a', 'b']);
  assert.deepEqual(P(second.folded.sort()), ['a', 'b']);
});
test('goal: clearing the goal restores what it folded and nothing else', () => {
  const { applyGoal, clearGoal } = goalLib();
  const list = nodes();
  list.find(n => n.id === 'c').collapsed = true; // the reader folded c before the goal
  const goal = applyGoal(list, undefined, { text: 'x', focus: 'a' });
  assert.deepEqual(P(goal.folded), ['b']);
  clearGoal(list, goal);
  assert.deepEqual(collapsedIds(list), ['c']);
});
test('goal: a branch the reader toggled by hand is never overridden', () => {
  const { applyGoal, clearGoal, noteUserToggle } = goalLib();
  const list = nodes();
  let goal = applyGoal(list, undefined, { text: 'x', focus: 'a' });
  // The reader opens b by hand.
  list.find(n => n.id === 'b').collapsed = false;
  goal = noteUserToggle(goal, 'b');
  assert.deepEqual(P(goal.folded), ['c']);
  // Changing the goal does not fold b again, and clearing does not unfold what the reader folded.
  list.find(n => n.id === 'a').collapsed = false;
  goal = applyGoal(list, goal, { text: 'y', focus: 'c' });
  assert.equal(list.find(n => n.id === 'b').collapsed, false);
  assert.equal(list.find(n => n.id === 'a').collapsed, true);
  list.find(n => n.id === 'a').collapsed = false; // the reader opens a too
  goal = noteUserToggle(goal, 'a');
  clearGoal(list, goal);
  assert.deepEqual(collapsedIds(list), []);
});
test('goal: a branch that was deleted, moved or rebuilt marks nothing and does not fail', () => {
  const { applyGoal, goalLines, clearGoal } = goalLib();
  const list = nodes();
  const goal = applyGoal(list, undefined, { text: 'x', focus: 'a', second: 'b' });
  const gone = list.filter(n => n.id !== 'a' && n.id !== 'a1' && n.id !== 'a2' && n.id !== 'a11');
  assert.deepEqual(P([...goalLines(gone, goal)].map(([id]) => id)).sort(), ['b', 'b1', 'b2']);
  const moved = nodes();
  moved.find(n => n.id === 'b').parentId = 'a'; // b is now second layer
  assert.deepEqual(P([...goalLines(moved, goal)]).sort(), [['a', 'primary'], ['a1', 'primary'], ['a11', 'primary'], ['a2', 'primary'], ['b', 'primary'], ['b1', 'primary'], ['b2', 'primary']]);
  clearGoal(gone, goal); // folded ids that no longer exist are skipped
  assert.equal(goalLines(gone, { ...goal, focus: 'zzz', second: undefined }).size, 0);
  assert.equal(applyGoal(nodes(), undefined, { text: 'x', focus: 'a11' }), undefined);
  assert.equal(applyGoal(nodes(), undefined, { text: '  ', focus: 'a' }), undefined);
});
test('goal: saved with the map, read back, and dropped when unreadable', () => {
  const source = map(nodes().map(n => ({ ...n, path: `${n.id}.md`, x: 0, y: 0, title: n.id })));
  source.goal = { text: 'learn drums', focus: 'a', second: 'b', folded: ['c'], touched: ['b'] };
  assert.deepEqual(plain(core.parseMap(core.serializeMap(source)).goal), source.goal);
  source.goal = { text: '', focus: 'a' };
  assert.equal(core.parseMap(core.serializeMap(source)).goal, undefined);
  source.goal = 'bad';
  assert.equal(core.parseMap(core.serializeMap(source)).goal, undefined);
  delete source.goal;
  assert.equal('goal' in core.parseMap(core.serializeMap(source)), false);
});
test('goal: clearing puts every card back where it stood before the first goal; not when a card was added meanwhile', () => {
  const { applyGoal, clearGoal } = goalLib();
  const placed = () => nodes().map((n, i) => ({ ...n, x: i * 10, y: i * 7 }));
  const move = list => list.forEach(n => { n.x += 100; n.y -= 50; });
  const at = list => list.map(n => [n.id, n.x, n.y]);
  const list = placed();
  let goal = applyGoal(list, undefined, { text: 'x', focus: 'a' }); move(list);
  goal = applyGoal(list, goal, { text: 'y', focus: 'c' }); move(list);
  assert.equal(clearGoal(list, goal), true);
  assert.deepEqual(P(at(list)), at(placed()));
  const grown = placed();
  const second = applyGoal(grown, undefined, { text: 'x', focus: 'a' }); move(grown);
  grown.push({ id: 'new', parentId: 'a', collapsed: false, x: 1, y: 1 });
  assert.equal(clearGoal(grown, second), false, 'the caller lays the map out');
});
test('goal: every goal to save reads back byte for byte, so Undo is not dropped as an outside change', () => {
  const { applyGoal, noteUserToggle } = goalLib();
  const list = nodes().map((n, i) => ({ ...n, path: `${n.id}.md`, x: i * 10, y: i * 7, title: n.id }));
  const same = goal => {
    const source = map(list); source.goal = goal;
    assert.equal(JSON.stringify(core.parseMap(core.serializeMap(source)).goal), JSON.stringify(goal));
  };
  let goal = applyGoal(list, undefined, { text: 'x', focus: 'a', second: 'b' }); same(goal);
  goal = noteUserToggle(goal, 'b'); same(goal);
  goal = applyGoal(list, goal, { text: 'y', focus: 'c' }); same(goal);
});
