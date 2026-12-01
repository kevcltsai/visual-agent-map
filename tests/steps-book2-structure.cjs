// Picture-book engine v2, structure changes: checked and simulated on a plain tree, undone one by one, Archive moves that go with them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');

const sx = load('core/book/structure.ts');
const plain = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

const N = (id, parentId, title = id) => ({ id, parentId, title });
const INPUT = {
  rootId: 'R',
  nodes: [N('R', null, '書'), N('c1', 'R'), N('s1', 'c1'), N('c2', 'R'), N('c3', 'R'), N('c4', 'R')]
};
const op = (kind, id, rest) => ({ id, reason: '因為  需要\n這樣', kind, ...rest });
const sim = (ops, locked = []) => plain(sx.simulateStructure(INPUT, ops, new Set(locked)));
const codes = r => r.rejected.map(x => x.code);
const shape = nodes => nodes.map(n => `${n.parentId ?? '-'}>${n.id}:${n.title}`);

test('each op kind applies on a copy; the input tree is not touched', () => {
  const before = JSON.stringify(INPUT);
  const r = sim([
    op('rename', 'o1', { card: 'c2', title: '新  名*稱/' }),
    op('move', 'o2', { card: 'c4', parent: 'R', after: 'c1' }),
    op('add', 'o3', { title: '補章', summary: 's', parent: 'R', after: 'c3', ref: 'new1' }),
    op('remove', 'o4', { card: 'c3' })
  ]);
  assert.deepEqual(codes(r), []);
  assert.deepEqual(r.result.map(n => n.id), ['R', 'c1', 's1', 'c4', 'c2', 'new1']);
  assert.equal(r.result.find(n => n.id === 'c2').title, '新 名稱', 'file-name characters and double spaces are cleaned');
  assert.equal(r.applied[0].op.reason, '因為 需要 這樣');
  assert.deepEqual(r.applied[3].before, { parent: 'R', after: 'c2', title: 'c3' });
  assert.equal(JSON.stringify(INPUT), before);
});

test('merge folds a chapter into another; the merged card is gone and recorded for undo', () => {
  const r = sim([op('merge', 'o1', { card: 'c3', into: 'c2' })]);
  assert.deepEqual(codes(r), []);
  assert.deepEqual(r.result.map(n => n.id), ['R', 'c1', 's1', 'c2', 'c4']);
});

test('every rejection code: root, locked, unknown, children, sections, cycle, bad title, bad ref', () => {
  const rejects = (o, locked) => codes(sim([o], locked))[0];
  assert.equal(rejects(op('remove', 'a', { card: 'R' })), 'root');
  assert.equal(rejects(op('merge', 'a', { card: 'c2', into: 'R' })), 'root');
  assert.equal(rejects(op('remove', 'a', { card: 'c2' }), ['c2']), 'locked');
  assert.equal(rejects(op('merge', 'a', { card: 'c2', into: 'c3' }), ['c3']), 'locked');
  assert.equal(rejects(op('remove', 'a', { card: 'c1' }), ['s1']), 'locked', 'a locked section locks its chapter');
  assert.equal(rejects(op('remove', 'a', { card: 'nope' })), 'unknown_card');
  assert.equal(rejects(op('remove', 'a', { card: 'c1' })), 'has_children');
  assert.equal(rejects(op('move', 'a', { card: 'c1', parent: 'c2' })), 'chapter_has_sections');
  assert.equal(rejects(op('move', 'a', { card: 's1', parent: 's1' })), 'cycle');
  assert.equal(rejects(op('merge', 'a', { card: 'c2', into: 'c2' })), 'cycle');
  assert.equal(rejects(op('move', 'a', { card: 'c2', parent: 'R', after: 'c2' })), 'unknown_card');
  assert.equal(rejects(op('move', 'a', { card: 'c2', parent: 'R', after: 's1' })), 'unknown_card', 'after must be a sibling');
  assert.equal(rejects(op('rename', 'a', { card: 'c2', title: '///' })), 'bad_title');
  assert.equal(rejects(op('rename', 'a', { card: 'c2', title: 'x'.repeat(81) })), 'bad_title');
  assert.equal(rejects(op('add', 'a', { title: 'ok', summary: '', parent: 'R', ref: 'c2' })), 'bad_ref');
  assert.equal(rejects(op('add', 'a', { title: 'ok', summary: '', parent: 'R', ref: '' })), 'bad_ref');
  assert.equal(rejects(op('add', 'a', { title: 'ok', summary: '', parent: 'zz', ref: 'n' })), 'unknown_card');
});

test('an op that leans on a turned-down one is turned down too; the rest still apply', () => {
  const r = sim([
    op('add', 'o1', { title: '', summary: '', parent: 'R', ref: 'n1' }),
    op('add', 'o2', { title: '子', summary: '', parent: 'n1', ref: 'n2' }),
    op('rename', 'o3', { card: 'c2', title: '好' })
  ]);
  assert.deepEqual(codes(r), ['bad_title', 'depends_on_rejected']);
  assert.deepEqual(r.applied.map(a => a.id), ['o3']);
  const reused = sim([op('remove', 'o1', { card: 'c2' }), op('add', 'o2', { title: 'x', summary: '', parent: 'R', ref: 'c2' })]);
  assert.deepEqual(codes(reused), ['bad_ref'], 'a removed id is not reused as a new ref');
});

test('more than 6 ops or 3 adds: nothing applies and the cap is flagged', () => {
  const adds = [1, 2, 3, 4].map(i => op('add', `o${i}`, { title: `t${i}`, summary: '', parent: 'R', ref: `n${i}` }));
  const r = sim(adds);
  assert.equal(r.overCap, true);
  assert.deepEqual(r.applied, []);
  assert.equal(r.result.length, INPUT.nodes.length);
  const seven = [1, 2, 3, 4, 5, 6, 7].map(i => op('rename', `o${i}`, { card: 'c2', title: `t${i}` }));
  assert.equal(sim(seven).overCap, true);
  assert.equal(sim(seven.slice(0, 6)).overCap, undefined);
});

const OPS = [
  op('rename', 'o1', { card: 'c2', title: '二' }),
  op('move', 'o2', { card: 'c4', parent: 'R', after: 'c1' }),
  op('remove', 'o3', { card: 'c3' }),
  op('add', 'o4', { title: '補', summary: '', parent: 'R', after: 'c2', ref: 'n1' }),
  op('rename', 'o5', { card: 'n1', title: '補二' })
];
const done = () => sx.simulateStructure(INPUT, OPS, new Set());
const undo = (ids, undoneBefore = []) => {
  const r = done();
  const picked = sx.undoClosure(r.applied, ids, INPUT.rootId);
  return {
    picked: [...picked],
    nodes: plain(sx.structureAfterUndo({ rootId: 'R', nodes: r.result }, INPUT, r.applied, picked, new Set(undoneBefore)))
  };
};

test('structure undo round trip: undoing everything lands on the original tree', () => {
  const all = undo(OPS.map(o => o.id));
  assert.deepEqual(shape(all.nodes), shape(INPUT.nodes));
});

test('undoing one op also undoes the later ops that lean on it; one by one lands where all together does', () => {
  assert.deepEqual(undo(['o4']).picked, ['o4', 'o5'], 'renaming the added card goes with it');
  assert.deepEqual(undo(['o1']).picked, ['o1']);
  const one = undo(['o3']);
  assert.ok(one.nodes.some(n => n.id === 'c3'), 'the removed chapter is back');
  const r = done();
  const first = sx.structureAfterUndo({ rootId: 'R', nodes: r.result }, INPUT, r.applied, new Set(['o3']), new Set());
  const second = sx.structureAfterUndo({ rootId: 'R', nodes: first }, INPUT, r.applied, new Set(['o2']), new Set(['o3']));
  const together = sx.structureAfterUndo({ rootId: 'R', nodes: r.result }, INPUT, r.applied, new Set(['o2', 'o3']), new Set());
  assert.deepEqual(shape(plain(second)), shape(plain(together)));
});

test('inverseOps: last first, each undoes its kind; a merge restores the merged card', () => {
  const r = sx.simulateStructure(INPUT, [op('merge', 'm1', { card: 'c3', into: 'c2' }), ...OPS.slice(0, 2)], new Set());
  const inv = plain(sx.inverseOps(r.applied, new Set(r.applied.map(a => a.id))));
  assert.deepEqual(inv.map(i => i.kind), ['move', 'rename', 'restore']);
  assert.deepEqual(inv[2], { kind: 'restore', opId: 'm1', card: 'c3', title: 'c3', parent: 'R', after: 'c2' });
});

test('affectedCards: what is planned again after a change or an undo', () => {
  const r = done();
  const rootId = 'R';
  const afterIds = [...sx.affectedCards(rootId, INPUT.nodes, r.result, r.applied)].sort();
  assert.deepEqual(afterIds, ['c4', 'n1']);
  const back = sx.structureAfterUndo({ rootId, nodes: r.result }, INPUT, r.applied, new Set(['o3']), new Set());
  const undone = [...sx.affectedCards(rootId, r.result, back, r.applied, new Set(['o3']))];
  assert.deepEqual(undone, ['c3']);
  const merge = sx.simulateStructure(INPUT, [op('merge', 'm1', { card: 'c3', into: 'c2' })], new Set());
  const afterMerge = sx.structureAfterUndo({ rootId, nodes: merge.result }, INPUT, merge.applied, new Set(['m1']), new Set());
  assert.deepEqual([...sx.affectedCards(rootId, merge.result, afterMerge, merge.applied, new Set(['m1']))].sort(), ['c2', 'c3']);
  const lifted = [N('R', null), N('c1', 'R'), N('s1', 'R')];
  assert.deepEqual([...sx.affectedCards(rootId, INPUT.nodes, lifted, [])], ['s1'], 'a section that becomes a chapter');
});

test('titles: cleaned to one line of 1-80 characters', () => {
  assert.equal(sx.cleanStructureTitle('  第一章：[緒論]  '), '第一章：緒論');
  assert.equal(sx.cleanStructureTitle('a/b\\c'), 'abc');
  assert.equal(sx.cleanStructureTitle(''), undefined);
  assert.equal(sx.cleanStructureTitle(undefined), undefined);
  assert.equal(sx.cleanStructureTitle('x'.repeat(80)).length, 80);
});

test('Archive target: next to the note, never over a file that is there', () => {
  const taken = new Set(['A/Archive/章.md', 'A/Archive/章 (2).md']);
  assert.equal(sx.archiveTarget('A/章.md', p => taken.has(p)), 'A/Archive/章 (3).md');
  assert.equal(sx.archiveTarget('A/B/x.md', () => false), 'A/B/Archive/x.md');
  assert.equal(sx.archiveTarget('x', () => false), 'Archive/x');
  assert.equal(sx.archiveTarget('A/.hidden', () => false), 'A/Archive/.hidden');
});

test('undo puts parked notes back only where nothing is now; a gone Archive file or an occupied target is blocked', () => {
  const archived = { c2: 'A/Archive/二.md', c3: 'A/Archive/三.md', c4: 'A/Archive/四.md', c5: 'A/Archive/五.md', c6: 'A/Archive/六.md' };
  const originals = { c2: 'A/二.md', c3: 'A/三.md', c4: 'A/四.md', c5: 'A/三.md' };
  const files = new Set(['A/Archive/二.md', 'A/Archive/三.md', 'A/Archive/五.md', 'A/Archive/六.md', 'A/三.md']);
  const plan = plain(sx.planRestore(archived, ['c2', 'c3', 'c4', 'c5', 'c6', 'c1'], originals, p => files.has(p)));
  assert.deepEqual(plan.moves, [{ card: 'c2', from: 'A/Archive/二.md', to: 'A/二.md' }]);
  assert.deepEqual(plan.blocked, [
    { card: 'c3', code: 'target_occupied' },
    { card: 'c4', code: 'archive_missing' },
    { card: 'c5', code: 'target_occupied' },
    { card: 'c6', code: 'target_occupied' }
  ]);
  const twice = plain(sx.planRestore({ x: 'A/Archive/x.md', y: 'A/Archive/y.md' }, ['x', 'y'], { x: 'A/z.md', y: 'A/z.md' }, p => p.includes('Archive')));
  assert.deepEqual(twice.moves.map(m => m.card), ['x'], 'two cards cannot go back to one path');
  assert.deepEqual(twice.blocked, [{ card: 'y', code: 'target_occupied' }]);
});
