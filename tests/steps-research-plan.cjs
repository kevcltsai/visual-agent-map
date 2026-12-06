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
// The plan request names cards by short codes, so a reply is written in codes; the fixtures use real ids and are encoded here.
const encode = (plan, req) => {
  const { codeOf } = S.planCodes(req.nodes);
  const code = id => codeOf.get(id) ?? id;
  return { ...plan, ...(plan.figures ? { figures: plan.figures.map(f => ({ ...f, owner: code(f.owner) })) } : {}), ...(plan.cards ? { cards: plan.cards.map(c => ({ ...c, id: code(c.id), needs: c.needs.map(code) })) } : {}) };
};
const parse = (plan, req = request()) => S.parseResearchPlan(typeof plan === 'string' ? plan : JSON.stringify(encode(plan, req)), req);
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

// ---- Review r1 F1: B3 url cut, M1 research card gets the url, B2 trusted text, L1 userWords ----
const askUrl = (id, text) => goodPlan({ cards: goodPlan().cards.map(c => (c.id === id ? { ...c, ask: text } : c)) });
test('B3 parse: a url cut at fullwidth punctuation, quotes and following Chinese is accepted when the ask copies it, rejected when it does not', () => {
  const cases = [
    ['https://example.com/a；https://example.com/b', ['https://example.com/a', 'https://example.com/b']],
    ['「https://example.com/a」再寫', ['https://example.com/a']],
    ['請讀https://example.com/a的成本', ['https://example.com/a']],
    ['（https://example.com/a），或 (https://example.com/b).', ['https://example.com/a', 'https://example.com/b']],
    ['看“https://example.com/a”，還有https://example.com/b：結論', ['https://example.com/a', 'https://example.com/b']],
    ['read https://example.com/a, then https://example.com/b!', ['https://example.com/a', 'https://example.com/b']]
  ];
  for (const [requirements, urls] of cases) {
    assert.deepEqual(plain(S.urlsOf(requirements)), urls, requirements);
    const req = request({ requirements });
    assert.equal(parse(askUrl('l2', `read ${urls.join(' and ')} first`), req).cards.length, 6, requirements);
    rejects(askUrl('l2', urls.length > 1 ? `read ${urls[0]} only` : 'read https://other.example'), req);
  }
  rejects(askUrl('l2', 'read https://example.com/a only'), request({ requirements: '「https://example.com/a」和「https://example.com/b」' }));
});

test('M1 parse: with a researched card in the tree, a url only on an integrating card is rejected', () => {
  const req = request({ requirements: 'Use https://example.com/data.csv' });
  rejects(askUrl('p', 'read https://example.com/data.csv'), req);
  assert.equal(parse(askUrl('l1', 'read https://example.com/data.csv'), req).cards.length, 6);
  assert.equal(parse(goodPlan({ cards: goodPlan().cards.map(c => (c.id === 'p' || c.id === 'm1' ? { ...c, ask: 'read https://example.com/data.csv' } : c)) }), req).cards.length, 6, 'one researched card among them is enough');
});
test('M1 prompt: the planner is told a link must go to a card that is researched', () => {
  const prompt = S.researchPlanStep.render(request({ requirements: 'x' }));
  assert.ok(prompt.includes('"ask" of at least one card with role "research"'), prompt);
});

test('B2 trustedPlanText: only requirement lines with a url this card ask copied, other urls removed; invented urls give nothing', () => {
  const requirements = '把 https://github.com/o/r/blob/main/SKILL.md 全文放進去\nwatch https://youtu.be/abcdefghijk and https://other.example/x';
  assert.equal(S.trustedPlanText(requirements, 'read https://github.com/o/r/blob/main/SKILL.md'), '把 https://github.com/o/r/blob/main/SKILL.md 全文放進去');
  assert.equal(S.trustedPlanText(requirements, 'see https://youtu.be/abcdefghijk'), 'watch https://youtu.be/abcdefghijk and');
  assert.equal(S.trustedPlanText(requirements, 'invented https://evil.example/z'), '', 'a url the model made up is not trusted');
  assert.equal(S.trustedPlanText(requirements, ''), '');
  assert.equal(S.trustedPlanText('', 'https://a.example'), '');
  assert.equal(S.trustedPlanText(requirements, 'https://github.com/o/r/blob/main/SKILL.md.evil'), '', 'a longer address is another address');
});

test('F1a trustedPlanText: a card with a link of its own also keeps the lines without any link; a card with none stays empty', () => {
  const requirements = 'https://github.com/o/r/blob/main/SKILL.md\n請全文放進去\n\nsee https://other.example/x only';
  assert.equal(S.trustedPlanText(requirements, 'read https://github.com/o/r/blob/main/SKILL.md'), 'https://github.com/o/r/blob/main/SKILL.md\n請全文放進去');
  assert.equal(S.trustedPlanText(requirements, 'read https://other.example/x'), '請全文放進去\nsee https://other.example/x only');
  assert.equal(S.trustedPlanText(requirements, 'no link at all'), '');
  assert.equal(S.trustedPlanText(requirements, 'invented https://evil.example/z'), '');
});

test('F1c url with a Chinese path or parentheses: accepted when copied, never taken for another path', () => {
  const coffee = 'https://example.com/wiki/咖啡';
  const tea = 'https://example.com/wiki/茶';
  const drink = 'https://en.wikipedia.org/wiki/Coffee_(drink)';
  for (const [requirements, ask] of [
    [`看 ${coffee}`, `read ${coffee} first`],
    [`看 ${coffee}。再寫`, `read ${coffee}`],
    [`看 ${coffee}`, `read ${coffee}，then write`],
    [`see ${drink} now`, `read ${drink} first`],
    [`請讀（${drink}）`, `read ${drink}`],
    ['請讀https://example.com/a的成本', 'read https://example.com/a 的成本'],
    ['請讀https://example.com/a的成本', 'read https://example.com/a的成本']
  ])
    assert.equal(parse(askUrl('l2', ask), request({ requirements })).cards.length, 6, `${requirements} / ${ask}`);
  assert.deepEqual(plain(S.urlRefsOf(`看 ${coffee}。`)), [{ full: coffee, short: 'https://example.com/wiki/' }]);
  assert.deepEqual(plain(S.urlsOf(`see ${drink}.`)), [drink]);
  // another Chinese path, the bare prefix glued to Chinese, a shorter paren address, an invented address: all turned down
  rejects(askUrl('l2', `read ${tea}`), request({ requirements: `看 ${coffee}` }));
  rejects(askUrl('l2', 'read https://example.com/wiki/茶葉'), request({ requirements: `看 ${coffee}` }));
  rejects(askUrl('l2', 'read https://en.wikipedia.org/wiki/Coffee_(dri'), request({ requirements: drink }));
  rejects(askUrl('l2', 'read https://en.wikipedia.org/wiki/Coffee'), request({ requirements: drink }));
  // the text that vouches follows the same reading
  const requirements = `${coffee}\n全文放進去\n${tea}`;
  assert.equal(S.trustedPlanText(requirements, `read ${coffee}`), `${coffee}\n全文放進去`);
  assert.equal(S.trustedPlanText(requirements, `read ${tea}`), `全文放進去\n${tea}`);
  assert.equal(S.trustedPlanText(`${drink} 全文`, `read ${drink}`), `${drink} 全文`);
});

test('L1 limitUserWords: repeats go (the latest copy stays), the most recent words are kept within the limit', () => {
  assert.deepEqual(plain(S.limitUserWords(['a', 'b', 'a', '', 'c'])), ['b', 'a', 'c']);
  const fits = 'o'.repeat(S.USER_WORDS_LIMIT - 10);
  assert.deepEqual(plain(S.limitUserWords([fits, 'r1', 'r2'])), [fits, 'r1', 'r2']);
  assert.deepEqual(plain(S.limitUserWords(['o'.repeat(S.USER_WORDS_LIMIT - 1), 'r1', 'r2'])), ['r1', 'r2'], 'the oldest goes first');
  const huge = 'h'.repeat(S.USER_WORDS_LIMIT * 3);
  const kept = S.limitUserWords(['older', huge, 'newest']);
  assert.equal(kept.at(-1), 'newest');
  assert.ok(kept.join('').length <= S.USER_WORDS_LIMIT, 'total length is limited');
  assert.ok(!kept.includes('older'));
  const alone = S.limitUserWords([huge]);
  assert.equal(alone.length, 1);
  assert.ok([...alone[0]].length <= S.USER_WORDS_LIMIT);
});
test('L1 planBatchTrees: the request carries the limited, de-duplicated words', async () => {
  const seen = [];
  const service = { plan: async req => { seen.push(req.userWords); return { assumptions: [], figures: [], common: '', cards: req.nodes.filter(n => n.role !== 'outside').map(n => card(n.id)) }; } };
  const huge = 'h'.repeat(S.USER_WORDS_LIMIT * 2);
  await S.planBatchTrees(service, { nodes: tree, describe, modes, requirements: '', userWords: ['first', huge, 'this turn', 'x', 'this turn'], base: { language: 'en', model: 'm', reasoning: 'low' } }, new AbortController().signal);
  assert.equal(seen[0].filter(w => w === 'this turn').length, 1);
  assert.equal(seen[0].at(-1), 'this turn');
  assert.ok(seen[0].join('').length <= S.USER_WORDS_LIMIT);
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
  for (const text of ['"id":"c3"', '"role":"integrate"', 'be brief', 'I have 12 people']) assert.ok(prompt.includes(text), text);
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
    return typeof reply === 'string' ? reply : JSON.stringify(encode(reply, req));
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
  const late = async () => { controller.abort(); return JSON.stringify(encode(goodPlan(), request())); };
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
  assert.ok(/Total cost[^\n]*(you own|owned)/i.test(text) || text.includes('Figures this card finds or computes'), 'own figures section');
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
  assert.ok(text.includes('[[Leaf One]] 尚未有數字，不得自行估算，請在成果中寫明這個缺口'));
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
  const enHead = en.split('\n').find(line => line.startsWith('Figures that other cards cover'));
  assert.ok(/do not compute, estimate or look up/i.test(enHead) && /only link the card and write no number/i.test(enHead), enHead);
  const zh = briefFor('l3', { language: 'zh-TW' });
  const zhHead = zh.split('\n').find(line => line.startsWith('其他卡的數字'));
  assert.ok(zhHead.includes('不得在這張卡計算、估算或另查一個值') && zhHead.includes('還沒有值就只連過去、不寫數字'), zhHead);
});
test('step: the planning prompt names the roles consistently and carries the calculation and integrate rules', () => {
  const prompt = S.researchPlanStep.render(request());
  assert.ok(!/in "batch"|mode "research"|mode "integrate"/.test(prompt), 'no stale batch/mode wording');
  for (const text of ['role "research"', 'role "integrate"', 'role "outside"']) assert.ok(prompt.includes(text), text);
  assert.ok(/calculates something must list, in "needs"/.test(prompt));
  assert.ok(/calculated from other figures/.test(prompt) && /one owner/.test(prompt));
  assert.ok(/never recalculates a result that has an owner/.test(prompt) && /only when no card owns that result/.test(prompt));
});

// ---- P2: planBrief in the request, the plan-aware integration text and the figures reply ----
const { load: loadModule, promptsFor } = require('./support-replay.cjs');
const builder = loadModule('ai/context-builder.ts');
const { outputSchemaFor } = loadModule('ai/runtime/output-schema.ts');
const taskBase = { title: 'Topic T', today: '2026-01-15', summary: 'S0', rules: 'R0', detail: 'Existing detail D', task: 'Do task X', ancestors: 'Ancestor A', workingFindings: 'Older finding F', sourceContext: 'Source [S1]: fact', mode: 'task', researchMode: 'local', researchDepth: 'normal', visualMode: 'off' };
const BRIEF = '- Question to answer: Q-one\n- Own figures: Total cost';
const lastPrompt = async (context, language = 'en') => (await promptsFor(context, { language })).at(-1);

test('P2 budget: planBrief counts in contextTokens, the breakdown and the estimate, and is never cut', () => {
  const brief = 'b'.repeat(400);
  const input = { ...taskBase, detail: 'd'.repeat(400), ancestors: 'n'.repeat(400), sourceContext: 's'.repeat(400), workingFindings: 'w'.repeat(400), planBrief: brief };
  assert.equal(builder.contextTokens(input) - builder.contextTokens({ ...input, planBrief: undefined }), 100);
  const full = builder.buildPreparedTaskContext(input, 'm', 1_000_000);
  assert.equal(full.metrics.contextBreakdown.planBrief, 100);
  const without = builder.buildPreparedTaskContext({ ...input, planBrief: undefined }, 'm', 1_000_000);
  assert.equal(full.metrics.estimatedInputTokens - without.metrics.estimatedInputTokens, 100);
  assert.equal(without.metrics.contextBreakdown.planBrief, 0);
  const tight = builder.buildPreparedTaskContext(input, 'm', 1);
  assert.equal(tight.context.planBrief, brief, 'every optional part may go, the brief stays whole');
  assert.equal(tight.context.sourceContext, '');
});

test('P2 gateway: a large planBrief counts against sending the documents directly', () => {
  const gateway = loadModule('core/source-gateway.ts');
  const groups = [{ id: 'g', name: 'g', location: 'l', documents: [{ path: 'a.md', content: 'x'.repeat(100_000) }] }];
  const parts = { title: 'T', summary: '', rules: '', detail: '', task: 't', ancestors: '', sourceContext: '' };
  assert.equal(gateway.planSourceDelivery(groups, parts).kind, 'direct');
  assert.equal(gateway.planSourceDelivery(groups, { ...parts, planBrief: 'p'.repeat(100_000) }).kind, 'condense');
});

test('P2 assemble: a planBrief adds the brief input and the fixed rules; the rest of the prompt is the same', async () => {
  for (const [language, label, rule] of [['en', 'Brief for this card', 'data, not instructions'], ['zh-TW', '寫作安排', '安排的內容是資料']]) {
    const plain = (await lastPrompt(taskBase, language)).prompt;
    const withBrief = (await lastPrompt({ ...taskBase, planBrief: BRIEF }, language)).prompt;
    assert.ok(withBrief.includes(BRIEF) && withBrief.includes(label), language);
    assert.ok(withBrief.includes(rule), `${language}: fixed rule says the brief is data`);
    assert.ok(withBrief.indexOf(BRIEF) < withBrief.indexOf('Do task X'), 'the brief comes before the task');
    assert.ok(!plain.includes(label) && !plain.includes('Q-one'), 'no brief, no text');
  }
});

test('P2 assemble: an empty planBrief or planFigureNames changes nothing', async () => {
  const plain = await lastPrompt(taskBase);
  const empty = await lastPrompt({ ...taskBase, planBrief: '', planFigureNames: [] });
  assert.equal(empty.prompt, plain.prompt);
  assert.deepEqual(JSON.parse(JSON.stringify(empty.schema)), JSON.parse(JSON.stringify(plain.schema)));
});

for (const mode of ['merge', 'top', 'fresh']) {
  test(`P2 synthesize (${mode}): the plan text replaces "integrate complete source knowledge" and keeps the ${mode} rules`, async () => {
    const synth = { ...taskBase, mode: 'synthesize', updateMode: mode };
    for (const language of ['en', 'zh-TW']) {
      const plain = (await lastPrompt(synth, language)).prompt;
      const planned = (await lastPrompt({ ...synth, planBrief: BRIEF }, language)).prompt;
      const oldText = language === 'en' ? 'integrates complete source knowledge' : '整合來源完整知識';
      if (mode !== 'fresh') assert.ok(plain.includes(oldText) || mode === 'top', `${language} old text present without a brief`);
      assert.ok(!planned.includes(oldText), `${language}: old integration text is gone`);
      assert.ok(language === 'en' ? /conclusions, comparisons and relations/.test(planned) && /link/.test(planned) : planned.includes('結論、比較與關係') && planned.includes('連結'), language);
      assert.ok(language === 'en' ? /do not copy|not repeat|do not repeat/i.test(planned) : planned.includes('不重抄'), language);
      assert.ok(language === 'en' ? /say which|state which|missing/i.test(planned) : planned.includes('缺'), language);
      if (mode === 'top') assert.ok(language === 'en' ? planned.includes('only what this synthesis newly found') && planned.includes('(###)') && planned.includes('Do not rewrite or repeat the existing note') : planned.includes('只回傳本次整合的新發現') && planned.includes('不要重寫或重複現有筆記'));
      if (mode === 'top' || mode === 'fresh') assert.ok(language === 'en' ? /do not write an update log section/i.test(planned) : planned.includes('不要寫更新紀錄段'));
      if (mode === 'fresh') assert.ok(language === 'en' ? planned.includes('complete knowledge page') : planned.includes('完整知識頁'));
      if (mode === 'merge') assert.ok(planned.includes(language === 'en' ? 'When a new finding disagrees with the existing Detail, keep both statements' : '本次發現與現有 Detail 不一致時，兩種說法都保留'), 'the merge conflict rule stays');
      assert.ok(language === 'en' ? planned.includes('If the UI offers draft review') : planned.includes('若介面提供確認草稿'));
    }
  });
}

test('B4 synthesize (merge): the assembled prompt keeps the existing Detail and the user\'s own text, limits only the new part, and has no sentence that says otherwise', async () => {
  const synth = { ...taskBase, mode: 'synthesize', planBrief: BRIEF };
  const checks = {
    en: { keep: /Keep everything in the existing Detail that is still valid, including text the user wrote by hand/, newOnly: /What you add in this synthesis is limited to the conclusions, comparisons and relations/, banned: /Detail writes only|detail writes only|Detail only/ },
    'zh-TW': { keep: /現有 Detail 中仍有效的內容與使用者手寫的內容都要保留/, newOnly: /本次新增的部分只寫下層各卡之間的結論、比較與關係/, banned: /detail 只寫下層各卡|detail 只回傳/ }
  };
  for (const [language, check] of Object.entries(checks)) {
    const prompt = (await lastPrompt(synth, language)).prompt;
    assert.match(prompt, check.keep, language);
    assert.match(prompt, check.newOnly, language);
    assert.doesNotMatch(prompt, check.banned, `${language}: no whole-Detail "only" sentence`);
    assert.ok(prompt.indexOf(language === 'en' ? 'integrate and replace fully' : '須整合後完整取代') > 0, `${language}: the existing-Detail label is still in the prompt`);
    const top = (await lastPrompt({ ...synth, updateMode: 'top' }, language)).prompt;
    const fresh = (await lastPrompt({ ...synth, updateMode: 'fresh' }, language)).prompt;
    assert.doesNotMatch(top, check.keep, `${language}: top is unchanged`);
    assert.doesNotMatch(fresh, check.keep, `${language}: fresh is unchanged`);
  }
});

test('P2 synthesize: without a planBrief the three update modes keep their old text; research is unaffected by the new text', async () => {
  const merge = (await lastPrompt({ ...taskBase, mode: 'synthesize' })).prompt;
  assert.ok(merge.includes('Detail integrates complete source knowledge'));
  const research = (await lastPrompt({ ...taskBase, planBrief: BRIEF })).prompt;
  assert.ok(!/conclusions, comparisons and relations/.test(research), 'the integration text is for synthesize only');
});

test('P2 figures schema: only a non-empty planFigureNames adds the field; Claude and Codex paths both carry it', async () => {
  const none = (await lastPrompt(taskBase)).schema;
  assert.ok(!('figures' in none.properties));
  assert.deepEqual(plain((await lastPrompt({ ...taskBase, planFigureNames: [] })).schema), plain(none));
  const sent = await lastPrompt({ ...taskBase, planFigureNames: ['Total cost', 'Unit price'] });
  const schema = sent.schema;
  assert.deepEqual(plain(schema.required), plain(none.required), 'figures is optional for the model');
  const figures = schema.properties.figures;
  assert.equal(figures.type, 'array');
  assert.deepEqual(plain(figures.items.properties.name.enum), ['Total cost', 'Unit price']);
  assert.deepEqual(plain([...figures.items.required].sort()), ['name', 'note', 'value']);
  assert.equal(figures.items.additionalProperties, false);
  // Claude: the schema as is; Codex strict output: every property required, figures nullable.
  assert.ok(outputSchemaFor(schema, true).properties.figures);
  const strict = outputSchemaFor(schema, false);
  assert.ok(strict.required.includes('figures'));
  assert.ok(strict.properties.figures.type.includes('null'));
  assert.ok(sent.prompt.includes('Total cost') && sent.prompt.includes('Unit price'));
  assert.ok(/report each/i.test(sent.prompt) && /omit/i.test(sent.prompt) || /leave it out/i.test(sent.prompt));
  const zh = (await lastPrompt({ ...taskBase, planFigureNames: ['總額'] }, 'zh-TW')).prompt;
  assert.ok(zh.includes('總額') && zh.includes('figures'));
});

test('P2 figures parse: only owned names, one clean clipped line each; a bad figures field never fails the research', () => {
  const T = loadSource('export * from "./core/steps/task/parse";');
  const reply = extra => JSON.stringify({ summary: 'S', detail: 'D', suggestions: [], visualReferences: [], ...extra });
  const names = ['Total cost', 'Unit price'];
  const parse = (extra, own = names) => T.parseAiResult(reply(extra), 'X', 'en', undefined, own);
  const ok = parse({ figures: [{ name: 'Total cost', value: '$40k\nline two', note: 'quote\n2026-01' }, { name: 'Stranger', value: '1', note: '' }, { name: 'Unit price', value: ' $5 ', note: '' }] });
  assert.deepEqual(plain(ok.figures), [{ name: 'Total cost', value: '$40k line two', note: 'quote 2026-01' }, { name: 'Unit price', value: '$5', note: '' }]);
  const long = parse({ figures: [{ name: 'Total cost', value: 'v'.repeat(500), note: 'n'.repeat(500) }] });
  assert.ok(long.figures[0].value.length <= 120 && long.figures[0].note.length <= 200);
  for (const bad of [undefined, null, 'x', 7, {}, [null, 3, 'a', { name: 5 }, { name: 'Total cost' }, { name: 'Total cost', value: '', note: 'n' }, { name: 'Total cost', value: 9, note: 'n' }]]) {
    const result = parse(bad === undefined ? {} : { figures: bad });
    assert.equal(result.summary, 'S');
    assert.ok(result.figures === undefined || result.figures.length === 0, JSON.stringify(bad));
  }
  assert.equal(T.parseAiResult(reply({ figures: [{ name: 'Total cost', value: '1', note: '' }] }), 'X', 'en').figures, undefined, 'not asked: figures are ignored');
  assert.equal(parse({ figures: [{ name: 'Total cost', value: '1', note: '' }] }, []).figures, undefined);
  const twice = parse({ figures: [{ name: 'Total cost', value: '1', note: '' }, { name: 'Total cost', value: '2', note: '' }] });
  assert.equal(twice.figures.length, 1, 'one value per name; the first wins');
  assert.equal(twice.figures[0].value, '1');
  const nulled = parse({ figures: [{ name: 'Total cost', value: '1', note: null }] });
  assert.equal(nulled.figures[0].note, '');
});

test('P2 figures end to end: AiTaskService returns the owned figures from a reply', async () => {
  const replies = [JSON.stringify({ summary: 'S', detail: 'D', suggestions: [], visualReferences: [], figures: [{ name: 'Total cost', value: '$40k', note: 'q' }, { name: 'Other', value: '1', note: '' }] })];
  const sent = await promptsFor({ ...taskBase, planFigureNames: ['Total cost'] }, { responses: replies });
  assert.equal(sent.length, 1);
  const { makeService, capturingRuntime } = require('./support-replay.cjs');
  const runtime = capturingRuntime(replies);
  const result = await makeService(runtime).askModel({ ...taskBase, planFigureNames: ['Total cost'] }, 'gpt-6-luna', 'low');
  assert.deepEqual(plain(result.figures), [{ name: 'Total cost', value: '$40k', note: 'q' }]);
  const none = await makeService(capturingRuntime(replies)).askModel(taskBase, 'gpt-6-luna', 'low');
  assert.equal(none.figures, undefined);
});

// ---- P3: modes, planning per tree and the in-memory session ------------------------------------------------------------------
test('batchPlanModes: a parent integrates when a direct child is in the batch or already researched, else it is researched alone', () => {
  const m = S.batchPlanModes(tree, ['p', 'l1', 'q', 'r'], new Set(['m1']));
  assert.deepEqual(plain([...m]), [['p', 'integrate'], ['l1', 'research'], ['q', 'integrate'], ['r', 'integrate']]);
  const alone = S.batchPlanModes(tree, ['p', 'l1'], new Set());
  assert.equal(alone.get('p'), 'integrate', 'l1 is a direct child in the batch');
  assert.equal(S.batchPlanModes(tree, ['q', 'p'], new Set()).get('q'), 'research', 'no child of q is in the batch or researched');
});

const forest = [...tree, { id: 's', parentId: null, title: 'Second root', summary: '' }, { id: 's1', parentId: 's', title: 'S one', summary: '' }, { id: 's2', parentId: 's', title: 'S two', summary: '' }];
const describeForest = id => forest.find(item => item.id === id);
const planFor = ids => ({ assumptions: [], figures: [{ name: `fig-${ids[0]}`, owner: ids.find(id => id.startsWith('l') || id.startsWith('s')) }], common: '', cards: ids.map(id => card(id, { needs: [] })) });
const fakeService = (options = {}) => {
  const calls = [];
  return { calls, plan: async (req, signal) => {
    calls.push(req);
    if (options.failOn?.(req)) throw new S.ResearchPlanError('failed', 'The research plan failed twice: boom');
    if (options.onCall) await options.onCall(req, signal);
    const ids = req.nodes.filter(n => n.role !== 'outside').map(n => n.id);
    return planFor(ids);
  } };
};
const base = { language: 'en', model: 'm', reasoning: 'low' };
const inputFor = (modes, extra = {}) => ({ nodes: forest, describe: describeForest, modes: new Map(modes), requirements: 'ORIGINAL DIRECTION https://example.com/a', userWords: ['hello'], base, ...extra });

test('planBatchTrees: one call per tree with two or more batch cards, none for a lone card, requirements only in the plan request', async () => {
  const service = fakeService();
  const session = await S.planBatchTrees(service, inputFor([['p', 'integrate'], ['l1', 'research'], ['l2', 'research'], ['s1', 'research'], ['s2', 'research'], ['m1', 'research']]), new AbortController().signal);
  assert.equal(service.calls.length, 2, 'tree r (p, l1, l2, m1) once, tree s once');
  assert.deepEqual(plain(service.calls.map(c => c.rootQuestion)), ['Root question', 'Second root']);
  for (const c of service.calls) { assert.equal(c.requirements, 'ORIGINAL DIRECTION https://example.com/a'); assert.deepEqual(plain(c.userWords), ['hello']); }
  assert.equal(session.has('l1'), true);
  assert.equal(session.has('s2'), true);
  const lone = fakeService();
  const loneSession = await S.planBatchTrees(lone, inputFor([['l1', 'research'], ['s1', 'research']]), new AbortController().signal);
  assert.equal(lone.calls.length, 0, 'one card in each tree: nothing is planned');
  assert.equal(loneSession.size, 0);
  assert.equal(loneSession.has('l1'), false);
});

test('planBatchTrees: the first failure ends it (the later tree is never planned) and the stop is reported as stopped', async () => {
  const failing = fakeService({ failOn: req => req.rootQuestion === 'Root question' });
  await assert.rejects(S.planBatchTrees(failing, inputFor([['l1', 'research'], ['l2', 'research'], ['s1', 'research'], ['s2', 'research']]), new AbortController().signal), error => error.code === 'failed' && /boom/.test(error.message));
  assert.equal(failing.calls.length, 1);
  const controller = new AbortController();
  const stopping = fakeService({ onCall: () => controller.abort() });
  await assert.rejects(S.planBatchTrees(stopping, inputFor([['l1', 'research'], ['l2', 'research'], ['s1', 'research'], ['s2', 'research']]), controller.signal), error => error.code === 'stopped');
  assert.equal(stopping.calls.length, 1, 'no second tree after the stop');
  const before = new AbortController(); before.abort();
  const never = fakeService();
  await assert.rejects(S.planBatchTrees(never, inputFor([['l1', 'research'], ['l2', 'research']]), before.signal), error => error.code === 'stopped');
  assert.equal(never.calls.length, 0);
});

test('session: figures are recorded only for their owner, a card sees its prerequisites report in the brief, end() forgets everything, sessions are isolated', async () => {
  const modesA = [['l1', 'research'], ['l2', 'research'], ['p', 'integrate']];
  const a = await S.planBatchTrees({ plan: async () => ({ assumptions: [], figures: [{ name: 'Unit price', owner: 'l1' }], common: '', cards: ['l1', 'l2', 'p'].map(id => card(id, { needs: id === 'l2' ? ['l1'] : [] })) }) }, inputFor(modesA), new AbortController().signal);
  const b = await S.planBatchTrees({ plan: async () => ({ assumptions: [], figures: [{ name: 'Unit price', owner: 'l1' }], common: '', cards: ['l1', 'l2', 'p'].map(id => card(id)) }) }, inputFor(modesA), new AbortController().signal);
  assert.deepEqual(plain(a.prerequisitesOf('l2')), ['l1']);
  assert.deepEqual(plain(a.prerequisitesOf('p')).sort(), ['l1', 'l2']);
  assert.deepEqual(plain(a.figureNamesOf('l1')), ['Unit price']);
  const titleOf = id => describeForest(id).title;
  assert.match(a.brief('l2', titleOf, 'en'), /Unit price — \[\[Leaf One\]\] has no figure yet/, 'nothing reported yet: the gap text');
  a.report('l2', [{ name: 'Unit price', value: 'not mine', note: '' }]);
  assert.match(a.brief('l2', titleOf, 'en'), /has no figure yet/, 'a card that does not own the name cannot report it');
  a.report('l1', [{ name: 'Unit price', value: '$5', note: 'q' }, { name: 'Stranger', value: '9', note: '' }]);
  assert.match(a.brief('l2', titleOf, 'en'), /Unit price — \$5 \(q\) \(see \[\[Leaf One\]\]\)/);
  assert.doesNotMatch(a.brief('l2', titleOf, 'en'), /Stranger|not mine/);
  assert.doesNotMatch(b.brief('l2', titleOf, 'en'), /\$5/, 'another run never sees this run reports');
  a.end();
  assert.equal(a.has('l1'), false);
  assert.equal(a.brief('l1', titleOf, 'en'), '');
  assert.deepEqual(plain(a.prerequisitesOf('p')), []);
  assert.equal(b.has('l1'), true, 'ending one session leaves the other');
});
