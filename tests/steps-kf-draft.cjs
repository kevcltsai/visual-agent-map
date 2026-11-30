// KF-T5: the pure analysis draft model, validator, edits, approval and id compiler (KF02, KF13, KF14, KF23).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const d = load('core/analysis-draft.ts');
// The bounds are read from the quick outline's source so the two cannot drift (outline-import.ts needs the Obsidian runtime to load).
const quickLimit = name => Number(new RegExp(`export const ${name} = (\\d+)`).exec(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map/outline-import.ts'), 'utf8'))[1]);

const node = (draftId, parentDraftId, extra = {}) => ({ draftId, parentDraftId, title: `T ${draftId}`, savedPrompt: `Prompt ${draftId}`, ...extra });
const make = (nodes, extra = {}) => d.createDraft({ proposedMapTitle: 'Map', analysisGoal: 'goal', nodes, ...extra });
const tree = () => make([node('r', null), node('a', 'r'), node('b', 'r'), node('a1', 'a')]);
const codes = draft => d.validateDraft(draft).issues.map(issue => issue.code);
const plain = value => JSON.parse(JSON.stringify(value));
// The module runs in its own vm realm, so compare through JSON.
const same = (actual, expected) => assert.deepEqual(plain(actual), plain(expected));

test('limits reuse the quick outline bounds (30 nodes in all, 6 levels, prompt cap 8000)', () => {
  assert.equal(d.DRAFT_MAX_LEVELS, quickLimit('QUICK_OUTLINE_MAX_LEVELS'));
  assert.equal(d.DRAFT_MAX_NODES, quickLimit('QUICK_OUTLINE_MAX_TOPICS'));
  assert.equal(d.DRAFT_MAX_PROMPT, 8000);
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

test('KF13: every node needs a title and a nonempty trimmed prompt (an AI Card)', () => {
  same(codes(make([node('r', null, { title: '  ' })])), ['empty_title']);
  same(codes(make([node('r', null, { savedPrompt: ' \n\t ' })])), ['empty_prompt']);
  same(codes(make([node('r', null), node('a', 'r', { savedPrompt: '' })])), ['empty_prompt']);
});

test('KF13: an over-long prompt rejects the whole draft, nothing is cut', () => {
  const at = make([node('r', null, { savedPrompt: 'x'.repeat(8000) })]);
  assert.equal(d.validateDraft(at).ok, true);
  const over = make([node('r', null, { savedPrompt: 'x'.repeat(8001) }), node('a', 'r')]);
  same(codes(over), ['prompt_too_long']);
  assert.equal(over.nodes[0].savedPrompt.length, 8001, 'the prompt is untouched');
  assert.equal(d.approve(over, over.revision).ok, false);
});

test('KF13: 30 nodes pass, 31 do not; 6 levels pass, 7 do not', () => {
  const wide = n => make([node('r', null), ...Array.from({ length: n - 1 }, (_, i) => node(`c${i}`, 'r'))]);
  assert.equal(d.validateDraft(wide(30)).ok, true);
  same(codes(wide(31)), ['too_many_nodes']);
  const deep = levels => make([node('n0', null), ...Array.from({ length: levels }, (_, i) => node(`n${i + 1}`, `n${i}`))]);
  assert.equal(d.validateDraft(deep(6)).ok, true);
  same(codes(deep(7)), ['too_deep']);
});

test('KF14: prompts and titles with wikilinks, embeds, relative links or reference keys are rejected; external links and plain text pass', () => {
  for (const bad of ['see [[Other note]]', '![[img.png]]', 'read [x](Notes/a.md)', 'living-node-refs: [a]', 'agent-map-id: m1']) {
    assert.ok(codes(make([node('r', null, { savedPrompt: bad })])).includes('reference_syntax'), bad);
  }
  assert.ok(codes(make([node('r', null, { title: 'About [[X]]' })])).includes('reference_syntax'));
  same(codes(make([node('r', null, { savedPrompt: 'cite [IMF](https://imf.org/x) and a[0] ] only' })])), []);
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
    d.addChild(base, 'b', { draftId: 'b1', title: 'New', savedPrompt: 'P' }),
    d.deleteSubtree(base, 'a'),
    d.moveDown(base, 'a'),
    d.moveUp(base, 'b'),
    d.editTitle(base, 'a', 'Renamed'),
    d.editPrompt(base, 'a', 'New prompt'),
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
  same(codes(d.editPrompt(base, 'a', '  ').draft), ['empty_prompt']);
  assert.equal(d.editPrompt(base, 'a', 'see [[x]]').validation.ok, false);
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
  const broken = d.editPrompt(base, 'a', '').draft;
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
