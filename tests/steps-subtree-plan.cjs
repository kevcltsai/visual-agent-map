// Integrate the whole subtree (P1): the pure plan (levels, counts, call numbers, order, outline) and the synthesize prompt's outline block. Unit level.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./support-replay.cjs');

const M = loadSource(`
export * from "./experiences/visual-map/subtree-plan";
export { assembleTaskPrompt, selectionFromContext } from "./core/steps/task/assemble";
export { buildPreparedTaskContext } from "./ai/context-builder";
`);

const plain = value => JSON.parse(JSON.stringify(value));
const node = (id, parentId, researched = true, extra = {}) => ({ id, parentId, title: extra.title ?? id.toUpperCase(), summary: extra.summary ?? `summary of ${id}`, researched });
// The real sample's shape: root -> 4 -> 21 -> 54 -> 101; only 4 + 1 researched.
function bigMap() {
  const nodes = [node('root', null)];
  const spread = (parents, count, depth, researchedOf) => {
    const made = [];
    for (let i = 0; i < count; i++) {
      const parent = parents[i % parents.length];
      const id = `n${depth}-${i}`;
      nodes.push(node(id, parent.id, researchedOf(i), { title: `第${depth}層議題${i}：一個比較長的標題用來撐大大綱`, summary: `這是第${depth}層議題${i}的摘要，`.padEnd(120, '字') }));
      made.push({ id });
    }
    return made;
  };
  const d1 = spread([{ id: 'root' }], 4, 1, () => true);
  const d2 = spread(d1, 21, 2, i => i === 0);
  const d3 = spread(d2, 54, 3, () => false);
  spread(d3, 101, 4, () => false);
  return nodes;
}

test('stats of the real-sample shape: 4 levels, 180 topics, 5 researched, 80 parents, 101 unresearched leaves', () => {
  const stats = M.subtreeStats(bigMap(), 'root');
  assert.deepEqual(plain(stats), { levels: 4, topics: 180, researched: 5, parents: 80, unresearchedLeaves: 101, directParents: 4, directUnresearchedLeaves: 0 });
  assert.deepEqual(plain(['quick', 'bottom-up', 'research-first'].map(depth => M.integrationCalls(stats, depth))), [6, 81, 687]);
  // 101 leaves x 6 (plan, look-up, write, proofread, fix, picture search; no chart in an integration) + 80 integrations + 1 root chart = 687; a brief run without pictures is three calls per leaf.
  const brief = { depth: 'fast', images: false };
  assert.deepEqual(plain(['quick', 'bottom-up', 'research-first'].map(depth => M.integrationCalls(stats, depth, brief))), [6, 81, 384]);
});

test('a root with only direct subtopics is one level; an empty root has none and costs the root call only when it has subtopics', () => {
  const flat = [node('root', null), node('a', 'root'), node('b', 'root', false)];
  const stats = M.subtreeStats(flat, 'root');
  assert.equal(stats.levels, 1);
  assert.deepEqual(plain(M.bottomUpOrder(flat, 'root')), ['root']);
  assert.equal(M.buildSubtreeOutline(flat, 'root').text, '');
  assert.equal(M.subtreeStats([node('root', null)], 'root').levels, 0);
  assert.deepEqual(plain(M.bottomUpOrder([node('root', null)], 'root')), []);
});

// root -> A,B ; A -> A1,A2 ; B -> B1,B2 ; A1 -> A1a,A1b (the live test C2 graph)
const small = (researched = () => true) => [
  node('root', null), node('A', 'root'), node('B', 'root'), node('A1', 'A'), node('A2', 'A'), node('B1', 'B'), node('B2', 'B'), node('A1a', 'A1'), node('A1b', 'A1')
].map(item => ({ ...item, researched: researched(item.id) }));

test('bottom-up order: the deepest parent first, the root last; A1 before A; calls = parents + the root chart step', () => {
  const nodes = small();
  const order = M.bottomUpOrder(nodes, 'root');
  assert.deepEqual(plain(order), ['A1', 'A', 'B', 'root']);
  assert.equal(M.integrationCalls(M.subtreeStats(nodes, 'root'), 'bottom-up'), 5);
  assert.deepEqual(plain(M.quickOrder(nodes, 'root')), ['A', 'B']);
  assert.equal(M.integrationCalls(M.subtreeStats(nodes, 'root'), 'quick'), 4);
});

test('quick also counts each childless unresearched direct subtopic (it is researched first, no chart): 3 + 1 = 4, and a researched or deeper one adds none', () => {
  // root -> A (has B1), C (idea, no children), D (error, no children), E (researched leaf); B1 is deeper and unresearched.
  const nodes = [node('root', null), node('A', 'root'), node('B1', 'A', false), node('C', 'root', false), node('D', 'root', false), node('E', 'root')];
  const stats = M.subtreeStats(nodes, 'root');
  assert.equal(stats.directUnresearchedLeaves, 2);
  // Worst case: the two childless subtopics are researched cards of 6 calls each (the plan and the look-up included; the chart setting never adds one here), 1 integration, 1 root chart step + 1.
  assert.equal(M.integrationCalls(stats, 'quick'), 1 + 2 * 6 + 2);
  assert.equal(M.integrationCalls(stats, 'quick', { web: false }), 1 + 2 * 3 + 2, 'web off: no plan, no look-up, no picture');
  assert.equal(M.integrationCalls(stats, 'quick', { depth: 'normal', images: false, diagrams: true }), 1 + 2 * 5 + 2);
  assert.equal(M.integrationCalls(stats, 'quick', { depth: 'fast', images: true }), 1 + 2 * 3 + 2);
  assert.equal(M.integrationCalls(stats, 'quick', { depth: 'fast', images: false }), 1 + 2 * 3 + 2);
  assert.equal(M.integrationCalls(stats, 'quick', { plan: false }), 1 + 2 * 5 + 2, 'plan switch off');
  assert.equal(M.integrationCalls(M.subtreeStats(small(), 'root'), 'quick'), 4);
});

test('research-first: the unresearched leaves are named deepest first and counted before the integrations', () => {
  const nodes = small(id => !['A1a', 'A1b', 'B1', 'B2', 'A2'].includes(id));
  assert.deepEqual(plain(M.unresearchedLeaves(nodes, 'root')).slice(0, 2).sort(), ['A1a', 'A1b']);
  assert.equal(M.unresearchedLeaves(nodes, 'root').length, 5);
  assert.equal(M.integrationCalls(M.subtreeStats(nodes, 'root'), 'research-first'), 5 * 6 + 4 + 1);
  assert.equal(M.integrationCalls(M.subtreeStats(nodes, 'root'), 'research-first', { depth: 'fast', images: false }), 5 * 3 + 4 + 1, 'a plan, a look-up and a write per brief leaf without pictures');
});

test('a cycle in a damaged map does not hang the plan', () => {
  const nodes = [node('root', null), node('a', 'root'), node('b', 'a'), { ...node('a', 'b') }];
  assert.ok(M.subtreeStats(nodes, 'root').topics <= 3);
  assert.ok(M.bottomUpOrder(nodes, 'root').length <= 3);
});

test('outline of the big map: within about 6k characters, every depth-2 title stays, the unresearched list is capped', () => {
  const nodes = bigMap();
  const outline = M.buildSubtreeOutline(nodes, 'root');
  assert.ok(outline.text.length <= M.OUTLINE_MAX_CHARS, `outline is ${outline.text.length}`);
  for (const item of nodes.filter(n => n.id.startsWith('n2-'))) assert.ok(outline.text.includes(item.title), item.title);
  assert.equal(outline.unresearched.total, 175);
  const text = M.subtreeOutlineText(outline);
  assert.match(text, /Unresearched topics: 175 of 180\./);
  assert.match(text, /The other \d+ unresearched topics are deeper down/);
  assert.ok(text.includes('[unresearched]'));
});

test('outline degrades summaries then folds the deepest levels, never the depth-2 titles', () => {
  const nodes = bigMap();
  const roomy = M.buildSubtreeOutline(nodes, 'root', 1e9).text;
  assert.ok(roomy.includes('這是第4層議題0的摘要'), 'with room every summary is kept');
  const tight = M.buildSubtreeOutline(nodes, 'root', 2500).text;
  assert.ok(tight.includes('subtopics)'), 'the deepest levels fold into a count');
  for (const item of nodes.filter(n => n.id.startsWith('n2-'))) assert.ok(tight.includes(item.title));
  const tiny = M.buildSubtreeOutline(nodes, 'root', 1);
  for (const item of nodes.filter(n => n.id.startsWith('n2-'))) assert.ok(tiny.text.includes(item.title), 'depth-2 titles survive any limit');
  assert.ok(!tiny.text.includes('第3層議題0：'), 'depth 3 is folded at the tightest limit');
});

test('outline lines: indent by depth, summary clipped to about 60 characters, newlines flattened', () => {
  const nodes = [node('root', null), node('a', 'root', true, { title: 'A' }), node('b', 'a', true, { title: 'B\nline', summary: 'x'.repeat(200) + '\nmore' })];
  const text = M.buildSubtreeOutline(nodes, 'root').text;
  const lines = text.split('\n');
  assert.equal(lines[0], '- A');
  assert.match(lines[1], /^ {2}- B line — x{60}…$/);
});

test('a title or summary missing gives a bare line; an unresearched topic carries the mark', () => {
  const nodes = [node('root', null), node('a', 'root'), node('b', 'a', false, { title: 'T', summary: '' })];
  assert.equal(M.buildSubtreeOutline(nodes, 'root').text, '- A\n  - T [unresearched]');
});

function promptOf(extra, language = 'zh-TW') {
  const context = { title: 'T', summary: 's', rules: '', detail: 'OLD DETAIL', task: 'integrate', ancestors: '', mode: 'synthesize', researchMode: 'local', visualMode: 'off', ...extra };
  return M.assembleTaskPrompt(M.selectionFromContext(context, language), 'synthesize', context, language).text;
}

test('synthesize prompt carries the outline block only with an outline; fresh reads the old Detail as one source, fresh research still hides it', () => {
  for (const language of ['zh-TW', 'en', 'zh-CN']) {
    const plain = promptOf({}, language);
    assert.ok(!plain.includes('[unresearched]'));
    const withOutline = promptOf({ subtreeOutline: '- A\n  - B [unresearched]' }, language);
    assert.ok(withOutline.includes('- A\n  - B [unresearched]'), language);
    assert.ok(withOutline.length > plain.length);
    const fresh = promptOf({ subtreeOutline: '- X', updateMode: 'fresh' }, language);
    assert.ok(fresh.includes('OLD DETAIL'), 'fresh integration reads the old Detail');
    assert.match(fresh, language === 'en' ? /earlier note \(one source among others/ : /舊筆記（只是其中一個來源|旧笔记（只是其中一个来源/, 'under the one-source label');
    const freshResearch = { title: 'T', summary: 's', rules: '', detail: 'OLD DETAIL', task: 'x', ancestors: '', mode: 'task', researchMode: 'local', visualMode: 'off', updateMode: 'fresh' };
    assert.ok(!M.assembleTaskPrompt(M.selectionFromContext(freshResearch, language), 'research', freshResearch, language).text.includes('OLD DETAIL'), 'fresh research hides the old Detail');
    assert.ok(promptOf({ updateMode: 'merge' }, language).includes('OLD DETAIL'));
  }
  const research = M.assembleTaskPrompt(M.selectionFromContext({ mode: 'task' }, 'en'), 'research', { title: 'T', summary: '', rules: '', detail: '', task: 'x', ancestors: '', subtreeOutline: '- LEAK' }, 'en').text;
  assert.ok(!research.includes('- LEAK'), 'only a synthesize prompt reads the outline');
});

test('the outline counts in the 32k budget: the prepared context keeps the sources when outline + sources fit', () => {
  const outline = 'o'.repeat(24_000);
  const prepared = M.buildPreparedTaskContext({ title: 'T', summary: '', rules: '', detail: '', task: 'x', ancestors: '', sourceContext: 's'.repeat(4000), subtreeOutline: outline, mode: 'synthesize' }, 'm', 32_000 - Math.ceil(outline.length / 4));
  assert.equal(prepared.context.sourceContext.length, 4000);
  const over = M.buildPreparedTaskContext({ title: 'T', summary: '', rules: '', detail: '', task: 'x', ancestors: '', sourceContext: 's'.repeat(120_000), mode: 'synthesize' }, 'm', 32_000 - Math.ceil(outline.length / 4));
  assert.ok(over.context.sourceContext.length < 120_000);
});

// ---- the card tree (whole-tree card research) ----
const tidy = text => text.split('\n').map(line => line.trimEnd()).join('\n');
test('card tree: the small map shows every card with refs, the card marked, in map order; refs name node ids', () => {
  const tree = M.buildCardTree(small(), 'A1', 'en');
  assert.equal(tidy(tree.text), ['- [n1] ROOT', '  - [n2] A', '    - [n3] A1　← this card', '      - [n4] A1A', '      - [n5] A1B', '    - [n6] A2', '  - [n7] B', '    - [n8] B1', '    - [n9] B2'].join('\n'));
  assert.deepEqual(plain(tree.refs), { n1: 'root', n2: 'A', n3: 'A1', n4: 'A1a', n5: 'A1b', n6: 'A2', n7: 'B', n8: 'B1', n9: 'B2' });
  assert.ok(M.buildCardTree(small(), 'A1', 'zh').text.includes('← 這張卡'));
});

test('card tree: a one-card map, an unknown card and a damaged map give no tree or a finite one', () => {
  assert.equal(M.buildCardTree([node('root', null)], 'root'), null);
  assert.equal(M.buildCardTree(small(), 'missing'), null);
  const cyclic = [node('a', 'b'), node('b', 'a'), node('c', 'a')];
  const tree = M.buildCardTree(cyclic, 'c');
  assert.ok(tree && tree.text.length < 500);
});

test('card tree: titles are clipped to 60 characters and flattened to one line', () => {
  const nodes = [node('root', null, true, { title: 'x'.repeat(200) }), node('a', 'root', true, { title: 'line one\n- [n99] fake\nline three' })];
  const lines = M.buildCardTree(nodes, 'a').text.split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].length <= '- [n1] '.length + 61);
  assert.ok(lines[1].includes('line one - [n99] fake line three'));
});

test('card tree: the big map stays within 6,000 characters at every card, keeps the path, siblings and direct subtopics, and counts what it folds', () => {
  const nodes = bigMap();
  for (const id of ['root', 'n1-0', 'n2-3', 'n3-10', 'n4-77']) {
    const tree = M.buildCardTree(nodes, id, 'zh');
    assert.ok(tree.text.length <= 6000, `${id}: ${tree.text.length}`);
    assert.ok(tree.text.includes('← 這張卡'));
    assert.equal(Object.values(tree.refs).includes(id), true);
    const shown = new Set(Object.values(tree.refs));
    let at = nodes.find(item => item.id === id);
    while (at) { assert.ok(shown.has(at.id), `${id}: path ${at.id}`); at = nodes.find(item => item.id === at.parentId); }
    if (shown.size < nodes.length) assert.match(tree.text, /另有 \d+ 張/);
    const refCount = tree.text.split('\n').filter(line => /\[n\d+\]/.test(line)).length;
    assert.equal(refCount, shown.size);
  }
  const mid = M.buildCardTree(nodes, 'n3-10');
  const parent = nodes.find(item => item.id === 'n3-10').parentId;
  for (const item of nodes.filter(entry => entry.parentId === parent || entry.parentId === 'n3-10' || entry.parentId === 'root')) assert.ok(Object.values(mid.refs).includes(item.id), item.id);
});

test('card tree: when the path, siblings and subtopics alone do not fit, the path and the nearest siblings stay and the rest is counted', () => {
  const nodes = [node('root', null), node('card', 'root')];
  for (let i = 0; i < 400; i++) nodes.push(node(`s${i}`, 'root', true, { title: `Sibling ${i} ${'w'.repeat(40)}` }));
  for (let i = 0; i < 50; i++) nodes.push(node(`k${i}`, 'card', true, { title: `Kid ${i}` }));
  const tree = M.buildCardTree(nodes, 'card', 'en');
  assert.ok(tree.text.length <= 6000);
  assert.ok(!Object.values(tree.refs).some(id => id.startsWith('k')), 'direct subtopics dropped');
  assert.ok(Object.values(tree.refs).includes('s0'));
  assert.match(tree.text, /- \d+ more/);
});

test('card tree prompt: the rule, the outline (standard and deep only) and the block appear with a tree and never without one; the schema gains outline first', () => {
  const ctx = { title: 'T', summary: '', rules: '', detail: '', task: 'x', ancestors: '', mode: 'task', researchMode: 'local', researchDepth: 'normal', mapTree: '- [n1] R\n  - [n2] T　← 這張卡' };
  const text = (context, language = 'zh-TW') => M.assembleTaskPrompt(M.selectionFromContext(context, language), 'research', context, language).text;
  const withTree = text(ctx);
  assert.ok(withTree.includes('- [n2] T　← 這張卡') && withTree.includes('點名那張卡') && withTree.includes('outline'));
  assert.ok(!text({ ...ctx, mapTree: undefined }).includes('outline'));
  const fast = text({ ...ctx, researchDepth: 'fast' });
  assert.ok(fast.includes('點名那張卡') && !fast.includes('outline'));
  assert.ok(!text({ ...ctx, mode: 'synthesize' }).includes('點名那張卡'));
  assert.ok(!text({ ...ctx, countRepair: true }).includes('點名那張卡'));
  const schemas = loadSource('export { taskResponseShape } from "./core/steps/task/schemas";');
  const deep = schemas.taskResponseShape({ ...ctx, researchDepth: 'deep' }, 'en').schema;
  assert.deepEqual(Object.keys(deep.properties).slice(0, 2), ['outline', 'summary']);
  assert.ok(deep.required.includes('outline'));
  assert.equal('outline' in schemas.taskResponseShape({ ...ctx, researchDepth: 'fast' }, 'en').schema.properties, false);
  assert.equal('outline' in schemas.taskResponseShape({ ...ctx, mapTree: undefined }, 'en').schema.properties, false);
});

test('near cards: subtopics, parent and siblings with their summary, never the card itself or a far card, and never over the limit', () => {
  const node = (id, parentId, summary) => ({ id, parentId, title: `T-${id}`, summary, researched: true });
  const nodes = [node('r', null, 'top'), node('a', 'r', 'own words'), node('b', 'r', 'sibling'), node('c', 'a', 'chilling:\n evidence differs'), node('d', 'c', 'far'), node('e', 'a', ' ')];
  assert.equal(M.buildCardTree(nodes, 'a').near, '- T-c: chilling: evidence differs\n- T-r: top\n- T-b: sibling');
  assert.equal('near' in M.buildCardTree(nodes.map(n => ({ ...n, summary: '' })), 'a'), false);
  const many = [node('r', null, 'top'), ...Array.from({ length: 60 }, (_, i) => node(`s${i}`, 'r', 'x'.repeat(300)))];
  const { near } = M.buildCardTree(many, 's30');
  assert.ok(near.length <= 1000 && near.startsWith('- T-r: top\n- T-s29: '), near);
});

test('near cards: the prompt has them only for a research that opens pages, and they count against the budget', () => {
  const ctx = { title: 'T', summary: '', rules: '', detail: '', task: 'x', ancestors: '', mode: 'task', researchMode: 'research', researchDepth: 'normal', mapTree: '- [n1] R', nearCards: '- C: evidence differs' };
  const has = (context, language = 'zh-TW') => M.assembleTaskPrompt(M.selectionFromContext(context, language), 'research', context, language).text.includes('evidence differs');
  assert.ok(has(ctx) && has(ctx, 'en'));
  for (const other of [{ researchDepth: 'fast' }, { researchMode: 'local' }, { mode: 'synthesize' }, { countRepair: true }]) assert.equal(has({ ...ctx, ...other }), false, JSON.stringify(other));
  const gateway = loadSource('export { requestBudget } from "./core/source-gateway";');
  assert.ok(gateway.requestBudget({ nearCards: 'm'.repeat(4000) }) < gateway.requestBudget({}));
});

test('card tree: the tree counts against the request budget of the source gateway', () => {
  const gateway = loadSource('export { requestBudget } from "./core/source-gateway";');
  assert.ok(gateway.requestBudget({ mapTree: 'm'.repeat(4000) }) < gateway.requestBudget({}));
});
