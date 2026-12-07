// Stored research plan (packet B): the lines of a plan block, reading them back with the user's edits, reusing a complete plan,
// merging a new plan so the user's lines win, and the brief of a card researched alone. Pure logic, in-memory ports, no vault.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./support-replay.cjs');

const S = loadSource(`
export * from "./core/steps/research-plan/step";
export * from "./core/research-plan";
export * from "./core/research-plan-block";
`);
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
// Arrays built inside the loaded source are from another realm: compare as plain data.
const deepEqual = (actual, expected, message) => assert.deepEqual(plain(actual), plain(expected), message);

// Tree: root r; leaves a, b (and c, a new card in some tests); i integrates a and b? No: keep it small, r -> a, b, c.
const tree = [
  { id: 'r', parentId: null, title: 'Cafe cost', summary: 'root' },
  { id: 'a', parentId: 'r', title: 'Rent', summary: '' },
  { id: 'b', parentId: 'r', title: 'Staff', summary: '' },
  { id: 'c', parentId: 'r', title: 'Beans', summary: '' }
];
const describe = id => tree.find(item => item.id === id);
const names = {
  link: id => `Notes/${id}|${describe(id).title}`,
  resolve: target => tree.find(item => `Notes/${item.id}|${item.title}` === target)?.id
};
const modesOf = (...ids) => new Map(ids.map(id => [id, 'research']));
const base = { language: 'en', model: 'm', reasoning: 'low' };
const card = (id, extra = {}) => ({ id, question: `Q ${id}`, points: [`p1 ${id}`, `p2 ${id}`], needs: [], ask: 'do it', links: [], ...extra });
const goodPlan = (extra = {}) => ({
  assumptions: [{ name: 'Area', value: '20 ping', from: 'editor' }, { name: 'Staff count', value: '3', from: 'user' }],
  figures: [{ name: 'Break-even cups', owner: 'a' }],
  common: 'Plain tone',
  cards: [card('a'), card('b', { needs: ['a'] })],
  ...extra
});
const opts = (extra = {}) => ({ isRoot: false, names, language: 'en', usable: () => true, ...extra });
const blockOf = (plan, id, extra = {}) => S.planBlockLines(plan, id, opts({ isRoot: id === 'r', ...extra }));

// In-memory notes: id -> lines. write gets the lines now and keeps what edit returns.
function setup(files = {}, { failWrite = [] } = {}) {
  const store = new Map(Object.entries(files));
  const log = { reads: 0, writes: [] };
  const ports = {
    names,
    read: id => { log.reads++; const lines = store.get(id); return lines === 'AMBIGUOUS' ? { kind: 'ambiguous' } : lines ? { kind: 'one', lines } : { kind: 'none' }; },
    write: (id, edit) => { if (failWrite.includes(id)) return false; log.writes.push(id); store.set(id, edit(store.get(id) ?? [])); }
  };
  return { store, log, ports };
}
function fakeService(plan) {
  const calls = [];
  return { calls, plan: async request => { calls.push(request); return typeof plan === 'function' ? plan(request) : plan; } };
}
const run = (service, ports, extra = {}) => S.planBatchTrees(service, { nodes: tree, describe, modes: modesOf('a', 'b'), requirements: '', userWords: [], base, blocks: ports, ...extra }, new AbortController().signal);
const briefOf = (session, id, language = 'en') => session.brief(id, x => describe(x).title, language);
const first = async (files = {}) => {
  const env = setup(files);
  const service = fakeService(goodPlan({ cards: [card('a'), card('b', { needs: ['a'] })] }));
  const session = await run(service, env.ports);
  return { env, service, session };
};

test('block text: a root block and a card block', () => {
  deepEqual(blockOf(goodPlan(), 'r'), [
    '> [!note]- Research plan',
    '> **Shared assumptions**',
    '> - Area: 20 ping (assumption)',
    '> - Staff count: 3',
    '> **Who owns each figure**',
    '> - Break-even cups → [[Notes/a|Rent]]'
  ]);
  deepEqual(blockOf(goodPlan(), 'b', { language: 'zh-TW' }), [
    '> [!note]- 研究企劃', '> **這張卡要回答**', '> Q b', '> **要點**', '> - p1 b', '> - p2 b', '> **先看這些卡**', '> - [[Notes/a|Rent]]'
  ]);
});

test('read back: writing then reading gives the same assumptions, figures, question, points and needs in every note language', () => {
  for (const language of ['en', 'zh-TW']) {
    const root = S.parsePlanBlock(blockOf(goodPlan(), 'r', { language }), names.resolve);
    deepEqual(plain(root.assumptions), plain(goodPlan().assumptions));
    deepEqual(plain(root.figures), [{ name: 'Break-even cups', owner: 'a' }]);
    assert.equal(root.shared, true);
    const own = S.parsePlanBlock(blockOf(goodPlan(), 'b', { language }), names.resolve);
    assert.equal(own.question, 'Q b');
    deepEqual(plain(own.points), ['p1 b', 'p2 b']);
    deepEqual(plain(own.needs), ['a']);
    deepEqual(plain(own.extra), []);
  }
  // A block written in one language reads when the labels are in the other one (a note kept across a language switch).
  const mixed = [...blockOf(goodPlan(), 'b', { language: 'zh-TW' }).slice(0, 3), '> **Points**', '> - another'];
  deepEqual(plain(S.parsePlanBlock(mixed, names.resolve).points), ['another']);
});

test('rule 1: a complete stored plan with no new requirements is used as stored: no call, no write, the user\'s edited values in the brief', async () => {
  const files = {
    r: blockOf(goodPlan(), 'r').map(line => line.replace('20 ping', '35 ping')),
    a: blockOf(goodPlan(), 'a'),
    b: blockOf(goodPlan(), 'b').map(line => line.replace('p2 b', 'my own point'))
  };
  const env = setup(files);
  const service = fakeService(goodPlan());
  const session = await run(service, env.ports);
  assert.equal(service.calls.length, 0);
  assert.equal(session.planCalls, 0);
  deepEqual(env.log.writes, []);
  const brief = briefOf(session, 'b');
  assert.match(brief, /Area: based on 35 ping \(assumption\)/);
  assert.match(brief, /my own point/);
  assert.match(brief, /Break-even cups — .*\[\[Staff|Rent\]\]|Break-even cups — \(see \[\[Rent\]\]\)/);
  deepEqual(session.prerequisitesOf('b'), ['a']);
});

test('rule 1 needs all four: shared section, outline on every batch card, usable figure owners, no new requirement text', async () => {
  const full = () => ({ r: blockOf(goodPlan(), 'r'), a: blockOf(goodPlan(), 'a'), b: blockOf(goodPlan(), 'b') });
  const calls = async (files, extra) => { const service = fakeService(goodPlan()); await run(service, setup(files).ports, extra); return service.calls.length; };
  assert.equal(await calls(full()), 0);
  assert.equal(await calls(full(), { requirements: 'also add parking' }), 1);
  assert.equal(await calls({ ...full(), r: undefined }), 1);
  assert.equal(await calls({ ...full(), b: undefined }), 1);
  assert.equal(await calls({ ...full(), b: ['> [!note]- Research plan', '> **This card answers**'] }), 1);
  assert.equal(await calls({ ...full(), r: full().r.map(line => line.replace('Rent', 'Gone').replace('Notes/a', 'Notes/zzz')) }), 1);
});

test('rule 2: one call with the stored plan as fixed input, reuse the registered figure names; the merge adds only what is missing', async () => {
  const files = { r: blockOf(goodPlan(), 'r'), a: blockOf(goodPlan(), 'a') };
  const env = setup(files);
  const service = fakeService(goodPlan({ assumptions: [{ name: 'Area', value: '99 ping', from: 'editor' }, { name: 'Rent per month', value: '60k', from: 'editor' }] }));
  const session = await run(service, env.ports);
  assert.equal(service.calls.length, 1);
  const request = service.calls[0];
  deepEqual(plain(request.existing.figures), [{ name: 'Break-even cups', owner: 'a' }]);
  deepEqual(plain(request.existing.cards.map(item => item.id)), ['a']);
  const prompt = S.researchPlanStep.render(request);
  assert.match(prompt, /Reuse every figure name it already registers/);
  const root = env.store.get('r');
  assert.ok(root.includes('> - Area: 20 ping (assumption)'));
  assert.ok(!root.some(line => line.includes('99 ping')));
  assert.ok(root.includes('> - Rent per month: 60k (assumption)'));
  deepEqual(env.store.get('a'), files.a);
  assert.ok(env.store.get('b').length > 0);
  assert.equal(session.has('b'), true);
});

test('rule 2: ask, links and common are this run\'s own and are not stored', async () => {
  const env = setup({});
  const session = await run(fakeService(goodPlan()), env.ports);
  assert.match(briefOf(session, 'a'), /Extra request:do it/);
  assert.match(briefOf(session, 'a'), /Plain tone/);
  assert.ok(![...env.store.values()].flat().some(line => line.includes('do it') || line.includes('Plain tone')));
});

test('F9: a plan that returns another value, owner or points does not win over the user\'s lines', async () => {
  const files = { r: blockOf(goodPlan(), 'r'), a: blockOf(goodPlan(), 'a'), b: blockOf(goodPlan(), 'b') };
  files.r = files.r.map(line => line.replace('→ [[Notes/a|Rent]]', '→ [[Notes/b|Staff]]'));
  const env = setup(files);
  const different = goodPlan({ assumptions: [{ name: 'Area', value: '1 ping', from: 'user' }], figures: [{ name: 'Break-even cups', owner: 'a' }], cards: [card('a', { points: ['x1', 'x2'], question: 'Other?' }), card('b', { points: ['y1', 'y2'], question: 'Other?' }), card('c')] });
  const session = await run(fakeService(different), env.ports, { modes: modesOf('a', 'b', 'c'), requirements: 'new text' });
  deepEqual(env.store.get('a'), files.a);
  deepEqual(env.store.get('b'), files.b);
  deepEqual(session.figureNamesOf('b'), ['Break-even cups']);
  deepEqual(session.figureNamesOf('a'), []);
  assert.match(briefOf(session, 'a'), /Q a/);
  assert.doesNotMatch(briefOf(session, 'a'), /Other\?|x1/);
  assert.match(briefOf(session, 'a'), /Area: based on 20 ping/);
});

test('rule 3 / F10: a free-text line is followed (root: common requirement, card: point) and more than 6 points all reach the prompts', async () => {
  const eight = Array.from({ length: 8 }, (_, index) => `point ${index + 1}`);
  const files = {
    r: [...blockOf(goodPlan(), 'r'), '> Always answer in metric units', '> **Notes**', '> - keep it cheap'],
    a: [...blockOf(goodPlan(), 'a').slice(0, 3), '> **Points**', ...eight.map(point => `> - ${point}`), '> a loose line of mine'],
    b: blockOf(goodPlan(), 'b')
  };
  const env = setup(files);
  const service = fakeService(goodPlan());
  const session = await run(service, env.ports, { requirements: 'again' });
  assert.equal(service.calls.length, 1);
  const prompt = S.researchPlanStep.render(service.calls[0]);
  for (const text of [...eight, 'a loose line of mine', 'Always answer in metric units', 'keep it cheap']) assert.ok(prompt.includes(text), text);
  const brief = briefOf(session, 'a');
  for (const text of [...eight, 'a loose line of mine', 'Always answer in metric units', 'keep it cheap']) assert.ok(brief.includes(text), text);
  deepEqual(env.store.get('r').slice(0, files.r.length), files.r);
});

test('F11 / rule 3: a new value replaces an assumption only when the requirements state it and the line is as when sent', async () => {
  const files = () => ({ r: blockOf(goodPlan(), 'r'), a: blockOf(goodPlan(), 'a'), b: blockOf(goodPlan(), 'b') });
  const newValue = goodPlan({ assumptions: [{ name: 'Staff count', value: '5', from: 'user', quote: 'We will have 5 staff' }] });
  // stated in the requirements: only the value changes
  let env = setup(files());
  await run(fakeService(newValue), env.ports, { requirements: 'We will have 5 staff' });
  deepEqual(env.store.get('r'), files().r.map(line => line.replace('Staff count: 3', 'Staff count: 5')));
  // only said earlier in the conversation: not replaced
  env = setup(files());
  await run(fakeService(newValue), env.ports, { requirements: 'also parking', userWords: ['5 staff'] });
  deepEqual(env.store.get('r'), files().r);
  // the line was edited by the user after the plan was sent: the user's line stays
  env = setup(files());
  const original = env.store.get('r');
  const write = env.ports.write;
  env.ports.write = (id, edit) => { if (id === 'r') env.store.set('r', original.map(line => line.replace('Staff count: 3', 'Staff count: 4'))); return write(id, edit); };
  await run(fakeService(newValue), env.ports, { requirements: 'We will have 5 staff' });
  assert.ok(env.store.get('r').includes('> - Staff count: 4'));
  // an assumption of the editor changed by the model is never replaced
  env = setup(files());
  await run(fakeService(goodPlan({ assumptions: [{ name: 'Area', value: '40 ping', from: 'editor' }] })), env.ports, { requirements: '40 ping please' });
  deepEqual(env.store.get('r'), files().r);
});

test('F12 / rule 6: an owner card that was deleted or moved to another tree triggers a new owner line and keeps the old one; an owner that integrates is kept', async () => {
  const gone = blockOf(goodPlan(), 'r').map(line => line.replace('Notes/a|Rent', 'Notes/zzz|Deleted'));
  const files = { r: gone, a: blockOf(goodPlan(), 'a'), b: blockOf(goodPlan(), 'b') };
  const env = setup(files);
  const service = fakeService(goodPlan({ figures: [{ name: 'Break-even cups', owner: 'b' }] }));
  const session = await run(service, env.ports);
  assert.equal(service.calls.length, 1);
  assert.equal(service.calls[0].existing.figures[0].owner, null);
  deepEqual(env.store.get('r'), [...gone, '> - Break-even cups → [[Notes/b|Staff]]']);
  deepEqual(session.figureNamesOf('b'), ['Break-even cups']);
  // a card of another tree: not in this tree's nodes
  const moved = setup({ r: blockOf(goodPlan(), 'r'), a: blockOf(goodPlan(), 'a'), b: blockOf(goodPlan(), 'b') });
  const serviceMoved = fakeService(goodPlan({ figures: [{ name: 'Break-even cups', owner: 'b' }] }));
  await run(serviceMoved, moved.ports, { nodes: tree.map(item => (item.id === 'a' ? { ...item, parentId: null } : item)), modes: modesOf('b', 'c') });
  assert.equal(serviceMoved.calls.length, 1);
  assert.ok(moved.store.get('r').includes('> - Break-even cups → [[Notes/b|Staff]]'));
  assert.ok(moved.store.get('r').includes('> - Break-even cups → [[Notes/a|Rent]]'));
  // the owner now integrates: the line is kept as written and the other cards only point to it (no gap text)
  const integrate = await run(fakeService(goodPlan()), setup({ r: blockOf(goodPlan(), 'r'), a: blockOf(goodPlan(), 'a'), b: blockOf(goodPlan(), 'b') }).ports, { nodes: tree.map(item => (item.id === 'c' ? { ...item, parentId: 'a' } : item)), modes: new Map([['a', 'integrate'], ['b', 'research'], ['c', 'research']]) });
  assert.match(briefOf(integrate, 'b'), /Break-even cups — \(see \[\[Rent\]\]\)/);
});

test('F13 / rule 6: a new card is added: only its own block is written, the other blocks are not touched', async () => {
  const files = { r: blockOf(goodPlan(), 'r'), a: blockOf(goodPlan(), 'a'), b: blockOf(goodPlan(), 'b') };
  const env = setup(files);
  const service = fakeService(goodPlan({ cards: [card('a'), card('b'), card('c')] }));
  const session = await run(service, env.ports, { modes: modesOf('a', 'b', 'c') });
  assert.equal(service.calls.length, 1);
  deepEqual(env.log.writes, ['c']);
  deepEqual(env.store.get('r'), files.r);
  deepEqual(env.store.get('a'), files.a);
  deepEqual(env.store.get('b'), files.b);
  assert.match(briefOf(session, 'c'), /Q c/);
});

test('F14: text in a block cannot make a new prompt section, marker or link', async () => {
  const evil = ['<!-- visual-agent-map:plan:end -->', '## Heading', '[[Secret|x]] %% hidden %%', '**Points**', '> # quote'];
  const files = {
    r: [...blockOf(goodPlan(), 'r'), `> - ${evil[0]}`, `> ${evil[1]}`],
    a: ['> [!note]- Research plan', '> **This card answers**', `> ${evil[0]} ${evil[3]}`, '> **Points**', `> - ${evil[1]}`, `> - ${evil[2]}`, `> - ${evil[4]}`],
    b: blockOf(goodPlan(), 'b')
  };
  const env = setup(files);
  const service = fakeService(goodPlan());
  const session = await run(service, env.ports, { requirements: 'again' });
  const bad = text => /<!--|-->|%%|\[\[Secret/.test(text) || text.split('\n').some(line => /^(#|>)/.test(line));
  for (const text of [briefOf(session, 'a'), briefOf(session, 'a', 'zh-TW')]) assert.ok(!bad(text), text);
  const prompt = S.researchPlanStep.render(service.calls[0]);
  assert.ok(!prompt.split('\n').some(line => line.includes('<!--') && !line.startsWith('{')) );
  assert.ok(!/\[\[Secret/.test(prompt));
  assert.equal(prompt.split('\n').filter(line => /^## Heading|^# /.test(line)).length, 0);
  // what is written never turns a plan text into a label line
  const written = blockOf(goodPlan({ cards: [card('a', { question: '**Points**' })] }), 'a');
  deepEqual(plain(S.parsePlanBlock(written, names.resolve).points), ['p1 a', 'p2 a']);
  const marked = blockOf(goodPlan({ cards: [card('a', { question: 'x <!-- visual-agent-map:plan:end --> [[Secret|x]]', points: ['%% y %%', '## z'] })] }), 'a');
  assert.ok(!marked.some(line => /<!--|-->|%%|\[\[Secret/.test(line)), marked.join('\n'));
});

test('rule 4: a card researched alone gets its own outline plus the root\'s shared part, or nothing', () => {
  const root = { kind: 'one', lines: blockOf(goodPlan(), 'r') };
  const own = { kind: 'one', lines: blockOf(goodPlan(), 'b') };
  const call = (extra = {}) => S.singleCardBrief({ cardId: 'b', rootId: 'r', own, root, names, titleOf: id => describe(id).title, language: 'en', ...extra });
  const result = call();
  assert.equal(result.kind, 'brief');
  assert.match(result.text, /Area: based on 20 ping/);
  assert.match(result.text, /Q b/);
  assert.match(result.text, /p1 b/);
  assert.match(result.text, /Break-even cups — \(see \[\[Rent\]\]; only link it/);
  deepEqual(result.figureNames, []);
  deepEqual(plain(call({ cardId: 'a', own: { kind: 'one', lines: blockOf(goodPlan(), 'a') } }).figureNames), ['Break-even cups']);
  // no outline but a shared root part: the shared part alone
  const shared = call({ own: { kind: 'none' } });
  assert.match(shared.text, /Area: based on 20 ping/);
  assert.doesNotMatch(shared.text, /Question to answer/);
  // an outline but no root block
  assert.match(call({ root: { kind: 'none' } }).text, /Q b/);
  deepEqual(call({ own: { kind: 'none' }, root: { kind: 'none' } }), { kind: 'none' });
  deepEqual(call({ own: { kind: 'ambiguous' } }), { kind: 'ambiguous', id: 'b' });
  deepEqual(call({ root: { kind: 'ambiguous' } }), { kind: 'ambiguous', id: 'r' });
  // the root itself
  const asRoot = S.singleCardBrief({ cardId: 'r', rootId: 'r', own: root, root, names, titleOf: id => describe(id).title, language: 'en' });
  assert.equal(asRoot.kind, 'brief');
});

test('rule 5: two blocks in one note: 0 calls, 0 writes, the error names the card', async () => {
  const env = setup({ r: blockOf(goodPlan(), 'r'), b: 'AMBIGUOUS' });
  const service = fakeService(goodPlan());
  await assert.rejects(run(service, env.ports), error => error.name === 'ResearchPlanError' && error.code === 'ambiguous' && error.detail === 'b' && /Staff/.test(error.message));
  assert.equal(service.calls.length, 0);
  deepEqual(env.log.writes, []);
});

test('rule 5: a missing marker leaves the lines of the block usable; both markers gone leaves no plan', () => {
  // the caller (packet A) hands over the quoted lines next to a marker; here they are simply lines
  const lines = blockOf(goodPlan(), 'b');
  assert.equal(S.parsePlanBlock(lines.slice(1), names.resolve).question, 'Q b');
  // plain text with no label at all is the user's text: a card reads it as points, and it has no shared part
  const text = S.parsePlanBlock(['just a note'], names.resolve);
  assert.equal(text.shared, false);
  deepEqual(plain(text.extra), ['just a note']);
});

test('rule 6: a figure that points outside the tree is ignored, a need outside the batch is ignored', async () => {
  const files = { r: blockOf(goodPlan(), 'r'), a: blockOf(goodPlan(), 'a'), b: blockOf(goodPlan({ cards: [card('a'), card('b', { needs: ['c'] })] }), 'b') };
  const session = await run(fakeService(goodPlan()), setup(files).ports);
  deepEqual(session.prerequisitesOf('b'), []);
});

test('rule 7: the blocks are written after every tree is planned and before the run starts; a stop writes nothing; a failed write is reported and the run goes on', async () => {
  const stopped = new AbortController();
  const env = setup({});
  const service = { calls: [], plan: async () => { stopped.abort(); return goodPlan(); } };
  await assert.rejects(S.planBatchTrees(service, { nodes: tree, describe, modes: modesOf('a', 'b'), requirements: '', userWords: [], base, blocks: env.ports }, stopped.signal), error => error.code === 'stopped');
  deepEqual(env.log.writes, []);
  const failing = setup({}, { failWrite: ['r'] });
  const session = await run(fakeService(goodPlan()), failing.ports);
  deepEqual(session.unsaved, ['r']);
  deepEqual(failing.log.writes.sort(), ['a', 'b']);
  assert.equal(session.has('a'), true);
  assert.match(briefOf(session, 'a'), /Area: based on 20 ping/);
  // the plan failing writes nothing either
  const broken = setup({});
  await assert.rejects(run({ plan: async () => { throw new S.ResearchPlanError('failed', 'x'); } }, broken.ports));
  deepEqual(broken.log.writes, []);
});

test('first run: the cards get their outline, the root the shared part; the run uses what was written', async () => {
  const { env, service, session } = await first();
  assert.equal(service.calls.length, 1);
  assert.equal(service.calls[0].existing, undefined);
  deepEqual([...env.store.keys()].sort(), ['a', 'b', 'r']);
  assert.ok(env.store.get('r').includes('> **Shared assumptions**'));
  assert.ok(env.store.get('b').includes('> - [[Notes/a|Rent]]'));
  deepEqual(session.prerequisitesOf('b'), ['a']);
  // the second run, nothing new: reused, no call
  const again = fakeService(goodPlan());
  const second = await run(again, env.ports);
  assert.equal(again.calls.length, 0);
  deepEqual(session.userTextOf('a'), second.userTextOf('a'));
});

test('without ports planBatchTrees plans as before and stores nothing', async () => {
  const service = fakeService(goodPlan());
  const session = await S.planBatchTrees(service, { nodes: tree, describe, modes: modesOf('a', 'b'), requirements: '', userWords: [], base }, new AbortController().signal);
  assert.equal(service.calls.length, 1);
  assert.equal(service.calls[0].existing, undefined);
  assert.equal(session.has('a'), true);
  deepEqual(session.unsaved, []);
});

test('0d: a figure name with an arrow reads back as the name written, in this run and in the next one, with no second line', async () => {
  const named = ['Net → gross', 'x→', 'Cost →', '→ lead', '**Bold → name**', 'a  →  b', 'A → B → C'];
  for (const name of named) {
    const env = setup();
    const service = fakeService(goodPlan({ figures: [{ name, owner: 'a' }] }));
    const first = await run(service, env.ports);
    const stored = S.cleanPlanField(name.replace(/^\*\*(.*)\*\*$/, '$1'), 80);
    deepEqual(first.figureNamesOf('a'), [stored], name);
    // The next run with a new requirement asks again and offers the same name: the line is not added twice.
    const second = await run(service, env.ports, { requirements: 'new wish' });
    deepEqual(second.figureNamesOf('a'), [stored], name);
    assert.equal(env.store.get('r').filter(line => line.includes('[[')).length, 1, name);
    const third = await run(fakeService(goodPlan({ figures: [] })), env.ports);
    deepEqual(third.figureNamesOf('a'), [stored], name);
  }
});

// ---- review round 8, R8-2: a new value replaces the user's one only on the user's own words from THIS request ----------------------
const ZH = { name: '坪數', stored: '20坪' };
const zhFiles = () => { const plan = goodPlan({ assumptions: [{ name: ZH.name, value: ZH.stored, from: 'user' }] }); return { r: blockOf(plan, 'r'), a: blockOf(plan, 'a'), b: blockOf(plan, 'b') }; };
const zhPlan = (extra = {}) => goodPlan({ assumptions: [{ name: ZH.name, value: '30 坪', from: 'user', ...extra }] });

test('R8-2: 「坪數改成30坪」 with the planner value `30 坪` and the user\'s words as quote replaces the line, and the new value reaches every card brief', async () => {
  const env = setup(zhFiles());
  const session = await run(fakeService(zhPlan({ quote: '坪數改成30坪' })), env.ports, { requirements: '坪數改成30坪' });
  assert.ok(env.store.get('r').includes('> - 坪數: 30 坪'));
  assert.ok(!env.store.get('r').some(line => line.includes('20坪')));
  for (const id of ['a', 'b']) { assert.match(briefOf(session, id), /30 坪/, id); assert.doesNotMatch(briefOf(session, id), /20坪/, id); }
});

test('R8-2: the quote may differ from the requirements only in whitespace and full-width characters', async () => {
  for (const [requirements, quote] of [['請把 坪數 改成 30坪 。', '坪數改成30坪'], ['坪數改成３０坪', '坪數 改成 30 坪'], ['Set the\nseat count to 30 now', 'Set the seat count']]) {
    const english = requirements.startsWith('Set');
    const files = english ? { r: blockOf(goodPlan({ assumptions: [{ name: 'Seats', value: '20', from: 'user' }] }), 'r') } : zhFiles();
    const plan = english ? goodPlan({ assumptions: [{ name: 'Seats', value: '30', from: 'user', quote }] }) : zhPlan({ quote });
    const env = setup(files);
    await run(fakeService(plan), env.ports, { requirements });
    assert.ok(env.store.get('r').includes(english ? '> - Seats: 30' : '> - 坪數: 30 坪'), requirements);
  }
});

test('R8-2: no quote, a quote from old chat words, a quote from the block, an invented quote or a quote from an editor line never replaces the line, and every refusal is in session.settings', async () => {
  const cases = {
    'no quote': { extra: {}, requirements: '坪數改成30坪' },
    'empty quote': { extra: { quote: '' }, requirements: '坪數改成30坪' },
    'quote from old chat words': { extra: { quote: '坪數改成30坪' }, requirements: '也要停車位', userWords: ['坪數改成30坪'] },
    'quote from the block text': { extra: { quote: '坪數: 20坪' }, requirements: '也要停車位' },
    'invented quote': { extra: { quote: '店面改成三十坪就好' }, requirements: '坪數改成30坪' },
    'from editor': { extra: { quote: '坪數改成30坪', from: 'editor' }, requirements: '坪數改成30坪' }
  };
  for (const [name, { extra, requirements, userWords = [] }] of Object.entries(cases)) {
    const env = setup(zhFiles());
    const session = await run(fakeService(zhPlan(extra)), env.ports, { requirements, userWords });
    deepEqual(env.store.get('r'), zhFiles().r, name);
    assert.match(briefOf(session, 'a'), /20坪/, name);
    assert.doesNotMatch(briefOf(session, 'a'), /30 坪/, name);
    deepEqual(session.settings, [{ name: '坪數', wanted: '30 坪', was: '20坪', used: '20坪' }], name);
  }
});

test('R9-1: a quote that is only a number, a value with its unit, or a single word is the user\'s own words from this request and replaces the line', async () => {
  const cases = {
    'a number only': { quote: '30', requirements: '坪數改成30坪' },
    'value and unit only': { quote: '30坪', requirements: '坪數改成30坪' },
    'a single word': { quote: 'parking', requirements: 'we need parking' }
  };
  for (const [name, { quote, requirements }] of Object.entries(cases)) {
    const env = setup(zhFiles());
    const session = await run(fakeService(zhPlan({ quote })), env.ports, { requirements });
    assert.ok(env.store.get('r').includes('> - 坪數: 30 坪'), name);
    assert.match(briefOf(session, 'a'), /30 坪/, name);
    deepEqual(session.settings, [{ name: '坪數', wanted: '30 坪', was: '20坪', used: '30 坪' }], name);
  }
});

// The advisor's table: [requirements, assumption name, stored value, value the planner returns, quote, option, stored line after, shown as].
// "changed" = the new value is used, "kept" = the stored value stays, none = nothing to show.
const TABLE = [
  ['改成30坪', '坪數', '20坪', '30坪', '改成30坪', '', '30坪', 'changed'],
  ['坪數30坪', '坪數', '20坪', '30坪', '坪數30坪', '', '30坪', 'changed'],
  ['人力改3人', '人力', '2人', '3人', '人力改3人', '', '3人', 'changed'],
  ['Seats:30', 'Seats', '20', '30', 'Seats:30', '', '30', 'changed'],
  ['30坪', '坪數', '20坪', '30坪', '30坪', '', '30坪', 'changed'],
  ['坪數改成30坪', '坪數', '20坪', '30坪', '30坪', '', '30坪', 'changed'],
  ['坪數改30坪、人力3人', '坪數', '20坪', '30坪', '坪數改30坪', '', '30坪', 'changed'],
  ['坪數改30坪、人力3人', '人力', '2人', '3人', '人力3人', '', '3人', 'changed'],
  ['30 seats, 3 staff', 'Staff', '2', '3', '3 staff', '', '3', 'changed'],
  ['不要改成30坪', '坪數', '20坪', '20坪', '', '', '20坪', 'none'],
  ['不要改成30坪', '坪數', '20坪', '30坪', '改成30坪', '', '30坪', 'changed'],
  ['30坪會比較好嗎？', '坪數', '20坪', '20坪', '', '', '20坪', 'none'],
  ['30坪會比較好嗎？', '坪數', '20坪', '30坪', '30坪會比較好嗎', '', '30坪', 'changed'],
  ['預算抓十五人的薪水', '人力', '3人', '五人', '五人', '', '五人', 'changed'],
  ['附近30坪的店租多少', '坪數', '20坪', '30坪', '附近30坪的店租', '', '30坪', 'changed'],
  ['坪數維持20坪', '坪數', '20坪', '20 坪', '坪數維持20坪', '', '20坪', 'none'],
  ['坪數改成３０坪', '坪數', '20坪', '30坪', '坪數改成30坪', '', '30坪', 'changed'],
  ['Ｓｅａｔｓ：３０', 'Seats', '20', '30', 'Seats: 30', '', '30', 'changed'],
  ['人力改3人', '坪數', '20坪', '30坪', '人力改3人', '', '30坪', 'changed'],
  ['也要停車位', '坪數', '20坪', '30坪', '坪數改成30坪', 'oldchat', '20坪', 'kept'],
  ['也要停車位', '坪數', '20坪', '30坪', '', '', '20坪', 'kept'],
  ['也要停車位', '坪數', '20坪', '30坪', '坪數: 20坪', '', '20坪', 'kept'],
  ['坪數改成30坪', '坪數', '20坪', '30坪', '坪數改成30坪', 'editor', '20坪', 'kept'],
  ['坪數改成30坪', '坪數', '20坪', '30坪', '', '', '20坪', 'kept'],
  ['坪數改成30坪', '坪數', '20坪', '30坪', '坪數改成30坪', 'edited', '25坪', 'kept'],
  ['Set seats to 30', 'Seats', '20', '30', 'Set seats to 30', '', '30', 'changed']
];
test('R9-1: the table of short requests, full-width forms, several settings, unchanged values, old chat, editor lines and a line edited while planning ran', async () => {
  for (const [requirements, name, stored, wanted, quote, option, line, shown] of TABLE) {
    const label = `${requirements} | ${name} ${stored} -> ${wanted} | quote ${quote || '(empty)'} ${option}`;
    const mk = (value, extra = {}) => goodPlan({ assumptions: [{ name, value, from: 'user', ...extra }] });
    const files = { r: blockOf(mk(stored), 'r'), a: blockOf(mk(stored), 'a'), b: blockOf(mk(stored), 'b') };
    // The second assumption of the several-settings request sits in the stored block too.
    if (requirements === '坪數改30坪、人力3人') files.r = blockOf(goodPlan({ assumptions: [{ name: '坪數', value: '20坪', from: 'user' }, { name: '人力', value: '2人', from: 'user' }] }), 'r');
    const env = setup(files);
    const plan = mk(wanted, { quote, ...(option === 'editor' ? { from: 'editor' } : {}) });
    const service = fakeService(() => { if (option === 'edited') env.store.set('r', files.r.map(text => text.replace(stored, '25坪'))); return plan; });
    const session = await run(service, env.ports, { requirements, userWords: option === 'oldchat' ? ['坪數改成30坪'] : [] });
    const lineOf = env.store.get('r').find(text => text.startsWith(`> - ${name}: `)).slice(`> - ${name}: `.length);
    assert.equal(lineOf.replace(/\s+/g, ''), line, label);
    const entry = session.settings[0];
    if (shown === 'none') assert.equal(entry, undefined, label);
    else {
      assert.ok(entry, label);
      deepEqual(entry, { name, wanted, was: stored, used: lineOf }, label);
      assert.equal(S.settingTaken(entry), shown === 'changed', label);
    }
  }
});

test('R8-2: a line the user changed while the plan was being made is not replaced, even with a good quote', async () => {
  const env = setup(zhFiles());
  const service = fakeService(() => { env.store.set('r', zhFiles().r.map(line => line.replace('20坪', '25坪'))); return zhPlan({ quote: '坪數改成30坪' }); });
  const session = await run(service, env.ports, { requirements: '坪數改成30坪' });
  assert.ok(env.store.get('r').includes('> - 坪數: 25坪'));
  assert.match(briefOf(session, 'a'), /25坪/);
});

test('R8-2: only a request with a stored plan carries quotes: the first plan\'s schema and parse are as before', () => {
  const nodes = S.buildResearchPlanNodes(tree, describe, modesOf('a', 'b'), 'r');
  const { codeOf } = S.planCodes(nodes);
  const request = (extra = {}) => ({ rootQuestion: 'Cafe', nodes, requirements: '坪數改成30坪', userWords: [], language: 'en', model: 'm', reasoning: 'low', ...extra });
  const reply = quote => JSON.stringify({ assumptions: [{ name: '坪數', value: '30 坪', from: 'user', ...(quote === undefined ? {} : { quote }) }], figures: [], common: '', cards: ['a', 'b'].map(id => ({ ...card(id), id: codeOf.get(id) })) });
  assert.equal('quote' in S.RESEARCH_PLAN_SCHEMA.properties.assumptions.items.properties, false);
  assert.throws(() => S.researchPlanStep.parse(reply('坪數改成30坪'), request()), error => error.code === 'invalid');
  assert.equal(S.researchPlanStep.parse(reply(), request()).assumptions[0].quote, undefined);
  const existing = { assumptions: [{ name: '坪數', value: '20坪', from: 'user' }], figures: [], userCommon: [], cards: [] };
  assert.deepEqual(plain(S.RESEARCH_PLAN_EXISTING_SCHEMA.properties.assumptions.items.required), ['name', 'value', 'from', 'quote']);
  assert.equal(S.researchPlanStep.parse(reply('坪數改成30坪'), request({ existing })).assumptions[0].quote, '坪數改成30坪');
  assert.equal(S.researchPlanStep.parse(reply(''), request({ existing })).assumptions[0].quote, '');
  assert.match(S.researchPlanStep.render(request({ existing })), /has a "quote"/);
  assert.doesNotMatch(S.researchPlanStep.render(request()), /has a "quote"/);
});

// ---- review round 7, M3: an edit made while the plan is made counts even when the merge adds nothing to that card -----------------
test('M3: a point the user edits while the plan is being made reaches the brief of the card the merge adds nothing to', async () => {
  const files = { r: blockOf(goodPlan(), 'r'), a: blockOf(goodPlan(), 'a'), b: blockOf(goodPlan(), 'b') };
  const env = setup(files);
  const service = fakeService(() => {
    env.store.set('a', files.a.map(line => line.replace('p1 a', 'EDITED WHILE PLANNING')));
    return goodPlan();
  });
  const session = await run(service, env.ports, { requirements: 'again' });
  assert.equal(service.calls.length, 1);
  assert.match(briefOf(session, 'a'), /EDITED WHILE PLANNING/);
  assert.doesNotMatch(briefOf(session, 'a'), /p1 a/);
  assert.equal(env.log.writes.length, 0, 'nothing was added, so nothing is written');
});

test('R8-2: the service sends the schema with a quote only for a request with a stored plan, on the retry too', async () => {
  const V = loadSource('export * from "./core/research-plan-service";\nexport * from "./core/steps/research-plan/step";');
  const sent = [];
  const runner = async (input, signal, prepared) => { sent.push(prepared.step.schema); return '{}'; };
  const service = new V.ResearchPlanService(runner);
  const planNodes = [{ id: 'r', title: 'Cafe', summary: '', parentId: null, depth: 0, role: 'outside' }, { id: 'a', title: 'Rent', summary: '', parentId: 'r', depth: 1, role: 'research' }];
  const request = { rootQuestion: 'Cafe', nodes: planNodes, requirements: '', userWords: [], language: 'en', model: 'm', reasoning: 'low' };
  const existing = { assumptions: [], figures: [], userCommon: [], cards: [] };
  await service.plan(request, new AbortController().signal).catch(() => {});
  await service.plan({ ...request, existing }, new AbortController().signal).catch(() => {});
  assert.equal(sent.length, 4, 'two tries each');
  assert.equal(sent[0], V.RESEARCH_PLAN_SCHEMA);
  assert.equal(sent[1], V.RESEARCH_PLAN_SCHEMA);
  assert.equal(sent[2], V.RESEARCH_PLAN_EXISTING_SCHEMA);
  assert.equal(sent[3], V.RESEARCH_PLAN_EXISTING_SCHEMA);
});

// ---- review round 10: one key for a setting name, the value as the line holds it, the current block, a stop, several trees ------
const rootWith = (...lines) => ['> [!note]- Research plan', '> **Shared assumptions**', ...lines, '> **Who owns each figure**'];
const ratePlan = (name, value, quote) => goodPlan({ assumptions: [{ name, value, from: 'user', ...(quote === undefined ? {} : { quote }) }] });
const settingLines = (env, pattern) => env.store.get('r').filter(line => pattern.test(line));

test('R10-1: a name that differs only by emphasis, width, spaces or case is the same setting: one line, one value in the briefs, and the change is shown', async () => {
  const cases = [
    ['bold in the note', '> - **Rate**: 5%', 'Rate', '> - **Rate**: 9%'],
    ['full-width brackets', '> - Rate（yearly）: 5%', 'Rate(yearly)', '> - Rate（yearly）: 9%'],
    ['letter case', '> - Seats: 5%', 'seats', '> - Seats: 9%'],
    ['spaces', '> - Rate  of tax: 5%', 'Rate of tax', '> - Rate  of tax: 9%']
  ];
  for (const [label, stored, name, line] of cases) {
    const env = setup({ r: rootWith(stored) });
    const session = await run(fakeService(ratePlan(name, '9%', 'Rate goes to 9% please')), env.ports, { requirements: 'Rate goes to 9% please' });
    deepEqual(settingLines(env, /%/), [line], label);
    assert.equal(session.settings.length, 1, label);
    assert.equal(S.settingTaken(session.settings[0]), true, label);
    assert.equal((briefOf(session, 'a').match(/%/g) || []).length, 1, label);
    assert.match(briefOf(session, 'a'), /9%/, label);
  }
  // without a quote the stored line stays, no second line is added, and the refusal is shown
  const env = setup({ r: rootWith('> - **Rate**: 5%') });
  const session = await run(fakeService(ratePlan('Rate', '9%', '')), env.ports, { requirements: 'x' });
  deepEqual(settingLines(env, /%/), ['> - **Rate**: 5%']);
  assert.equal(session.settings.length, 1);
  assert.equal(S.settingTaken(session.settings[0]), false);
  assert.equal((briefOf(session, 'a').match(/%/g) || []).length, 1);
});

test('R10-1: two stored lines of one key: the exact name decides; otherwise both stay, nothing is added and the refusal is shown', async () => {
  const stored = rootWith('> - Rate: 5%', '> - **Rate**: 6%');
  const exact = setup({ r: stored });
  const done = await run(fakeService(ratePlan('Rate', '9%', 'Rate 9%')), exact.ports, { requirements: 'Rate 9%' });
  deepEqual(settingLines(exact, /%/), ['> - Rate: 9%', '> - **Rate**: 6%']);
  assert.equal(S.settingTaken(done.settings[0]), true);
  const none = setup({ r: stored });
  const refused = await run(fakeService(ratePlan('RATE', '9%', 'Rate 9%')), none.ports, { requirements: 'Rate 9%' });
  deepEqual(settingLines(none, /%/), ['> - Rate: 5%', '> - **Rate**: 6%']);
  assert.equal(refused.settings.length, 1);
  assert.equal(S.settingTaken(refused.settings[0]), false);
});

test('R10-1: an assumption with a quote that matches no stored setting is written as a new line and shown as added', async () => {
  const env = setup({ r: rootWith('> - Area: 20 ping') });
  const plan = goodPlan({ assumptions: [{ name: 'Area', value: '20 ping', from: 'user', quote: '' }, { name: 'Parking', value: '2 lots', from: 'user', quote: 'with 2 lots of parking' }, { name: 'Owner', value: 'Ann', from: 'user', quote: '' }] });
  const session = await run(fakeService(plan), env.ports, { requirements: 'with 2 lots of parking' });
  assert.ok(env.store.get('r').includes('> - Parking: 2 lots'));
  deepEqual(session.settings, [{ name: 'Parking', wanted: '2 lots', was: '', used: '2 lots', added: true }]);
});

test('R10-4: the wanted value is read back the way the written line is: bold or an assumption mark does not turn the notice around', async () => {
  for (const wanted of ['**30坪**', '30坪（假設）']) {
    const env = setup(zhFiles());
    const session = await run(fakeService(zhPlan({ quote: '改成30坪', value: wanted })), env.ports, { requirements: '改成30坪' });
    assert.equal(session.settings.length, 1, wanted);
    assert.equal(session.settings[0].wanted, '30坪', wanted);
    assert.equal(S.settingTaken(session.settings[0]), true, wanted);
    assert.equal(S.settingTaken({ wanted: '30坪', used: session.settings[0].used }), true, wanted);
  }
});

test('R10-5: when the root cannot be saved, the fallback uses the block as it is now: a line edited meanwhile is not overridden', async () => {
  const files = { r: rootWith('> - Rate: 5%', '> - Rent: 1'), a: blockOf(goodPlan(), 'a'), b: blockOf(goodPlan(), 'b') };
  const env = setup(files, { failWrite: ['r'] });
  const service = fakeService(() => { env.store.set('r', rootWith('> - Rate: 7%', '> - Rent: 1', '> - Mine: kept')); return ratePlan('Rate', '9%', 'Rate 9%'); });
  const session = await run(service, env.ports, { requirements: 'Rate 9%' });
  deepEqual(session.unsaved, ['r']);
  const brief = briefOf(session, 'a');
  assert.match(brief, /Mine/);
  assert.match(brief, /7%/);
  assert.doesNotMatch(brief, /9%|5%/);
  assert.equal(S.settingTaken(session.settings[0]), false);
});

test('R10-3: a stop while the blocks are saved still carries the settings already written to the note', async () => {
  const env = setup({ r: rootWith('> - Rate: 5%'), a: blockOf(goodPlan(), 'a') });
  const stop = new AbortController();
  const ports = { ...env.ports, write: async (id, edit) => { await env.ports.write(id, edit); if (id === 'r') stop.abort(); } };
  await assert.rejects(
    S.planBatchTrees(fakeService(ratePlan('Rate', '9%', 'Rate 9%')), { nodes: tree, describe, modes: modesOf('a', 'b'), requirements: 'Rate 9%', userWords: [], base, blocks: ports }, stop.signal),
    error => { assert.equal(error.code, 'stopped'); deepEqual(error.settings, [{ name: 'Rate', wanted: '9%', was: '5%', used: '9%' }]); return true; }
  );
  assert.ok(env.store.get('r').includes('> - Rate: 9%'));
});

test('R10-6: with more than one tree each setting carries the title of its top card; with one tree it does not', async () => {
  const two = [...tree, { id: 'r2', parentId: null, title: 'Shop', summary: '' }, { id: 'a2', parentId: 'r2', title: 'Lease', summary: '' }, { id: 'b2', parentId: 'r2', title: 'Crew', summary: '' }];
  const lookup = id => two.find(item => item.id === id);
  const both = { link: id => `Notes/${id}|${lookup(id).title}`, resolve: target => two.find(item => `Notes/${item.id}|${item.title}` === target)?.id };
  const env = setup({ r: rootWith('> - Rate: 5%'), r2: rootWith('> - Rate: 6%') });
  const plan = request => ratePlan('Rate', '9%', 'Rate 9%') && goodPlan({ assumptions: [{ name: 'Rate', value: '9%', from: 'user', quote: 'Rate 9%' }], cards: request.nodes.filter(node => node.role !== 'outside').map(node => ({ ...card('x'), id: S.planCodes(request.nodes).codeOf.get(node.id) })) });
  const session = await S.planBatchTrees(fakeService(plan), { nodes: two, describe: lookup, modes: modesOf('a', 'b', 'a2', 'b2'), requirements: 'Rate 9%', userWords: [], base, blocks: { ...env.ports, names: both } }, new AbortController().signal);
  deepEqual(session.settings.map(item => item.tree).sort(), ['Cafe cost', 'Shop']);
  const one = await run(fakeService(ratePlan('Rate', '9%', 'Rate 9%')), setup({ r: rootWith('> - Rate: 5%') }).ports, { requirements: 'Rate 9%' });
  assert.equal('tree' in one.settings[0], false);
});

// ---- review round 11: every claim of the reply gets one entry, found by one key; an unreadable root falls back to the block from before ----
const claim = (name, value, quote, from = 'user') => ({ name, value, from, quote });
const planOf = (...claims) => goodPlan({ assumptions: claims });
/** One run over in-memory notes; `during` edits the notes while the plan is being made, `gone` hides the root after planning, `refuse` makes the root's write fail. */
async function caseRun({ files, requirements, claims, during, gone = false, refuse = false, signal, laterRead, flaky = false }) {
  const store = new Map(Object.entries(files));
  let hidden = false;
  let reads = 0;
  let planned = false;
  let after = 0;
  const ports = {
    names,
    read: id => {
      if (flaky && planned && id === 'r' && after++ > 0) return { kind: 'ambiguous' };
      if (hidden && id === 'r') return laterRead && reads++ > 0 ? { kind: 'ambiguous' } : { kind: 'none' };
      const lines = store.get(id);
      return lines ? { kind: 'one', lines } : { kind: 'none' };
    },
    write: (id, edit) => { if (refuse && id === 'r') return false; store.set(id, edit(store.get(id) ?? [])); }
  };
  // The reply goes through the real parser, with the request the service would have sent (a quote only when a stored plan exists).
  let parsedClaims = [];
  const service = fakeService(request => {
    during?.(store);
    hidden = gone;
    planned = true;
    const codes = S.planCodes(request.nodes).codeOf;
    const reply = {
      assumptions: claims.map(item => (request.existing ? item : { name: item.name, value: item.value, from: item.from })),
      figures: [],
      common: '',
      cards: request.nodes.filter(node => node.role !== 'outside').map(node => ({ id: codes.get(node.id), question: 'Q', points: ['p1', 'p2'], needs: [], ask: '', links: [] }))
    };
    const plan = S.parseResearchPlan(JSON.stringify(reply), request);
    parsedClaims = plan.assumptions;
    return plan;
  });
  const session = await S.planBatchTrees(service, { nodes: tree, describe, modes: modesOf('a', 'b'), requirements, userWords: [], base, blocks: ports }, signal ?? new AbortController().signal);
  const brief = briefOf(session, 'a').split('\n').filter(line => /^- /.test(line) && !/p1|p2/.test(line));
  return { store, session, brief, entries: plain(session.settings), parsedClaims: plain(parsedClaims) };
}
const kind = entry => (entry.missing ? 'missing' : entry.added ? 'added' : S.settingTaken(entry) ? 'changed' : 'kept');
const ROUND11 = [
  ['a: Seat and seat in one reply, Seat stored', { r: rootWith('> - Seat: 20') }, 'seat 30 seat 40', [claim('Seat', '30', 'seat 30'), claim('seat', '40', 'seat 40')], {},
    [['Seat', 'changed', '30', '20', '30'], ['Seat', 'kept', '40', '20', '30']], ['> - Seat: 30']],
  ['b: Seat and seat, another setting stored', { r: rootWith('> - Other: 1') }, 'seat 30 seat 40', [claim('Seat', '30', 'seat 30'), claim('seat', '40', 'seat 40')], {},
    [['Seat', 'added', '30', '', '30'], ['Seat', 'kept', '40', '', '30']], ['> - Other: 1', '> - Seat: 30']],
  ['c: a stored value restated without a quote next to the quoted change shows only the change (R12-4)', { r: rootWith('> - Seat: 20') }, 'seat 30', [claim('Seat', '20', ''), claim('seat', '30', 'seat 30')], {},
    [['Seat', 'changed', '30', '20', '30']], ['> - Seat: 30']],
  ['d: a name with a colon is the stored name with a space', { r: rootWith('> - Area shop: 20') }, 'area 30', [claim('Area: shop', '30', 'area 30')], {},
    [['Area shop', 'changed', '30', '20', '30']], ['> - Area shop: 30']],
  ['e: a new setting whose name has a colon', { r: rootWith('> - Other: 1') }, 'area 30', [claim('Area: shop', '30', 'area 30')], {},
    [['Area shop', 'added', '30', '', '30']], ['> - Other: 1', '> - Area shop: 30']],
  ['R11-4: two stored lines of one key, none equal', { r: rootWith('> - Seat: 20', '> - **Seat**: 25') }, 'seat 30', [claim('seat', '30', 'seat 30')], {},
    [['Seat', 'kept', '30', '20 / 25', '20 / 25']], ['> - Seat: 20', '> - **Seat**: 25']],
  ['R11-4: two stored lines of one key, the wanted value is one of them', { r: rootWith('> - Seat: 20', '> - **Seat**: 30') }, 'seat 30', [claim('seat', '30', 'seat 30')], {},
    [['Seat', 'kept', '30', '20 / 30', '20 / 30']], ['> - Seat: 20', '> - **Seat**: 30']],
  ['the user bolds the name while planning: the line is not the one sent', { r: rootWith('> - Seat: 20') }, 'seat 30', [claim('Seat', '30', 'seat 30')], { during: store => store.set('r', rootWith('> - **Seat**: 20')) },
    [['**Seat**', 'kept', '30', '20', '20']], ['> - **Seat**: 20']],
  ['the user adds the same setting while planning', { r: rootWith('> - Other: 1') }, 'seat 30', [claim('Seat', '30', 'seat 30')], { during: store => store.set('r', rootWith('> - Other: 1', '> - Seat: 25')) },
    [['Seat', 'kept', '30', '', '25']], ['> - Other: 1', '> - Seat: 25']],
  ['no stored plan: no claim is owed', {}, 'seat 30', [claim('Seat', '30', ''), claim('seat', '40', '')], {}, [], ['> - Seat: 30']],
  ['a setting stored and unchanged: no entry', { r: rootWith('> - Seat: 20') }, 'seat 30', [claim('Seat', '20', 'seat 30')], {}, [], ['> - Seat: 20']]
];
for (const [label, files, requirements, claims, extra, expected, lines] of ROUND11) {
  test(`R11-1: ${label}`, async () => {
    const all = { ...files, ...(files.r ? { a: blockOf(goodPlan(), 'a'), b: blockOf(goodPlan(), 'b') } : {}) };
    const run1 = await caseRun({ files: all, requirements, claims, ...extra });
    deepEqual(run1.entries.map(entry => [entry.name, kind(entry), entry.wanted, entry.was, entry.used]), expected);
    deepEqual(run1.brief.filter(line => /Seat|Area|Other/.test(line)).map(line => line.replace(/^- /, '> - ')), lines);
  });
}

test('R11-1: a claim that is not applied because the plan has no such setting is shown as not applied', () => {
  const entries = S.settingEntries([claim('Seat', '30', 'seat 30')], [], []);
  deepEqual(entries, [{ name: 'Seat', wanted: '30', was: '', used: '', missing: true }]);
});

test('R11-2: a root that reads as none after a failed save falls back to the block from before planning, never an empty one', async () => {
  const files = { r: rootWith('> - Seat: 20'), a: blockOf(goodPlan(), 'a'), b: blockOf(goodPlan(), 'b') };
  for (const [quote, from] of [['', 'user'], ['', 'editor'], ['nothing like it', 'user']]) {
    const out = await caseRun({ files, requirements: 'x', claims: [claim('Seat', '30', quote, from)], gone: true, refuse: true });
    deepEqual(out.session.unsaved, ['r']);
    assert.ok(out.brief.includes('- Seat: 20'), `${quote}/${from}: the stored value is used`);
    assert.ok(!out.brief.some(line => line.includes('30')), `${quote}/${from}: not replaced`);
    deepEqual(out.store.get('r'), files.r);
    deepEqual(out.entries.map(kind), from === 'user' || quote ? ['kept'] : []);
  }
});

test('R11-3: a stop while the root is written and that write is refused: the new value is not carried as in use; a refused earlier root is not carried either', async () => {
  const stop = new AbortController();
  const env = setup({ r: rootWith('> - Rate: 5%'), a: blockOf(goodPlan(), 'a') });
  const ports = { ...env.ports, write: async (id, edit) => { if (id === 'r') { stop.abort(); return false; } return env.ports.write(id, edit); } };
  await assert.rejects(
    S.planBatchTrees(fakeService(ratePlan('Rate', '9%', 'Rate 9%')), { nodes: tree, describe, modes: modesOf('a', 'b'), requirements: 'Rate 9%', userWords: [], base, blocks: ports }, stop.signal),
    error => { assert.equal(error.code, 'stopped'); assert.equal(error.settings, undefined); return true; }
  );
  assert.deepEqual(env.store.get('r'), rootWith('> - Rate: 5%'));
  const two = [...tree, { id: 'r2', parentId: null, title: 'Shop', summary: '' }, { id: 'a2', parentId: 'r2', title: 'Lease', summary: '' }, { id: 'b2', parentId: 'r2', title: 'Crew', summary: '' }];
  const lookup = id => two.find(item => item.id === id);
  const both = { link: id => `Notes/${id}|${lookup(id).title}`, resolve: target => two.find(item => `Notes/${item.id}|${item.title}` === target)?.id };
  const env2 = setup({ r: rootWith('> - Rate: 5%'), r2: rootWith('> - Rate: 6%') }, { failWrite: ['r'] });
  const later = new AbortController();
  const ports2 = { ...env2.ports, names: both, write: async (id, edit) => { const done = await env2.ports.write(id, edit); if (id === 'r2') later.abort(); return done; } };
  const plan = request => goodPlan({ assumptions: [claim('Rate', '9%', 'Rate 9%')], cards: request.nodes.filter(node => node.role !== 'outside').map(node => card(node.id)) });
  await assert.rejects(
    S.planBatchTrees(fakeService(plan), { nodes: two, describe: lookup, modes: modesOf('a', 'b', 'a2', 'b2'), requirements: 'Rate 9%', userWords: [], base, blocks: ports2 }, later.signal),
    error => { deepEqual(error.settings, [{ name: 'Rate', wanted: '9%', was: '6%', used: '9%', tree: 'Shop' }]); return true; }
  );
});

// ---- review round 12: the parser keeps every claim of a reply that has a stored plan; the three line forms; one mark; one entry per change ----
const RATE_Q = 'Rate goes to 9%';
const rate = (lines, claims, requirements = `${RATE_Q} please`, extra = {}) =>
  caseRun({ files: { r: rootWith(...lines), a: blockOf(goodPlan(), 'a'), b: blockOf(goodPlan(), 'b') }, requirements, claims, ...extra });
const summary = out => out.entries.map(entry => [kind(entry), entry.wanted, entry.was, entry.used]);

test('R12-1: a stored value restated without a quote and then changed with a quote: the change is made and shown, the restatement is not', async () => {
  const out = await rate(['> - Rate: 5%'], [claim('Rate', '5%', ''), claim('Rate', '9%', RATE_Q)]);
  deepEqual(settingLinesOf(out), ['> - Rate: 9%']);
  deepEqual(summary(out), [['changed', '9%', '5%', '9%']]);
  assert.ok(out.brief.includes('- Rate: 9%'));
});
test('R12-1: the same with an editor restatement first and a stored assumption line', async () => {
  const out = await rate(['> - Rate: 5% (assumption)'], [claim('Rate', '5%', '', 'editor'), claim('Rate', '9%', RATE_Q)]);
  deepEqual(settingLinesOf(out), ['> - Rate: 9%']);
  deepEqual(summary(out), [['changed', '9%', '5%', '9%']]);
});
test('R13-2: a new setting listed twice, unquoted 5% and then quoted 9%: the quoted user claim is written and shown as added, the unquoted one has no line', async () => {
  const out = await rate(['> - Other: 1'], [claim('Rate', '5%', ''), claim('Rate', '9%', RATE_Q)]);
  deepEqual(settingLinesOf(out), ['> - Rate: 9%']);
  deepEqual(summary(out), [['added', '9%', '', '9%']]);
  assert.ok(out.brief.includes('- Rate: 9%'));
});
test('R13-2: a new setting listed twice with no quoted user claim: the first claim is written as before', async () => {
  const out = await rate(['> - Other: 1'], [claim('Rate', '5%', ''), claim('Rate', '9%', 'nobody said 9%'), claim('Rate', '7%', RATE_Q, 'editor')]);
  deepEqual(settingLinesOf(out), ['> - Rate: 5%']);
});
test('R12-1: two quoted values for one name: the first is used, the second is shown as not used', async () => {
  const out = await rate(['> - Rate: 5%'], [claim('Rate', '9%', RATE_Q), claim('Rate', '8%', 'Rate goes to 8%')], `${RATE_Q} or Rate goes to 8%`);
  deepEqual(settingLinesOf(out), ['> - Rate: 9%']);
  deepEqual(summary(out), [['changed', '9%', '5%', '9%'], ['kept', '8%', '5%', '9%']]);
});
const settingLinesOf = out => out.store.get('r').filter(line => /Rate/.test(line));

test('R12-2: a stored line with the colon inside the emphasis is read without it, and a replacement changes only the value', async () => {
  for (const [line, expected] of [['> - **Rate:** 5%', '> - **Rate:** 9%'], ['> - __Rate:__ 5%', '> - __Rate:__ 9%'], ['> - **Rate：** 5%', '> - **Rate：** 9%'], ['> - **Rate**: 5%', '> - **Rate**: 9%']]) {
    const out = await rate([line], [claim('Rate', '9%', RATE_Q)]);
    deepEqual(settingLinesOf(out), [expected], line);
    deepEqual(summary(out), [['changed', '9%', '5%', '9%']], line);
  }
  const parsedBlock = S.parsePlanBlock(rootWith('> - **Rate:** 5%'), names.resolve);
  deepEqual(parsedBlock.assumptions.map(item => [item.name, item.value]), [['Rate', '5%']]);
});

test('R13-1: the emphasis marker is not part of a name: the name stays whole and a change writes clean Markdown', async () => {
  const read = line => S.parsePlanBlock(rootWith(line), names.resolve).assumptions.map(item => [item.name, item.value]);
  deepEqual(read('> - **租金**（月）：**30 萬**'), [['**租金**（月）', '**30 萬**']]);
  deepEqual(read('> - **Rent** (monthly): **30k**'), [['**Rent** (monthly)', '**30k**']]);
  deepEqual(read('> - **租金：**30 萬'), [['租金', '30 萬']]);
  for (const [line, name, value, expected] of [
    ['> - **租金**（月）：**30 萬**', '**租金**（月）', '40 萬', '> - **租金**（月）：40 萬'],
    ['> - **Rent** (monthly): **30k**', '**Rent** (monthly)', '40k', '> - **Rent** (monthly): 40k']
  ]) {
    const out = await caseRun({ files: { r: rootWith(line), a: blockOf(goodPlan(), 'a'), b: blockOf(goodPlan(), 'b') }, requirements: 'change to 40', claims: [claim(name, value, 'change to 40')] });
    deepEqual(out.store.get('r').filter(item => /租金|Rent/.test(item)), [expected], line);
    deepEqual(summary(out).map(item => item[0]), ['changed'], line);
  }
});

test('R12-3: a value that already ends in the assumption mark is written with the mark once, and the notice says it was taken', async () => {
  const out = await rate(['> - Other: 1'], [claim('Rate', '30（假設）', RATE_Q, 'editor'), claim('Area', '20 (assumption)', RATE_Q, 'editor')]);
  deepEqual(out.store.get('r').filter(line => /Rate|Area/.test(line)), ['> - Rate: 30 (assumption)', '> - Area: 20 (assumption)']);
  deepEqual(summary(out), [['added', '30', '', '30'], ['added', '20', '', '20']]);
  const replaced = await rate(['> - Rate: 5%'], [claim('Rate', '9%（假設）', RATE_Q)]);
  deepEqual(settingLinesOf(replaced), ['> - Rate: 9%']);
  deepEqual(summary(replaced), [['changed', '9%', '5%', '9%']]);
});

test('R13-3: a failed save with the root still readable as one block: the first read after planning is used, so an edit made meanwhile stays', async () => {
  const edited = ['> - Rate: 6%'];
  const out = await rate(['> - Rate: 5%'], [claim('Rate', '9%', ''), claim('Area', '20', '')], 'x', { refuse: true, flaky: true, during: store => store.set('r', rootWith(...edited)) });
  assert.ok(out.brief.includes('- Rate: 6%'));
  assert.ok(!out.brief.some(line => /5%|9%/.test(line)));
  deepEqual(out.session.unsaved, ['r']);
});

test('R12-5: a root that reads as none after a failed save and later as two blocks falls back to the block from before planning', async () => {
  const out = await rate(['> - Rate: 5%'], [claim('Rate', '9%', '')], 'x', { gone: true, refuse: true, laterRead: true });
  assert.ok(out.brief.includes('- Rate: 5%'));
  assert.ok(!out.brief.some(line => /9%/.test(line)));
  deepEqual(out.session.unsaved, ['r']);
});

// ---- a property test with a fixed seed: whatever the names, edits, failed saves, quotes and claims, every claim is answered once and the answers are true ----
// The reply goes through the real parser. The test's own statements of "the same setting" and "the same value" follow.
function rng(seed) {
  let state = seed >>> 0;
  return () => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const keyOf = name => name.normalize('NFKC').replace(/[:：]/g, ' ').replace(/\s+/g, '').replace(/^[*_`~]+|[*_`~]+$/g, '').toLowerCase();
const valueOf = value => value.normalize('NFKC').replace(/\s+/g, '').replace(/\((?:假設|assumption)\)$/i, '');
// A claim's value is written as a line reads back, so its bare emphasis goes; a stored value is the user's and keeps it.
const claimValue = value => valueOf(value.replace(/^\*\*(.*)\*\*$/, '$1'));
const BASES = [['Seat', 'Seats'], ['Rate yearly', 'Rate'], ['Area'], ['Staff count'], ['坪數', '坪數 店面'], ['人力', '人力配置']];
const VALUES = ['20', '25', '30', '40', '9%', '20 ping', '30坪', '**30**', '30（假設）', '３０'];
const wide = text => text.replace(/[A-Za-z0-9]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0xfee0));
test('R11-1 property: every covered claim has exactly one entry and each entry is true against the note and the brief (seed 12, 4000 cases, replies through the real parser)', async () => {
  const next = rng(12);
  const pick = list => list[Math.floor(next() * list.length)];
  const chance = p => next() < p;
  const variantOf = name => {
    let text = name;
    if (chance(0.3)) text = text.toUpperCase();
    if (chance(0.3)) text = text.replace(' ', '  ');
    if (chance(0.15)) text = wide(text);
    if (chance(0.25)) text = `**${text}**`;
    return text;
  };
  const lineOf = item => (item.style === 'inside' ? `> - **${item.name}:** ${item.value}` : `> - ${item.name}: ${item.value}`);
  const seen = { changed: 0, kept: 0, added: 0, unsaved: 0, duplicates: 0, owed: 0 };
  for (let index = 0; index < 4000; index++) {
    const names = pick(BASES);
    const stored = [];
    for (const base of names) if (chance(0.7)) {
      const bare = base.replace(/\s+/g, ' ');
      stored.push(chance(0.2) ? { name: bare, value: pick(VALUES), style: 'inside' } : { name: variantOf(base), value: pick(VALUES) });
    }
    const before = rootWith(...stored.map(lineOf));
    const claims = [];
    const quotes = [];
    for (let n = 1 + Math.floor(next() * 4); n > 0; n--) {
      if (claims.length && chance(0.25)) {
        const again = claims[Math.floor(next() * claims.length)];
        claims.push(chance(0.4) ? { ...again } : { ...again, value: pick(VALUES), quote: chance(0.5) ? again.quote : '' });
        continue;
      }
      const base = pick(names);
      const name = chance(0.2) && base.includes(' ') ? base.replace(' ', ': ') : variantOf(base);
      const value = pick(VALUES);
      const quoteKind = pick(['valid', 'valid', 'empty', 'invented']);
      const quote = quoteKind === 'valid' ? `${base} goes to ${value}` : quoteKind === 'invented' ? `nobody said ${value}` : '';
      if (quoteKind === 'valid') quotes.push(quote);
      claims.push(claim(name, value, quote, chance(0.8) ? 'user' : 'editor'));
    }
    const requirements = quotes.length ? `please ${quotes.join(' and ')} thanks` : 'something else';
    const edit = pick(['none', 'none', 'bold', 'value', 'delete', 'add', 'unrelated']);
    let atWrite = stored.map(item => ({ ...item }));
    const during = store => {
      if (edit === 'none' || (!stored.length && edit !== 'unrelated' && edit !== 'add')) return;
      if (edit === 'bold' && atWrite[0]) atWrite[0] = { ...atWrite[0], style: undefined, name: atWrite[0].name.startsWith('**') ? atWrite[0].name : `**${atWrite[0].name}**` };
      else if (edit === 'value' && atWrite[0]) atWrite[0] = { ...atWrite[0], value: pick(VALUES) };
      else if (edit === 'delete') atWrite = atWrite.slice(1);
      else if (edit === 'add') {
        const added = { name: variantOf(pick(names)), value: pick(VALUES) };
        if (!atWrite.some(item => keyOf(item.name) === keyOf(added.name))) atWrite.push(added);
      } else if (edit === 'unrelated') atWrite.push({ name: 'Zeta', value: '1' });
      store.set('r', rootWith(...atWrite.map(lineOf)));
    };
    const refuse = chance(0.25);
    const gone = refuse && chance(0.5);
    const label = `case ${index}: ${JSON.stringify({ stored, claims, requirements, edit, refuse, gone })}`;
    const files = stored.length || chance(0.5) ? { r: before, a: blockOf(goodPlan(), 'a'), b: blockOf(goodPlan(), 'b') } : { a: blockOf(goodPlan(), 'a'), b: blockOf(goodPlan(), 'b') };
    const out = await caseRun({ files, requirements, claims, during, refuse, gone });
    const parsed = out.parsedClaims;
    if (parsed.length < claims.length) seen.duplicates++;
    const briefValues = key => out.brief.map(line => /^- (.*?)[:：] ?(.*)$/.exec(line)).filter(found => found && keyOf(found[1]) === key).map(found => found[2].replace(/^based on (.*) \(assumption\)$/, '$1'));
    const hadBlock = !!files.r;
    const owed = parsed.filter(item => {
      const key = keyOf(item.name);
      const was = hadBlock ? stored.filter(line => keyOf(line.name) === key) : [];
      if (!item.quote && !(item.from === 'user' && was.length)) return false;
      const wantedValue = claimValue(item.value);
      const restated = !item.quote && was.some(line => valueOf(line.value) === wantedValue);
      if (restated && parsed.some(other => other !== item && keyOf(other.name) === key && other.quote && claimValue(other.value) !== wantedValue)) return false;
      return !(was.length === 1 && valueOf(was[0].value) === wantedValue && briefValues(key).some(value => valueOf(value) === wantedValue));
    });
    for (const entry of out.entries) seen[kind(entry)]++;
    seen.owed += owed.length;
    if (refuse) seen.unsaved++;
    assert.equal(out.entries.length, owed.length, `${label}: one entry per covered claim`);
    out.entries.forEach((entry, at) => {
      const key = keyOf(owed[at].name);
      assert.equal(keyOf(entry.name), key, `${label}: entry ${at} answers its claim`);
      const inUse = briefValues(key);
      if (kind(entry) === 'missing') assert.deepEqual(inUse, [], `${label}: missing`);
      else if (kind(entry) === 'kept') {
        assert.ok(!inUse.some(value => valueOf(value) === valueOf(entry.wanted)) || inUse.length > 1, `${label}: a kept entry has not the new value in the brief`);
        assert.equal(inUse.map(valueOf).join(' / '), entry.used.split(' / ').map(valueOf).join(' / '), `${label}: kept shows the value in use`);
      } else assert.ok(inUse.length === 1 && valueOf(inUse[0]) === valueOf(entry.wanted), `${label}: ${kind(entry)} has the new value in the brief`);
    });
    const validFor = key => parsed.some(item => keyOf(item.name) === key && item.from === 'user' && item.quote && requirements.replace(/\s/g, '').includes(item.quote.replace(/\s/g, '')));
    const written = refuse ? undefined : out.store.get('r');
    for (const item of hadBlock ? (gone ? stored : atWrite) : []) {
      const key = keyOf(item.name);
      if (validFor(key)) continue;
      assert.ok(briefValues(key).some(value => valueOf(value) === valueOf(item.value)), `${label}: ${item.name}: ${item.value} is replaced without a valid quote`);
      if (written) assert.ok(written.includes(lineOf(item)), `${label}: the line ${lineOf(item)} is not there byte for byte`);
    }
  }
  for (const name of ['changed', 'kept', 'added', 'unsaved', 'duplicates']) assert.ok(seen[name] >= 100, `the generator reaches ${name}: ${seen[name]}`);
});

// Review round 2, item 4: a link definition the plan block would write is broken on its line, and the line reads back as it was meant.
test('a plan field that is a link definition is written broken and reads back the same', async () => {
  const DEF = '[a]: https://evil.example/?q=P';
  const plan = goodPlan({
    assumptions: [{ name: 'Rate', value: DEF, from: 'user' }],
    figures: [{ name: DEF, owner: 'a' }],
    cards: [card('r', { question: DEF, points: [DEF, 'p2'], needs: [] }), card('a'), card('b')]
  });
  const lines = blockOf(plan, 'r');
  assert.equal(lines.filter(line => line.includes(']:')).length, 0, lines.join('\n'));
  const read = S.parsePlanBlock(lines, names.resolve);
  assert.equal(read.question, DEF);
  deepEqual(read.points, [DEF, 'p2']);
  assert.equal(read.assumptions[0].value, DEF);
  // a value replaced inside the user's own line is broken too, and reads back
  const files = () => ({ r: blockOf(goodPlan(), 'r'), a: blockOf(goodPlan(), 'a'), b: blockOf(goodPlan(), 'b') });
  const env = setup(files());
  await run(fakeService(goodPlan({ assumptions: [{ name: 'Staff count', value: DEF, from: 'user', quote: DEF }] })), env.ports, { requirements: DEF });
  const replaced = env.store.get('r');
  assert.equal(replaced.filter(line => line.includes(']:')).length, 0, replaced.join('\n'));
  assert.equal(replaced.some(line => line.startsWith('> - Staff count: [a]\\: https')), true, replaced.join('\n'));
  assert.equal(S.parsePlanBlock(replaced, names.resolve).assumptions.find(item => item.name === 'Staff count').value, DEF);
});
