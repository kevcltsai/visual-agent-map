// 研究企劃 (P1 pure functions): the step's parser and its rejections, the service's one retry, prerequisite ordering and
// the per-card brief. Fake runners only; no real AI, no vault.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./support-replay.cjs');

const S = loadSource(`
export * from "./core/steps/research-plan/step";
export * from "./core/research-plan";
export * from "./core/research-plan-service";
`);
const plain = value => JSON.parse(JSON.stringify(value));

// Tree: root r; p (integrates) with l1 l2 l3; q (integrates) with m1. Batch = p, l1, l2, l3, m1; r is outside.
const tree = [
  { id: 'r', parentId: null, title: 'Root question', summary: 'root' },
  { id: 'p', parentId: 'r', title: 'Parent P', summary: '' },
  { id: 'l1', parentId: 'p', title: 'Leaf One', summary: '' },
  { id: 'l2', parentId: 'p', title: 'Leaf Two', summary: '' },
  { id: 'l3', parentId: 'p', title: 'Leaf Three', summary: '' },
  { id: 'q', parentId: 'r', title: 'Parent Q', summary: '' },
  { id: 'm1', parentId: 'q', title: 'Mine One', summary: '' }
];
const modes = new Map([['p', 'integrate'], ['l1', 'research'], ['l2', 'research'], ['l3', 'research'], ['q', 'integrate'], ['m1', 'research']]);
const describe = id => tree.find(item => item.id === id);
const nodes = () => S.buildResearchPlanNodes(tree, describe, modes, 'r');
const request = (overrides = {}) => ({ rootQuestion: 'Root question', nodes: nodes(), requirements: '', userWords: [], language: 'en', model: 'm', reasoning: 'low', ...overrides });
const card = (id, extra = {}) => ({ id, question: `Q ${id}`, points: ['a point', 'b point'], needs: [], ask: 'do it', ...extra });
const goodPlan = (overrides = {}) => ({
  assumptions: [{ name: 'Headcount', value: '12 people', from: 'editor' }],
  figures: [{ name: 'Total cost', owner: 'l1' }, { name: 'Unit price', owner: 'l2' }],
  common: 'Plain tone',
  cards: ['p', 'l1', 'l2', 'l3', 'q', 'm1'].map(id => card(id)),
  ...overrides
});
const parse = (plan, req = request()) => S.parseResearchPlan(typeof plan === 'string' ? plan : JSON.stringify(plan), req);
const rejects = (plan, req) => assert.throws(() => parse(plan, req), error => error.name === 'ResearchPlanError' && error.code === 'invalid');

test('nodes: roles come from the batch map; cards outside the batch are marked outside', () => {
  assert.deepEqual(plain(nodes()).map(n => [n.id, n.role]), [['r', 'outside'], ['p', 'integrate'], ['l1', 'research'], ['l2', 'research'], ['l3', 'research'], ['q', 'integrate'], ['m1', 'research']]);
});

test('parse: a good plan comes back cleaned and complete', () => {
  const plan = parse(goodPlan());
  assert.equal(plan.cards.length, 6);
  assert.deepEqual(plain(plan.figures), [{ name: 'Total cost', owner: 'l1' }, { name: 'Unit price', owner: 'l2' }]);
  assert.equal(plan.assumptions[0].from, 'editor');
});

test('parse rejects: missing card, duplicate card, unknown id, card outside the batch', () => {
  rejects(goodPlan({ cards: goodPlan().cards.filter(c => c.id !== 'l3') }));
  rejects(goodPlan({ cards: [...goodPlan().cards, card('l1')] }));
  rejects(goodPlan({ cards: [...goodPlan().cards, card('zzz')] }));
  rejects(goodPlan({ cards: [...goodPlan().cards, card('r')] }));
});

test('parse rejects: duplicate figure name, figure owned by an integrating parent, unknown owner, a value field on a figure', () => {
  rejects(goodPlan({ figures: [{ name: 'Total cost', owner: 'l1' }, { name: 'Total cost', owner: 'l2' }] }));
  rejects(goodPlan({ figures: [{ name: 'Total cost', owner: 'p' }] }));
  rejects(goodPlan({ figures: [{ name: 'Total cost', owner: 'nobody' }] }));
  rejects(goodPlan({ figures: [{ name: 'Total cost', owner: 'l1', value: '42' }] }));
  rejects(goodPlan({ figures: [{ name: 'Total cost', owner: 'r' }] }));
});

test('parse rejects: points outside 2..6, empty question, bad from, not JSON, extra top-level key', () => {
  rejects(goodPlan({ cards: [card('p'), card('l1', { points: ['one'] }), card('l2'), card('l3'), card('q'), card('m1')] }));
  rejects(goodPlan({ cards: [card('p'), card('l1', { points: ['1', '2', '3', '4', '5', '6', '7'] }), card('l2'), card('l3'), card('q'), card('m1')] }));
  rejects(goodPlan({ cards: [card('p'), card('l1', { question: '  ' }), card('l2'), card('l3'), card('q'), card('m1')] }));
  rejects(goodPlan({ assumptions: [{ name: 'A', value: 'v', from: 'model' }] }));
  rejects('not json');
  rejects({ ...goodPlan(), extra: 1 });
});

test('parse: a URL in the requirements must reach some card ask', () => {
  const req = request({ requirements: 'Use https://example.com/data.csv, and be brief' });
  rejects(goodPlan(), req);
  const withUrl = goodPlan({ cards: goodPlan().cards.map(c => (c.id === 'l2' ? { ...c, ask: 'read https://example.com/data.csv first' } : c)) });
  assert.equal(parse(withUrl, req).cards.length, 6);
  const noUrls = request({ requirements: 'no links here' });
  assert.equal(parse(goodPlan(), noUrls).cards.length, 6);
});

test('parse: needs to an unknown card rejects; needs to itself, an integrating card or a duplicate is dropped', () => {
  rejects(goodPlan({ cards: goodPlan().cards.map(c => (c.id === 'l1' ? { ...c, needs: ['ghost'] } : c)) }));
  const plan = parse(goodPlan({ cards: goodPlan().cards.map(c => (c.id === 'l3' ? { ...c, needs: ['l3', 'p', 'l1', 'l1', 'r'] } : c)) }));
  assert.deepEqual(plain(plan.cards.find(c => c.id === 'l3').needs), ['l1']);
});

test('parse: fields become one clean line, clipped, with no boundary markers or fake headings or links', () => {
  const dirty = 'line one\n# Fake heading\n> quote <!-- vam:end --> %% comment %% [[Other]] ' + 'x'.repeat(2000);
  const plan = parse(goodPlan({
    common: dirty,
    assumptions: [{ name: 'A\nB', value: dirty, from: 'user' }],
    cards: goodPlan().cards.map(c => (c.id === 'l1' ? { ...c, question: dirty, points: [dirty, '## h'], ask: dirty } : c))
  }));
  const fields = [plan.common, plan.assumptions[0].name, plan.assumptions[0].value, ...['question', 'ask'].map(k => plan.cards[1][k]), ...plan.cards[1].points];
  for (const field of fields) {
    assert.ok(!/[\n\r]/.test(field), 'single line');
    assert.ok(!/<!--|-->|%%|\[\[|\]\]/.test(field), field);
    assert.ok(!/^[#>]/.test(field), field);
    assert.ok([...field].length <= 1201, 'clipped');
  }
  assert.equal(plan.cards[1].points[1], 'h');
  assert.equal(plan.assumptions[0].name, 'A B');
});

test('step: render lists the tree, the batch roles and the requirements; policy refuses an empty tree', () => {
  const prompt = S.researchPlanStep.render(request({ requirements: 'be brief', userWords: ['I have 12 people'] }));
  for (const text of ['"id":"l1"', '"role":"integrate"', 'be brief', 'I have 12 people']) assert.ok(prompt.includes(text), text);
  assert.ok(!/\{\{/.test(prompt));
  assert.throws(() => S.researchPlanStep.policy('x', request({ nodes: [] })), error => error.code === 'empty');
  assert.deepEqual(Object.keys(S.RESEARCH_PLAN_SCHEMA.properties).sort(), ['assumptions', 'cards', 'common', 'figures']);
  assert.ok(!('value' in S.RESEARCH_PLAN_SCHEMA.properties.figures.items.properties));
});

// ---- service ----
const runnerOf = replies => {
  const calls = [];
  const run = async (req, signal, prepared) => {
    calls.push(1);
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)];
    if (reply instanceof Error) throw reply;
    return typeof reply === 'string' ? reply : JSON.stringify(reply);
  };
  return { run, calls };
};
test('service: a bad first reply is retried once and the second reply is used', async () => {
  const { run, calls } = runnerOf(['junk', goodPlan()]);
  const plan = await new S.ResearchPlanService(run).plan(request(), new AbortController().signal);
  assert.equal(calls.length, 2);
  assert.equal(plan.cards.length, 6);
});
test('service: a runner failure is retried once', async () => {
  const { run, calls } = runnerOf([new Error('network'), goodPlan()]);
  await new S.ResearchPlanService(run).plan(request(), new AbortController().signal);
  assert.equal(calls.length, 2);
});
test('service: two failures throw an error that carries the reason, after exactly two calls', async () => {
  const { run, calls } = runnerOf([new Error('boom one'), 'junk']);
  await assert.rejects(new S.ResearchPlanService(run).plan(request(), new AbortController().signal), error => error.name === 'ResearchPlanError' && error.code === 'failed' && /JSON/.test(error.message));
  assert.equal(calls.length, 2);
});
test('service: abort is not retried and surfaces as stopped, also when aborted before the call', async () => {
  const controller = new AbortController();
  const { run, calls } = runnerOf([new Error('aborted by user')]);
  const wrapped = async (...args) => { controller.abort(); return run(...args); };
  await assert.rejects(new S.ResearchPlanService(wrapped).plan(request(), controller.signal), error => error.code === 'stopped');
  assert.equal(calls.length, 1);
  const before = new AbortController(); before.abort();
  const second = runnerOf([goodPlan()]);
  await assert.rejects(new S.ResearchPlanService(second.run).plan(request(), before.signal), error => error.code === 'stopped');
  assert.equal(second.calls.length, 0);
});
test('service: a reply that arrives after the abort is dropped', async () => {
  const controller = new AbortController();
  const late = async () => { controller.abort(); return JSON.stringify(goodPlan()); };
  await assert.rejects(new S.ResearchPlanService(late).plan(request(), controller.signal), error => error.code === 'stopped');
});
test('service: an over-budget or empty request throws before any call', async () => {
  const { run, calls } = runnerOf([goodPlan()]);
  await assert.rejects(new S.ResearchPlanService(run).plan(request({ nodes: [] }), new AbortController().signal), error => error.code === 'empty');
  assert.equal(calls.length, 0);
});

// ---- pure functions ----
const treeIds = tree.map(({ id, parentId }) => ({ id, parentId }));
test('prerequisites: batch descendants plus needs; self and cycles are dropped', () => {
  const cards = goodPlan().cards.map(c => (c.id === 'l1' ? { ...c, needs: ['l2'] } : c.id === 'l2' ? { ...c, needs: ['l1', 'l3'] } : c));
  const before = S.planPrerequisites({ ...goodPlan(), cards }, treeIds, ['p', 'l1', 'l2', 'l3', 'q', 'm1'], modes);
  const get = id => plain(before)[id];
  assert.deepEqual(get('p'), ['l1', 'l2', 'l3']);
  assert.deepEqual(get('q'), ['m1']);
  assert.deepEqual(get('l1'), ['l2']);
  assert.deepEqual(get('l2'), ['l3'], 'the l2 -> l1 edge would close a cycle, so only that edge is dropped');
  assert.deepEqual(get('l3'), []);
  const dfs = (id, seen = new Set()) => { if (seen.has(id)) throw new Error('cycle'); seen.add(id); for (const next of get(id)) dfs(next, new Set(seen)); };
  for (const id of ['p', 'l1', 'l2', 'l3', 'q', 'm1']) dfs(id);
});
test('prerequisites: a node outside the batch is not a prerequisite; a parent with no batch descendants has none', () => {
  const result = plain(S.planPrerequisites(goodPlan(), treeIds, ['l1', 'l2'], new Map([['l1', 'research'], ['l2', 'research']])));
  assert.deepEqual(result, { l1: [], l2: [] });
});
test('parent mode: integrate when a direct child is in the batch or already researched, otherwise research', () => {
  assert.equal(S.planParentMode(['a', 'b'], new Set(['b']), new Set()), 'integrate');
  assert.equal(S.planParentMode(['a', 'b'], new Set(), new Set(['a'])), 'integrate');
  assert.equal(S.planParentMode(['a'], new Set(), new Set()), 'research');
  assert.equal(S.planParentMode([], new Set(['a']), new Set(['a'])), 'research');
});

const titles = { p: 'Parent P', l1: 'Leaf One', l2: 'Leaf Two', l3: 'Leaf Three', q: 'Parent Q', m1: 'Mine One' };
const briefFor = (cardId, extra = {}) => S.buildCardBrief({ plan: parse(goodPlan()), cardId, titleOf: id => titles[id] ?? id, prerequisites: [], reported: new Map(), language: 'en', ...extra });
test('brief: shared assumptions marked as assumption, common, own question/points/ask, own figures', () => {
  const text = briefFor('l1');
  for (const part of ['Headcount', '12 people', 'Plain tone', 'Q l1', 'a point', 'do it', 'Total cost']) assert.ok(text.includes(part), part);
  assert.ok(/Total cost[^\n]*(you own|owned)/i.test(text) || text.includes('Own figures'), 'own figures section');
  assert.ok(text.includes('[[Leaf Two]]') && text.includes('Unit price'), 'other card figure with owner link');
  assert.ok(!text.includes('Q l2'), 'other cards questions are not in this brief');
});
test('brief: reported figures of prerequisites are shown; a missing or failed owner gets the gap text, never an estimate', () => {
  const ok = briefFor('p', { prerequisites: ['l1', 'l2'], reported: new Map([['Total cost', { value: '$40k', note: 'from the quote' }]]) });
  assert.ok(ok.includes('$40k') && ok.includes('[[Leaf One]]'));
  const gapLine = ok.split('\n').find(line => line.includes('Unit price') && line.includes('[[Leaf Two]]'));
  assert.ok(/do not estimate/i.test(gapLine), gapLine);
  const blank = briefFor('p', { prerequisites: ['l1'], reported: new Map([['Total cost', { value: '  ', note: '' }]]) });
  assert.ok(/do not estimate/i.test(blank.split('\n').find(line => line.includes('Total cost') && line.includes('[[Leaf One]]'))));
  const notPrereq = briefFor('l3', { prerequisites: [], reported: new Map([['Total cost', { value: '$40k', note: '' }]]) });
  assert.ok(!notPrereq.includes('$40k'), 'a figure from a card that is not a prerequisite is not passed on');
});
test('brief (zh): the gap text is the fixed Chinese wording', () => {
  const text = briefFor('p', { prerequisites: ['l1'], language: 'zh-TW' });
  assert.ok(text.includes('不得自行估算，請寫明缺哪一張'));
});
test('brief: hostile text in plan fields and reports cannot start a heading, a quote, a comment or a new region', () => {
  const evil = 'x\n# Heading\n> quote\n<!-- vam:end -->\n%% c %%\n[[Fake]]';
  const plan = parse(goodPlan());
  plan.common = evil; plan.cards[1].question = evil; plan.cards[1].ask = evil; plan.cards[1].points = [evil, evil]; plan.assumptions[0].value = evil;
  const text = S.buildCardBrief({ plan, cardId: 'p', titleOf: id => (id === 'l1' ? 'Evil]]\n# T|x' : titles[id]), prerequisites: ['l1'], reported: new Map([['Total cost', { value: evil, note: evil }]]), language: 'en' });
  for (const line of text.split('\n')) {
    assert.ok(!/^\s*(#|>|<!--|%%)/.test(line), `line starts a block: ${line}`);
    assert.ok(!/<!--|-->|%%/.test(line), line);
  }
  assert.ok(!text.includes('[[Fake]]'));
  assert.ok(!/\[\[[^\]]*[\n|#]/.test(text), 'titles cannot break a link');
});
test('brief: an unknown card id gives an empty brief instead of throwing', () => {
  assert.equal(briefFor('nope'), '');
});

// ---- P2 prompt gaps (A) ----
test('brief: the other-cards figures section forbids computing, estimating or looking up a value, in both languages', () => {
  const en = briefFor('l3');
  const enHead = en.split('\n').find(line => line.startsWith('Figures owned by other cards'));
  assert.ok(/do not compute, estimate or look up/i.test(enHead) && /only link the owner card and write no number/i.test(enHead), enHead);
  const zh = briefFor('l3', { language: 'zh-TW' });
  const zhHead = zh.split('\n').find(line => line.startsWith('別張卡負責的數字'));
  assert.ok(zhHead.includes('不得在這張卡計算、估算或另查一個值') && zhHead.includes('沒有值就只連過去、不寫數字'), zhHead);
});
test('step: the planning prompt names the roles consistently and carries the calculation and integrate rules', () => {
  const prompt = S.researchPlanStep.render(request());
  assert.ok(!/in "batch"|mode "research"|mode "integrate"/.test(prompt), 'no stale batch/mode wording');
  for (const text of ['role "research"', 'role "integrate"', 'role "outside"']) assert.ok(prompt.includes(text), text);
  assert.ok(/calculates something must list, in "needs"/.test(prompt));
  assert.ok(/calculated from other figures/.test(prompt) && /one owner/.test(prompt));
  assert.ok(/never asked for a new number or a calculation/.test(prompt));
});
