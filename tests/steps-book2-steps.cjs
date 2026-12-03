// Picture-book engine v2 AI steps (core/book/steps.ts): parsing, failure codes, stub detection, prompt contents. Fake AiPort, no live calls.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const support = require('./support.cjs');

const steps = support.load('core/book/steps.ts', { obsidian: support.obsidian });
const same = (actual, expected) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected);
const ctl = new AbortController();
const fake = replies => { const calls = []; return { calls, env: { language: 'en', lengthUnit: 'words', signal: ctl.signal, ai: { async call(request) { calls.push(request); const next = replies.shift(); return typeof next === 'string' ? { ok: true, text: next } : next; } } } }; };
const chapter = (id, extra = {}) => ({ id, title: `T${id}`, role: 'body', thesis: `thesis ${id}`, covers: ['a'], overview: false, examples: [{ name: `Ex${id}`, angle: 'x' }], ...extra });
const bible = { v: 1, title: 'Book', reader: 'r', goal: 'g', architecture: 'narrative', through: 'tl', threads: [], voice: { sample: 's', rules: ['r1'] }, style: { years: 'Y', numerals: 'N' }, terms: [{ canonical: 'Churchill', variants: ['Church'] }], chapters: [chapter('c1'), chapter('c2')], factSummaries: { c1: 'SUM-ONE', c2: 'SUM-TWO' } };
const sheet = { chapterId: 'c1', bibleRev: 3, planKey: 'k', facts: [{ claim: 'FACT-ONE', source: 'src', sure: true }], details: 'det', figures: [], summary: 'sum' };
const planInput = { title: 'Book', summary: 'S', rootId: 'root', cards: [{ id: 'c1', title: 'A', summary: '', parent: 'root' }, { id: 'c2', title: 'B', summary: '', parent: 'root' }], settings: { structure: 'story' } };
const planJson = (over = {}) => JSON.stringify({ bible: { title: 'Book', reader: 'r', goal: 'g', architecture: 'investigation', through: 'tl', threads: [{ name: 'T', kind: 'question', plantIn: 'c1', payoffIn: ['c2'] }], voice: { sample: 's', rules: [] }, style: { years: 'Y', numerals: 'N' }, terms: [], chapters: [chapter('c1'), chapter('c2')], ...over.bible }, ops: [], ...over.top });

test('plan: one web call, bible without fact summaries, ops with ids', async () => {
  const { calls, env } = fake([planJson({ top: { ops: [{ kind: 'rename', reason: 'r', card: 'c1', title: 'New' }] } })]);
  const out = await steps.planBook(env, planInput);
  assert.equal(out.ok, true);
  same(out.value.bible.factSummaries, {});
  assert.equal(out.value.bible.architecture, 'investigation');
  same(JSON.parse(JSON.stringify(out.value.ops)), [{ id: 'p1', kind: 'rename', reason: 'r', card: 'c1', title: 'New' }]);
  assert.equal(calls.length, 1); assert.equal(calls[0].web, true); assert.equal(calls[0].role, 'plan');
  assert.match(calls[0].prompt, /"structure":"story"/); assert.match(calls[0].prompt, /Story first/);
});

test('plan: the prompt states the structure cap the map applies (both live runs proposed more and got every op dropped)', async () => {
  const types = support.load('core/book/types.ts');
  const prompt = steps.prompts.plan(fake([]).env, planInput);
  assert.ok(prompt.includes(`At most ${types.MAX_STRUCTURE_OPS} ops, of which at most ${types.MAX_STRUCTURE_ADDS} add a chapter`), 'cap in the plan prompt');
});

const planWith = reply => steps.planBook(fake([reply, reply, reply]).env, planInput);

test('plan: architecture with its reason after it ("journey: ..." / "Investigation — ...") counts as the word (live sonnet wrote it 3/3 times); an unknown word is still refused', async () => {
  for (const [raw, want] of [['journey: each chapter unlocks the next', 'journey'], ['Investigation — a mystery', 'investigation'], ['  essays', 'essays']]) {
    const out = await planWith(planJson({ bible: { architecture: raw } }));
    assert.equal(out.ok, true, raw);
    assert.equal(out.value.bible.architecture, want);
  }
  assert.equal((await planWith(planJson({ bible: { architecture: 'chaotic: no' } }))).ok, false);
});

test('plan: new chapter needs an add op; dropped card needs a remove op; bad enum, extra field, bad JSON -> bad_json', async () => {
  const added = planJson({ bible: { chapters: [chapter('c1'), chapter('c2'), chapter('n1')] }, top: { ops: [{ kind: 'add', reason: 'r', title: 'N', summary: 's', parent: 'root', ref: 'n1' }] } });
  assert.equal((await steps.planBook(fake([added]).env, planInput)).ok, true);
  const cases = [planJson({ bible: { chapters: [chapter('c1'), chapter('c2'), chapter('n1')] } }), planJson({ bible: { chapters: [chapter('c1')] } }), planJson({ bible: { architecture: 'chaos' } }), planJson({ bible: { extra: 1 } }), planJson({ top: { extra: 1 } }), 'not json', '[]', planJson({ bible: { chapters: [chapter('c1'), chapter('c1')] } })];
  // A refused plan also says why (the next attempt is told).
  for (const text of cases) {
    const { reason, ...out } = await steps.planBook(fake([text]).env, planInput);
    same(out, { ok: false, code: 'bad_json' });
    assert.equal(typeof reason, 'string', text);
  }
  const removed = planJson({ bible: { chapters: [chapter('c1')], threads: [] }, top: { ops: [{ kind: 'remove', reason: 'r', card: 'c2' }] } });
  assert.equal((await steps.planBook(fake([removed]).env, planInput)).ok, true);
});

test('plan: a variant that only re-spells its own right spelling (case, spacing) is dropped, not a conflict; another term\'s spelling still is (release 0.37.0 replay)', async () => {
  const bibleMod = support.load('core/book/bible.ts', { obsidian: support.obsidian });
  const out = await planWith(planJson({ bible: { terms: [{ canonical: 'sunflower', variants: ['sun flower', 'Sunflower', 'sunflour'] }, { canonical: 'seed', variants: ['Sun Flower'] }] } }));
  assert.equal(out.ok, true);
  same(out.value.bible.terms, [{ canonical: 'sunflower', variants: ['sunflour'] }, { canonical: 'seed', variants: ['Sun Flower'] }]);
  same(bibleMod.checkBible(out.value.bible), [{ code: 'term_conflict', name: 'Sun Flower' }]);
  // The owner's own edits keep the full rule.
  same(bibleMod.checkBible({ ...bible, terms: [{ canonical: 'sunflower', variants: ['Sunflower'] }] }), [{ code: 'term_conflict', name: 'Sunflower' }]);
});

test('plan: a rejected reply says why (the card left out, the unknown id, the shape); the reason reaches the next prompt and no first prompt', async () => {
  const reason = async text => (await steps.planBook(fake([text]).env, planInput)).reason;
  assert.match(await reason(planJson({ bible: { chapters: [chapter('c1')], threads: [] } })), /card "c2" is neither a chapter nor removed or merged/);
  assert.match(await reason(planJson({ bible: { chapters: [chapter('c1'), chapter('c2'), chapter('n1')] } })), /chapter id "n1" is not a given card id or an add op ref/);
  assert.match(await reason(planJson({ bible: { threads: [{ name: 'T', kind: 'question', plantIn: 'c1', payoffIn: ['seeds'] }] } })), /thread .*"seeds".* not a chapter id/);
  assert.match(await reason(planJson({ top: { ops: [{ kind: 'remove', reason: 'r', card: 'zz' }] } })), /op .*"zz"/);
  assert.match(await reason(planJson({ bible: { chapters: [chapter('c1', { overview: true }), chapter('c2')] } })), /overview chapter "c1"/);
  assert.match(await reason(planJson({ bible: { chapters: [chapter('c1'), chapter('c1')] } })), /chapter ids repeat/);
  assert.match(await reason('not json'), /requested JSON shape/);
  const first = steps.prompts.plan(fake([]).env, planInput);
  assert.doesNotMatch(first, /previous reply was rejected/);
  const again = steps.prompts.plan(fake([]).env, { ...planInput, rejected: 'card "c2" is missing' });
  assert.ok(again.startsWith(first), 'the retry prompt is the first one plus the note');
  assert.match(again, /previous reply was rejected[\s\S]*"card \\"c2\\" is missing"/);
});

test('plan: clamps thesis, voice sample and rules; accepts a fenced JSON reply', async () => {
  const long = planJson({ bible: { voice: { sample: 'x'.repeat(900), rules: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] }, chapters: [chapter('c1', { thesis: 'y'.repeat(200) }), chapter('c2')] } });
  const out = await steps.planBook(fake(['```json\n' + long + '\n```']).env, planInput);
  assert.equal(out.value.bible.voice.sample.length, 400); assert.equal(out.value.bible.voice.rules.length, 6); assert.equal(out.value.bible.chapters[0].thesis.length, 80);
});

test('research: fact sheet carries the caller fence; web on; empty and malformed fail', async () => {
  const good = JSON.stringify({ facts: [{ claim: 'c', source: 's', sure: false }], details: 'd', figures: [{ need: 'photo', subject: 'x' }], summary: 'z'.repeat(500) });
  const { calls, env } = fake([good]);
  const out = await steps.researchChapter(env, bible, 'c1', { bibleRev: 7, planKey: 'pk' });
  assert.equal(out.value.bibleRev, 7); assert.equal(out.value.planKey, 'pk'); assert.equal(out.value.chapterId, 'c1'); assert.equal(out.value.summary.length, 300);
  assert.equal(calls[0].web, true);
  assert.equal(calls[0].requireWeb, true, 'the fact sheet must come from a search'); assert.equal(calls[0].label, 'c1');
  assert.match(calls[0].prompt, /^You gather facts[^\n]*WebSearch/);
  for (const text of [JSON.stringify({ facts: [], details: '', figures: [], summary: '' }), JSON.stringify({ facts: [{ claim: 'c', source: 's', sure: 'yes' }], details: '', figures: [], summary: '' }), JSON.stringify({ facts: [], details: 'd', figures: [{ need: 'video', subject: 'x' }], summary: '' }), 'oops'])
    same(await steps.researchChapter(fake([text]).env, bible, 'c1', { bibleRev: 1, planKey: 'k' }), { ok: false, code: 'bad_json' });
  same(await steps.researchChapter(fake([]).env, bible, 'nope', { bibleRev: 1, planKey: 'k' }), { ok: false, code: 'empty' });
  const trailed = '```json\n' + good + '\n```\n\n資料來源：\n- [A](https://a.example)';
  assert.equal((await steps.researchChapter(fake([trailed]).env, bible, 'c1', { bibleRev: 1, planKey: 'k' })).ok, true, 'a fenced sheet followed by a source list (live sonnet did this) still parses');
  const twoBlocks = '```json\n' + good + '\n```\n\nand an example:\n```json\n{"other":1}\n```';
  same(await steps.researchChapter(fake([twoBlocks]).env, bible, 'c1', { bibleRev: 1, planKey: 'k' }), { ok: false, code: 'bad_json' }, 'two fenced blocks that both parse are ambiguous: bad_json, not the last one');
});

test('draft prompt: whole bible, every fact summary, own sheet, thesis and examples, bans, no source-safety text', async () => {
  const { calls, env } = fake(['word '.repeat(1100)]);
  const out = await steps.draftChapter(env, bible, 'c1', sheet, 1000);
  assert.equal(out.ok, true);
  const p = calls[0].prompt;
  for (const needle of ['thesis c1', 'Exc1', 'Churchill', 'Church', 'SUM-ONE', 'SUM-TWO', 'FACT-ONE', '"through":"tl"', 'in at most one sentence', '上一章', '現有資料不足', 'mermaid', 'vam-fig', 'overview chapter only guides'])
    assert.ok(p.includes(needle), needle);
  assert.ok(!p.includes('Do not browse'), 'no source-safety browsing ban');
  assert.equal(calls[0].web, true); assert.equal(calls[0].role, 'write');
  assert.ok(!/factSummaries":\{"c1"/.test(p), 'summaries are given once, as lines');
});

test('draft and revise: stub detection on short, headings-only, unclosed fence; fenced wrapper stripped', async () => {
  const stubs = ['short', '## H\n\n<!-- vam-fig:{"subject":"a","kind":"photo"} -->\n' + ' '.repeat(2000), 'x'.repeat(900) + '\n```mermaid\ngraph TD\n'];
  for (const text of stubs) {
    same(await steps.draftChapter(fake([text]).env, bible, 'c1', sheet, 1000), { ok: false, code: 'stub' });
    same(await steps.reviseChapter(fake([text]).env, bible, 'c1', [{ id: 'c1', title: 'A', text: 'd' }], sheet, 1000), { ok: false, code: 'stub' });
  }
  const wrapped = await steps.draftChapter(fake(['```markdown\n' + 'word '.repeat(500) + '\n```']).env, bible, 'c1', sheet, 1000);
  assert.equal(wrapped.ok, true); assert.ok(!wrapped.value.includes('```'));
  same(await steps.draftChapter(fake([{ ok: false, code: 'timeout' }]).env, bible, 'c1', sheet, 1000), { ok: false, code: 'timeout' });
});

test('revise prompt: every full draft in context, own id, keeps markers', async () => {
  const { calls, env } = fake(['word '.repeat(300)]);
  await steps.reviseChapter(env, bible, 'c2', [{ id: 'c1', title: 'A', text: 'DRAFT-ONE' }, { id: 'c2', title: 'B', text: 'DRAFT-TWO' }], sheet, 1000);
  const p = calls[0].prompt;
  for (const needle of ['DRAFT-ONE', 'DRAFT-TWO', 'Your chapter id: c2', 'vam-fig', 'call back', 'FACT-ONE', 'Add no new fact', 'overview chapter only guides', 'about 1000 words', 'No lists']) assert.ok(p.includes(needle), needle);
  assert.equal(calls[0].web, true);
});

const rep = (over = {}) => ({ chapterId: 'c1', quote: 'q', replacement: 'r', kind: 'term', note: 'n'.repeat(90), ...over });
test('edit: parses replacements and open, clamps note, web on, read-only flag in prompt; bad shapes fail', async () => {
  const text = JSON.stringify({ replacements: [rep(), rep({ kind: 'thread' })], open: [{ chapterId: 'c2', quote: 'q', problem: 'p' }] });
  const { calls, env } = fake([text]);
  const out = await steps.editBook(env, bible, [{ id: 'c1', title: 'A', text: 'ONE' }, { id: 'c2', title: 'Tc2', text: 'TWO', readOnly: true }]);
  assert.equal(out.value.replacements.length, 2); assert.equal(out.value.replacements[0].note.length, 60);
  assert.equal(calls[0].web, true); assert.equal(calls[0].timeoutMs, 480000); assert.match(calls[0].prompt, /\[c2\] Tc2 \(read-only\)/);
  const badOnes = [JSON.stringify({ replacements: [rep({ kind: 'note' })], open: [] }), JSON.stringify({ replacements: [rep({ kind: 'bogus' })], open: [] }), JSON.stringify({ replacements: [{ ...rep(), extra: 1 }], open: [] }), JSON.stringify({ replacements: [], open: [], extra: 1 }), JSON.stringify({ replacements: 'x', open: [] }), JSON.stringify({ replacements: [rep({ quote: 5 })], open: [] }), '{']
  for (const t of badOnes) same(await steps.editBook(fake([t]).env, bible, []), { ok: false, code: 'bad_json' });
  same(await steps.editBook(fake([{ ok: false, code: 'cancelled' }]).env, bible, []), { ok: false, code: 'cancelled' });
});

test('proof: one chapter, kind fact only, other chapter ids rejected', async () => {
  const ch = { id: 'c1', title: 'A', text: 'BODY-ONE' };
  const ok = await steps.proofChapter(fake([JSON.stringify({ replacements: [rep({ kind: 'fact' })], open: [] })]).env, bible, ch);
  assert.equal(ok.ok, true);
  const { calls, env } = fake([JSON.stringify({ replacements: [], open: [] })]);
  await steps.proofChapter(env, bible, ch);
  assert.equal(calls[0].web, true); assert.match(calls[0].prompt, /BODY-ONE/); assert.match(calls[0].prompt, /chapterId is always c1/);
  for (const t of [JSON.stringify({ replacements: [rep({ kind: 'term' })], open: [] }), JSON.stringify({ replacements: [rep({ kind: 'fact', chapterId: 'c2' })], open: [] }), JSON.stringify({ replacements: [], open: [{ chapterId: 'c2', quote: '', problem: 'p' }] })])
    same(await steps.proofChapter(fake([t]).env, bible, ch), { ok: false, code: 'bad_json' });
});

test('notes: forced chapter id and kind note; extra fields fail', async () => {
  const ch = { id: 'c1', title: 'A', text: 'BODY' };
  const out = await steps.applyReaderNotes(fake([JSON.stringify({ replacements: [{ quote: 'q', replacement: 'r', note: 'n' }] })]).env, bible, ch, 'make it shorter');
  same(out.value, [{ chapterId: 'c1', quote: 'q', replacement: 'r', kind: 'note', note: 'n' }]);
  same(await steps.applyReaderNotes(fake([JSON.stringify({ replacements: [{ quote: 'q', replacement: 'r', note: 'n', kind: 'term' }] })]).env, bible, ch, 'x'), { ok: false, code: 'bad_json' });
});

test('parseEdit: bible edits parsed; unknown chapter, unknown kind, extra fields fail', () => {
  const edits = [{ kind: 'chapter', chapterId: 'c1', thesis: 'new' }, { kind: 'book', terms: [{ canonical: 'A', variants: ['B'] }] }, { kind: 'structure', op: { kind: 'move', reason: 'r', card: 'c2', parent: 'root' } }];
  const out = edits.map((edit, index) => steps.parseEdit(edit, index, bible));
  assert.equal(out.length, 3); assert.equal(out[2].op.id, 'c3');
  for (const edit of [{ kind: 'chapter', chapterId: 'zz', thesis: 't' }, { kind: 'weird' }, { kind: 'chapter', chapterId: 'c1', extra: 1 }, { kind: 'structure', op: { kind: 'remove', reason: 'r' } }])
    assert.throws(() => steps.parseEdit(edit, 0, bible));
});

test('editSettings: only changed fields come back, single line; extra or missing field, empty reply fail; no web', async () => {
  const current = { reader: 'adults', tone: 'warm' };
  const text = JSON.stringify({ reply: 'Made the\ntone dry.', changes: { reader: 'adults', goal: '', angle: '', tone: 'dry\nand sharp', length: '', style: '', structure: 'a story arc' } });
  const { calls, env } = fake([text]);
  const out = await steps.editSettings(env, current, 'drier please', [{ owner: 'hi', editor: 'hello' }]);
  same(out.value, { reply: 'Made the tone dry.', changes: [{ field: 'tone', value: 'dry and sharp' }, { field: 'structure', value: 'a story arc' }] });
  assert.notEqual(calls[0].web, true); assert.equal(calls[0].role, 'plan');
  assert.match(calls[0].prompt, /"reader":"adults"/); assert.match(calls[0].prompt, /drier please/);
  const all = { goal: '', angle: '', tone: '', length: '', style: '', structure: '', reader: '' };
  for (const body of [{ reply: 'r', changes: { ...all, extra: 'x' } }, { reply: 'r', changes: { goal: '' } }, { reply: '', changes: all }, { reply: 'r', changes: { ...all, tone: 1 } }, { reply: 'r', changes: all, more: 1 }])
    same(await steps.editSettings(fake([JSON.stringify(body)]).env, current, 'm', []), { ok: false, code: 'bad_json' });
  same(await steps.editSettings(fake(['not json']).env, current, 'm', []), { ok: false, code: 'bad_json' });
});

test('suggest: known fields only, single line, clamped; unknown field or empty fails', async () => {
  const out = await steps.suggestSettings(fake([JSON.stringify({ reader: 'a\nb', structure: 'z'.repeat(300) })]).env, 'T', 'S', ['A']);
  same(JSON.parse(JSON.stringify(out.value.map(s => [s.field, s.value.length]))), [['reader', 3], ['structure', 200]]);
  for (const t of [JSON.stringify({ colour: 'red' }), '{}', JSON.stringify({ reader: 4 })]) same(await steps.suggestSettings(fake([t]).env, 'T', 'S', []), { ok: false, code: 'bad_json' });
});

test('plan: referential integrity (threads, children, overview, op references) and last-JSON-block extraction', async () => {
  const withOps = ops => planJson({ top: { ops } });
  const cases = [
    planJson({ bible: { threads: [{ name: 'T', kind: 'setup', plantIn: 'zz', payoffIn: [] }] } }),
    planJson({ bible: { threads: [{ name: 'T', kind: 'setup', plantIn: 'c1', payoffIn: ['zz'] }] } }),
    planJson({ bible: { chapters: [chapter('c1', { children: ['zz'] }), chapter('c2')] } }),
    planJson({ bible: { chapters: [chapter('c1', { overview: true }), chapter('c2')] } }),
    withOps([{ kind: 'merge', reason: 'r', card: 'c2', into: 'zz' }]),
    withOps([{ kind: 'move', reason: 'r', card: 'c2', parent: 'zz' }]),
    withOps([{ kind: 'move', reason: 'r', card: 'c2', parent: 'root', after: 'zz' }]),
    withOps([{ kind: 'rename', reason: 'r', card: 'zz', title: 'x' }])
  ];
  for (const text of cases) {
    const { reason, ...out } = await steps.planBook(fake([text]).env, planInput);
    same(out, { ok: false, code: 'bad_json' });
    assert.equal(typeof reason, 'string', text);
  }
  const fine = planJson({ bible: { chapters: [chapter('c1', { overview: true, children: ['c2'] }), chapter('c2')] }, top: { ops: [{ kind: 'move', reason: 'r', card: 'c2', parent: 'c1', after: 'c1' }] } });
  assert.equal((await steps.planBook(fake([fine]).env, planInput)).ok, true);
  const merged = planJson({ bible: { chapters: [chapter('c1')], threads: [] }, top: { ops: [{ kind: 'merge', reason: 'r', card: 'c2', into: 'c1' }] } });
  assert.equal((await steps.planBook(fake([merged]).env, planInput)).ok, true);
  const talky = 'I searched first.\n{ "note": 1 }\nHere it is:\n' + JSON.stringify(JSON.parse(planJson()), null, 2);
  assert.equal((await steps.planBook(fake([talky]).env, planInput)).ok, true);
});

test('draft: a meta lead-in line is a stub; English length counts words; Chinese counts characters', async () => {
  const body = 'word '.repeat(300);
  for (const lead of ['我先查一下資料。', 'Here is the chapter:', 'Let me write it.']) same(await steps.draftChapter(fake([lead + '\n\n' + body]).env, bible, 'c1', sheet, 300), { ok: false, code: 'stub' });
  assert.equal((await steps.draftChapter(fake([body]).env, bible, 'c1', sheet, 300)).ok, true);
  same(await steps.draftChapter(fake(['word '.repeat(50)]).env, bible, 'c1', sheet, 300), { ok: false, code: 'stub' });
  const zh = fake(['字'.repeat(200)]);
  zh.env.language = 'zh'; zh.env.lengthUnit = 'characters';
  assert.equal((await steps.draftChapter(zh.env, bible, 'c1', sheet, 300)).ok, true);
  assert.match(zh.calls[0].prompt, /about 300 characters/);
});

test('draft prompt: anti-generated-prose rules; edit prompt flags recurring machine-written formulas; research role', async () => {
  const d = fake(['word '.repeat(300)]);
  await steps.draftChapter(d.env, bible, 'c1', sheet, 300);
  for (const needle of ['one particular author', 'not X but Y', 'no bullet or numbered lists', 'Name one thing instead of listing three', 'never replays that case', '事實上']) assert.ok(d.calls[0].prompt.includes(needle), needle);
  const e = fake([JSON.stringify({ replacements: [], open: [] })]);
  await steps.editBook(e.env, bible, []);
  assert.ok(e.calls[0].prompt.includes('machine-written'));
  const r = fake([JSON.stringify({ facts: [{ claim: 'c', source: 's', sure: true }], details: '', figures: [], summary: '' })]);
  await steps.researchChapter(r.env, bible, 'c1', { bibleRev: 1, planKey: 'k' });
  assert.equal(r.calls[0].role, 'plan');
});

test('revise: overview chapter prompt says it only guides; parseEdit accepts architecture, through, threads and bridge', async () => {
  const ov = { ...bible, chapters: [chapter('c1', { overview: true, children: ['c2'] }), chapter('c2')] };
  const { calls, env } = fake(['word '.repeat(300)]);
  await steps.reviseChapter(env, ov, 'c1', [{ id: 'c1', title: 'A', text: 'd' }], sheet, 300);
  assert.match(calls[0].prompt, /"overview":true/); assert.match(calls[0].prompt, /overview chapter only guides/);
  const edits = [{ kind: 'book', architecture: 'journey', through: 'new line', threads: [{ name: 'T', kind: 'question', plantIn: 'c1', payoffIn: ['c2'] }] }, { kind: 'chapter', chapterId: 'c2', bridge: 'hand over' }].map((edit, index) => steps.parseEdit(edit, index, bible));
  assert.equal(edits[0].architecture, 'journey'); assert.equal(edits[1].bridge, 'hand over');
  for (const edit of [{ kind: 'book', architecture: 'chaos' }, { kind: 'book', threads: [{ name: 'T', kind: 'question', plantIn: 'zz', payoffIn: [] }] }])
    assert.throws(() => steps.parseEdit(edit, 0, bible));
});

const zh = env => ({ ...env, language: 'zh-TW', lengthUnit: 'characters' });
const han = n => '字'.repeat(n);

test('zh books: Chinese numeral, full-width punctuation and Taiwan-rendering rules reach plan, draft, revise, edit and proof prompts; en books get none', async () => {
  const reply = () => ['word '.repeat(300)];
  for (const [name, run] of [
    ['draft', e => steps.draftChapter(e, bible, 'c1', sheet, 300)],
    ['revise', e => steps.reviseChapter(e, bible, 'c1', [{ id: 'c1', title: 'A', text: 'D' }], sheet, 300)],
    ['edit', e => steps.editBook(e, bible, [])],
    ['proof', e => steps.proofChapter(e, bible, { id: 'c1', title: 'A', text: 'D' })],
    ['plan', e => steps.planBook(e, planInput)]
  ]) {
    const z = fake(reply()); await run(zh(z.env));
    for (const needle of ['五個人', '，：？！；', 'Taiwan']) assert.ok(z.calls[0].prompt.includes(needle), `${name}: ${needle}`);
    const en = fake(reply()); await run(en.env);
    assert.ok(!en.calls[0].prompt.includes('五個人'), `${name} en`);
  }
});

test('voice: draft, revise and edit prompts carry the uneven-paragraph voice, the canon rule and the contradiction duty; plan asks for thread canon', async () => {
  const d = fake(['word '.repeat(300)]); await steps.draftChapter(d.env, bible, 'c1', sheet, 300);
  assert.match(d.calls[0].prompt, /uneven on purpose/); assert.match(d.calls[0].prompt, /canon/);
  const r = fake(['word '.repeat(300)]); await steps.reviseChapter(r.env, bible, 'c1', [{ id: 'c1', title: 'A', text: 'D' }], sheet, 300);
  assert.match(r.calls[0].prompt, /one-line "reveal" paragraph/); assert.match(r.calls[0].prompt, /Story facts/);
  const e = fake([JSON.stringify({ replacements: [], open: [] })]); await steps.editBook(e.env, bible, []);
  assert.match(e.calls[0].prompt, /with replacements[^]*never with a note/); assert.match(e.calls[0].prompt, /concede-then-flip/);
  const p = fake([JSON.stringify({ replacements: [], open: [] })]); await steps.proofChapter(p.env, bible, { id: 'c1', title: 'A', text: 'D' });
  assert.match(p.calls[0].prompt, /contradiction:/);
  const pl = fake([planJson()]); await steps.planBook(pl.env, planInput);
  assert.match(pl.calls[0].prompt, /threads\[\]\.canon/);
});

test('thread canon: parsed (optional, clamped); a thread without one is unchanged', async () => {
  const withCanon = JSON.parse(planJson()); withCanon.bible.threads = [{ name: 'T', kind: 'character', canon: 'x'.repeat(2000), plantIn: 'c1', payoffIn: [] }, { name: 'U', kind: 'question', plantIn: 'c1', payoffIn: [] }];
  const out = await steps.planBook(fake([JSON.stringify(withCanon)]).env, planInput);
  assert.equal(out.ok, true);
  assert.equal(out.value.bible.threads[0].canon.length, 1200); assert.equal('canon' in out.value.bible.threads[1], false);
});

test('edit prompt: the length rule names the floor (70% of the target) and asks for an open issue; no target, no rule', async () => {
  const a = fake([JSON.stringify({ replacements: [], open: [] })]); await steps.editBook(zh(a.env), bible, [], 3000);
  assert.ok(a.calls[0].prompt.includes('under 2100 characters') && a.calls[0].prompt.includes('too_short'));
  const b = fake([JSON.stringify({ replacements: [], open: [] })]); await steps.editBook(b.env, bible, []);
  assert.ok(!b.calls[0].prompt.includes('too_short'));
});

test('revise: a chapter far under the target gets one expand retry and the longer text wins; long enough or a still-short retry costs no more', async () => {
  const short = han(1500), long = han(2800);
  const a = fake([short, long]); const ra = await steps.reviseChapter(zh(a.env), bible, 'c1', [{ id: 'c1', title: 'A', text: 'D' }], sheet, 3000);
  assert.deepEqual([ra.ok, ra.value.length, a.calls.length], [true, 2800, 2]); assert.ok(a.calls[1].prompt.includes('far under the required'));
  const b = fake([han(2500)]); const rb = await steps.reviseChapter(zh(b.env), bible, 'c1', [{ id: 'c1', title: 'A', text: 'D' }], sheet, 3000);
  assert.deepEqual([rb.value.length, b.calls.length], [2500, 1]);
  const c = fake([han(1500), han(1250)]); const rc = await steps.reviseChapter(zh(c.env), bible, 'c1', [{ id: 'c1', title: 'A', text: 'D' }], sheet, 3000);
  assert.deepEqual([rc.value.length, c.calls.length], [1500, 2], 'the shorter retry is dropped');
});

test('zh written chapter: half-width punctuation after Han becomes full-width; code, comments, URLs, digits and English books stay', async () => {
  const text = '他說,我們走吧:好嗎?不!行;好。\n\n1,000人 12:30 see a,b http://x.y/a,b\n\n`中文,code`\n\n```mermaid\nA-->B,中文,x\n```\n\n<!-- vam-fig:{"subject":"中文,圖","kind":"photo"} -->\n' + han(20);
  const z = fake([text]); const out = await steps.draftChapter(zh(z.env), bible, 'c1', sheet, 20);
  const v = out.value;
  assert.ok(v.includes('他說，我們走吧：好嗎？不！行；好。'));
  for (const kept of ['1,000人', '12:30', 'see a,b', 'http://x.y/a,b', '`中文,code`', 'A-->B,中文,x', '"subject":"中文,圖"']) assert.ok(v.includes(kept), kept);
  const e = fake([text]); const outEn = await steps.draftChapter(e.env, bible, 'c1', sheet, 5);
  assert.ok(outEn.value.includes('他說,我們走吧'));
});

test('canon check: one fact call per chapter, then one comparison with every list; unknown chapter ids dropped; one failed list is left out; all failed returns the failure', async () => {
  const facts = JSON.stringify({ facts: [{ fact: '小澄二十九歲', quote: '小澄二十九歲' }] });
  const check = JSON.stringify({ mismatches: [{ chapterId: 'c2', quote: 'q', problem: 'p' }, { chapterId: 'zz', quote: 'q', problem: 'p' }] });
  const chapters = [{ id: 'c1', title: 'A', text: 'one' }, { id: 'c2', title: 'B', text: 'two' }];
  const a = fake([facts, facts, check]);
  const r = await steps.checkCanon(a.env, bible, chapters);
  same(r, { ok: true, value: [{ chapterId: 'c2', quote: 'q', problem: 'p' }] });
  assert.equal(a.calls.length, 3);
  assert.match(a.calls[0].prompt, /^You are a fact checker\. List/); assert.equal(a.calls[0].web, undefined);
  assert.match(a.calls[2].prompt, /^You are a fact checker\. Below/); assert.match(a.calls[2].prompt, /小澄二十九歲/);
  const b = fake(['not json', facts, JSON.stringify({ mismatches: [] })]);
  same(await steps.checkCanon(b.env, bible, chapters), { ok: true, value: [] });
  assert.doesNotMatch(b.calls[2].prompt, /"chapterId":"c1"/);
  const c = fake([{ ok: false, code: 'provider' }, { ok: false, code: 'timeout' }]);
  same(await steps.checkCanon(c.env, bible, chapters), { ok: false, code: 'provider' });
  assert.equal(c.calls.length, 2);
  assert.match(steps.prompts.edit(a.env, bible, chapters, 0, [{ chapterId: 'c2', quote: 'q', problem: 'p' }]), /Mismatches a separate fact check found[\s\S]*"problem":"p"/);
});
