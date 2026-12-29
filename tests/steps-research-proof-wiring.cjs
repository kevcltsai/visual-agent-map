// Packet 4a: the proofread and the fix inside the one shared card-research run (TopicRuns.startResearch), with the real run and doubles for the AI calls.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { runCard, load } = S;
const { core, fixture, DEFAULT_SETTINGS, obsidian, withExpansionCoordinator, attachTopicRuns, startResearch, until } = S;

const MAP = 'Agent Workspace/Topics/map-a/Map.md';
const SENTENCE = 'The tower was built in 1530 by the guild.';
const OTHER = 'The guild met every spring.';
const READ = 'https://e.org/a';
const check = (over = {}) => ({ id: 'C1', kind: 'fact', chapter: 2, quote: SENTENCE, verdict: 'problem', problem: 'wrong year', fixable: true, why: '', suggestion: 'use 1503', sources: [READ], ...over });
const proofReply = (...checks) => ({ checks, prior: [] });
const fixReply = (replacement = 'The tower was built in 1503 by the guild.', over = {}) => ({ edits: [{ id: 'C1', chapter: 2, quote: SENTENCE, replacement, ...over }] });
/** The answers of a proofread double that reads: same with the page sentence when a source says the sentence word for word; else a sentence with a number is absent, and one without states no fact. */
function answersFor({ cited = [], sources }, checks) {
  return cited.map(({ id, text }) => {
    const page = sources.find(source => source.text.includes(text));
    const doubted = checks.some(item => item.quote.includes(text) && item.verdict !== 'ok');
    // The whole line of the page, as a proofread copies a sentence, not the piece that matches.
    const quote = page?.text.split('\n').find(line => line.includes(text));
    return page && !doubted ? { id, verdict: 'same', proofs: [{ source: page.id, quote }], year: '' } : { id, verdict: /\d/.test(text) || doubted ? 'absent' : 'own', proofs: [], year: '' };
  });
}
// `check`: a full research compares its text with the pages only when the user's press asked for it (the last test here is one without).
const research = { researchMode: 'local', researchDepth: 'normal', visualMode: 'off', referenceGroups: [], switches: { check: true } };
const forever = signal => new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))));

/** One card, a plugin double whose writing call answers `detail`, and an AiCalls double that answers the proof and fix calls from `script`. */
async function harness({ read = false, detail = read ? `${SENTENCE} [a](${READ})\n\n${OTHER}` : `${SENTENCE}\n\n${OTHER}`, script = {}, timeoutMs = 60_000, noPort = false, plugin = {} } = {}) {
  const { repo, app, contents, files } = fixture('en');
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(mapDoc));
  // The picture the notes of these tests show.
  await app.vault.create('attachments/a.png', '');
  const node = await repo.createNote('Tower', 'gpt-6-luna', mapDoc, MAP, 'workspace');
  await repo.updateNote(node.path, { prompt: 'Research the tower', detail: 'Old text.', aiDetail: 'result' });
  mapDoc.nodes.push(node);
  await repo.saveMap(MAP, mapDoc);
  const log = { rawAtProof: undefined, writing: 0, proof: [], fix: [], recheck: [], order: [], charts: [], done: [], notices: [] };
  const aiCalls = {
    run: async (prepared, options, finish) => {
      const kind = options.topic.endsWith('recheck') ? 'recheck' : options.topic.endsWith('fix') ? 'fix' : 'proof';
      await options.admission?.reserve();
      log[kind].push({ options, input: prepared.input });
      log.order.push(kind);
      log.rawAtProof ??= contents.get(node.path);
      const reply = await (script[kind] ?? (() => (kind === 'proof' ? proofReply() : kind === 'recheck' ? { facts: [] } : fixReply())))(options, prepared.input);
      if (kind === 'proof' && reply && typeof reply === 'object' && !reply.facts) reply.facts = answersFor(prepared.input, reply.checks ?? []);
      return finish(JSON.stringify(reply), {});
    }
  };
  const host = withExpansionCoordinator({
    repo, settings: { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna', cliReasoning: 'low', aiTaskTimeoutMinutes: 1 }, running: new Set(),
    rebuildDerivedData: async () => {},
    recordFailure: (_label, error) => String(error?.message ?? error), views: () => [], mutate: async work => work(),
    confirmAiUsage: async (_model, run) => { await run(); return true; },
    askModel: async (context, _model, _reasoning, _signal, _exchange, accepted) => {
      log.writing++; log.order.push('write'); accepted?.();
      return { summary: 'AI summary', detail, visualReferences: [], suggestions: [], sourceUrls: read ? [READ] : [] };
    },
    ...plugin
  });
  if (!noPort) host.proofPorts = { aiCalls: () => aiCalls, pageFetch: () => read ? async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: 'page text' }) : async () => { throw new Error('no network'); }, parseHtml: x => x, timeoutMs: () => timeoutMs };
  repo.settings = host.settings;
  const { VisualAgentMapView } = S.load('main.ts', { obsidian: { ...obsidian, Notice: class { constructor(message) { log.notices.push(message); } hide() {} } } });
  const view = new VisualAgentMapView({ app }, attachTopicRuns(host));
  view.chatHighlight.armHighlightFade = () => {};
  const hydrate = async () => { view.notes = new Map(await Promise.all(mapDoc.nodes.map(async n => [n.id, await repo.readNote(n.path, mapDoc)]))); };
  Object.assign(view, { path: MAP, map: mapDoc, contentEl: { querySelector: () => null }, render() {}, ancestorContext: async () => '' }); Object.assign(view.mapWrite ??= {}, { hydrate });
  view.plugin.topicRuns.charts.ask = job => { log.charts.push({ job, order: log.order.length, at: [...log.order] }); };
  await hydrate();
  const run = async (options = {}) => {
    const handle = await startResearch(host, node, { map: mapDoc, request: { task: 'go', ...research, ...(options.request ?? {}) }, done: result => { log.done.push(result); }, queueCharts: job => log.charts.push({ job, at: [...log.order] }), ...options.start });
    await handle?.finished;
    return handle;
  };
  return { repo, app, contents, files, host, view, node, log, run, hydrate, mapDoc, note: () => repo.readNote(node.path, mapDoc), raw: () => contents.get(node.path) };
}


/** The file without the 查不到來源 mark (frontmatter `research-unsourced` and its list items) and the write time. */
const withoutMark = raw => raw.replace(/^research-unsourced:\n(?:  - .*\n)+/m, '').replace(/^updated: .*\n/m, '');

test('Standard: the writing call, one proof call; a clean proofread writes nothing more and says so', async () => {
  const h = await harness({ read: true });
  await h.run();
  assert.deepEqual(h.log.order, ['write', 'proof']);
  assert.equal(h.log.fix.length, 0);
  assert.equal(h.raw(), h.log.rawAtProof, 'a clean proofread leaves the file byte-identical to what the research wrote');
  assert.deepEqual(JSON.parse(JSON.stringify(h.log.done[0].proof)), { fixed: 0, unverified: 0, unreadable: 0, unchanged: 0, noSources: false });
  assert.equal((await h.note()).status, 'completed');
});

test('Standard with a problem: writing, proof, fix (3 calls); the fixed sentence is written and the note is completed', async () => {
  const h = await harness({ read: true, script: { proof: () => proofReply(check()), fix: () => fixReply() } });
  await h.run();
  assert.deepEqual(h.log.order, ['write', 'proof', 'fix']);
  const note = await h.note();
  assert.ok(note.detail.includes('built in 1503') && !note.detail.includes('1530'));
  assert.equal(note.status, 'completed');
  assert.equal(h.log.done[0].proof.fixed, 1);
  assert.equal(h.log.done[0].proof.skipped, undefined);
});

test('the longer preview stays when no fact changed and the summary is as written; a fact fix or a reworded summary gives way to the corrected summary', async () => {
  const preview = 'AI summary\n\nThe tower dates from 1530.';
  const of = async (proof, fix, fixed) => {
    const h = await harness({ read: true, script: { proof: () => proofReply(proof), fix: () => fix } });
    const ask = h.host.askModel;
    h.host.askModel = async (...args) => ({ ...(await ask(...args)), preview });
    await h.run();
    assert.equal(h.log.done[0].proof.fixed, fixed);
    return h.raw();
  };
  const unverified = await of(check({ verdict: 'unverifiable' }), undefined, 0);
  assert.match(unverified, /The tower dates from 1530/);
  assert.match(await of(check({ kind: 'fluency', quote: OTHER, sources: [], suggestion: 'shorter' }), { edits: [{ id: 'C1', chapter: 2, quote: OTHER, replacement: 'The guild met in spring.' }] }, 1), /The tower dates from 1530/);
  const fixed = await of(check(), fixReply(), 1);
  assert.doesNotMatch(fixed, /1530/, 'no old fact is left in the preview');
  assert.match(fixed, /AI summary/);
  const reworded = await of(check({ kind: 'fluency', chapter: 1, quote: 'AI summary', sources: [], suggestion: 'reword' }), { edits: [{ id: 'C1', chapter: 1, quote: 'AI summary', replacement: 'The overview in brief' }] }, 1);
  assert.match(reworded, /The overview in brief/);
  const shown = /> \[!info\]- Preview\n((?:> .*\n?)+)/.exec(reworded)[1];
  assert.doesNotMatch(shown, /1530|AI summary/, 'the old wording does not come back as a second paragraph of the preview');
});

test('a planned card: after a fix the note is still the AI text, and a figure the fix took out of the note is not reported', async () => {
  const h = await harness({ read: true, script: { proof: () => proofReply(check()), fix: () => fixReply() } });
  const ask = h.host.askModel;
  h.host.askModel = async (...args) => ({ ...(await ask(...args)), figures: [{ name: 'Year', value: '1530', note: '' }, { name: 'Meeting', value: 'spring', note: '' }, { name: 'Floors', value: '7', note: '' }] });
  await h.repo.updateNote(h.node.path, { detail: '' });
  await h.run();
  assert.equal(h.log.done[0].proof.fixed, 1);
  const { isPureAiDetail } = S.load('core/detail-ai-hash.ts');
  assert.equal(isPureAiDetail(await h.note()), true);
  assert.deepEqual([...h.log.done[0].figures].map(figure => figure.name), ['Meeting', 'Floors']);
});

test('Deep runs the same steps as Standard; Quick (fast) is exactly the writing call', async () => {
  const deep = await harness({ read: true, script: { proof: () => proofReply(check()) } });
  await deep.run({ request: { researchDepth: 'deep' } });
  assert.deepEqual(deep.log.order, ['write', 'proof', 'fix']);
  const fast = await harness({ read: true, script: { proof: () => proofReply(check()) } });
  await fast.run({ request: { researchDepth: 'fast' } });
  assert.deepEqual(fast.log.order, ['write']);
  assert.equal(fast.log.done[0].proof, undefined);
});

test('a host without the proof port, and the book (options.pipeline), run only the writing call', async () => {
  const bare = await harness({ noPort: true });
  await bare.run();
  assert.deepEqual(bare.log.order, ['write']);
  const book = await harness({ read: true, script: { proof: () => proofReply(check()) } });
  const pipeline = { authorize: () => true, onDiscarded() {}, onBudgetExhausted() {}, keepSummary: false };
  await book.run({ start: { pipeline } });
  assert.deepEqual(book.log.order, ['write'], 'the book keeps its own proofread; this run adds none');
});

test('an unverifiable fact on a readable source leaves the note byte-identical, with no fix call; the line counts it', async () => {
  const detail = `${SENTENCE} [a](https://e.org/a)\n\n${OTHER}`;
  const h = await harness({ detail, script: { proof: () => proofReply(check({ verdict: 'unverifiable' })) } });
  h.host.proofPorts.pageFetch = () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: 'page text' });
  h.host.askModel = async (_c, _m, _r, _s, _e, accepted) => { h.log.writing++; h.log.order.push('write'); accepted?.(); return { summary: 'AI summary', detail, visualReferences: [], suggestions: [], sourceUrls: ['https://e.org/a'] }; };
  await h.run();
  assert.deepEqual(h.log.order, ['write', 'proof']);
  assert.equal(h.log.done[0].proof.unverified, 1);
  assert.equal(h.log.done[0].proof.skipped, undefined);
  assert.equal(h.raw(), h.log.rawAtProof, 'one unconfirmed claim is below the 查不到來源 bar: nothing is written');
  assert.equal((await h.note()).researchUnsourced, undefined);
  assert.ok(!(await h.note()).detail.includes('could not be verified'));
});

test('three unconfirmed claims add only the 查不到來源 mark to the note, with no fix call', async () => {
  const THIRD = 'The guild kept a ledger.';
  const detail = `${SENTENCE} [a](https://e.org/a)\n\n${OTHER} [a](https://e.org/a)\n\n${THIRD} [a](https://e.org/a)`;
  const unv = (id, quote) => check({ id, quote, verdict: 'unverifiable', problem: '', fixable: false, suggestion: '' });
  const h = await harness({ detail, script: { proof: () => proofReply(unv('C1', SENTENCE), unv('C2', OTHER), unv('C3', THIRD)) } });
  h.host.proofPorts.pageFetch = () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: 'page text' });
  h.host.askModel = async (_c, _m, _r, _s, _e, accepted) => { h.log.writing++; h.log.order.push('write'); accepted?.(); return { summary: 'AI summary', detail, visualReferences: [], suggestions: [], sourceUrls: ['https://e.org/a'] }; };
  await h.run();
  assert.equal(h.log.done[0].proof.unverified, 3);
  assert.equal(withoutMark(h.raw()), withoutMark(h.log.rawAtProof), 'only the 查不到來源 mark is added');
  assert.equal((await h.note()).researchUnsourced[0].count, 3);
});

test('the note is written before the proofread starts', async () => {
  let seen;
  const h = await harness({ read: true, script: { proof: async () => { seen = await h.note(); return proofReply(); } } });
  await h.run();
  assert.equal(seen.status, 'completed');
  assert.ok(seen.detail.includes(SENTENCE));
});

// ---- failure leaves the note ---------------------------------------------------------------------------------------------
const reasons = [
  ['the proofread throws', { proof: () => { throw new Error('boom'); } }, 'failed', 'proof'],
  ['the reply is unusable', { proof: () => ({ nonsense: true }) }, 'bad_reply', 'proof'],
  ['the budget refuses', { proof: () => { throw Object.assign(new Error('budget-exhausted'), { name: 'BudgetExhaustedError' }); } }, 'budget', 'proof'],
  ['the fix throws', { proof: () => proofReply(check()), fix: () => { throw new Error('boom'); } }, 'failed', 'fix'],
  ['the fix reply is unusable', { proof: () => proofReply(check()), fix: () => ({ nonsense: true }) }, 'bad_reply', 'fix'],
  ['the fix edits nothing the program accepts', { proof: () => proofReply(check()), fix: () => fixReply('x'.repeat(500)) }, 'refused', 'fix']
];
for (const [name, script, reason, phase] of reasons) test(`${name}: the written note stays byte-identical, the research succeeds, skipped is ${phase}/${reason}`, async () => {
  const h = await harness({ read: true, script });
  await h.run();
  assert.equal(h.raw(), h.log.rawAtProof);
  assert.equal((await h.note()).status, 'completed');
  assert.equal(h.log.done.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.log.done[0].proof.skipped)), { phase, reason });
});


test('the calls carry the budget admission, the usage map and never the content log; the fix sees the same parts', async () => {
  const admission = { reserve() {} };
  const h = await harness({ read: true, script: { proof: () => proofReply(check()) } });
  await h.run({ request: { admission }, start: { usageMapPath: MAP } });
  for (const call of [...h.log.proof, ...h.log.fix]) {
    assert.equal(call.options.noContentLog, true);
    assert.equal(call.options.admission, admission);
    assert.equal(call.options.usage.mapPath, MAP);
    assert.equal(call.options.task.textOnly, true);
  }
  assert.equal(h.log.fix[0].input.model, 'gpt-6-luna');
});

// ---- a counting admission that runs out ----------------------------------------------------------------------------------------
/** The run's admission: the writing call is already counted (`used` 1); every later call reserves one and is refused past `limit`. */
const counting = limit => ({ used: 1, async reserve() { if (this.used >= limit) throw Object.assign(new Error('budget-exhausted'), { name: 'BudgetExhaustedError' }); this.used++; } });

test('a counting admission that is full after the writing call: no proofread call is made, the note is kept, the outcome says budget', async () => {
  const admission = counting(1);
  const h = await harness({ read: true, script: { proof: () => proofReply(check()) } });
  await h.run({ request: { admission } });
  assert.deepEqual(h.log.order, ['write'], 'the refused call was never made');
  assert.equal(admission.used, 1);
  const note = await h.note();
  assert.equal(note.status, 'completed');
  assert.ok(note.detail.includes('built in 1530'), 'the written note is untouched');
  assert.deepEqual(JSON.parse(JSON.stringify(h.log.done[0].proof.skipped)), { phase: 'proof', reason: 'budget' });
});

test('a counting admission that is full after the proofread: no fix call is made, the note is kept byte-identical, the outcome says budget', async () => {
  const admission = counting(2);
  const h = await harness({ read: true, script: { proof: () => proofReply(check()), fix: () => fixReply() } });
  await h.run({ request: { admission } });
  assert.deepEqual(h.log.order, ['write', 'proof']);
  assert.equal(admission.used, 2);
  assert.equal(h.raw(), h.log.rawAtProof);
  assert.equal((await h.note()).status, 'completed');
  assert.deepEqual(JSON.parse(JSON.stringify(h.log.done[0].proof.skipped)), { phase: 'fix', reason: 'budget' });
});

// ---- Stop, the time limit, late replies ---------------------------------------------------------------------------------------
test('Stop during the proofread: the topic stays running until it ends, the note is unchanged, the research succeeded', async () => {
  const h = await harness({ read: true, script: { proof: (options) => forever(options.signal) } });
  const handle = await startResearch(h.host, h.node, { map: h.mapDoc, request: { task: 'go', ...research }, done: r => h.log.done.push(r), notify() {} });
  await until(() => h.log.proof.length === 1);
  assert.equal(h.host.topicRuns.isRunning(h.node.path), true, 'still registered while the proofread runs');
  assert.equal((await h.note()).status, 'completed', 'the note was written first');
  h.host.activeTasks.get(h.node.path).abort();
  await handle.finished;
  assert.equal(h.raw(), h.log.rawAtProof);
  assert.equal(h.host.topicRuns.isRunning(h.node.path), false);
  assert.equal((await h.note()).status, 'completed');
  assert.deepEqual(JSON.parse(JSON.stringify(h.log.done[0].proof.skipped)), { phase: 'proof', reason: 'stopped' });
});

test('Stop during the fix, and a late reply after Stop is dropped', async () => {
  let release;
  const late = new Promise(resolve => { release = resolve; });
  const h = await harness({ read: true, script: { proof: () => proofReply(check()), fix: () => late } });
  const handle = await startResearch(h.host, h.node, { map: h.mapDoc, request: { task: 'go', ...research }, done: r => h.log.done.push(r), notify() {} });
  await until(() => h.log.fix.length === 1);
  h.host.activeTasks.get(h.node.path).abort();
  await handle.finished;
  release(fixReply());
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(h.raw(), h.log.rawAtProof, 'the late fix never reaches the note');
  assert.deepEqual(JSON.parse(JSON.stringify(h.log.done[0].proof.skipped)), { phase: 'fix', reason: 'stopped' });
});

test('one time limit covers the proofread and the fix together; a provider that never answers ends as timeout', async () => {
  const h = await harness({ read: true, timeoutMs: 120, script: { proof: async () => { await new Promise(resolve => setTimeout(resolve, 80)); return proofReply(check()); }, fix: (options) => forever(options.signal) } });
  await h.run();
  assert.deepEqual(JSON.parse(JSON.stringify(h.log.done[0].proof.skipped)), { phase: 'fix', reason: 'timeout' });
  assert.ok(h.log.fix[0].options.task.timeoutMs < h.log.proof[0].options.task.timeoutMs, 'the fix gets what is left of the one limit, not a fresh one');
  assert.equal(h.raw(), h.log.rawAtProof);
  assert.equal((await h.note()).status, 'completed');
});

// ---- the fix is dropped when the note moved on --------------------------------------------------------------------------------
const dropped = [
  ['the user edited the note', async h => h.repo.updateNote(h.node.path, { summary: 'my own words' }), 'edited'],
  ['the topic was locked', async h => h.repo.writeAiLocked(h.node.path, true), 'locked'],
  ['the card was deleted', async h => { h.files.delete(h.node.path); h.contents.delete(h.node.path); }, 'gone']
];
for (const [name, act, reason] of dropped) test(`${name} during the proofread: the fix is dropped as ${reason} and nothing is overwritten`, async () => {
  let h;
  h = await harness({ read: true, script: { proof: () => proofReply(check()), fix: async () => { await act(h); return fixReply(); } } });
  await h.run();
  assert.deepEqual(JSON.parse(JSON.stringify(h.log.done[0].proof.skipped)), { phase: 'fix', reason });
  if (reason !== 'gone') { const raw = h.raw(); assert.ok(!raw.includes('built in 1503'), 'the fix is not written'); assert.ok(raw.includes('built in 1530')); }
  assert.equal(h.log.done.length, 1, 'the research still succeeded');
});

// ---- charts come after the proofread, from the note as it then is ---------------------------------------------------------------
test('charts are queued after the proofread and see the fixed text', async () => {
  const h = await harness({ read: true, script: { proof: () => proofReply(check()) } });
  await h.run();
  assert.equal(h.log.charts.length, 1);
  assert.deepEqual(h.log.charts[0].at, ['write', 'proof', 'fix'], 'queued only after the proofread and the fix');
  assert.ok(h.log.charts[0].job.detail.includes('built in 1503'));
  assert.ok(h.log.charts[0].job.saved.detail.includes('built in 1503'));
});

// ---- the two undo steps (the real view) ---------------------------------------------------------------------------------------
// An empty Detail is pure AI text after the research (the hash is recorded); 'Old text.' is the user's.
for (const start of ['Old text.', '']) test(`the fix is its own undo step: the first undo gives the unproofed text, the second the note before the research (from ${start ? 'user text' : 'an empty Detail'})`, async () => {
  const h = await harness({ read: true, script: { proof: () => proofReply(check()) } });
  if (!start) { await h.repo.updateNote(h.node.path, { detail: '' }); await h.hydrate(); }
  const before = await h.note();
  await new Promise(resolve => runCard(h.view, h.node, { done: resolve, failed: message => { throw new Error(message); }, request: { task: 'go', ...research } }));
  const fixed = await h.note();
  assert.ok(fixed.detail.includes('built in 1503'));
  await h.view.history.undo().undo();
  const first = await h.note();
  assert.ok(first.detail.includes('built in 1530') && !first.detail.includes('1503'), 'first undo: the text as the research wrote it');
  assert.equal(first.summary, 'AI summary');
  await h.view.history.undo().undo();
  const second = await h.note();
  assert.equal(second.detail, before.detail, 'second undo: the note before the research');
  assert.equal(h.view.history.canUndo, false);
  await h.view.history.redo().redo();
  await h.view.history.redo().redo();
  assert.ok((await h.note()).detail.includes('built in 1503'));
});

test('the fix undo and redo carry the preview: a fact fix with a longer AI preview', async () => {
  const preview = 'AI summary\n\nThe tower dates from 1530.';
  const h = await harness({ read: true, script: { proof: () => proofReply(check()) } });
  const ask = h.host.askModel;
  h.host.askModel = async (...args) => ({ ...(await ask(...args)), preview });
  const shown = async () => /> \[!info\]- Preview\n((?:> .*\n?)+)/.exec(h.raw())?.[1] ?? '';
  await new Promise(resolve => runCard(h.view, h.node, { done: resolve, failed: message => { throw new Error(message); }, request: { task: 'go', ...research } }));
  const fixed = await shown();
  assert.doesNotMatch(fixed, /1530/, 'the fact fix replaced the longer preview');
  await h.view.history.undo().undo();
  const first = await shown();
  assert.match(first, /The tower dates from 1530/, 'first undo: the preview as the research wrote it');
  assert.ok((await h.note()).detail.includes('1530'));
  await h.view.history.redo().redo();
  assert.equal(await shown(), fixed, 'redo: the corrected preview again');
  await h.view.history.undo().undo();
  assert.equal(await shown(), first);
  await h.view.history.undo().undo();
  assert.equal(h.view.history.canUndo, false);
  await h.view.history.redo().redo();
  await h.view.history.redo().redo();
  assert.equal(await shown(), fixed);
  assert.ok((await h.note()).detail.includes('built in 1503'));
});

// ---- 「新的放上面」: the old text stays byte-identical ---------------------------------------------------------------------------
const OLD = '### Core conclusions\n\nOld sentence one.\n\nOld sentence two.';
async function topHarness(script, detail, read = false) {
  const h = await harness({ detail, script, read });
  await h.repo.updateNote(h.node.path, { detail: OLD });
  h.host.proofPorts.pageFetch = () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: 'page text' });
  return h;
}
const oldPart = detail => detail.replace(/[\s\S]*?(Old sentence one\.\n\nOld sentence two\.)[\s\S]*/, '$1');
test('top: the fix touches only the new text; the old text stays byte-identical', async () => {
  const h = await topHarness({ proof: () => proofReply(check()), fix: () => fixReply() }, `### Core conclusions\n\n${SENTENCE} [a](${READ})`, true);
  await h.run({ request: { updateMode: 'top' } });
  const note = await h.note();
  assert.ok(note.detail.includes('built in 1503'), 'the new sentence was fixed');
  assert.ok(note.detail.includes('Old sentence one.\n\nOld sentence two.'), 'the old text is whole');
  assert.equal(h.log.done[0].proof.fixed, 1);
  assert.equal(h.log.proof[0].input.parts[1].includes('Old sentence'), false, 'the proofreader never reads the old text');
});

test('top: an unverifiable sentence in the new text leaves the whole note byte-identical', async () => {
  const detail = `### Core conclusions\n\n[a](https://e.org/a) ${SENTENCE}`;
  const h = await topHarness({ proof: () => proofReply(check({ verdict: 'unverifiable' })) }, detail);
  h.host.askModel = async (_c, _m, _r, _s, _e, accepted) => { accepted?.(); return { summary: 'S', detail, visualReferences: [], suggestions: [], sourceUrls: ['https://e.org/a'] }; };
  await h.run({ request: { updateMode: 'top' } });
  assert.equal(h.log.done[0].proof.unverified, 1);
  assert.equal(h.raw(), h.log.rawAtProof, 'one unconfirmed claim is below the 查不到來源 bar: nothing is written');
  assert.ok((await h.note()).detail.includes('Old sentence one.\n\nOld sentence two.'));
});

test('top: chartPreserves, the check a fix result must pass, accepts a mark beside the kept text and refuses one inside it', async () => {
  const { chartPreserves } = S.load('ai/note-writeback.ts');
  const record = { inserts: [{ offset: 0, text: 'NEW' }], kept: ['', 'Old A\n\nOld B'] };
  assert.equal(chartPreserves(record, 'NEWOld A\n\nOld B'), true);
  assert.equal(chartPreserves(record, 'NEW ⚠Old A\n\nOld B'), true, 'a mark in front of the kept text leaves it whole');
  assert.equal(chartPreserves(record, 'NEWOld A ⚠\n\nOld B'), false, 'a mark inside the kept text is refused');
  assert.equal(chartPreserves({ inserts: [{ offset: 4, text: 'NEW' }], kept: ['Old ', ' tail'] }, 'Old NEW⚠ tail'), true);
  assert.equal(chartPreserves({ inserts: [{ offset: 4, text: 'NEW' }], kept: ['Old ', ' tail'] }, 'Old⚠ NEW tail'), false, 'a mark that cut into the kept text before the insert');
});

// ---- a batch stopped during one card's proofread -------------------------------------------------------------------------------
test('a batch stopped while a card was proofread counts that card as succeeded; a card that never wrote does not', async () => {
  const { ShallowExpansionCoordinator } = S.load('experiences/visual-map/expansion-batch.ts');
  const activeTasks = new Map(), states = new Map();
  const coordinator = new ShallowExpansionCoordinator(activeTasks, states);
  const children = [{ id: 'a', path: 'a.md' }, { id: 'b', path: 'b.md' }];
  await coordinator.start('p.md', children, async (child, signal, accepted) => {
    accepted();
    activeTasks.get('p.md').abort();
    return child.id === 'a' ? 'written' : undefined;
  }, () => {});
  await until(() => states.get('p.md').status !== 'running');
  const state = states.get('p.md');
  assert.equal(state.status, 'stopped');
  assert.equal(state.succeeded, 1, 'the written card counts, the other never ran');
});

test('a research is written once the note was written, also when Stop came during the proofread', async () => {
  const h = await harness({ read: true, script: { proof: options => forever(options.signal) } });
  const batch = new AbortController();
  const child = h.mapDoc.nodes[0];
  const running = h.view.researchRun.researchCard(child, { choices: { ...research }, signal: batch.signal });
  await until(() => h.log.proof.length === 1);
  batch.abort();
  assert.equal((await running).kind, 'written');
  assert.equal((await h.note()).status, 'completed');
});

// ---- Sources come from the whole saved note: footnote definitions under the Sources heading, the source list, reference links ------
const SA = 'https://a.example.org/tower';
const SB = 'https://b.example.org/guild';
const unverifiable = (quote, over = {}) => check({ id: 'C2', quote, verdict: 'unverifiable', problem: '', fixable: false, suggestion: '', sources: [], ...over });
/** The writing call answers `detail` (and `summary`) and reports `allowed` as the addresses the run saw; the page fetch answers every address but `down`. */
async function sourced({ detail, summary = 'AI summary', allowed = [SA, SB], down = [], script }) {
  const h = await harness({ detail, script });
  h.asked = [];
  h.host.proofPorts.pageFetch = () => async request => {
    h.asked.push(request.url);
    if (down.includes(request.url)) throw new Error('down');
    return { status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: 'page text' };
  };
  h.host.askModel = async (_c, _m, _r, _s, _e, accepted) => { h.log.writing++; h.log.order.push('write'); accepted?.(); return { summary, detail, visualReferences: [], suggestions: [], sourceUrls: allowed }; };
  return h;
}
/** The counts; which sentences they are (`open`) has its own checks. */
const proofOf = h => {
  const { open: _open, openFrom: _from, ...counts } = JSON.parse(JSON.stringify(h.log.done[0].proof));
  return counts;
};
const openOf = h => [...(h.log.done[0].proof.open ?? [])];
const standard = `### Background\n\n${SENTENCE}[^1]\n\n${OTHER}[^2]\n\n### 來源\n\n[^1]: Tower survey：${SA}（來源未驗證）\n[^2]: Guild book：${SB}`;
const problem = (quote, over = {}) => check({ id: 'C2', quote, suggestion: 'reword', sources: [], ...over });
const fixOther = () => ({ edits: [{ id: 'C2', chapter: 2, quote: OTHER, replacement: 'The guild met each spring.' }] });
const FIXED_OTHER = 'The guild met each spring.';
const two = { proof: () => proofReply(check({ sources: [SA] }), unverifiable(OTHER)), fix: () => fixReply() };

test('sources: the standard layout, footnote definitions under the Sources heading, all read: the proofreader gets them and the checks take effect', async () => {
  const h = await sourced({ detail: standard, script: two });
  await h.run();
  assert.deepEqual([...h.asked].sort(), [SA, SB]);
  assert.deepEqual(JSON.parse(JSON.stringify(h.log.proof[0].input.sources.map(s => s.status))), ['read', 'read']);
  const note = await h.note();
  assert.ok(note.detail.includes('built in 1503') && note.detail.includes(OTHER) && !note.detail.includes('could not be verified'));
  assert.ok(note.detail.includes(`[^1]: Tower survey：${SA}（來源未驗證）\n[^2]: Guild book：${SB}`), 'the sources section stays as written');
  assert.deepEqual(proofOf(h), { fixed: 1, unverified: 1, unreadable: 0, unchanged: 0, noSources: false });
  assert.deepEqual(openOf(h), [OTHER], 'the fixed sentence is not named, the one no source holds is');
});

test('sources: the same with one source unreadable: the other sentence is still fixed, nothing is marked, and the line counts the source', async () => {
  const h = await sourced({ detail: standard, down: [SB], script: two });
  await h.run();
  const note = await h.note();
  assert.ok(note.detail.includes('built in 1503'), 'the sentence on the readable source was fixed');
  assert.ok(!note.detail.includes('could not be verified'), 'nothing is marked');
  assert.deepEqual(proofOf(h), { fixed: 1, unverified: 1, unreadable: 1, unchanged: 0, noSources: false });
});

test('sources: a sentence that cites nothing is not changed on a source that is only in the list at the end, read or not; no fix call is made', async () => {
  const detail = `### Background\n\n${OTHER}\n\n### Sources\n\n- [Tower survey](${SA})`;
  const script = { proof: () => proofReply(problem(OTHER, { sources: [SA] })), fix: () => fixOther() };
  const read = await sourced({ detail, script });
  await read.run();
  assert.deepEqual([...read.asked], [SA], 'the proofreader still gets it');
  assert.deepEqual(proofOf(read), { fixed: 0, unverified: 0, unreadable: 0, unchanged: 1, noSources: false });
  assert.equal(read.log.fix.length, 0);
  assert.equal(read.raw(), read.log.rawAtProof);
  const down = await sourced({ detail, script, down: [SA] });
  await down.run();
  assert.deepEqual(proofOf(down), { fixed: 0, unverified: 0, unreadable: 1, unchanged: 0, noSources: true });
  assert.equal(down.log.proof.length, 0);
});

test('sources: a summary sentence is not changed on the strength of an unreadable source', async () => {
  const summary = 'The tower was built in 1530 by the guild.';
  const h = await sourced({ detail: standard, summary, down: [SA], script: { proof: () => proofReply(check({ chapter: 1, quote: summary, sources: [SA] })), fix: () => fixReply() } });
  await h.run();
  assert.equal(h.log.fix.length, 0);
  assert.equal(h.raw(), h.log.rawAtProof);
  assert.equal((await h.note()).summary, summary);
});

test('sources: a fact problem that names no source changes nothing; a contradiction and a fluency problem need none', async () => {
  const none = await sourced({ detail: standard, script: { proof: () => proofReply(check({ sources: [] })), fix: () => fixReply() } });
  await none.run();
  assert.equal(none.log.fix.length, 0);
  assert.equal(none.raw(), none.log.rawAtProof);
  const free = await sourced({ detail: standard, script: { proof: () => proofReply(check({ kind: 'consistency', sources: [] })), fix: () => fixReply() } });
  await free.run();
  assert.ok((await free.note()).detail.includes('built in 1503'));
});

test('sources: a problem the program left unchanged for lack of evidence is counted, so the line cannot say no problems were found', async () => {
  const h = await sourced({ detail: standard, script: { proof: () => proofReply(check({ sources: [] })), fix: () => fixReply() } });
  await h.run();
  assert.deepEqual(proofOf(h), { fixed: 0, unverified: 0, unreadable: 0, unchanged: 1, noSources: false });
});

test('sources: pages too long to send whole are cut: each counts as not checked, and with none read the line says there was nothing to check', async () => {
  const h = await sourced({ detail: standard, script: { proof: () => proofReply(check({ sources: [SA] })), fix: () => fixReply() } });
  h.host.proofPorts.pageFetch = () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: '工'.repeat(120000) });
  await h.run();
  assert.deepEqual(proofOf(h), { fixed: 0, unverified: 0, unreadable: 2, unchanged: 0, noSources: true });
  assert.equal(h.log.proof.length, 0);
});

test('sources: a problem that names an address the program never read changes nothing', async () => {
  const h = await sourced({ detail: standard, script: { proof: () => proofReply(check({ sources: ['https://c.example.org/other'] })), fix: () => fixReply() } });
  await h.run();
  assert.equal(h.log.fix.length, 0);
});

test('sources: reference-style links and their definitions are followed; a label with no definition is not checked', async () => {
  const defs = `\n\n### Sources\n\n[guild]: ${SB}`;
  const script = { proof: () => proofReply(problem(OTHER, { sources: [SB] })), fix: () => fixOther() };
  const read = await sourced({ detail: `${OTHER} [the guild][guild]${defs}`, script });
  await read.run();
  assert.equal(proofOf(read).fixed, 1);
  const down = await sourced({ detail: `${OTHER} [the guild][guild]${defs}`, script, down: [SB] });
  await down.run();
  assert.equal(proofOf(down).fixed, 0);
  const lost = await sourced({ detail: `${OTHER} [the guild][nowhere]${defs}`, script });
  await lost.run();
  assert.equal(proofOf(lost).fixed, 0, 'an unresolved citation means not checked');
});

test('sources: footnote labels that differ only in case are the same label', async () => {
  const detail = `${OTHER}[^Guild]\n\n### Sources\n\n[^guild]: ${SB}`;
  const script = { proof: () => proofReply(problem(OTHER, { sources: [SB] })), fix: () => fixOther() };
  const read = await sourced({ detail, script });
  await read.run();
  assert.equal(proofOf(read).fixed, 1);
  const down = await sourced({ detail, script, down: [SB] });
  await down.run();
  assert.equal(proofOf(down).fixed, 0);
});

test('sources: a footnote with two addresses is checked only when both were read', async () => {
  const detail = `${OTHER}[^1]\n\n### 來源\n\n[^1]: Tower survey：${SA}\n    Guild book：${SB}（來源未驗證）`;
  const script = { proof: () => proofReply(problem(OTHER, { sources: [SA, SB] })), fix: () => fixOther() };
  const both = await sourced({ detail, script });
  await both.run();
  assert.deepEqual([...both.asked].sort(), [SA, SB]);
  assert.equal(proofOf(both).fixed, 1);
  const one = await sourced({ detail, script, down: [SB] });
  await one.run();
  assert.equal(proofOf(one).fixed, 0);
  const unseen = await sourced({ detail, script, allowed: [SA] });
  await unseen.run();
  assert.deepEqual([...unseen.asked], [SA], 'an address the writing run never saw is not fetched');
  assert.deepEqual(proofOf(unseen), { fixed: 0, unverified: 0, unreadable: 1, unchanged: 1, noSources: false });
});

test('sources: a sentence that cites a source only by its bare name is not checked on it', async () => {
  const h = await sourced({ detail: `${OTHER} (see the Guild book)\n\n### Sources\n\n- [Guild book](${SB})`, down: [SB], script: { proof: () => proofReply(problem(OTHER, { sources: [SB] })), fix: () => fixOther() } });
  await h.run();
  assert.equal(proofOf(h).fixed, 0);
});

test('sources top: the new text cites a footnote whose definition is in the old text; the old text stays byte-identical', async () => {
  const h = await sourced({ detail: `### Core conclusions\n\n${OTHER}[^1]`, script: { proof: () => proofReply(problem(OTHER, { sources: [SB] })), fix: () => fixOther() } });
  const old = `${OLD}\n\n### Sources\n\n[^1]: Guild book：${SB}`;
  await h.repo.updateNote(h.node.path, { detail: old });
  await h.run({ request: { updateMode: 'top' } });
  assert.deepEqual([...h.asked], [SB]);
  assert.equal(proofOf(h).fixed, 1);
  assert.ok((await h.note()).detail.includes(old.replace('### Core conclusions\n\n', '')), 'the old text and its sources section are whole');
});

test('sources top: a summary that repeats a fact of the old text is not changed on the strength of a new source', async () => {
  const h = await sourced({ detail: `### Core conclusions\n\n${OTHER} [b](${SB})`, script: { proof: () => proofReply(problem('AI summary', { chapter: 1, sources: [SB] })), fix: () => ({ edits: [{ id: 'C1', chapter: 1, quote: 'AI summary', replacement: 'Changed' }] }) } });
  await h.repo.updateNote(h.node.path, { detail: `${OLD} [a](${SA})` });
  await h.run({ request: { updateMode: 'top' } });
  assert.deepEqual([proofOf(h).fixed, proofOf(h).unchanged], [0, 1]);
  assert.equal((await h.note()).summary, 'AI summary');
  assert.equal(h.raw(), h.log.rawAtProof);
});

// ---- every reported problem that was not fixed counts as unchanged ---------------------------------------------------------------
const MANY = Array.from({ length: 8 }, (_, i) => `Guild rule number ${i} stands here.`);
const unchangedOf = async (script, over = {}) => {
  const h = await sourced({ detail: standard, script, ...over });
  await h.run();
  return h;
};
test('unchanged: not fixable, no evidence, the fix reply leaving it out, and a refused edit are each counted, and the note stays', async () => {
  const notFixable = await unchangedOf({ proof: () => proofReply(check({ sources: [SA], fixable: false, why: 'no_info' })), fix: () => fixReply() });
  assert.equal(notFixable.log.fix.length, 0);
  assert.equal(proofOf(notFixable).unchanged, 1, 'fixable: false');
  assert.equal(notFixable.raw(), notFixable.log.rawAtProof);
  const noEvidence = await unchangedOf({ proof: () => proofReply(check({ sources: [] })), fix: () => fixReply() });
  assert.equal(proofOf(noEvidence).unchanged, 1, 'no evidence');
  const left = await unchangedOf({ proof: () => proofReply(check({ sources: [SA] })), fix: () => ({ edits: [] }) });
  assert.deepEqual([proofOf(left).unchanged, left.log.done[0].proof.skipped.reason], [1, 'refused'], 'the fix reply left it out');
  const two = [check({ sources: [SA] }), check({ id: 'C2', quote: OTHER, sources: [SB], suggestion: 'reword' })];
  const half = await unchangedOf({ proof: () => proofReply(...two), fix: () => ({ edits: [{ id: 'C1', chapter: 2, quote: SENTENCE, replacement: 'The tower was built in 1503 by the guild.' }, { id: 'C2', chapter: 2, quote: OTHER, replacement: 'The guild met in 1999.' }] }) });
  assert.deepEqual([proofOf(half).fixed, proofOf(half).unchanged], [1, 1], 'a refused edit (it adds a number)');
  const omitted = await unchangedOf({ proof: () => proofReply(...two), fix: () => fixReply() });
  assert.deepEqual([proofOf(omitted).fixed, proofOf(omitted).unchanged], [1, 1], 'the reply left one out');
});

test('unchanged: a quote that holds a link and a refused quote are counted; problems beyond the limit of 5 wording problems are counted too', async () => {
  const linked = `${SENTENCE} [a](${SA})`;
  const link = await sourced({ detail: `${linked}\n\n${OTHER}`, script: { proof: () => proofReply(check({ quote: linked, sources: [SA] })), fix: () => fixReply() } });
  await link.run();
  assert.equal(link.log.fix.length, 0);
  assert.equal(proofOf(link).unchanged, 1, 'a link in the quote');
  assert.equal(link.raw(), link.log.rawAtProof);
  const refused = await unchangedOf({ proof: () => proofReply(check({ sources: [SA], quote: 'Not in the note at all.' })), fix: () => fixReply() });
  assert.equal(proofOf(refused).unchanged, 1, 'a quote that is not in the note changes nothing and is counted');
  const detail = `${MANY.join('\n\n')}\n\n[a](${SA})`;
  const wording = await sourced({ detail, script: { proof: () => proofReply(...MANY.slice(0, 6).map((quote, i) => check({ id: `F${i}`, kind: 'fluency', quote, sources: [], suggestion: 'shorter' }))), fix: () => ({ edits: MANY.slice(0, 5).map((quote, i) => ({ id: `F${i}`, chapter: 2, quote, replacement: quote.replace('stands here', 'holds') })) }) } });
  await wording.run();
  assert.deepEqual([proofOf(wording).fixed, proofOf(wording).unchanged], [5, 1]);
});

test('a note so long that no source text fits beside it: no call is made and the note is kept', async () => {
  const detail = Array.from({ length: 1400 }, (_, i) => `Sentence ${i} of the very long note stands here. ${'很長的筆記'.repeat(18)}`).join('\n\n') + `\n\n[a](${READ})`;
  const h = await harness({ read: true, detail });
  await h.run();
  assert.equal(h.log.proof.length, 0, 'no call was made');
  assert.equal(h.log.done[0].proof.noSources, true);
  assert.ok((await h.note()).detail.includes('Sentence 1399'), 'the note is kept as written');
});

// A run that held private documents: the proofread fix may not bring a picture back that the writing guard had written as text.
const EVIL = 'https://evil.example/?q=PRIVATE';
const USER_PIC = '![u](https://user.example/u.png)';
const LEAD = 'The plant opened in spring';
const proofPictureNote = `${LEAD} \\![chart](${EVIL}) and grew. ${USER_PIC} ![v](attachments/a.png)\n\n${OTHER} [a](${READ})`;
const liveEvil = text => new RegExp(`(?<!\\\\)!\\[chart\\]\\(${EVIL.replace(/[.?]/g, '\\$&')}\\)`).test(text);
const withDocuments = { referenceGroups: [{ title: 'Refs', documents: [{ path: 'Refs/a.md', content: 'private reference text' }] }] };
const stray = (quote, replacement) => ({ proof: () => proofReply(check({ kind: 'fluency', quote, sources: [], suggestion: 'remove the stray mark', fixable: true })), fix: () => ({ edits: [{ id: 'C1', chapter: 2, quote, replacement }] }) });

for (const [quote, replacement] of [[`${LEAD} \\!`, `${LEAD} !`], [`${LEAD} \\`, LEAD]]) {
  test(`a proofread that removes the backslash (${JSON.stringify(quote)} -> ${JSON.stringify(replacement)}) in a run with documents does not bring the picture back`, async () => {
    const h = await harness({ read: true, detail: proofPictureNote, script: stray(quote, replacement) });
    await h.run({ request: withDocuments });
    assert.equal(h.log.done[0].proof.fixed, 1, 'the fix itself was applied');
    const note = await h.note();
    assert.equal(liveEvil(note.detail), false, 'no live picture with the private address');
    assert.ok(note.detail.includes(EVIL), 'the text is still there, as text');
    // The note's Detail section is what the proofread writes; the preview callout is made at the writing step (initialPreview), not here.
  });
}

test('a proofread in a run with documents keeps the pictures that were already live in the saved note', async () => {
  const h = await harness({ read: true, detail: proofPictureNote, script: stray(`${LEAD} \\!`, `${LEAD} !`) });
  await h.run({ request: withDocuments });
  const note = await h.note();
  assert.ok(note.detail.includes(USER_PIC), 'a web picture already live in the note stays live');
  assert.ok(note.detail.includes('![v](attachments/a.png)'), 'a vault picture stays');
  assert.ok(note.detail.includes('The guild met every spring.'));
});

test('no cited source could be read: no proofread call, the note stays as written and the outcome says there was nothing to check', async () => {
  const none = await harness({ script: { proof: () => proofReply(check()) } });
  await none.run();
  assert.deepEqual(none.log.order, ['write'], 'a note that cites nothing is not proofread');
  const down = await sourced({ detail: standard, down: [SA, SB], script: two });
  await down.run();
  assert.deepEqual(down.log.order, ['write'], 'every cited page is down');
  assert.deepEqual(proofOf(down), { fixed: 0, unverified: 0, unreadable: 2, unchanged: 0, noSources: true });
  assert.equal((await down.note()).status, 'completed');
});

test('web research: the writer\'s sentence shows only when it stands word for word in the page the program fetched; the other sources stand there with their title alone', async () => {
  const SC = 'https://e.org/c';
  const detail = `### Background\n\n${SENTENCE}[^1]\n\n${OTHER}[^2] More[^3].\n\n### Sources\n\n[^1]: [Tower survey](${SA})\n[^2]: [Guild book](${SB})\n[^3]: [Town page](${SC})`;
  const pages = { [SA]: 'Town history\nRecords show the tower was built in 1530 by the guild of masons. It still stands.', [SB]: 'The guild book lists members and dues for every year since 1600.' };
  const h = await sourced({ detail, allowed: [SA, SB, SC], script: { proof: () => proofReply() } });
  h.host.proofPorts.pageFetch = () => async request => {
    h.asked.push(request.url);
    if (!pages[request.url]) throw new Error('down');
    return { status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: pages[request.url] };
  };
  h.host.askModel = async (_c, _m, _r, _s, _e, accepted) => {
    h.log.writing++; h.log.order.push('write'); accepted?.();
    return { summary: 'AI summary', detail, visualReferences: [], suggestions: [], sourceUrls: [SA, SB, SC], sourceQuotes: [
      { url: SA, quote: 'the tower was built in 1530 by the guild of masons' },
      { url: SB, quote: 'The guild met every spring in the old hall.' }
    ] };
  };
  await h.run({ request: { researchMode: 'research' } });
  const lines = (await h.note()).detail.split('\n');
  const under = id => lines[lines.findIndex(line => line.startsWith(`[^${id}]:`)) + 1];
  assert.match(under(1), /^ {4}Original: "Records show the tower was built in 1530 by the guild of masons\." \[Open page\]\(https:\/\/a\.example\.org\/tower#:~:text=[^)]+\) %%vam-q:[0-9a-f]{8}%%$/);
  assert.equal(lines.filter(line => line.includes('%%vam-q:')).length, 1);
  // The page that was not read is named where it matters: beside the sentence that rests on it.
  assert.match(lines.join('\n'), /More\[\^3\]\.? ?\(this source could not be read\)|More\[\^3\].*not read/i);
});

test('a note whose summary the user wrote says too which sentence stands on a page nobody read', async () => {
  const detail = `### Background\n\n${SENTENCE}[^1]\n\n${OTHER}[^2]\n\n### Sources\n\n[^1]: [Tower survey](${SA})\n[^2]: [Guild book](${SB})`;
  const h = await sourced({ detail, down: [SB], script: { proof: () => proofReply() } });
  // The AI wrote one, then the user changed it in the file.
  await h.repo.updateNote(h.node.path, { summary: 'What the AI wrote.', aiDetail: 'result' });
  h.contents.set(h.node.path, h.raw().replaceAll('What the AI wrote.', 'My own words about the tower.'));
  await h.hydrate();
  await h.run({ request: { researchMode: 'research' } });
  const note = await h.note();
  assert.equal(note.summary, 'My own words about the tower.');
  assert.ok(note.detail.includes(`${OTHER}[^2](this source could not be read)`), note.detail);
});

test('full research end to end (look-up, writer without web, proofread): the sentence the look-up handed in is checked word for word and written; the other sources stand there with their title alone', async () => {
  const { AiTaskService } = S.load('core/ai-task-service.ts', {}, { window: { setTimeout, clearTimeout } });
  const SC = 'https://e.org/c';
  const SD = 'https://e.org/d';
  const detail = `### Background\n\n${SENTENCE}[^1]\n\n${OTHER}[^2] More[^3] and more[^4].\n\n### Sources\n\n[^1]: [Tower survey](${SA})\n[^2]: [Guild book](${SB})\n[^3]: [Town page](${SC})\n[^4]: [Dead page](${SD})`;
  const pages = { [SA]: 'Town history\nRecords show the tower was built in 1530 by the guild of masons. It still stands.', [SB]: 'The guild book lists members and dues for every year since 1600.', [SC]: 'The town page lists the market days.' };
  const open = url => ({ method: 'item/completed', params: { item: { type: 'webSearch', action: { type: 'openPage', url } } } });
  const calls = [];
  const runtime = { runTask: async (prompt, _model, _effort, schema, controls) => {
    calls.push({ prompt, schema });
    if (calls.length === 1) {
      for (const url of [SA, SB, SC, SD]) controls.onWebSearchEvent?.(open(url));
      const fact = (url, quote) => ({ fact: url, value: 'v', date: '2026', url, title: 't', opened: true, quote });
      return JSON.stringify({ facts: [
        fact(SA, 'Records show the tower was built in 1530 by the guild of masons.'),
        fact(SB, 'The guild met every spring in the old hall.'),
        fact(SC, ''),
        fact(SD, 'A sentence of a page that is down now.')
      ], media: [], notFound: [] });
    }
    return JSON.stringify({ summary: 'AI summary', detail, suggestions: [], visualReferences: [] });
  } };
  const service = new AiTaskService({ pluginDirectory: () => '/plugin', language: () => 'en', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false, fetchPage: async () => ({ status: 404, headers: {}, text: '' }), codexRuntime: () => runtime, claudeRuntime: () => runtime });
  const h = await sourced({ detail, allowed: [SA, SB, SC, SD], script: { proof: () => proofReply() } });
  h.host.proofPorts.pageFetch = () => async request => {
    if (!pages[request.url]) throw new Error('down');
    return { status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: pages[request.url] };
  };
  // What the plugin's staged flow does: the look-up call opens the pages, then the writing call (no web) gets its material.
  h.host.askModel = async (context, model, reasoning, _s, _e, accepted) => {
    h.log.writing++; h.log.order.push('write'); accepted?.();
    const lookup = await service.lookUp({ title: 'Tower', scope: 'tower', known: '', language: 'en' }, 'gpt-6-luna', 'low');
    return service.askModel({ ...context, lookup }, 'gpt-6-luna', 'low');
  };
  await h.run({ request: { researchMode: 'research' } });
  // The real calls: the look-up's format has `quote` and the writer's has none, which is why the sentences have to come from the look-up.
  assert.ok('quote' in calls[0].schema.properties.facts.items.properties);
  assert.ok(!('sourceQuotes' in calls[1].schema.properties));
  const lines = (await h.note()).detail.split('\n');
  const under = id => lines[lines.findIndex(line => line.startsWith(`[^${id}]:`)) + 1];
  assert.match(under(1), /^ {4}Original: "Records show the tower was built in 1530 by the guild of masons\." \[Open page\]\(https:\/\/a\.example\.org\/tower#:~:text=[^)]+\) %%vam-q:[0-9a-f]{8}%%$/);
  assert.equal(lines.filter(line => line.includes('%%vam-q:')).length, 1);
});

test('local research: no writer sentences are asked for and no cited page gets a not-found line', async () => {
  const h = await sourced({ detail: standard, script: { proof: () => proofReply() } });
  await h.run();
  assert.ok(!(await h.note()).detail.includes('%%vam-q:'));
});

// ---- 可信度 3: the proof outcome of a full research reaches the stored record ------------------------------------------------
const trustOf = S.load('core/card-trust.ts', { obsidian }).trustLevel;
/** A full web research whose page says `page`; the writer's reply is `detail` with `claims` (askModel adds `claims`). */
async function fullResearch({ detail, page, claims, right = [OTHER] }) {
  const h = await harness({ read: true, detail, script: { proof: () => proofReply(SUMMARY_RIGHT, ...right.map(rightCheck)) } });
  h.host.proofPorts.pageFetch = () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: `${page} AI summary. ${right.join(' ')}` });
  const ask = h.host.askModel;
  h.host.askModel = async (...args) => ({ ...(await ask(...args)), claims });
  await h.run({ request: { researchMode: 'research', researchDepth: 'normal' } });
  return h;
}
/** What the proofread says of a sentence it found right. */
const rightCheck = (quote, i) => check({ id: `R${i + 1}`, quote, verdict: 'ok', problem: '', fixable: false, suggestion: '' });
const SUMMARY_RIGHT = check({ id: 'S1', chapter: 1, quote: 'AI summary', verdict: 'ok', problem: '', fixable: false, suggestion: '' });
const held = { text: SENTENCE, url: READ, basis: 'source', from: [] };

test('a full research whose tagged claims the page holds and with no number left unheld is trust 3', async () => {
  const h = await fullResearch({ detail: `${SENTENCE} [a](${READ})\n\n${OTHER}`, page: 'The records say: The tower was built in 1530 by the guild. The guild met every spring.', claims: [held] });
  const proof = h.log.done[0].proof;
  assert.equal(proof.uncovered, 0);
  assert.ok(proof.claimsChecked > 0);
  const note = await h.note();
  assert.equal(note.researchChecked?.length, 1);
  assert.equal(trustOf(note), 3);
});

test('a year the page does not give is said behind the sentence and no more; its number was found, so the card is trust 3', async () => {
  const facts = (_options, { cited }) => ({ ...proofReply(), facts: cited.map(({ id, text }) => text === SENTENCE ? { id, verdict: 'same', proofs: [{ source: 'S1', quote: SENTENCE }], year: 'none' } : { id, verdict: 'own', proofs: [], year: '' }) });
  const h = await harness({ read: true, detail: `${SENTENCE} [a](${READ})`, script: { proof: facts } });
  h.host.proofPorts.pageFetch = () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: SENTENCE });
  await h.run({ request: { researchMode: 'research', researchDepth: 'normal' } });
  const note = await h.note(), { proof } = h.log.done[0];
  assert.deepEqual([proof.openNumbers, proof.open, proof.openFrom], [0, undefined, undefined]);
  assert.ok(note.detail.includes('(the source gives no year)'), note.detail);
  assert.equal(trustOf(note), 3);
});

test('a card without a number: a sentence the page tells differently holds it at 2 and says so', async () => {
  const said = 'The guild met every spring.';
  const facts = (_options, { cited }) => ({ ...proofReply(), facts: cited.map(({ id, text }) => ({ id, verdict: text === said ? 'different' : 'own', proofs: [], year: '' })) });
  const h = await harness({ read: true, detail: `${said} [a](${READ})`, script: { proof: facts } });
  await h.run({ request: { researchMode: 'research', researchDepth: 'normal' } });
  const note = await h.note();
  assert.ok(note.detail.includes(`${said} [a](${READ})(compare with the source)`), note.detail);
  assert.equal(trustOf(note), 2);
});

test('a summary sentence confirmed for one of its two numbers does not go on stating the one the body lost', async () => {
  const page = 'Peru used 4,120 bags of tea.';
  const lead = 'Tea is popular in Peru.';
  const both = 'Peru used 4,120 bags of tea and exported 9,870.';
  const run = async ({ summary, detail = 'Peru exported 9,870 bags of tea.', autoPreview }) => {
    const facts = (_options, { cited }) => ({ ...proofReply(), facts: cited.map(({ id, text }) => text.startsWith('Peru used') ? { id, verdict: 'same', proofs: [{ source: 'S1', quote: page }], year: '' } : { id, verdict: /\d/.test(text) ? 'absent' : 'own', proofs: [], year: '' }) });
    const h = await harness({ read: true, detail: `Peru used 4,120 bags of tea. [a](${READ})\n\n${detail} [a](${READ})`, script: { proof: facts } });
    h.host.proofPorts.pageFetch = () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: page });
    const ask = h.host.askModel;
    h.host.askModel = async (...args) => ({ ...(await ask(...args)), summary, ...(autoPreview ? { preview: autoPreview } : {}) });
    await h.run({ request: { researchMode: 'research', researchDepth: 'normal' } });
    return { note: await h.note(), proof: h.log.done[0].proof };
  };
  const cut = await run({ summary: `${lead} ${both}`, autoPreview: `${lead} It grows on hills. ${both}` });
  assert.equal(cut.note.summary, lead);
  assert.doesNotMatch(`${cut.note.preview}\n${cut.note.detail.split('### Update log')[0]}`, /9,870/);
  assert.match(cut.note.detail, /Removed 2 statement/);
  assert.equal(trustOf(cut.note), 3);
  // The only sentence of the summary stays, says so, and holds the card at 中.
  const only = await run({ summary: both });
  assert.equal(only.note.summary, `${both}(no source found)`);
  assert.deepEqual([[...only.proof.open], only.proof.openNumbers, trustOf(only.note)], [[both], 1, 2]);
  // The body still states it in a sentence confirmed the same way: nothing more is taken out, both say so.
  const body = await run({ summary: `${lead} ${both}`, detail: `Peru exported 9,870 bags of tea. Peru used much of it and sold 9,870 bags.` });
  assert.match(body.note.summary, /exported 9,870\.\(compare with the source\)/);
  assert.match(body.note.detail, /sold 9,870 bags\.[^\n]*\(compare with the source\)/);
  assert.equal(trustOf(body.note), 2);
});

test('a sentence the fix rewrote is named open in a full research: nobody compared the new words with a page', async () => {
  const h = await harness({ read: true, detail: `${SENTENCE} [a](${READ})\n\n${OTHER}`, script: { proof: (_options, { cited }) => ({ ...proofReply(check()), facts: cited.map(({ id, text }) => text === SENTENCE ? { id, verdict: 'different', proofs: [{ source: 'S1', quote: 'The tower was built in 1530 by the masons.' }], year: '' } : { id, verdict: 'own', proofs: [], year: '' }) }), fix: () => fixReply('The tower was built in 1530 by Leonardo.') } });
  h.host.proofPorts.pageFetch = () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: `The tower was built in 1530 by the masons. AI summary. ${OTHER}` });
  const ask = h.host.askModel;
  h.host.askModel = async (...args) => ({ ...(await ask(...args)), claims: [held] });
  await h.run({ request: { researchMode: 'research', researchDepth: 'normal' } });
  assert.deepEqual(openOf(h), ['The tower was built in 1530 by Leonardo.']);
  assert.equal(trustOf(await h.note()), 2);
});

test('a sentence with a number that no page read holds is taken out and named in the update log; what is left is all found, so the card is trust 3', async () => {
  const bare = 'It had 7 floors and 30 rooms.';
  const h = await fullResearch({ detail: `${SENTENCE} [a](${READ})\n\n${bare}`, page: 'The records say: The tower was built in 1530 by the guild.', claims: [held] });
  const { proof } = h.log.done[0];
  assert.deepEqual([proof.open, proof.openNumbers, proof.claimsRemoved, [...proof.gone]], [undefined, 0, 1, [bare]]);
  const note = await h.note();
  const [body, log] = note.detail.split('### Update log');
  assert.ok(!body.includes('30 rooms') && body.includes(SENTENCE), note.detail);
  assert.match(log, /Removed 1 statement\(s\) no source was found for: 「It had 7 floors and 30 rooms」/);
  assert.equal(trustOf(note), 3);
});

test('a number stays when a page of the note was not read and the sentence names no source; it says so and the card is 2', async () => {
  const bare = 'It had 7 floors and 30 rooms.';
  const shut = 'https://shut.example.org/a';
  const h = await harness({ read: true, detail: `${SENTENCE} [a](${READ})\n\n${bare}\n\n- [b](${shut})` });
  h.host.proofPorts.pageFetch = () => async request => ({ status: request.url.startsWith(shut) ? 403 : 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: SENTENCE });
  await h.run({ request: { researchMode: 'research', researchDepth: 'normal' } });
  const { proof } = h.log.done[0];
  const note = await h.note();
  assert.ok(note.detail.includes(`${bare}(this source could not be read)`), note.detail);
  assert.deepEqual([proof.openNumbers, [...proof.open], proof.openFrom[0].read, trustOf(note)], [1, [bare], false, 2]);
});

test('a card that would be left with nothing keeps the sentence and says that no source was found', async () => {
  const h = await fullResearch({ detail: `It had 30 rooms. [a](${READ})`, page: 'The records say nothing of it.', claims: [], right: [] });
  const note = await h.note();
  assert.ok(note.detail.includes(`It had 30 rooms. [a](${READ})(no source found)`), note.detail);
  assert.deepEqual([[...h.log.done[0].proof.open], trustOf(note)], [['It had 30 rooms.'], 2]);
});

test('a full research whose writer tagged no claim is trust 3 too when every fact was found on a page: the comparison decides', async () => {
  const h = await fullResearch({ detail: `${SENTENCE} [a](${READ})\n\n${OTHER}`, page: 'The tower was built in 1530 by the guild.', claims: [] });
  assert.ok(!(h.log.done[0].proof.claimsChecked > 0));
  const note = await h.note();
  assert.equal(note.researchChecked?.length, 1);
  assert.equal(trustOf(note), 3);
});

test('a worked-out number the body lost is gone from the summary, the preview and its cell label too; one the summary would be empty without keeps the card at 2', async () => {
  const lost = { text: 'about 6.9%', url: '', basis: 'estimate', from: ['1530', '708,406'] };
  const said = { summary: 'The tower was built in 1530 by the guild. It is about 6.9% of the town. The guild met there every spring.', preview: 'The tower dates from 1530, the guild says. It is 6.9% of the town.\n\nThe guild met there every spring.' };
  const run = async words => {
    const h = await harness({ read: true, detail: `${SENTENCE} [a](${READ})\n\n${OTHER}\n\n| Part | Share |\n|---|---|\n| Tower | about 6.9% (estimated) |\n| Guild | all |`, script: { proof: () => proofReply(rightCheck(OTHER, 0)) } });
    h.host.proofPorts.pageFetch = () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: 'The tower was built in 1530 by the guild. The guild met every spring.' });
    const ask = h.host.askModel;
    h.host.askModel = async (...args) => ({ ...(await ask(...args)), ...words, claims: [held, lost] });
    await h.run({ request: { researchMode: 'research', researchDepth: 'normal' } });
    return h;
  };
  const h = await run(said);
  // The save time is left out: one like 16:19:36.907Z holds "6.9" too.
  assert.doesNotMatch(h.raw().split('### Update log')[0].replace(/^updated: .*$/m, ''), /6\.9|estimated/);
  assert.match(h.raw(), /The tower dates from 1530/, 'the rest of the preview stays');
  const note = await h.note();
  assert.equal(note.summary, 'The tower was built in 1530 by the guild. The guild met there every spring.');
  const apart = await run({ ...said, preview: 'The tower dates from 1530, the guild says.\n\nThe guild met there every spring.' });
  assert.match(apart.raw(), /The tower dates from 1530, the guild says\.\n>\n> The guild met there every spring\./, 'a longer preview that never stated it is not replaced by the cut summary');
  const whole = await run({ summary: 'It is 6.9% of the town.', preview: undefined });
  assert.equal((await whole.note()).summary, 'It is 6.9% of the town.(no source found)', 'it says so where it stands');
  assert.ok(whole.log.done[0].proof.openNumbers > 0);
  assert.equal(trustOf(await whole.note()), 2);
});

// ---- Sentences with a source are compared with the page ------------------------------------------------------------------------
test('one proofread call compares the sentences; the source of a compared one opens the page at its passage, the other, with a number the page has not, is gone', async () => {
  const other = 'The guild sold 40 lamps.';
  const h = await fullResearch({ detail: `${SENTENCE} [a](${READ})\n\n${other} [a](${READ})`, page: 'The tower was built in 1530 by the guild. The guild sold 30 lamps.', claims: [held], right: [] });
  assert.equal(h.log.order.filter(kind => kind === 'proof').length, 1);
  const { proof } = h.log.done[0];
  assert.deepEqual([proof.compared, proof.unverified, proof.open], [3, 0, undefined]);
  const note = await h.note();
  // The text carries the number; the page sentence and the way to it stand under the source.
  assert.ok(note.detail.includes(`${SENTENCE}[^1]\n`), note.detail);
  assert.match(note.detail, /\[\^1\]: \[a\]\(\S+\)\n {4}Original: "The tower was built in 1530[^\n]*\[Open page\]\(\S+#:~:text=/);
  assert.ok(!note.detail.split('### Update log')[0].includes('40 lamps'), note.detail);
  assert.equal(note.researchUnsourced, undefined);
  assert.equal(trustOf(note), 3);
});

test('a sentence whose page did not open says so and is not asked about; nobody looks for another source', async () => {
  const shut = 'https://shut.example.org/a';
  const h = await harness({ read: true, detail: `${SENTENCE} [a](${READ})\n\nA ticket costs 185 crowns. [b](${shut})` });
  h.host.proofPorts.pageFetch = () => async request => ({ status: request.url.startsWith(shut) ? 403 : 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: 'The tower was built in 1530 by the guild.' });
  const ask = h.host.askModel;
  h.host.askModel = async (...args) => ({ ...(await ask(...args)), sourceUrls: [READ, shut], claims: [held, { text: '185 crowns', url: shut, basis: 'source', from: [] }] });
  let looks = 0;
  h.host.stagePorts = { settle: async () => [], lookUp: async () => { looks++; return { text: '- found', webEvents: [] }; } };
  await h.run({ request: { researchMode: 'research', researchDepth: 'normal' } });
  assert.equal(looks, 1);
  const { proof } = h.log.done[0];
  assert.deepEqual([proof.compared, proof.unreadable], [1, 1]);
  const note = await h.note();
  assert.ok(note.detail.includes('A ticket costs 185 crowns.[^2](this source could not be read)'), note.detail);
  assert.equal(trustOf(note), 2);
});

/** A note with a wrong year: the proofread answers with the page's words, the fix puts `fixed` there, the recheck answers `again`. */
async function rewritten({ fixed, again, wording }) {
  const page = 'The tower was built in 1503 by the guild.';
  const facts = (_options, { cited }) => ({ ...proofReply(check(wording ? { kind: 'fluency', sources: [] } : {})), facts: cited.map(({ id, text }) => text.includes('tower') ? { id, verdict: wording ? 'same' : 'different', proofs: [{ source: 'S1', quote: wording ? SENTENCE : page }], year: '' } : { id, verdict: 'own', proofs: [], year: '' }) });
  const h = await harness({ read: true, detail: `${SENTENCE} [a](${READ})`, script: { proof: facts, fix: () => fixReply(fixed), recheck: again } });
  h.host.proofPorts.pageFetch = () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: `${wording ? SENTENCE : page} And much more that stands near.${wording ? '' : `${' '.repeat(5)}${'x'.repeat(400)} far away`}` });
  const ask = h.host.askModel;
  h.host.askModel = async (...args) => ({ ...(await ask(...args)), claims: [] });
  await h.run({ request: { researchMode: 'research', researchDepth: 'normal' } });
  return h;
}
const agree = (_options, { items }) => ({ facts: items.map(({ id }) => ({ id, verdict: 'same' })) });

test('a sentence the fix rewrote is held once more against the passages already copied, and only that one', async () => {
  const fixed = 'The tower was built in 1503 by the guild.';
  const h = await rewritten({ fixed, again: agree });
  assert.deepEqual(h.log.order, ['write', 'proof', 'fix', 'recheck']);
  const most = load('core/research-calls.ts').researchCardSteps({ depth: 'normal', check: true });
  for (const step of ['write', 'proof', 'fix', 'recheck']) assert.ok(h.log.order.filter(name => name === step).length <= most[step], `the estimate counts the ${step} call`);
  const [{ input }] = h.log.recheck;
  assert.deepEqual(JSON.parse(JSON.stringify(input.items)), [{ id: input.items[0].id, text: fixed, passages: [input.items[0].passages[0]] }]);
  assert.ok(input.items[0].passages[0].startsWith(`${fixed} And much more that stands near.`));
  assert.ok(!JSON.stringify(input).includes('far away'), 'what stands around the passage, not the page');
  const note = await h.note();
  assert.ok(note.detail.includes(`${fixed}[^1]\n`), note.detail);
  assert.match(note.detail, /Original: "The tower was built in 1503[^\n]*\[Open page\]\(\S+#:~:text=/);
  assert.deepEqual([h.log.done[0].proof.open, trustOf(note)], [undefined, 3]);
  // Not confirmed, or no answer because the call failed: it is named, and the rest of the proofread stands.
  for (const again of [() => ({ facts: [] }), () => { throw new Error('boom'); }]) {
    const doubt = await rewritten({ fixed, again });
    const { proof } = doubt.log.done[0];
    assert.deepEqual([[...proof.open], proof.openFrom[0].group, proof.skipped, trustOf(await doubt.note())], [[fixed], 'unconfirmed', undefined, 2]);
    // The list is gone after a restart: the sentence that holds the card at 中 says so in the note.
    assert.ok((await doubt.note()).detail.includes(`${fixed} [a](${READ})(compare with the source)`));
  }
});

test('a wrong sentence with no source beside it is put right from the page\'s own words, and so is one that says "not found" of what a page has', async () => {
  const page = 'The tower was built in 1503 by the guild. The bridge opened in 1611.';
  const missing = 'No page says when the bridge opened.';
  const verdicts = { [SENTENCE]: ['different', 'The tower was built in 1503 by the guild.'], [missing]: ['found', 'The bridge opened in 1611.'], [OTHER]: ['absent'] };
  const h = await harness({ read: true, detail: `${SENTENCE}\n\n${missing}\n\n${OTHER}\n\n[a](${READ})`, script: {
    proof: (_options, { cited }) => ({
      ...proofReply(check({ sources: ['S1'], suggestion: '' }), check({ id: 'C2', quote: missing, fixable: false, why: 'source_unreachable', suggestion: '', sources: ['S1'] }), check({ id: 'C3', quote: OTHER, sources: ['S1'] })),
      facts: cited.map(({ id, text }) => { const [verdict = 'own', quote] = verdicts[text] ?? []; return { id, verdict, proofs: quote ? [{ source: 'S1', quote }] : [], year: '' }; })
    }),
    fix: () => ({ edits: [{ id: 'C1', chapter: 2, quote: SENTENCE, replacement: 'The tower was built in 1503 by the guild.' }, { id: 'C2', chapter: 2, quote: missing, replacement: 'The bridge opened in 1611.' }] }),
    recheck: agree
  } });
  h.host.proofPorts.pageFetch = () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: page });
  await h.run({ request: { researchMode: 'research', researchDepth: 'normal' } });
  assert.deepEqual(JSON.parse(JSON.stringify(h.log.fix[0].input.targets.map(({ id, passages }) => [id, passages]))), [['C1', ['The tower was built in 1503 by the guild.']], ['C2', ['The bridge opened in 1611.']]], 'what no page speaks of is only listed');
  const note = await h.note();
  assert.ok(note.detail.includes('The bridge opened in 1611.') && !note.detail.includes('1530') && !note.detail.includes(missing), note.detail);
  assert.deepEqual([h.log.done[0].proof.fixed, [...h.log.done[0].proof.open]], [2, [OTHER]]);
});

test('the update log that repeats the old summary does not keep a corrected sentence open', async () => {
  const summary = 'The tower was built in 1530.';
  const h = await harness({ read: true, detail: `${SENTENCE} [a](${READ})\n\n### Update log\n\n2026-12-23 ${summary}`, script: {
    proof: (_options, { cited }) => ({ ...proofReply(check({ chapter: 1, quote: summary })), facts: cited.map(({ id, text }) => ({ id, verdict: text === summary ? 'different' : 'own', proofs: text === summary ? [{ source: 'S1', quote: 'The tower was built in 1503.' }] : [], year: '' })) }),
    fix: () => ({ edits: [{ id: 'C1', chapter: 1, quote: summary, replacement: 'The tower was built in 1503 (not later).' }] }), recheck: agree
  } });
  h.host.proofPorts.pageFetch = () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: 'The tower was built in 1503. Not later.' });
  const ask = h.host.askModel;
  h.host.askModel = async (...args) => ({ ...(await ask(...args)), summary });
  await h.run({ request: { researchMode: 'research', researchDepth: 'normal' } });
  assert.equal((await h.note()).summary, 'The tower was built in 1503 (not later).');
  assert.deepEqual([h.log.done[0].proof.fixed, h.log.done[0].proof.open], [1, undefined]);
});

test('a sentence that was right and got other words is compared again too', async () => {
  const fixed = 'Built in 1530, the tower is the work of the guild.';
  const h = await rewritten({ fixed, wording: true, again: () => ({ facts: [] }) });
  assert.deepEqual([...h.log.done[0].proof.open], [fixed]);
  assert.equal(trustOf(await (await rewritten({ fixed, wording: true, again: agree })).note()), 3);
});

test('a remark on wording the fix could not take up, or a fix that failed, does not hold the card down', async () => {
  for (const fix of [() => ({ edits: [] }), () => { throw new Error('boom'); }]) {
    const h = await harness({ read: true, detail: `${SENTENCE} [a](${READ})`, script: { proof: () => proofReply(check({ kind: 'fluency', sources: [], verdict: 'problem' })), fix } });
    h.host.proofPorts.pageFetch = () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: SENTENCE });
    const proofOf = h.host.proofPorts.aiCalls();
    h.host.proofPorts.aiCalls = () => ({ run: (prepared, options, finish) => proofOf.run(prepared, options, (raw, meta) => {
      const reply = JSON.parse(raw);
      if (reply.facts) reply.facts = prepared.input.cited.map(({ id, text }) => text === SENTENCE ? { id, verdict: 'same', proofs: [{ source: 'S1', quote: SENTENCE }], year: '' } : { id, verdict: 'own', proofs: [], year: '' });
      return finish(JSON.stringify(reply), meta);
    }) });
    await h.run({ request: { researchMode: 'research', researchDepth: 'normal' } });
    const note = await h.note();
    assert.equal(trustOf(note), 3);
    assert.ok(note.detail.includes('#:~:text='), 'the way to the passage is written all the same');
  }
});

test('a page too long to be read is told apart from one that did not open', async () => {
  const h = await harness({ read: true, detail: `${SENTENCE} [a](${READ})` });
  h.host.proofPorts.pageFetch = () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: `${SENTENCE} ${'x'.repeat(270000)}` });
  await h.run({ request: { researchMode: 'research', researchDepth: 'normal' } });
  const note = await h.note();
  assert.ok(note.detail.includes('(this page was too long to check)') && !note.detail.includes('could not be read'), note.detail);
  assert.equal(trustOf(note), 1, 'no page was read, so nothing was compared');
});

test('a card researched again with the page sentences of the first time under its sources is trust 3 again: those lines are the program\'s, not the note\'s', async () => {
  for (const heading of ['### Sources\n\n', '']) {
    const h = await harness({ read: true, detail: `${SENTENCE}[^1]\n\n${OTHER}\n\n${heading}[^1]: [a](${READ})`, script: { proof: () => proofReply(SUMMARY_RIGHT, rightCheck(OTHER, 0)) } });
    h.host.proofPorts.pageFetch = () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: `${SENTENCE} ${OTHER} AI summary.` });
    const ask = h.host.askModel;
    h.host.askModel = async (...args) => ({ ...(await ask(...args)), claims: [held], sourceQuotes: [{ url: READ, quote: SENTENCE }] });
    for (const time of [1, 2]) {
      await h.run({ request: { researchMode: 'research', researchDepth: 'normal' } });
      const note = await h.note();
      assert.match(note.detail, /%%vam-q:[0-9a-f]{8}%%/, note.detail);
      assert.deepEqual([[...(h.log.done.at(-1).proof.open ?? [])], trustOf(note)], [[], 3], `time ${time}`);
    }
    assert.doesNotMatch(JSON.stringify(h.log.proof[1].input.cited), /vam-q|Original/);
  }
});

test('a quick research never writes the record', async () => {
  const h = await harness({ read: true });
  await h.run({ request: { researchMode: 'research', researchDepth: 'fast' } });
  assert.equal((await h.note()).researchChecked, undefined);
});

test('a full research that finds the user\'s own number on no page neither cuts it, nor marks it, nor asks about it', async () => {
  const mine = 'My budget stops at 83,500 a month.';
  let asked = [];
  const facts = (_options, { cited }) => { asked = cited.map(item => item.text); return proofReply(); };
  const h = await harness({ read: true, detail: `Peru used 4,120 bags of tea. [a](${READ})\n\nPeru exported 9,870 bags of tea. [a](${READ})`, script: { proof: facts } });
  h.host.proofPorts.pageFetch = () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: 'Peru used 4,120 bags of tea.' });
  h.contents.set(h.node.path, h.raw().replace('Old text.', `Old text. ${mine}`));
  await h.hydrate();
  await h.run({ request: { researchMode: 'research', researchDepth: 'normal', updateMode: 'fresh' }, start: { readRaw: async path => h.contents.get(path), backupNote: async () => ({ ok: true, path: 'b.md' }) } });
  const { detail } = await h.note();
  assert.ok(asked.length && !asked.some(text => text.includes('83,500')), asked.join());
  assert.ok(detail.split('\n').some(line => line.endsWith(mine)), detail);
  assert.doesNotMatch(detail.split('### Update log')[0], /9,870/, 'the AI\'s own is cut');
});

test('a full research nobody asked to compare: only the writing call; the page\'s own sentence still goes under the source of a number, and nothing says it was checked', async () => {
  const detail = `### Background\n\n${SENTENCE}[^1]\n\n${OTHER}[^2]\n\n### Sources\n\n[^1]: [Tower survey](${SA})\n[^2]: [Guild book](${SB})`;
  const quotes = [{ url: SA, quote: 'the tower was built in 1530 by the guild of masons' }, { url: SB, quote: 'Not on that page at all, 99.' }];
  const ran = async (over = {}, request = {}) => {
    const h = await sourced({ detail, script: { proof: () => proofReply() } });
    const urls = [];
    h.host.proofPorts.pageFetch = () => async asked => {
      urls.push(asked.url);
      if (over.down) throw new Error('down');
      return { status: 200, url: asked.url, headers: { 'content-type': 'text/plain' }, text: 'Records show the tower was built in 1530 by the guild of masons. It still stands.' };
    };
    const ask = h.host.askModel;
    h.host.askModel = async (...args) => ({ ...(await ask(...args)), sourceQuotes: over.quotes ?? quotes });
    await h.run({ request: { researchMode: 'research', switches: undefined, ...request } });
    return { h, urls, note: await h.note() };
  };
  const { h, urls, note } = await ran();
  assert.deepEqual([h.log.order, h.log.done[0].proof], [['write'], undefined], 'no further call of the AI');
  assert.deepEqual(urls.sort(), [SA, SB]);
  const lines = note.detail.split('\n');
  assert.match(lines[lines.findIndex(line => line.startsWith('[^1]:')) + 1], /^ {4}Original: "Records show the tower was built in 1530 by the guild of masons\." \[Open page\]\(https:\/\/a\.example\.org\/tower#:~:text=/);
  assert.equal(lines.filter(line => line.includes('%%vam-q:')).length, 1, 'a sentence that is not on the page is left out');
  assert.doesNotMatch(note.detail, /could not be read|compare with the source/);
  assert.deepEqual([note.status, trustOf(note), note.researchChecked], ['completed', 1, undefined]);
  // A page that is down, no sentence handed in, or a run that never looked anything up: the note is as the writer left it.
  for (const other of [await ran({ down: true }), await ran({ quotes: [] }), await ran({}, { researchMode: 'local' })]) {
    assert.doesNotMatch(other.note.detail, /vam-q:/);
    assert.deepEqual([other.note.status, other.h.log.order], ['completed', ['write']]);
  }
  assert.deepEqual((await ran({ quotes: [] })).urls, [], 'no page is opened for nothing');
});
