// KF-T5: the pure analysis draft model, validator, edits, approval and id compiler (KF02, KF13, KF14, KF23).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const d = load('core/analysis-draft.ts');
// The bounds are read from the quick outline's source so the two cannot drift (outline-import.ts needs the Obsidian runtime to load).
const quickLimit = name => Number(new RegExp(`export const ${name} = (\\d+)`).exec(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map/outline-import.ts'), 'utf8'))[1]);

const node = (draftId, parentDraftId, extra = {}) => ({ draftId, parentDraftId, title: `T ${draftId}`, ...extra });
const make = (nodes, extra = {}) => d.createDraft({ proposedMapTitle: 'Map', analysisGoal: 'goal', nodes, ...extra });
const tree = () => make([node('r', null), node('a', 'r'), node('b', 'r'), node('a1', 'a')]);
const codes = draft => d.validateDraft(draft).issues.map(issue => issue.code);
const plain = value => JSON.parse(JSON.stringify(value));
// The module runs in its own vm realm, so compare through JSON.
const same = (actual, expected) => assert.deepEqual(plain(actual), plain(expected));

test('limits reuse the quick outline bounds (30 nodes in all, 6 levels)', () => {
  assert.equal(d.DRAFT_MAX_LEVELS, quickLimit('QUICK_OUTLINE_MAX_LEVELS'));
  assert.equal(d.DRAFT_MAX_NODES, quickLimit('QUICK_OUTLINE_MAX_TOPICS'));
  assert.equal(d.DRAFT_MAX_PROMPT, undefined, 'no prompt is saved, so there is no prompt cap');
});

test('KF13: a connected one-root tree validates; a one-node draft only warns', () => {
  same((d.validateDraft(tree())), { ok: true, issues: [], warnings: [] });
  const one = d.validateDraft(make([node('r', null)]));
  assert.equal(one.ok, true);
  same(one.warnings, ['root_has_no_children']);
});

test('KF13: blank draft, no root, two roots', () => {
  same(codes(make([])), ['no_root']);
  assert.ok(codes(make([node('a', 'b'), node('b', 'a')])).includes('no_root'));
  assert.ok(codes(make([node('r', null), node('s', null)])).includes('multiple_roots'));
});

test('KF13: duplicate id, dangling parent, cycle, self parent, unreachable chain', () => {
  assert.ok(codes(make([node('r', null), node('a', 'r'), node('a', 'r')])).includes('duplicate_id'));
  assert.ok(codes(make([node('r', null), node('a', 'ghost')])).includes('dangling_parent'));
  assert.ok(codes(make([node('r', null), node('a', 'b'), node('b', 'a')])).includes('cycle'));
  assert.ok(codes(make([node('r', null), node('a', 'a')])).includes('cycle'));
  const chain = codes(make([node('r', null), node('a', 'ghost'), node('b', 'a')]));
  assert.ok(chain.includes('dangling_parent') && chain.includes('unreachable'), chain.join());
  assert.ok(codes(make([node('', null)])).includes('empty_draft_id'));
});

test('KF13: every node needs a title; the retired prompt field is an unknown field now (the parser strips it, no prompt on a topic card)', () => {
  same(codes(make([node('r', null, { title: '  ' })])), ['empty_title']);
  same(codes(make([node('r', null, { savedPrompt: 'x' })])), ['unknown_field']);
  assert.equal(d.validateDraft(make([node('r', null), node('a', 'r', { title: '' })])).ok, false);
});

test('KF13: 30 nodes pass, 31 do not; 6 levels pass, 7 do not', () => {
  const wide = n => make([node('r', null), ...Array.from({ length: n - 1 }, (_, i) => node(`c${i}`, 'r'))]);
  assert.equal(d.validateDraft(wide(30)).ok, true);
  same(codes(wide(31)), ['too_many_nodes']);
  const deep = levels => make([node('n0', null), ...Array.from({ length: levels }, (_, i) => node(`n${i + 1}`, `n${i}`))]);
  assert.equal(d.validateDraft(deep(6)).ok, true);
  same(codes(deep(7)), ['too_deep']);
});

test('KF14: titles with wikilinks, embeds, relative links or reference keys are rejected; external links and plain text pass', () => {
  for (const bad of ['see [[Other note]]', '![[img.png]]', 'read [x](Notes/a.md)', 'living-node-refs: [a]', 'agent-map-id: m1']) {
    assert.ok(codes(make([node('r', null, { title: bad })])).includes('reference_syntax'), bad);
  }
  assert.ok(codes(make([node('r', null, { title: 'About [[X]]' })])).includes('reference_syntax'));
  same(codes(make([node('r', null, { title: 'cite [IMF](https://imf.org/x) and a[0] ] only' })])), []);
});

test('KF14: model-supplied reference fields on a node are rejected', () => {
  for (const key of ['refs', 'path', 'links', 'livingRefs', 'id']) {
    const issues = d.validateDraft(make([node('r', null, { [key]: ['x'] })])).issues;
    same((issues), [{ code: 'unknown_field', draftId: 'r', detail: key }], key);
  }
});

test('KF23: the same title on several nodes is fine; identity is the draftId, and compiled ids are distinct', () => {
  const dup = make([node('r', null, { title: 'Same' }), node('a', 'r', { title: 'Same' }), node('b', 'r', { title: 'Same' })]);
  assert.equal(d.validateDraft(dup).ok, true);
  let n = 0;
  const compiled = d.compileDraft(dup, () => `new-${++n}`);
  assert.equal(new Set(compiled.map(c => c.id)).size, 3);
  same(compiled.map(c => c.draftId), ['r', 'a', 'b']);
});

test('compileDraft: parent links come from parentDraftId only, ids are new, invalid drafts and repeated ids throw', () => {
  const compiled = d.compileDraft(tree(), draftId => `N-${draftId}`);
  same((compiled.map(c => [c.id, c.parentId])), [['N-r', null], ['N-a', 'N-r'], ['N-a1', 'N-a'], ['N-b', 'N-r']]);
  assert.ok(compiled.every(c => !('refs' in c) && c.id !== c.draftId));
  assert.throws(() => d.compileDraft(tree(), () => 'same'), /repeated/);
  assert.throws(() => d.compileDraft(make([node('r', null), node('a', 'ghost')]), id => id), /invalid draft/);
});

test('KF02: required framework dimensions must be covered in order', () => {
  const nodes = [node('r', null), node('x', 'r', { title: 'Market ' }), node('y', 'r', { title: 'regulation' })];
  const ok = make(nodes, { requiredFrameworkCoverage: ['market', 'Regulation'] });
  assert.equal(d.validateDraft(ok).ok, true);
  same((d.validateDraft(make(nodes, { requiredFrameworkCoverage: ['market', 'Supply'] })).issues), [{ code: 'framework_missing', detail: 'Supply' }]);
  same((d.validateDraft(make(nodes, { requiredFrameworkCoverage: ['Regulation', 'Market'] })).issues), [{ code: 'framework_order', detail: 'Market' }]);
});

test('edits: each yields a new frozen revision and revalidates; the previous revision is unchanged', () => {
  const base = tree();
  const before = JSON.stringify(base);
  const steps = [
    d.addChild(base, 'b', { draftId: 'b1', title: 'New' }),
    d.deleteSubtree(base, 'a'),
    d.moveDown(base, 'a'),
    d.moveUp(base, 'b'),
    d.editTitle(base, 'a', 'Renamed'),
    d.editMapTitle(base, 'Other')
  ];
  for (const step of steps) {
    assert.equal(step.draft.revision, base.revision + 1);
    assert.equal(step.validation.ok, true);
    assert.ok(Object.isFrozen(step.draft) && Object.isFrozen(step.draft.nodes[0]));
  }
  assert.equal(JSON.stringify(base), before);
  same(steps[1].draft.nodes.map(n => n.draftId), ['r', 'b'], 'the subtree under a goes too');
  same(d.draftPreorder(steps[2].draft.nodes).map(n => n.draftId), ['r', 'b', 'a', 'a1']);
  same(d.draftPreorder(steps[3].draft.nodes).map(n => n.draftId), ['r', 'b', 'a', 'a1']);
  assert.equal(steps[4].draft.nodes.find(n => n.draftId === 'a').title, 'Renamed');
});

test('edits: revalidation catches what the edit broke; boundary moves are a no-content revision; bad targets throw', () => {
  const base = tree();
  same(codes(d.editTitle(base, 'a', '  ').draft), ['empty_title']);
  assert.equal(d.editTitle(base, 'a', 'see [[x]]').validation.ok, false);
  same((d.moveUp(base, 'a').draft.nodes), plain(base.nodes), 'first sibling cannot move up');
  assert.throws(() => d.editTitle(base, 'nope', 'x'), e => e.name === 'DraftEditError' && e.reason === 'unknown_node');
  assert.throws(() => d.deleteSubtree(base, 'r'), e => e.reason === 'cannot_delete_root');
});

test('KF02: approval binds one revision; any edit clears it and a stale revision cannot be approved', () => {
  const base = tree();
  const stale = d.editTitle(base, 'a', 'Changed').draft;
  const approved = d.approve(base, base.revision);
  assert.equal(approved.ok, true);
  assert.equal(d.approvalCurrent(base, approved.approval), true);
  assert.equal(d.approvalCurrent(stale, approved.approval), false, 'edit clears approval');
  same((d.approve(stale, base.revision)), { ok: false, reason: 'stale_revision', issues: [] });
  assert.equal(d.approvalCurrent(base, null), false);
  const forged = { ...approved.approval, revision: stale.revision };
  assert.equal(d.approvalCurrent(stale, forged), false, 'a re-labelled token does not match another revision content');
  const broken = d.editTitle(base, 'a', '').draft;
  const refused = d.approve(broken, broken.revision);
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'invalid');
});

test('createDraft: copies its input (a later change to the source cannot alter the revision)', () => {
  const nodes = [node('r', null)];
  const draft = make(nodes);
  nodes[0].title = 'mutated';
  assert.equal(draft.nodes[0].title, 'T r');
  assert.equal(draft.revision, 1);
});

test('compileDraft: titles and the tree only; no prompt on a compiled node', () => {
  const draft = make([node('r', null), node('a', 'r')]);
  let n = 0;
  const compiled = plain(d.compileDraft(draft, () => `id${++n}`));
  same(compiled, [{ id: 'id1', parentId: null, title: 'T r', draftId: 'r' }, { id: 'id2', parentId: 'id1', title: 'T a', draftId: 'a' }]);
});

test('outline edits: addSibling lands right after the node; indent/outdent move whole subtrees; the root never moves', () => {
  const draft = make([node('r', null), node('a', 'r'), node('b', 'r'), node('b1', 'b'), node('c', 'r')]);
  const order = e => d.draftPreorder(e.draft.nodes).map(n => n.draftId).join();
  const sib = d.addSibling(draft, 'a', { draftId: 'n', title: 'N' });
  assert.equal(order(sib), 'r,a,n,b,b1,c');
  assert.throws(() => d.addSibling(draft, 'r', { draftId: 'n', title: 'N' }));
  assert.equal(d.indent(draft, 'a'), null, 'no sibling above');
  assert.equal(d.indent(draft, 'r'), null);
  const ind = d.indent(draft, 'c');
  assert.equal(order(ind), 'r,a,b,b1,c');
  assert.equal(ind.draft.nodes.find(n => n.draftId === 'c').parentDraftId, 'b', 'last child of the sibling above');
  assert.equal(ind.validation.ok, true);
  const out = d.outdent(ind.draft, 'c');
  assert.equal(order(out), 'r,a,b,b1,c');
  assert.equal(out.draft.nodes.find(n => n.draftId === 'c').parentDraftId, 'r');
  assert.equal(d.outdent(draft, 'a'), null, 'a top-level topic cannot leave the root');
  const withKids = d.indent(make([node('r', null), node('a', 'r'), node('b', 'r'), node('b1', 'b')]), 'b');
  assert.equal(order(withKids), 'r,a,b,b1', 'the subtree follows');
  assert.equal(withKids.draft.nodes.find(n => n.draftId === 'b1').parentDraftId, 'b');
  assert.equal(draft.revision + 1, ind.draft.revision);
});

test('the framework check is for the AI reply only: the first revision keeps it, any edit drops it', () => {
  const draft = make([node('r', null), node('x', 'r', { title: 'Cost' })], { requiredFrameworkCoverage: ['Cost'] });
  assert.equal(d.validateDraft(draft).ok, true);
  const renamed = d.editTitle(draft, 'x', 'Spending');
  assert.equal(renamed.validation.ok, true);
  assert.deepEqual(plain(renamed.draft.requiredFrameworkCoverage), []);
  assert.equal(d.validateDraft(make([node('r', null), node('x', 'r', { title: 'Spending' })], { requiredFrameworkCoverage: ['Cost'] })).ok, false);
});
