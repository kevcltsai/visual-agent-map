// Research plan packet P1: `uses` per card, `structure` in the plan reply, the stored "settings it uses" label, the settings
// helpers (research-settings), the session's check inputs and the blank quote line before a new label (F). Pure logic, fake ports.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./support-replay.cjs');

const S = loadSource(`
export * from "./core/steps/research-plan/step";
export * from "./core/research-plan";
export * from "./core/research-plan-block";
export * from "./core/research-plan-service";
export * from "./core/research-settings";
`);
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const deepEqual = (actual, expected, message) => assert.deepEqual(plain(actual), plain(expected), message);

// An invented small tree: a pottery class. Root r is outside the batch; a, b, c are researched; d is outside too.
const tree = [
  { id: 'r', parentId: null, title: 'Weekend pottery class', summary: 'root' },
  { id: 'a', parentId: 'r', title: 'Studio rental', summary: '' },
  { id: 'b', parentId: 'r', title: 'Instructor pay', summary: '' },
  { id: 'c', parentId: 'r', title: 'Clay supplies', summary: '' },
  { id: 'd', parentId: 'c', title: 'Glaze supplies', summary: '' }
];
const describe = id => tree.find(item => item.id === id);
const modes = new Map([['a', 'research'], ['b', 'research'], ['c', 'research']]);
const nodes = () => S.buildResearchPlanNodes(tree, describe, modes, 'r');
const request = (extra = {}) => ({ rootQuestion: 'Weekend pottery class', nodes: nodes(), requirements: '', userWords: [], language: 'en', model: 'm', reasoning: 'low', ...extra });
const { codeOf } = S.planCodes(nodes());
const code = id => codeOf.get(id);
const card = (id, extra = {}) => ({ id: code(id), question: `Q ${id}`, points: ['p one', 'p two'], needs: [], ask: 'do it', links: [], uses: [], ...extra });
const reply = (extra = {}) => ({
  assumptions: [{ name: 'Class size', value: '8 students', from: 'editor' }, { name: 'Sessions', value: '10', from: 'user' }],
  figures: [{ name: 'Rent total', owner: code('a') }],
  common: 'Plain tone',
  cards: [card('a', { uses: ['Class size'] }), card('b', { uses: ['Class size', 'Sessions'] }), card('c')],
  structure: [],
  ...extra
});
const parse = (value, req = request()) => S.parseResearchPlan(typeof value === 'string' ? value : JSON.stringify(value), req);
const sug = (extra = {}) => ({ kind: 'strengthen', targetId: code('c'), reason: 'Glaze is thin', title: 'Kiln firing', newParentId: '', mergeIntoId: '', ...extra });

test('uses: names kept as the plan writes them; unknown, duplicate and non-string names are dropped without failing', () => {
  const plan = parse(reply({ cards: [
    card('a', { uses: ['class size', 'Nonexistent', 'CLASS SIZE', 7, null, 'Sessions'] }),
    card('b', { uses: 'Class size' }), card('c', { uses: undefined })
  ] }));
  deepEqual(plan.cards.map(item => item.uses), [['Class size', 'Sessions'], [], []]);
});
test('uses: a name of the stored plan is known even when the reply does not restate it', () => {
  const existing = { assumptions: [{ name: 'Room rent', value: '9000', from: 'user' }], figures: [], userCommon: [], cards: [] };
  const plan = parse(reply({ assumptions: [], cards: [card('a', { uses: ['room rent'] }), card('b'), card('c')] }), request({ existing }));
  deepEqual(plan.cards[0].uses, ['Room rent']);
});
test('uses: a card code in a name is replaced by the title, not matched as an id', () => {
  const plan = parse(reply({ cards: [card('a', { uses: ['c1'] }), card('b'), card('c')] }));
  deepEqual(plan.cards[0].uses, []);
});
test('structure: codes become real ids, texts are cleaned, kinds are parsed by the structure review parser', () => {
  const plan = parse(reply({ structure: [
    sug({ reason: '  <!-- x --> [[Glaze]]   thin\nhere ', title: '# Kiln [[firing]]' }),
    { kind: 'merge', targetId: code('d'), reason: 'Overlaps', title: '', newParentId: '', mergeIntoId: code('c') },
    { kind: 'move', targetId: code('b'), reason: 'Fits under supplies', title: '', newParentId: code('c'), mergeIntoId: '' },
    { kind: 'reduce', targetId: code('a'), reason: 'Not needed', title: '', newParentId: '', mergeIntoId: '' }
  ] }));
  assert.equal(plan.structure.length, 3, 'at most 3');
  deepEqual(plan.structure.map(item => [item.kind, item.targetId]), [['strengthen', 'c'], ['merge', 'd'], ['move', 'b']]);
  assert.match(plan.structure[0].reason, /^x\s+Glaze thin here$/, 'comment and link markers removed, one line');
  assert.equal(plan.structure[0].title, 'Kiln firing');
  assert.equal(plan.structure[1].mergeIntoId, 'c');
  assert.equal(plan.structure[2].newParentId, 'c');
  assert.equal(plan.structure[0].basis.targetTitle, 'Clay supplies');
});
test('structure: a card code written inside a reason becomes the card title', () => {
  const plan = parse(reply({ structure: [sug({ reason: `${code('d')} repeats ${code('c')}` })] }));
  assert.match(plan.structure[0].reason, /Glaze supplies/);
  assert.doesNotMatch(plan.structure[0].reason, /\bc\d\b/);
});
test('structure: missing, wrong type, broken item, unknown kind, extra field = no suggestions, and the plan still parses', () => {
  const broken = [
    undefined, null, 'none', {}, [null], ['x'], [{}], [sug({ kind: 'explode' })], [sug({ reason: '' })], [sug({ extra: 'y' })],
    [sug({ title: 5 })], [{ kind: 'strengthen', targetId: code('c'), reason: 'r' }], [sug({ title: '' })]
  ];
  for (const structure of broken) {
    const body = reply();
    if (structure === undefined) delete body.structure; else body.structure = structure;
    const plan = parse(body);
    deepEqual(plan.structure, [], `structure ${JSON.stringify(structure)}`);
    assert.equal(plan.cards.length, 3);
  }
});
test('structure: an unknown code or the root as target drops that suggestion only', () => {
  const plan = parse(reply({ structure: [sug({ targetId: 'c99' }), sug({ kind: 'reduce', targetId: code('r'), title: '' }), sug({ title: 'Kiln firing' }), sug({ kind: 'move', title: '', newParentId: 'c42' })] }));
  deepEqual(plan.structure.map(item => item.targetId), ['c']);
});
test('structure: more than twelve raw items are cut, not refused', () => {
  const many = Array.from({ length: 20 }, (_, index) => sug({ title: `Angle ${index}` }));
  const plan = parse(reply({ structure: many }));
  assert.equal(plan.structure.length, 1, 'one (kind, target) pair only; the repeats are rejected');
  const spread = [];
  for (const id of ['a', 'b', 'c', 'd']) for (const kind of ['strengthen', 'reduce']) spread.push(sug({ kind, targetId: code(id), title: kind === 'strengthen' ? 'T' : '' }));
  assert.equal(parse(reply({ structure: spread })).structure.length, 3);
});
test('older shape: a reply without uses and structure still parses', () => {
  const old = reply();
  delete old.structure;
  old.cards = old.cards.map(({ uses, ...rest }) => rest);
  const plan = parse(old);
  deepEqual(plan.cards.map(item => item.uses), [[], [], []]);
  deepEqual(plan.structure, []);
});
test('parse keeps its other strictness: an unknown top-level key or card key still fails', () => {
  assert.throws(() => parse({ ...reply(), extra: 1 }), error => error.code === 'invalid');
  assert.throws(() => parse(reply({ cards: [card('a', { more: 1 }), card('b'), card('c')] })), error => error.code === 'invalid');
});
test('schema: structure and uses are required in both schemas', () => {
  for (const schema of [S.RESEARCH_PLAN_SCHEMA, S.RESEARCH_PLAN_EXISTING_SCHEMA]) {
    assert.ok(schema.required.includes('structure'));
    assert.ok(schema.properties.cards.items.required.includes('uses'));
    assert.equal(schema.properties.structure.items.properties.kind.enum.length, 4);
  }
});
test('prompt: one sentence for uses, one paragraph for structure; the stored-plan prompt asks for the missing uses', () => {
  const text = S.researchPlanStep.render(request());
  assert.match(text, /"uses" \(the names of the assumptions above that this card depends on, copied exactly: if one of those settings changed, this card's numbers or conclusions would change, including through the cards it cites or integrates; empty when none\)/);
  assert.match(text, /- structure: suggestions about the tree itself, at most 3/);
  assert.match(text, /never assume a suggestion will be adopted/);
  assert.doesNotMatch(text, /Settings it uses/);
  const existing = { assumptions: [{ name: 'Class size', value: '8', from: 'user' }], figures: [], userCommon: [], cards: [{ id: 'a', question: 'Q', points: ['x'], needs: [], uses: ['Class size'] }, { id: 'b', question: 'Q', points: ['x'], needs: [] }] };
  const withPlan = S.researchPlanStep.render(request({ existing }));
  assert.match(withPlan, /Also fill "uses" for every card whose entry in the existing plan has none/);
  assert.match(withPlan, /"uses":\["Class size"\]/);
  assert.match(withPlan, /"uses":\[\]/);
});
test('the service does not retry for a bad structure or an unknown name', async () => {
  let calls = 0;
  const run = async () => { calls++; return JSON.stringify({ ...reply(), structure: 'nonsense', cards: [card('a', { uses: ['zzz'] }), card('b'), card('c')] }); };
  const plan = await new S.ResearchPlanService(run).plan(request(), new AbortController().signal);
  assert.equal(calls, 1);
  deepEqual(plan.structure, []);
});

// ---- the stored block -----------------------------------------------------------------------------------------------------
const names = {
  link: id => `Notes/${id}|${describe(id).title}`,
  resolve: target => tree.find(item => `Notes/${item.id}|${item.title}` === target)?.id
};
const opts = (extra = {}) => ({ isRoot: false, names, language: 'en', usable: () => true, ...extra });
const real = (extra = {}) => ({ assumptions: [{ name: 'Class size', value: '8 students', from: 'editor' }], figures: [], common: '', cards: [
  { id: 'a', question: 'Q a', points: ['p1', 'p2'], needs: [], ask: '', links: [], uses: ['Class size'] },
  { id: 'b', question: 'Q b', points: ['p1', 'p2'], needs: ['a'], ask: '', links: [], uses: ['Class size', 'Sessions'] }
], ...extra });
const blockOf = (plan, id, extra = {}) => S.planBlockLines(plan, id, opts({ isRoot: id === 'r', ...extra }));

test('block: uses are written one per line under the label, after the other labels, and read back', () => {
  deepEqual(blockOf(real(), 'b'), [
    '> [!note]- Research plan', '> **This card answers**', '> Q b', '> **Points**', '> - p1', '> - p2', '>',
    '> **Read these cards first**', '> - [[Notes/a|Studio rental]]', '>', '> **Settings it uses**', '> - Class size', '> - Sessions'
  ]);
  const read = S.parsePlanBlock(blockOf(real(), 'b'), names.resolve);
  deepEqual(read.uses, ['Class size', 'Sessions']);
  deepEqual(read.needs, ['a']);
  deepEqual(read.points, ['p1', 'p2']);
  for (const language of ['zh-TW', 'zh-CN']) {
    const lines = blockOf(real(), 'a', { language });
    deepEqual(S.parsePlanBlock(lines, names.resolve).uses, ['Class size'], language);
    deepEqual(S.parsePlanBlock(lines, names.resolve).points, ['p1', 'p2'], language);
  }
});
test('block: a block written in one language reads in another (label recognised in every note language)', () => {
  const zh = blockOf(real(), 'a', { language: 'zh-TW' });
  assert.ok(zh.includes('> **用到的設定**'));
  deepEqual(S.parsePlanBlock(zh, names.resolve).uses, ['Class size']);
});
test('block: a colon in a name is written as a space, like the assumption line', () => {
  const lines = blockOf(real({ cards: [{ ...real().cards[0], uses: ['Class: size'] }] }), 'a');
  assert.ok(lines.includes('> - Class size'));
});
test('merge: the user\'s lines stay byte for byte; a missing label is added once; a section with lines is not added to', () => {
  const mine = ['> [!note]- Research plan', '> **This card answers**', '> My own question   ', '> **Points**', '> - mine one', '> **Settings it uses**', '> *  Room rent   '];
  const merged = S.mergePlanBlock(mine, real(), 'a', opts());
  deepEqual(merged, mine, 'question, points and uses all exist: nothing added');
  const noUses = mine.slice(0, 5);
  const added = S.mergePlanBlock(noUses, real(), 'a', opts());
  deepEqual(added.slice(0, noUses.length), noUses);
  deepEqual(added.slice(noUses.length), ['>', '> **Settings it uses**', '> - Class size']);
  deepEqual(S.mergePlanBlock(added, real(), 'a', opts()), added, 'merging again changes nothing');
});
test('merge: user lines under the uses label are read and kept even when they name nothing in the plan', () => {
  const lines = ['> [!note]- Research plan', '> **Settings it uses**', '> - Room rent', '>   ', '> - Lunch budget'];
  deepEqual(S.parsePlanBlock(lines, names.resolve).uses, ['Room rent', 'Lunch budget']);
  deepEqual(S.mergePlanBlock(lines, real(), 'a', opts()).slice(0, lines.length), lines);
});
test('uses text is cleaned on read: it cannot open a heading, link or comment', () => {
  const lines = ['> [!note]- Research plan', '> **Settings it uses**', '> - ## <!-- x --> [[Evil]] size'];
  assert.match(S.parsePlanBlock(lines, names.resolve).uses[0], /^x\s+Evil size$/);
  assert.equal(S.parsePlanBlock(lines, names.resolve).uses.length, 1);
});
test('planIsComplete ignores uses; existingPlanOf and planFromBlocks carry them', () => {
  const rootLines = blockOf(real({ figures: [] }), 'r');
  const withUses = blockOf(real(), 'a');
  const withoutUses = withUses.slice(0, withUses.indexOf('>'));
  const mk = aLines => ({
    root: S.parsePlanBlock(rootLines, names.resolve),
    cards: new Map([['a', S.parsePlanBlock(aLines, names.resolve)]]),
    rootId: 'r', modes: new Map([['a', 'research']]), usable: () => true
  });
  assert.equal(S.planIsComplete(mk(withoutUses)), true);
  assert.equal(S.planIsComplete(mk(withUses)), true);
  deepEqual(S.existingPlanOf(mk(withUses)).cards[0].uses, ['Class size']);
  deepEqual(S.existingPlanOf(mk(withoutUses)).cards[0].uses, []);
  deepEqual(S.planFromBlocks(mk(withUses)).cards[0].uses, ['Class size']);
});
test('the brief given to authors does not change with uses', () => {
  const a = S.buildCardBrief({ plan: real(), cardId: 'a', titleOf: id => describe(id).title, prerequisites: [], reported: new Map(), language: 'en' });
  const b = S.buildCardBrief({ plan: real({ cards: real().cards.map(({ uses, ...rest }) => rest) }), cardId: 'a', titleOf: id => describe(id).title, prerequisites: [], reported: new Map(), language: 'en' });
  assert.equal(a, b);
  assert.doesNotMatch(a, /Settings it uses|Class size, /);
});

// ---- F: a blank quote line before a new label that follows a list item ---------------------------------------------------
test('F: a new label after a list item gets a blank quote line; one after plain text does not', () => {
  const lines = blockOf(real(), 'r');
  deepEqual(lines, ['> [!note]- Research plan', '> **Shared assumptions**', '> - Class size: 8 students (assumption)', '>', '> **Who owns each figure**']);
  const question = S.planBlockLines({ ...real(), cards: [{ ...real().cards[0], points: [], uses: [] }] }, 'a', opts());
  deepEqual(question, ['> [!note]- Research plan', '> **This card answers**', '> Q a']);
  const second = S.mergePlanBlock(question, real(), 'a', opts());
  deepEqual(second.slice(question.length), ['> **Points**', '> - p1', '> - p2', '>', '> **Settings it uses**', '> - Class size']);
});
test('F: an old block (no blank lines) still reads, and its existing lines never change when a label is added', () => {
  const old = ['> [!note]- Research plan', '> **This card answers**', '> Q a', '> **Points**', '> - p1', '> - p2', '> **Read these cards first**', '> - [[Notes/b|Instructor pay]]'];
  const read = S.parsePlanBlock(old, names.resolve);
  deepEqual([read.question, read.points, read.needs], ['Q a', ['p1', 'p2'], ['b']]);
  const merged = S.mergePlanBlock(old, real(), 'a', opts());
  deepEqual(merged.slice(0, old.length), old);
  deepEqual(merged.slice(old.length), ['>', '> **Settings it uses**', '> - Class size']);
  deepEqual(S.parsePlanBlock(merged, names.resolve).needs, ['b']);
});
test('F: a numbered list or a user bullet with a different marker also gets the blank line', () => {
  for (const item of ['> 1. first', '> * star', '> + plus', '> 2) paren']) {
    const merged = S.mergePlanBlock(['> [!note]- Research plan', '> **Points**', item], real(), 'a', opts());
    assert.equal(merged[3], '>', item);
  }
});
test('F: a block that already has a blank line before its last list is not given a second one', () => {
  const lines = ['> [!note]- Research plan', '> **This card answers**', '> Q a', '> **Points**', '> - p1', '>', '> **Read these cards first**', '> - [[Notes/b|Instructor pay]]'];
  const merged = S.mergePlanBlock(lines, real(), 'a', opts());
  deepEqual(merged.slice(lines.length), ['>', '> **Settings it uses**', '> - Class size']);
});

// ---- research-settings -----------------------------------------------------------------------------------------------------
test('settings: format and parse go round', () => {
  assert.equal(S.formatResearchSetting('Class size', '8 students'), 'Class size: 8 students');
  assert.equal(S.formatResearchSetting('Class: size', '8 students (assumption)'), 'Class size: 8 students');
  assert.equal(S.formatResearchSetting('', '8'), '');
  assert.equal(S.formatResearchSetting('Size', ''), '');
  deepEqual(S.parseResearchSettings(['Class size: 8 students', 'Rate：5% : monthly', 'no colon', 7, ': nameless', 'x:']), [
    { name: 'Class size', value: '8 students' }, { name: 'Rate', value: '5% : monthly' }
  ]);
  deepEqual(S.parseResearchSettings(undefined), []);
  deepEqual(S.parseResearchSettings('Class size: 8'), []);
});
test('settings: changedSettings marks only a really different value', () => {
  const root = [{ name: 'Class size', value: '12 students', from: 'user' }, { name: 'Sessions', value: '10', from: 'editor' }];
  deepEqual(S.changedSettings([{ name: 'Class size', value: '8 students' }, { name: 'Sessions', value: '10' }], root), [{ name: 'Class size', was: '8 students', now: '12 students' }]);
  deepEqual(S.changedSettings([{ name: ' class size ', value: '12  students' }], root), [], 'name key and compact value');
  deepEqual(S.changedSettings([{ name: 'Sessions', value: '10 (assumption)' }], root), [], 'the assumption mark is not a change');
  deepEqual(S.changedSettings([{ name: 'Sessions', value: '１０' }], root), [], 'full width is the same value');
  deepEqual(S.changedSettings([{ name: 'Sessions', value: '9' }], [{ name: 'Sessions', value: '10 (assumption)', from: 'editor' }]), [{ name: 'Sessions', was: '9', now: '10' }]);
});
test('settings: a missing name or a duplicated root setting is never marked; an empty list marks nothing', () => {
  const used = [{ name: 'Class size', value: '8' }];
  deepEqual(S.changedSettings(used, []), []);
  deepEqual(S.changedSettings(used, [{ name: 'Other', value: '1', from: 'user' }]), []);
  deepEqual(S.changedSettings(used, [{ name: 'Class size', value: '9', from: 'user' }, { name: 'class size', value: '10', from: 'user' }]), []);
  deepEqual(S.changedSettings(used, [{ name: 'Class size', value: '9', from: 'user' }, { name: 'Class size', value: '9', from: 'user' }]), [], 'duplicated even when equal');
  deepEqual(S.changedSettings([], [{ name: 'Class size', value: '9', from: 'user' }]), []);
});

// ---- the session ---------------------------------------------------------------------------------------------------------
function setup(files = {}) {
  const store = new Map(Object.entries(files));
  const ports = {
    names,
    read: id => { const lines = store.get(id); return lines ? { kind: 'one', lines } : { kind: 'none' }; },
    write: (id, edit) => { store.set(id, edit(store.get(id) ?? [])); }
  };
  return { store, ports };
}
const runBatch = (plan, ports, extra = {}) => S.planBatchTrees(
  { plan: async () => plan }, { nodes: tree, describe, modes, requirements: '', userWords: [], base: { language: 'en', model: 'm', reasoning: 'low' }, blocks: ports, ...extra }, new AbortController().signal);
const realReply = () => ({
  assumptions: [{ name: 'Class size', value: '8 students', from: 'editor' }, { name: 'Sessions', value: '10', from: 'user' }],
  figures: [{ name: 'Rent total', owner: 'a' }], common: '',
  cards: [real().cards[0], real().cards[1], { id: 'c', question: 'Q c', points: ['p1', 'p2'], needs: [], ask: '', links: [], uses: [] }],
  structure: [{ kind: 'strengthen', targetId: 'c', reason: 'thin', title: 'Kiln firing', basis: { targetTitle: 'Clay supplies', targetParentId: 'r' } }]
});

test('session: the fresh structure is carried per tree; uses and the settings used come from the stored blocks', async () => {
  const env = setup();
  const session = await runBatch(realReply(), env.ports);
  deepEqual(session.structureOf('r').map(item => item.targetId), ['c']);
  deepEqual(session.usesOf('b'), ['Class size', 'Sessions']);
  deepEqual(session.usesOf('c'), []);
  deepEqual(session.settingsUsedBy('b'), ['Class size: 8 students', 'Sessions: 10']);
  deepEqual(session.settingsUsedBy('c'), []);
  deepEqual(session.settingsUsedBy('zzz'), []);
  assert.ok(env.store.get('b').includes('> **Settings it uses**'));
});
test('session: a user edit of the root value wins, and the settings used are the values the run uses', async () => {
  const env = setup({ r: ['> [!note]- Research plan', '> **Shared assumptions**', '> - Class size: 20 students', '> **Who owns each figure**'] });
  const session = await runBatch(realReply(), env.ports);
  deepEqual(session.settingsUsedBy('a'), ['Class size: 20 students']);
});
test('session: a duplicated setting name in the root is left out of the settings used', async () => {
  const env = setup({ r: ['> [!note]- Research plan', '> **Shared assumptions**', '> - Class size: 20', '> - class  size: 30'] });
  const session = await runBatch(realReply(), env.ports);
  deepEqual(session.settingsUsedBy('a'), []);
});
test('session: a reused stored plan has uses from its blocks and no structure', async () => {
  const first = setup();
  await runBatch(realReply(), first.ports);
  let calls = 0;
  const session = await S.planBatchTrees({ plan: async () => { calls++; return realReply(); } },
    { nodes: tree, describe, modes, requirements: '', userWords: [], base: { language: 'en', model: 'm', reasoning: 'low' }, blocks: first.ports }, new AbortController().signal);
  assert.equal(calls, 0, 'a uses label never causes a planning call');
  deepEqual(session.structureOf('r'), []);
  deepEqual(session.usesOf('a'), ['Class size']);
});
test('session: wrote and checkInputs give each tree its facts; unplanned cards are ignored; end empties them', async () => {
  const env = setup();
  const session = await runBatch(realReply(), env.ports);
  session.report('a', [{ name: 'Rent total', value: '9000', note: '' }]);
  session.wrote('a', { summary: 'Rent is 9000', updateMode: 'refresh' });
  session.wrote('b', { summary: 'Pay is 4000' });
  session.wrote('zzz', { summary: 'nope' });
  session.wrote('a', { summary: 'Rent is 9500', updateMode: 'refresh' });
  const inputs = session.checkInputs();
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0].rootId, 'r');
  deepEqual(inputs[0].written, [{ id: 'a', summary: 'Rent is 9500', updateMode: 'refresh' }, { id: 'b', summary: 'Pay is 4000' }]);
  deepEqual(inputs[0].reported, [{ name: 'Rent total', value: '9000', note: '' }]);
  deepEqual(inputs[0].figures, [{ name: 'Rent total', owner: 'a' }]);
  deepEqual(inputs[0].assumptions.map(item => item.name), ['Class size', 'Sessions']);
  deepEqual(inputs[0].structure.map(item => item.targetId), ['c']);
  inputs[0].written.length = 0;
  assert.equal(session.checkInputs()[0].written.length, 2, 'the inputs are copies');
  session.end();
  deepEqual(session.checkInputs(), []);
  deepEqual(session.structureOf('r'), []);
  session.wrote('a', { summary: 'late' });
  deepEqual(session.checkInputs(), []);
});
test('session: a plan with no ports (nothing stored) still carries structure and uses', async () => {
  const session = await runBatch(realReply(), undefined, { blocks: undefined });
  deepEqual(session.structureOf('r').map(item => item.targetId), ['c']);
  deepEqual(session.usesOf('b'), ['Class size', 'Sessions']);
  deepEqual(session.settingsUsedBy('b'), ['Class size: 8 students', 'Sessions: 10']);
});
