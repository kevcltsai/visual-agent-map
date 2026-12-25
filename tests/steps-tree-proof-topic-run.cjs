// Tree kinds P7b: the run module's part of 全部校對 over the real repository: the guarded write of one card, the one call, the look-up.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, topicNote, obsidian } = require('./support.cjs');

const { TopicRuns } = load('experiences/visual-map/topic-run.ts', { obsidian });
const { treeFoundFrom } = load('core/steps/tree-proof/step.ts', { obsidian });
const { lookupText } = load('core/steps/research-lookup/step.ts');
const { BookStepError, OVER_BUDGET_MESSAGE, isBookStepError } = load('core/steps/book-pipeline/base.ts');
const proofRun = load('experiences/visual-map/tree-proof-run.ts');
const plain = value => JSON.parse(JSON.stringify(value));

const DETAIL = 'Rent is 12萬 a month.\n\n![chart](assets/rent.png)\n\n```vam-chart\n{"type":"bar"}\n```\n\nStaff is 36萬 a month.';
async function setup(extra = {}) {
  const { repo, app, contents } = fixture('en');
  const node = await topicNote(repo, 'Cost');
  await repo.updateNote(node.path, { summary: 'The cost.', detail: DETAIL });
  const running = new Set(), activeTasks = new Map();
  const runs = new TopicRuns({
    running: () => running, activeTasks: () => activeTasks, aiTasks: () => ({}),
    clearOtherHistory() {}, refreshViews() {}, mutate: () => work => work(), progress: () => ({}), repository: () => repo, settings: () => ({ language: 'en', cliModel: 'm', researchModel: '', imageSearchModel: '' }), ...extra
  });
  const ctl = new AbortController();
  const read = async () => { const note = await repo.readNote(node.path); return { summary: note.summary, detail: note.detail }; };
  const write = async (next, over = {}) => {
    const changes = [];
    const before = await read();
    const outcome = await runs.proof.writeTreeCard({ path: node.path, read: before, next, map: undefined, origin: 'view', signal: ctl.signal, onWritten: change => changes.push(change), ...over });
    return { outcome, changes };
  };
  return { repo, node, runs, running, contents, read, write, ctl };
}

test('a card is written once, only the sentence changes: the picture, the chart block and the frontmatter stay; the undo step gets before and after', async () => {
  const s = await setup();
  const raw = () => s.contents.get(s.node.path);
  const before = raw();
  const { outcome, changes } = await s.write({ summary: 'The cost.', detail: DETAIL.replace('Staff is 36萬', 'Staff is 48萬') });
  assert.equal(outcome, 'written');
  const after = raw();
  assert.match(after, /Staff is 48萬 a month\./);
  assert.match(after, /!\[chart\]\(assets\/rent\.png\)/);
  assert.match(after, /```vam-chart\n\{"type":"bar"\}\n```/);
  assert.equal(after.split('---')[1].replace(/^updated:.*$/m, ''), before.split('---')[1].replace(/^updated:.*$/m, ''), 'frontmatter is the same but the update time');
  assert.equal(changes.length, 1);
  assert.match(changes[0].before.detail, /36萬/);
  assert.match(changes[0].after.detail, /48萬/);
});

test('a changed summary keeps the table of the automatic preview and corrects the passage in it', async () => {
  const s = await setup();
  const table = '| Cost | Amount |\n|---|---:|\n| Staff | 36萬 a month |';
  await s.repo.updateNote(s.node.path, { summary: 'The cost is 48萬.', autoPreview: `It is mostly staff.\n\n${table}` });
  assert.match((await s.repo.readNote(s.node.path)).previewSection, /\| Staff \| 36萬 a month \|/);
  const { outcome, changes } = await s.write(
    { summary: 'The cost is 60萬.', detail: DETAIL.replace('36萬 a month', '48萬 a month') },
    { edits: [{ old: 'The cost is 48萬', new: 'The cost is 60萬' }, { old: '36萬 a month', new: '48萬 a month' }] }
  );
  assert.equal(outcome, 'written');
  const after = await s.repo.readNote(s.node.path);
  assert.equal(after.summary, 'The cost is 60萬.');
  assert.match(after.previewSection, /It is mostly staff\./);
  assert.match(after.previewSection, /\| Staff \| 48萬 a month \|/);
  assert.match(changes[0].before.previewSection, /36萬 a month/);
});

test('a preview takes all the new numbers or none: rows that follow beside a total that does not leave it as it was', async () => {
  const table = total => `| Cost | Amount |\n|---|---:|\n| Staff | 36萬 a month |\n| All | ${total} |`;
  const sure = [{ old: '36萬 a month', new: '48萬 a month' }, { old: 'All of it is 40萬', new: 'All of it is 52萬' }];
  const unsure = [sure[0], { old: 'All of it is 40萬', new: 'Staff and rent are 52萬' }];
  const write = async (total, wholePreview, edits = unsure) => {
    const s = await setup();
    await s.repo.updateNote(s.node.path, { summary: 'The cost.', detail: `${DETAIL}\n\nAll of it is 40萬.`, autoPreview: `It is mostly staff.\n\n${table(total)}` });
    const read = await s.read();
    await s.runs.proof.writeTreeCard({ path: s.node.path, read, next: { summary: read.summary, detail: edits.reduce((text, item) => text.replace(item.old, item.new), read.detail) }, edits, wholePreview, map: undefined, origin: 'v', signal: s.ctl.signal, onWritten() {} });
    return (await s.repo.readNote(s.node.path)).previewSection;
  };
  assert.match(await write('about 40萬 in all', true), /36萬 a month[\s\S]*40萬/);
  assert.match(await write('about 40萬 in all', false), /48萬 a month[\s\S]*40萬/, 'the proofread of the whole tree does as before');
  assert.match(await write('see the note', true), /48萬 a month/);
  assert.match(await write('about 40萬 in all', true, sure), /48萬 a month[\s\S]*about 52萬 in all/, 'the total in its own words follows where it is certain');
});

test('the summary keeps a hash of what the AI wrote: a program step follows it, a change of the user breaks it and stays the user\'s', async () => {
  const s = await setup();
  const hash = load('core/detail-ai-hash.ts');
  const by = async () => { const note = await s.repo.readNote(s.node.path); return hash.writtenBy(note.summaryAiHash, hash.summaryAiHash(note.summary)); };
  assert.equal(await by(), undefined, 'an older note');
  await s.repo.updateNote(s.node.path, { summary: 'It is 48萬.', detail: DETAIL, aiDetail: 'result' });
  assert.equal(await by(), 'ai');
  await s.write({ summary: 'It is 50萬.', detail: DETAIL });
  assert.equal(await by(), 'ai');
  await s.repo.updateNote(s.node.path, { summary: 'It is 70萬.' });
  assert.equal(await by(), 'user');
  await s.write({ summary: 'It is 70萬 a month.', detail: DETAIL });
  assert.equal(await by(), 'user');
  await s.repo.updateNote(s.node.path, { summary: 'It is 60萬.', detail: DETAIL, aiDetail: 'rewrite' });
  assert.equal(await by(), 'ai');
});

test('refused: the user changed the card since it was read, it is locked, a run is on it, or it is gone', async () => {
  let s = await setup();
  const read = await s.read();
  await s.repo.updateNote(s.node.path, { detail: `${DETAIL}\nMine.` });
  let out = await s.runs.proof.writeTreeCard({ path: s.node.path, read, next: { summary: read.summary, detail: 'X' }, map: undefined, origin: 'v', signal: s.ctl.signal, onWritten() { assert.fail('no write'); } });
  assert.equal(out, 'edited');
  assert.match(s.contents.get(s.node.path), /Mine\./);
  s = await setup();
  await s.repo.writeAiLocked(s.node.path, true);
  assert.equal((await s.write({ summary: 'The cost.', detail: 'X' })).outcome, 'locked');
  assert.doesNotMatch(s.contents.get(s.node.path), /^X$/m);
  s = await setup();
  s.running.add(s.node.path);
  assert.equal((await s.write({ summary: 'The cost.', detail: 'X' })).outcome, 'edited');
  s = await setup();
  s.ctl.abort();
  assert.notEqual((await s.write({ summary: 'The cost.', detail: 'X' })).outcome, 'written');
  assert.equal(await s.runs.proof.writeTreeCard({ path: 'missing.md', read: { summary: '', detail: '' }, next: { summary: '', detail: '' }, map: undefined, origin: 'v', signal: new AbortController().signal, onWritten() {} }), 'failed');
});

test('a change never wakes a picture or tag that an earlier guard wrote as text', async () => {
  for (const [asText, live] of [['<\u200bimg src="https://x.example/a?d=1">', '<img src="https://x.example/a?d=1">'], ['!\u200b[a](https://x.example/a.png)', '![a](https://x.example/a.png)']]) {
    const s = await setup();
    await s.repo.updateNote(s.node.path, { detail: `${DETAIL}\n\n${asText}` });
    const { detail } = await s.read();
    assert.ok(detail.includes(asText));
    const before = s.contents.get(s.node.path);
    const { outcome, changes } = await s.write({ summary: 'The cost.', detail: detail.replace(asText, live) });
    assert.equal(outcome, 'failed');
    assert.equal(changes.length, 0);
    assert.equal(s.contents.get(s.node.path), before);
  }
});

test('the preview follows only a changed summary: a longer preview stays when only the detail changed', async () => {
  const s = await setup();
  await s.repo.updateNote(s.node.path, { summary: 'The cost.', detail: DETAIL, autoPreview: 'The cost of the shop is a lot more than the rent alone, and the staff is the larger part of it.' });
  const preview = () => (s.contents.get(s.node.path).match(/> \[!info\]- Preview\n(?:>.*\n?)*/) ?? [''])[0];
  const kept = preview();
  assert.match(kept, /larger part/);
  const first = await s.write({ summary: 'The cost.', detail: DETAIL.replace('36萬', '48萬') });
  assert.equal(first.outcome, 'written');
  assert.equal(preview(), kept);
  const second = await s.write({ summary: 'The cost is 60萬.', detail: DETAIL.replace('36萬', '48萬') });
  assert.equal(second.outcome, 'written');
  assert.match(s.contents.get(s.node.path), /summary: The cost is 60萬\./);
});

const request = (over = {}) => ({ kind: 'knowledge', language: 'en', model: 'model-x', reasoning: 'low', usageMapPath: 'Map.md', cards: [
  { id: 'h', title: 'Head', parentId: null, summary: 'S', detail: 'D', changed: false, locked: false, readonly: false },
  { id: 'a', title: 'A', parentId: 'h', summary: 'S', detail: 'D', changed: false, locked: false, readonly: false }], ...over });

test('the one call: text only, no search, the model and usage path of the request; a reply is parsed', async () => {
  const seen = [];
  const aiCalls = { run: async (prepared, options, finish) => { seen.push(options); return finish(JSON.stringify({ edits: [], missing: [{ topic: 'Tax', why: 'w' }], lookup: [] })); } };
  const s = await setup({ proof: () => ({ aiCalls: () => aiCalls, timeoutMs: () => 1000 }) });
  const reply = await s.runs.proof.treeProof(request(), new AbortController().signal);
  assert.deepEqual(plain(reply), { edits: [], missing: [{ topic: 'Tax', why: 'w' }], lookup: [] });
  assert.equal(seen[0].model, 'model-x');
  assert.equal(seen[0].usage.mapPath, 'Map.md');
  assert.deepEqual(plain(seen[0].task).textOnly, true);
  assert.equal(seen[0].task.searchBudget, 0);
});

test('a request that is too long rejects with the over-budget error the runner splits on; a family that is too long is split and runs', async () => {
  const aiCalls = { run: async (prepared, options, finish) => finish(JSON.stringify({ edits: [], missing: [], lookup: [] })) };
  const s = await setup({ proof: () => ({ aiCalls: () => aiCalls, timeoutMs: () => 1000 }) });
  const big = 'x'.repeat(200_000);
  const huge = request({ cards: [...request().cards, { id: 'b', title: 'B', parentId: 'h', summary: 'S', detail: big, changed: false, locked: false, readonly: false }] });
  await assert.rejects(s.runs.proof.treeProof(huge, new AbortController().signal), error => { assert.equal(isBookStepError(error), true); assert.equal(error.message, OVER_BUDGET_MESSAGE); return true; });
  // The runner, over the real call: the big card makes the first request too long, the half without it goes through.
  const cards = [['h', null, 'H.'], ['a', 'h', 'A.'], ['b', 'h', big]].map(([id, parentId, detail]) => ({ id, parentId, title: id, kind: 'knowledge', researched: true, summary: id, detail, basisIds: id === 'h' ? ['a', 'b'] : [] }));
  const ports = {
    read: async id => { const card = cards.find(item => item.id === id); return { summary: card.summary, detail: card.detail, researched: true, locked: false, ai: false }; },
    isBusy: () => false, backup: async () => true, write: async () => 'written',
    ask: (req, signal) => s.runs.proof.treeProof({ ...req, language: 'en', model: 'm', reasoning: 'low' }, signal),
    lookUp: async () => [], writeAligned: async () => {}, progress() {}
  };
  const out = plain(await proofRun.runTreeProofs(ports, { cards, scope: new Set(['h', 'a', 'b']) }, new AbortController().signal));
  assert.deepEqual(out.notProofread, [{ card: 'h', reason: 'too long' }], 'split first; the half with the big card alone is too long, not failed');
  assert.equal(out.calls, 1, 'the too long request is no call; the half with the small card is one');
});

test('the look-up: a fact is opened only when an event shows its page; the model claim does not count; zh and en', () => {
  for (const language of ['en', 'zh-TW']) {
    const open = url => ({ method: 'item/completed', params: { item: { type: 'webSearch', action: { type: 'openPage', url } } } });
    const hit = url => ({ method: 'item/completed', params: { item: { type: 'webSearch', results: [{ ref_id: 'turn0search0', url }] } } });
    const fact = (url, value) => ({ fact: 'Rent', value, date: '2026', url, title: 'Page', opened: true });
    const reply = { facts: [fact('https://a.example.org/x', '13萬'), fact('https://b.example.org/y', '14萬'), fact('https://c.example.org/z', '15萬')], media: [], notFound: ['Tax: rate'] };
    const text = lookupText(reply, [open('https://a.example.org/x'), hit('https://b.example.org/y')], language);
    const found = plain(treeFoundFrom(text, [{ card: 'a', question: 'rent?' }, { card: 'b', question: 'tax?' }]));
    assert.deepEqual(found.map(item => item.card), ['a', 'b']);
    assert.deepEqual(found[0].facts.map(item => [item.value, item.opened, item.url]), [['13萬', true, 'https://a.example.org/x'], ['14萬', false, '']]);
    assert.equal(found[0].facts[0].date, '2026');
    assert.equal(found[0].facts[0].title, 'Page');
    assert.deepEqual(found[0].notFound, ['Tax: rate', 'Rent'], 'what was neither opened nor searched is only listed as not found');
    assert.deepEqual(found[1].facts, []);
  }
});

test('the look-up call: asks the existing look-up with the questions; no host call is an error; the result is the facts', async () => {
  const calls = [];
  const stages = { lookUp: async (req, model, reasoning, signal) => { calls.push({ req, model, reasoning }); return { text: lookupText({ facts: [{ fact: 'Rent', value: '13萬', date: '', url: 'https://a.example.org/x', title: 'P', opened: false }], media: [], notFound: [] }, [{ method: 'item/completed', params: { item: { type: 'webSearch', action: { type: 'openPage', url: 'https://a.example.org/x' } } } }], 'en'), webEvents: [] }; } };
  const s = await setup({ stages: () => stages });
  const found = plain(await s.runs.lookUpTree({ about: [{ card: 'a', question: 'rent?' }], title: 'Cost', model: 'm', reasoning: 'low', language: 'en', usageMapPath: 'Map.md' }, new AbortController().signal));
  assert.equal(found[0].facts[0].opened, true, 'the model said false, the events say opened');
  assert.equal(calls[0].req.usageMapPath, 'Map.md');
  assert.match(calls[0].req.scope, /rent\?/);
  const none = await setup();
  await assert.rejects(none.runs.lookUpTree({ about: [], title: 'x', model: 'm', reasoning: 'low', language: 'en' }, new AbortController().signal));
});
