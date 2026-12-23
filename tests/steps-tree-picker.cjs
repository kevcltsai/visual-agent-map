// 選樹與按鈕 (tree kinds P4): which trees the picker offers, the window itself (ticks, start, Esc, focus) and the view's wiring.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./support.cjs');
const { loadSource } = require('./support-replay.cjs');
const dom = require('./support-dom.cjs');
const P = load('experiences/visual-map/tree-picker.ts');
const R = loadSource(`export * from "./experiences/visual-map/research-all";`);
const plain = value => JSON.parse(JSON.stringify(value));
const node = (id, parentId, researched = false) => ({ id, parentId, title: id, summary: '', researched });

const nodes = [
  { id: 'Q', parentId: null, title: 'Costs' }, { id: 'q1', parentId: 'Q', title: 'Rent' },
  { id: 'K', parentId: null, title: 'Districts' }, { id: 'k1', parentId: 'K', title: 'East' },
  { id: 'L', parentId: null, title: 'Lonely' }, { id: 'F', parentId: null, title: 'Final' }
];
const trees = P.pickableTrees(nodes, id => id === 'Q' || id === 'F', id => id === 'F');

function open(list = trees) {
  const host = dom.element('div');
  const anchor = host.createEl('button', { text: 'Research all' });
  const calls = { start: [], pick: [], close: 0 };
  const pop = P.openTreePicker(host, anchor, {
    title: 'Pick trees', buttonText: 'Go', trees: list, picked: list.map(tree => tree.rootId),
    onStart: ids => calls.start.push([...ids]), onPick: ids => calls.pick.push([...ids]), onClose: () => calls.close++
  });
  return { host, anchor, calls, pop, boxes: dom.findAll(pop.el, i => i.dataset?.rootId), go: dom.find(pop.el, i => i.cls?.includes('vam-tree-picker-start')) };
}

test('trees offered: a root with cards, or a childless final question; a lonely root is not; kinds follow the question flow', () => {
  assert.deepEqual(plain(trees), [
    { rootId: 'Q', title: 'Costs', kind: 'issue' }, { rootId: 'K', title: 'Districts', kind: 'knowledge' }, { rootId: 'F', title: 'Final', kind: 'issue' }
  ]);
  assert.equal(P.pickableTrees(nodes.slice(0, 2), () => false, () => false).length, 1, 'one tree: the view starts at once, no window');
});

test('picker: title and button text come from the caller; every tree is ticked, with its title and kind', () => {
  const { pop, boxes, go } = open();
  assert.equal(pop.el.attrs['aria-label'], undefined, 'an aria-label shows as a tooltip over the same words');
  assert.ok(pop.el.attrs['aria-labelledby']);
  assert.equal(go.text, 'Go');
  assert.deepEqual(boxes.map(b => [b.dataset.rootId, b.checked]), [['Q', true], ['K', true], ['F', true]]);
  assert.ok(dom.findAll(pop.el, i => i.text === 'Costs').length === 1 && dom.findAll(pop.el, i => i.text === 'Knowledge tree').length === 1);
});

test('the trees of the selected cards are ticked first; with none selected (or only cards of no tree) all of them', () => {
  const map = [...nodes, { id: 'q2', parentId: 'q1', title: 'Deposit' }];
  const first = (...selected) => plain(P.pickedFirst(map, trees, selected));
  assert.deepEqual(first('q2'), ['Q'], 'a card deep in the tree');
  assert.deepEqual(first('q2', 'K'), ['Q', 'K'], 'cards of two trees');
  assert.deepEqual(first(), ['Q', 'K', 'F']);
  assert.deepEqual(first('L'), ['Q', 'K', 'F'], 'a lonely card is no tree');
  const host = dom.element('div');
  const pop = P.openTreePicker(host, host.createEl('button'), { title: 'T', buttonText: 'Go', trees, picked: ['K'], onStart() {} });
  assert.deepEqual(dom.findAll(pop.el, i => i.dataset?.rootId).map(b => b.checked), [false, true, false]);
});

test('picker: start gives only the ticked roots; none ticked disables start; the window closes', () => {
  const { calls, boxes, go, host } = open();
  boxes[0].checked = false; boxes[0].change();
  assert.deepEqual(calls.pick.at(-1), ['K', 'F']);
  go.click();
  assert.deepEqual(calls.start, [['K', 'F']]);
  assert.equal(host.children.length === 1, true, 'only the anchor is left');
  const second = open();
  second.boxes.forEach(b => { b.checked = false; b.change(); });
  assert.equal(second.go.disabled, true);
  second.go.click();
  assert.deepEqual(second.calls.start, [], 'a disabled start runs nothing');
});

test('picker: Esc closes without running and puts the focus back on the button; a second close does nothing', () => {
  const { calls, pop, anchor, host } = open();
  pop.el.keydown({ key: 'Escape' });
  assert.deepEqual(calls.start, []);
  assert.equal(calls.close, 1);
  assert.equal(anchor.focused, true);
  assert.equal(host.children.includes(pop.el), false);
  pop.close();
  assert.equal(calls.close, 1);
});

test('picker: the first box has the focus and every control is a native one (Tab reaches it)', () => {
  const { boxes, go } = open();
  assert.equal(boxes[0].focused, true);
  assert.equal(go.tag, 'button');
  assert.ok(boxes.every(b => b.tag === 'input' && b.type === 'checkbox'));
});

test('only the ticked trees run: a question tree that rests on an unticked knowledge tree starts at once', () => {
  const map = [node('Q', null), node('q1', 'Q'), node('K', null), node('k1', 'K')];
  const rel = [{ kind: 'derives_from', from: 'q1', to: 'k1' }];
  const all = R.splitResearchAll(map, rel, id => id === 'Q');
  const only = R.splitResearchAll(map, rel, id => id === 'Q', ['Q']);
  assert.deepEqual(plain(only.questionRoots), ['Q']);
  assert.deepEqual(plain(only.knowledgeIds), []);
  assert.equal(only.waiting.length, 0);
  assert.ok(all.knowledgeIds.length > 0);
  assert.deepEqual(plain(R.splitResearchAll(map, rel, id => id === 'Q', ['K']).questionRoots), []);
});

test('wiring: the button and the narrow ⋯ open the window to choose cards in, the other entries the picker for two trees or more; close with the map', () => {
  const view = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/view.ts'), 'utf8');
  const bar = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/research-bar.ts'), 'utf8');
  const button = bar.slice(bar.indexOf('\n  renderResearchAllButton('), bar.indexOf('\n  pressResearchAll('));
  assert.match(button, /this\.pressResearchAll\(/);
  const layout = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/header-layout.ts'), 'utf8');
  const narrow = layout.slice(layout.indexOf('narrowHeaderItems('));
  assert.match(narrow, /this\.host\s*\.researchBar\(\)\s*\.pressResearchAll\(/);
  const press = bar.slice(bar.indexOf('\n  pressResearchAll('), bar.indexOf('\n  researchAllButtons('));
  assert.match(press, /pickableTrees\(/);
  assert.match(press, /return this\.openCardChoice\(\s*trees,/);
  assert.match(press, /trees\.length < 2/);
  assert.match(press, /pickedFirst\(/);
  assert.match(press, /openTreePicker\(/);
  assert.match(press, /startResearchAll\(roots, again\)/);
  const control = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/research-all-control.ts'), 'utf8');
  assert.match(control, /async startResearchAll\(\s*roots\?: readonly string\[\],\s*again = false,\s*onlyNew = false,\s*picked\?: ReadonlySet<string>\s*\)/);
  assert.match(control, /splitResearchAll\(\s*picked \? asPicked\(nodesNow, picked\) : again \? asUnresearched\(nodesNow\) : nodesNow,\s*this\.cardContext\.basisRelations\(\),\s*id => this\.isQuestionRootId\(id\),\s*roots\s*\)/);
  assert.equal((view.match(/this\.treeProofMenu\.treePicker\?\.pop\.close\(\)/g) ?? []).length >= 2, true, 'closing the view and switching maps close it');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8'), /\.vam-tree-zone\.is-picked/);
});
