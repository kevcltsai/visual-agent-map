// The editor's structure changes: simulated on a plain tree, each op checked, over-cap refused whole, undo closure and inverse ops.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const E = S.load('core/book-pipeline/structure-edit.ts');

const plain = value => JSON.parse(JSON.stringify(value));
const N = (id, parentId, title = id) => ({ id, parentId, title });
// r: c1 (s1a, s1b), c2 (s2a), c3
const INPUT = { rootId: 'r', nodes: [N('r', null), N('c1', 'r'), N('s1a', 'c1'), N('s1b', 'c1'), N('c2', 'r'), N('s2a', 'c2'), N('c3', 'r')] };
const NONE = new Set();
let n = 0;
const op = o => ({ id: `S${++n}`, reason: 'because', ...o });
const run = (ops, locked = NONE) => E.simulateStructure(INPUT, ops, locked);
// Each op alone: a rejected op makes the ops that lean on its cards fail too, so independent refusals are checked one per run.
const eachCode = (ops, locked = NONE) => ops.map(o => codes(run([o], locked))[0]);
const shape = r => r.result.map(x => `${x.id}<${x.parentId ?? ''}`).join(' ');
const codes = r => plain(r.rejected.map(x => x.code));

test('edit: add puts a new card after a sibling, first when after is missing, and under another add', () => {
  const r = run([
    op({ kind: 'add', title: 'New A', summary: 's', parent: 'c1', after: 's1a', ref: 'new1' }),
    op({ kind: 'add', title: 'New B', summary: 's', parent: 'r', ref: 'new2' }),
    op({ kind: 'add', title: 'New C', summary: 's', parent: 'new2', ref: 'new3' }),
  ]);
  assert.equal(r.applied.length, 3);
  assert.equal(shape(r), 'r< new2<r new3<new2 c1<r s1a<c1 new1<c1 s1b<c1 c2<r s2a<c2 c3<r');
});

test('edit: remove a leaf, merge a leaf into another card, rename', () => {
  const r = run([op({ kind: 'remove', card: 's1a' }), op({ kind: 'merge', card: 's2a', into: 's1b' }), op({ kind: 'rename', card: 'c3', title: 'Third' })]);
  assert.equal(r.applied.length, 3);
  assert.equal(shape(r), 'r< c1<r s1b<c1 c2<r c3<r');
  assert.equal(r.result.find(x => x.id === 'c3').title, 'Third');
});

test('edit: move within a level changes the order', () => {
  assert.equal(shape(run([op({ kind: 'move', card: 'c3', parent: 'r' })])), 'r< c3<r c1<r s1a<c1 s1b<c1 c2<r s2a<c2');
  assert.equal(shape(run([op({ kind: 'move', card: 's1a', parent: 'c1', after: 's1b' })])), 'r< c1<r s1b<c1 s1a<c1 c2<r s2a<c2 c3<r');
});

test('edit: move a section to another chapter', () => {
  assert.equal(shape(run([op({ kind: 'move', card: 's1b', parent: 'c3' })])), 'r< c1<r s1a<c1 c2<r s2a<c2 c3<r s1b<c3');
});

test('edit: a section becomes a chapter (parent is the root)', () => {
  assert.equal(shape(run([op({ kind: 'move', card: 's2a', parent: 'r', after: 'c1' })])), 'r< c1<r s1a<c1 s1b<c1 s2a<r c2<r c3<r');
});

test('edit: a chapter without sections becomes a section', () => {
  assert.equal(shape(run([op({ kind: 'move', card: 'c3', parent: 'c1', after: 's1a' })])), 'r< c1<r s1a<c1 c3<c1 s1b<c1 c2<r s2a<c2');
});

test('edit: unknown cards, also in after and into', () => {
  const r = run([op({ kind: 'remove', card: 'zz' }), op({ kind: 'move', card: 'c3', parent: 'r', after: 'zz2' }), op({ kind: 'merge', card: 's1a', into: 'zz3' }), op({ kind: 'add', title: 'T', summary: '', parent: 'zz4', ref: 'n1' })]);
  assert.deepEqual(codes(r), ['unknown_card', 'unknown_card', 'unknown_card', 'unknown_card']);
  assert.equal(shape(r), shape({ result: INPUT.nodes }));
});

test('edit: after must be a child of the target parent', () => {
  assert.deepEqual(codes(run([op({ kind: 'move', card: 'c3', parent: 'c1', after: 's2a' })])), ['unknown_card']);
});

test('edit: the root cannot be removed, merged, moved or renamed, nor merged into', () => {
  const r = eachCode([op({ kind: 'remove', card: 'r' }), op({ kind: 'merge', card: 'r', into: 'c1' }), op({ kind: 'move', card: 'r', parent: 'c1' }), op({ kind: 'rename', card: 'r', title: 'x' }), op({ kind: 'merge', card: 's1a', into: 'r' })]);
  assert.deepEqual(r, ['root', 'root', 'root', 'root', 'root']);
});

test('edit: locked cards cannot be removed, merged (either side), moved or renamed', () => {
  const locked = new Set(['s1a', 's2a']);
  const r = eachCode([op({ kind: 'remove', card: 's1a' }), op({ kind: 'merge', card: 's1b', into: 's1a' }), op({ kind: 'merge', card: 's1a', into: 's1b' }), op({ kind: 'move', card: 's2a', parent: 'c3' }), op({ kind: 'rename', card: 's2a', title: 'x' })], locked);
  assert.deepEqual(r, ['locked', 'locked', 'locked', 'locked', 'locked']);
});

test('edit: a chapter holding a locked card cannot be removed, merged or demoted', () => {
  const locked = new Set(['s1a']);
  const r = eachCode([op({ kind: 'remove', card: 'c1' }), op({ kind: 'merge', card: 'c1', into: 'c2' }), op({ kind: 'move', card: 'c1', parent: 'c2' })], locked);
  assert.deepEqual(r, ['locked', 'locked', 'locked']);
  assert.equal(codes(run([op({ kind: 'move', card: 'c1', parent: 'r', after: 'c2' })], locked)).length, 0, 'reordering it is fine');
});

test('edit: removing or merging a card that has children takes the whole subtree in one op and stores it', () => {
  const r = run([op({ kind: 'remove', card: 'c2' }), op({ kind: 'merge', card: 'c1', into: 'c3' })]);
  assert.deepEqual(codes(r), []);
  assert.equal(shape(r), 'r< c3<r');
  assert.deepEqual(plain(r.applied[0].before.subtree), [N('s2a', 'c2')]);
  assert.deepEqual(plain(r.applied[1].before.subtree), [N('s1a', 'c1'), N('s1b', 'c1')]);
  assert.equal(r.applied[0].before.parent, 'r');
  assert.equal(codes(run([op({ kind: 'remove', card: 'c2' }), op({ kind: 'rename', card: 's2a', title: 'X' })]))[0], 'unknown_card', 'a card below a removed one is gone for later ops');
});

test('edit: removing a card puts it and its subtree back on undo, in place, titles as they were', () => {
  const r = run([op({ kind: 'rename', card: 's1b', title: 'Renamed' }), op({ kind: 'remove', card: 'c1' })]);
  assert.equal(shape(r), 'r< c2<r s2a<c2 c3<r');
  const ids = new Set(r.applied.map(a => a.id));
  const inv = plain(E.inverseOps(r.applied, ids));
  assert.deepEqual(inv[0].subtree.map(x => x.id), ['s1a', 's1b']);
  const back = E.applyInverseOps({ rootId: 'r', nodes: r.result }, E.inverseOps(r.applied, ids));
  assert.equal(back.map(x => `${x.id}<${x.parentId ?? ''}:${x.title}`).join(' '), 'r<:r c1<r:c1 s1a<c1:s1a s1b<c1:s1b' + ' c2<r:c2 s2a<c2:s2a c3<r:c3');
  const alone = E.structureAfterUndo({ rootId: 'r', nodes: r.result }, INPUT, r.applied, new Set([r.applied[1].id]), new Set());
  assert.equal(alone.map(x => `${x.id}:${x.title}`).join(' '), 'r:r c1:c1 s1a:s1a s1b:Renamed c2:c2 s2a:s2a c3:c3', 'the subtree comes back as it was when it left, here with the rename kept');
});

test('edit: removes and merges are uncapped; add, move and rename keep the cap of 6 and 3 adds', () => {
  const wide = { rootId: 'r', nodes: [N('r', null), ...Array.from({ length: 12 }, (_, i) => N(`c${i}`, 'r'))] };
  const removes = Array.from({ length: 10 }, (_, i) => op({ kind: i % 2 ? 'merge' : 'remove', card: `c${i}`, into: 'c11' }));
  const r = E.simulateStructure(wide, removes, NONE);
  assert.equal(r.overCap, undefined);
  assert.equal(r.applied.length, 10);
  const mixed = [...removes, ...Array.from({ length: 7 }, () => op({ kind: 'rename', card: 'c10', title: 'X' }))];
  assert.equal(E.simulateStructure(wide, mixed, NONE).overCap, true, '7 renames are over the cap however many removes come with them');
  assert.equal(E.simulateStructure(wide, mixed, NONE, { uncapped: true }).overCap, undefined, 'the undo replay skips the caps');
});

test('edit: a locked card anywhere below blocks a remove or merge; the last chapter cannot leave', () => {
  const deep = { rootId: 'r', nodes: [N('r', null), N('c1', 'r'), N('s1', 'c1'), N('t1', 's1'), N('c2', 'r')] };
  const sim = (ops, locked) => E.simulateStructure(deep, ops, locked);
  assert.deepEqual(plain(sim([op({ kind: 'remove', card: 's1' })], new Set(['t1'])).rejected.map(x => x.code)), ['locked']);
  assert.deepEqual(plain(sim([op({ kind: 'merge', card: 's1', into: 'c2' })], new Set(['t1'])).rejected.map(x => x.code)), ['locked']);
  assert.deepEqual(plain(sim([op({ kind: 'remove', card: 'c1' }), op({ kind: 'remove', card: 'c2' })], NONE).rejected.map(x => x.code)), ['last_chapter']);
  assert.deepEqual(plain(sim([op({ kind: 'merge', card: 'c1', into: 's1' })], NONE).rejected.map(x => x.code)), ['cycle'], 'a card cannot merge into its own subtree');
  assert.equal(sim([op({ kind: 'remove', card: 's1' })], NONE).applied.length, 1);
});

test('edit: removing the children first lets the parent be removed', () => {
  const r = run([op({ kind: 'remove', card: 's2a' }), op({ kind: 'remove', card: 'c2' })]);
  assert.equal(r.applied.length, 2);
  assert.equal(shape(r), 'r< c1<r s1a<c1 s1b<c1 c3<r');
});

test('edit: a chapter with sections cannot become a section', () => {
  assert.deepEqual(codes(run([op({ kind: 'move', card: 'c1', parent: 'c3' })])), ['chapter_has_sections']);
});

test('edit: a move under itself or its own descendant is a cycle; so is merging into itself', () => {
  assert.deepEqual(eachCode([op({ kind: 'move', card: 's1a', parent: 's1a' }), op({ kind: 'merge', card: 's1a', into: 's1a' })]), ['cycle', 'cycle']);
  const r = run([op({ kind: 'move', card: 's1b', parent: 's1a' }), op({ kind: 'move', card: 's1a', parent: 's1b' })]);
  assert.equal(r.applied.length, 1);
  assert.deepEqual(codes(r), ['cycle']);
});

test('edit: merging into a card that was already removed is refused', () => {
  const r = run([op({ kind: 'remove', card: 's1a' }), op({ kind: 'merge', card: 's1b', into: 's1a' })]);
  assert.deepEqual(codes(r), ['unknown_card']);
});

test('edit: titles are cleaned to one safe line; empty, over 80 or only unsafe characters is bad_title', () => {
  const r = run([
    op({ kind: 'rename', card: 'c3', title: '  A/B:\n"C"?#[x] ' }),
    op({ kind: 'rename', card: 'c2', title: '/\\:*?' }),
    op({ kind: 'rename', card: 'c1', title: 'x'.repeat(81) }),
    op({ kind: 'add', title: '   ', summary: '', parent: 'r', ref: 'n1' }),
  ]);
  assert.equal(r.result.find(x => x.id === 'c3').title, 'AB Cx');
  assert.deepEqual(codes(r), ['bad_title', 'bad_title', 'bad_title']);
  assert.equal(r.applied[0].op.title, 'AB Cx');
});

test('edit: reasons are one line and at most 120 characters; the input is not changed', () => {
  const o = op({ kind: 'rename', card: 'c3', title: 'T', reason: `a\nb ${'z'.repeat(200)}` });
  const before = plain(INPUT);
  const r = run([o]);
  assert.equal(r.applied[0].op.reason.length, 120);
  assert.ok(!r.applied[0].op.reason.includes('\n'));
  assert.deepEqual(plain(INPUT), before);
  assert.ok(o.reason.includes('\n'), 'the op passed in is untouched');
});

test('edit: an add with a used ref is refused', () => {
  assert.deepEqual(codes(run([op({ kind: 'add', title: 'T', summary: '', parent: 'r', ref: 'c1' })])), ['bad_ref']);
});

test('edit: ops leaning on a rejected add or on a card a rejected op named are dropped too', () => {
  const r = run([
    op({ kind: 'add', title: '', summary: '', parent: 'r', ref: 'new1' }),
    op({ kind: 'add', title: 'Child', summary: '', parent: 'new1', ref: 'new2' }),
    op({ kind: 'remove', card: 'c2' }),
    op({ kind: 'rename', card: 'c2', title: 'Z' }),
    op({ kind: 'move', card: 'c3', parent: 'r', after: 'c2' }),
  ], new Set(['s2a']));
  assert.deepEqual(codes(r), ['bad_title', 'depends_on_rejected', 'locked', 'depends_on_rejected', 'depends_on_rejected']);
  assert.equal(r.applied.length, 0);
});

test('edit: more than 6 moves and renames apply nothing, truncate nothing; added chapters are not held to a few (owner 2026-12-23)', () => {
  const seven = Array.from({ length: 7 }, () => op({ kind: 'rename', card: 'c3', title: 'X' }));
  const r7 = run(seven);
  assert.equal(r7.overCap, true);
  assert.deepEqual(plain(r7.applied), []);
  assert.deepEqual(plain(r7.result), plain(INPUT.nodes));
  const adds = count => Array.from({ length: count }, (_, i) => op({ kind: 'add', title: `T${i}`, summary: '', parent: 'r', ref: `n${i}` }));
  assert.equal(run([...adds(12), ...seven.slice(0, 6)]).applied.length, 18);
  assert.equal(run(adds(41)).overCap, true, 'a runaway reply is still refused');
  assert.equal(run(seven.slice(0, 6)).overCap, undefined, 'exactly 6 is within the cap');
});

const CHAIN = () => [
  op({ kind: 'add', title: 'Fresh', summary: '', parent: 'c1', after: 's1a', ref: 'new1' }),
  op({ kind: 'move', card: 's2a', parent: 'new1' }),
  op({ kind: 'rename', card: 's2a', title: 'Renamed' }),
  op({ kind: 'rename', card: 'c3', title: 'Other' }),
];

test('closure: picking an add brings the ops placed under it and later edits of those cards, not unrelated ones', () => {
  const r = run(CHAIN());
  assert.equal(r.applied.length, 4);
  const [a, m, rn, other] = r.applied.map(x => x.id);
  assert.deepEqual([...E.undoClosure(r.applied, [a])].sort(), [a, m, rn].sort());
  assert.deepEqual([...E.undoClosure(r.applied, [m])].sort(), [m, rn].sort());
  assert.deepEqual([...E.undoClosure(r.applied, [other])], [other]);
  assert.deepEqual([...E.undoClosure(r.applied, [rn])], [rn], 'the last edit leans on nothing after it');
});

test('closure: a later op that only sits after a moved card stays', () => {
  const r = run([op({ kind: 'move', card: 'c3', parent: 'r' }), op({ kind: 'move', card: 'c2', parent: 'r', after: 'c3' })]);
  assert.deepEqual([...E.undoClosure(r.applied, [r.applied[0].id])], [r.applied[0].id]);
});

const roundTrip = ops => {
  const r = run(ops);
  assert.equal(r.rejected.length, 0, JSON.stringify(r.rejected));
  const ids = new Set(r.applied.map(x => x.id));
  const inv = E.inverseOps(r.applied, ids);
  const back = E.applyInverseOps({ rootId: 'r', nodes: r.result }, inv);
  assert.deepEqual(plain(back), plain(INPUT.nodes));
  return inv;
};

test('inverse: add becomes a remove of the new card', () => {
  assert.deepEqual(plain(roundTrip([op({ kind: 'add', title: 'T', summary: '', parent: 'r', after: 'c1', ref: 'n1' })]).map(x => [x.kind, x.card])), [['remove', 'n1']]);
});

test('inverse: remove and merge restore the card to its parent and place', () => {
  const inv = roundTrip([op({ kind: 'remove', card: 's1b' }), op({ kind: 'merge', card: 's1a', into: 's2a' })]);
  assert.deepEqual(plain(inv.map(x => x.kind)), ['restore', 'restore']);
  assert.equal(inv[1].card, 's1b');
  assert.equal(inv[1].parent, 'c1');
});

test('inverse: each kind of move goes back', () => {
  roundTrip([op({ kind: 'move', card: 'c3', parent: 'r' })]);
  roundTrip([op({ kind: 'move', card: 's1b', parent: 'c3' })]);
  roundTrip([op({ kind: 'move', card: 's2a', parent: 'r', after: 'c1' })]);
  roundTrip([op({ kind: 'move', card: 'c3', parent: 'c1', after: 's1a' })]);
});

test('inverse: rename goes back to the original title, twice over too', () => {
  roundTrip([op({ kind: 'rename', card: 'c3', title: 'A' }), op({ kind: 'rename', card: 'c3', title: 'B' })]);
});

test('inverse: a chain of dependent ops undoes in reverse order to the original', () => {
  const inv = roundTrip(CHAIN());
  assert.deepEqual(plain(inv.map(x => x.kind)), ['rename', 'rename', 'move', 'remove']);
});

test('inverse: undoing one op through its closure leaves the independent ones', () => {
  const r = run(CHAIN());
  const ids = E.undoClosure(r.applied, [r.applied[0].id]);
  const back = E.applyInverseOps({ rootId: 'r', nodes: r.result }, E.inverseOps(r.applied, ids));
  assert.equal(back.find(x => x.id === 'c3').title, 'Other');
  assert.equal(back.find(x => x.id === 's2a').title, 's2a');
  assert.ok(!back.some(x => x.id === 'new1'));
});

test('inverse: simulating on a locked-free mix of all five kinds and undoing everything restores the original', () => {
  roundTrip([
    op({ kind: 'remove', card: 's1a' }),
    op({ kind: 'merge', card: 's2a', into: 's1b' }),
    op({ kind: 'move', card: 'c3', parent: 'r' }),
    op({ kind: 'rename', card: 'c1', title: 'One' }),
    op({ kind: 'add', title: 'N', summary: '', parent: 'c2', ref: 'n1' }),
  ]);
});

test('undo closure: moving the only section out of a chapter, then removing the empty chapter: undoing the move takes the removal too', () => {
  const r = run([op({ kind: 'move', card: 's2a', parent: 'c3' }), op({ kind: 'remove', card: 'c2' })]);
  assert.equal(r.applied.length, 2);
  const ids = E.undoClosure(r.applied, [r.applied[0].id]);
  assert.deepEqual(plain([...ids].sort()), plain(r.applied.map(a => a.id).sort()));
  const back = E.applyInverseOps({ rootId: 'r', nodes: r.result }, E.inverseOps(r.applied, ids));
  assert.equal(shape({ result: back }), shape({ result: INPUT.nodes }));
});

test('undo closure: removing a section, then merging its empty chapter away: undoing the removal takes the merge too', () => {
  const r = run([op({ kind: 'remove', card: 's2a' }), op({ kind: 'merge', card: 'c2', into: 'c3' })]);
  assert.equal(r.applied.length, 2);
  const ids = E.undoClosure(r.applied, [r.applied[0].id]);
  assert.deepEqual(plain([...ids].sort()), plain(r.applied.map(a => a.id).sort()));
  const back = E.applyInverseOps({ rootId: 'r', nodes: r.result }, E.inverseOps(r.applied, ids));
  assert.equal(shape({ result: back }), shape({ result: INPUT.nodes }));
});

test('undo closure: undoing a rename takes nothing else, even when later ops add or move cards around it', () => {
  const ops = [
    op({ kind: 'rename', card: 'c3', title: 'Third' }),
    op({ kind: 'add', title: 'New', summary: 's', parent: 'r', ref: 'new1' }),
    op({ kind: 'move', card: 'c2', parent: 'r' }),
  ];
  const r = run(ops);
  assert.equal(r.applied.length, 3);
  assert.deepEqual([...E.undoClosure(r.applied, [ops[0].id], 'r')], [ops[0].id]);
  const sec = [op({ kind: 'rename', card: 's1a', title: 'A' }), op({ kind: 'add', title: 'Under', summary: 's', parent: 'c1', ref: 'new2' })];
  const r2 = run(sec);
  assert.deepEqual([...E.undoClosure(r2.applied, [sec[0].id], 'r')], [sec[0].id]);
});

test('undo closure: undoing a removal does not pull in the rename of the card that sat before it (a rename keeps its place), but a rename of the removed card\'s own undone add does', () => {
  const ops = [op({ kind: 'remove', card: 'c3' }), op({ kind: 'rename', card: 'c2', title: 'Second' })];
  const r = run(ops);
  assert.equal(r.applied.length, 2);
  assert.deepEqual([...E.undoClosure(r.applied, [ops[0].id], 'r')], [ops[0].id], 'c2 was before c3, but renaming it leans on nothing');
  const add = [op({ kind: 'add', title: 'New', summary: 's', parent: 'r', ref: 'n9' }), op({ kind: 'rename', card: 'n9', title: 'Newer' })];
  const r2 = run(add);
  assert.deepEqual([...E.undoClosure(r2.applied, [add[0].id], 'r')].sort(), [add[0].id, add[1].id].sort());
});

test('undo closure: a chapter that sat under the root does not pull in later root-level adds or moves', () => {
  const ops = [op({ kind: 'move', card: 'c3', parent: 'c2' }), op({ kind: 'add', title: 'New', summary: 's', parent: 'r', ref: 'new1' })];
  const r = run(ops);
  assert.equal(r.applied.length, 2);
  assert.deepEqual([...E.undoClosure(r.applied, [ops[0].id], 'r')], [ops[0].id]);
  assert.deepEqual([...E.undoClosure(r.applied, [ops[0].id])], [ops[0].id], 'sharing a parent ties nothing, with or without the root id');
});

test('undo closure: two at once take what each takes alone, and a rename between them that leans on neither stays', () => {
  const ops = [
    op({ kind: 'add', title: 'New', summary: '', parent: 'r', after: 'c1', ref: 'n1' }),
    op({ kind: 'rename', card: 'c2', title: 'Better' }),
    op({ kind: 'rename', card: 'n1', title: 'Newer' }),
    op({ kind: 'move', card: 'c2', parent: 'r', after: 'c3' }),
    op({ kind: 'rename', card: 'c2', title: 'Best' }),
  ];
  const r = run(ops), [add, between, ofNew, move, later] = r.applied.map(a => a.id);
  assert.equal(r.applied.length, 5);
  assert.deepEqual([...E.undoClosure(r.applied, [add, move], 'r')], [add, ofNew, move, later]);
  assert.ok(!E.undoClosure(r.applied, [add, move], 'r').has(between));
});

test('undo: a chapter moved behind an added one keeps its move when the added one goes', () => {
  const r = run([
    op({ kind: 'add', title: 'New', summary: '', parent: 'r', after: 'c3', ref: 'n1' }),
    op({ kind: 'add', title: 'New2', summary: '', parent: 'r', after: 'n1', ref: 'n2' }),
    op({ kind: 'move', card: 'c1', parent: 'r', after: 'n2' }),
  ]);
  const [a, b, m] = r.applied.map(x => x.id);
  const chapters = nodes => nodes.filter(n => n.parentId === 'r').map(n => n.id).join(' ');
  const after = (picked, undone = []) => E.structureAfterUndo({ rootId: 'r', nodes: r.result }, INPUT, r.applied, new Set(picked), new Set(undone));
  assert.equal(chapters(after([b])), 'c2 c3 n1 c1');
  assert.equal(chapters(after([a, b])), 'c2 c3 c1');
  assert.equal(chapters(after([a, b, m])), 'c1 c2 c3');
});

test('undo closure: random edits, undoing any one op through its closure never loses a card that existed before', () => {
  let seed = 7;
  const rnd = k => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % k);
  const ids = INPUT.nodes.map(x => x.id).filter(x => x !== 'r');
  for (let round = 0; round < 3000; round++) {
    const ops = [];
    let refs = 0;
    const pool = () => [...ids, ...Array.from({ length: refs }, (_, i) => `n${i}`)];
    for (let k = 0, count = 1 + rnd(6); k < count; k++) {
      const p = pool();
      const pick = () => p[rnd(p.length)];
      const kind = ['add', 'remove', 'merge', 'move', 'rename'][rnd(5)];
      const parent = rnd(3) === 0 ? 'r' : pick();
      if (kind === 'add' && refs < 3) ops.push({ id: `x${k}`, reason: 'r', kind, title: `T${k}`, summary: 's', parent, ref: `n${refs++}` });
      else if (kind === 'remove') ops.push({ id: `x${k}`, reason: 'r', kind, card: pick() });
      else if (kind === 'merge') ops.push({ id: `x${k}`, reason: 'r', kind, card: pick(), into: pick() });
      else if (kind === 'move') ops.push({ id: `x${k}`, reason: 'r', kind, card: pick(), parent });
      else ops.push({ id: `x${k}`, reason: 'r', kind: 'rename', card: pick(), title: `R${k}` });
    }
    const r = E.simulateStructure(INPUT, ops, NONE);
    if (r.overCap || !r.applied.length) continue;
    const after = { rootId: 'r', nodes: r.result };
    for (const a of r.applied) {
      const picked = E.undoClosure(r.applied, [a.id], 'r');
      const other = r.applied[(r.applied.indexOf(a) + 1) % r.applied.length].id;
      assert.deepEqual([...E.undoClosure(r.applied, [a.id, other], 'r')].sort(), [...new Set([...picked, ...E.undoClosure(r.applied, [other], 'r')])].sort(), `round ${round}: two at once`);
      const back = E.applyInverseOps(after, E.inverseOps(r.applied, picked));
      const present = new Set(back.map(x => x.id));
      for (const x of r.result) {
        if (x.id.startsWith('n')) continue;
        assert.ok(present.has(x.id), `round ${round}: undoing ${a.id} lost ${x.id}`);
      }
      // an added card goes only when it was chosen, or when the card it was added under goes with it
      const addOf = ref => r.applied.find(y => y.op.kind === 'add' && y.op.ref === ref);
      for (const y of r.applied) {
        if (y.op.kind !== 'add' || y.id === a.id || !picked.has(y.id)) continue;
        assert.ok(addOf(y.op.parent) && picked.has(addOf(y.op.parent).id), `round ${round}: undoing ${a.id} took the added ${y.op.ref}`);
      }
    }
  }
});

test('undo order: undoing ops one closure at a time, in any order, ends exactly on the original structure, sibling order included', () => {
  let seed = 1;
  const rnd = k => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % k);
  const ids = INPUT.nodes.map(x => x.id).filter(x => x !== 'r');
  const flat = nodes => nodes.map(x => `${x.id}<${x.parentId ?? ''}:${x.title}`).join(' ');
  let checked = 0;
  for (let round = 0; round < 40000; round++) {
    if (round % 2000 === 0) seed = 1 + round / 2000;
    const ops = [];
    let refs = 0;
    for (let k = 0, count = 1 + rnd(6); k < count; k++) {
      const p = [...ids, ...Array.from({ length: refs }, (_, i) => `n${i}`)];
      const pick = () => p[rnd(p.length)];
      const kind = ['add', 'remove', 'merge', 'move', 'rename'][rnd(5)];
      const parent = rnd(3) === 0 ? 'r' : pick();
      if (kind === 'add' && refs < 3) ops.push({ id: `x${k}`, reason: 'r', kind, title: `T${k}`, summary: 's', parent, ref: `n${refs++}` });
      else if (kind === 'remove') ops.push({ id: `x${k}`, reason: 'r', kind, card: pick() });
      else if (kind === 'merge') ops.push({ id: `x${k}`, reason: 'r', kind, card: pick(), into: pick() });
      else if (kind === 'move') ops.push({ id: `x${k}`, reason: 'r', kind, card: pick(), parent, ...(rnd(2) ? { after: pick() } : {}) });
      else ops.push({ id: `x${k}`, reason: 'r', kind: 'rename', card: pick(), title: `R${k}` });
    }
    const r = E.simulateStructure(INPUT, ops, NONE);
    if (r.overCap || r.applied.length < 2) continue;
    let nodes = r.result;
    const undone = new Set();
    const order = [];
    for (const left = r.applied.map(a => a.id); left.length; ) order.push(left.splice(rnd(left.length), 1)[0]);
    for (const id of order) {
      if (undone.has(id)) continue;
      const picked = new Set([...E.undoClosure(r.applied, [id], 'r')].filter(x => !undone.has(x)));
      nodes = E.structureAfterUndo({ rootId: 'r', nodes }, INPUT, r.applied, picked, undone);
      picked.forEach(id => undone.add(id));
    }
    assert.equal(flat(nodes), flat(INPUT.nodes), `round ${round}`);
    checked++;
  }
  assert.ok(checked > 20000, `enough rounds exercised: ${checked}`);
});

// ---- chat items -> ops, and the cards a chat edit plans again ----
const items = list => E.chatStructureOps(list, INPUT, 'T');

test('chatStructureOps: beforeId becomes the previous sibling (none = first), no beforeId = last, ids are unique', () => {
  const ops = plain(items([
    { kind: 'add', parentId: 'r', title: 'New', summary: 's', beforeId: 'c2', reason: 'why' },
    { kind: 'add', parentId: 'r', title: 'Tail', summary: 's' },
    { kind: 'move', nodeId: 'c3', newParentId: 'r', beforeId: 'c1' },
  ]));
  assert.equal(ops[0].after, 'c1');
  assert.equal(ops[0].reason, 'why');
  assert.equal(ops[1].after, 'c3', 'appended after the last child');
  assert.equal(ops[2].after, undefined, 'in front of the first child');
  assert.equal(new Set([...ops.map(o => o.id), ...ops.filter(o => o.ref).map(o => o.ref)]).size, 5);
  const r = run(items([
    { kind: 'add', parentId: 'r', title: 'New', summary: 's', beforeId: 'c2' },
    { kind: 'move', nodeId: 'c3', newParentId: 'r', beforeId: 'c1' },
  ]));
  assert.equal(r.rejected.length, 0);
  assert.equal(shape(r), 'r< c3<r c1<r s1a<c1 s1b<c1 chat-T-new0<r c2<r s2a<c2');
});

test('chatStructureOps: an id that clashes with the tree gets a suffix; a delete, with or without branch, is one remove that takes the subtree', () => {
  const input = { rootId: 'r', nodes: [...INPUT.nodes, N('chat-T-0', 'r')] };
  const [a] = E.chatStructureOps([{ kind: 'rename', nodeId: 'c1', title: 'X' }], input, 'T');
  assert.equal(a.id, 'chat-T-0-2');
  const ops = items([{ kind: 'remove', nodeId: 'c1', branch: true }]);
  assert.deepEqual(plain(ops.map(o => o.card)), ['c1']);
  const r = run(ops);
  assert.equal(r.rejected.length, 0);
  assert.equal(shape(r), 'r< c2<r s2a<c2 c3<r');
  const plainDelete = run(items([{ kind: 'remove', nodeId: 'c1' }]));
  assert.deepEqual(codes(plainDelete), [], 'a delete without branch used to be refused as has_children');
  assert.equal(shape(plainDelete), 'r< c2<r s2a<c2 c3<r');
});

test('reviewAffected: add, move and a chapter/section change are planned again; remove and rename are not', () => {
  const after = (list, locked = NONE) => {
    const r = run(items(list), locked);
    return [...E.reviewAffected('r', INPUT.nodes, r.result, r.applied)].sort();
  };
  assert.deepEqual(after([{ kind: 'add', parentId: 'c3', title: 'S', summary: 's' }]), ['chat-T-new0']);
  assert.deepEqual(after([{ kind: 'move', nodeId: 'c3', newParentId: 'r', beforeId: 'c1' }]), ['c3']);
  assert.deepEqual(after([{ kind: 'move', nodeId: 'c3', newParentId: 'c1' }]), ['c3'], 'chapter to section');
  assert.deepEqual(after([{ kind: 'remove', nodeId: 'c3' }, { kind: 'rename', nodeId: 'c2', title: 'Z' }]), []);
  assert.deepEqual(after([{ kind: 'move', nodeId: 'c3', newParentId: 'r' }, { kind: 'remove', nodeId: 'c3' }]), [], 'a card removed later is not planned');
});

test('reviewAffected and undoAffected: a left-out card is never planned; its merge target and its former page are, a restored card is planned as new', () => {
  const r = run([op({ kind: 'remove', card: 's1a' }), op({ kind: 'merge', card: 's2a', into: 's1b' })]);
  assert.deepEqual([...E.reviewAffected('r', INPUT.nodes, r.result, r.applied)].sort(), ['c1', 'c2', 's1b']);
  assert.ok(![...E.reviewAffected('r', INPUT.nodes, r.result, r.applied)].includes('s1a'));
  const ids = new Set(r.applied.map(a => a.id));
  const back = E.structureAfterUndo({ rootId: 'r', nodes: r.result }, INPUT, r.applied, ids, new Set());
  assert.deepEqual([...E.undoAffected('r', r.result, back, r.applied, ids)].sort(), ['c1', 'c2', 's1a', 's1b', 's2a']);
});
