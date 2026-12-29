// The research of one card (experiences/visual-map/card-research.ts) with the real run module and repository and no view: the stages an
// entry hears, the one outcome, the undo record of each write and where the charts go.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { core, fixture, DEFAULT_SETTINGS, withExpansionCoordinator, attachTopicRuns, until } = S;

const MAP = 'Agent Workspace/Topics/map-a/Map.md';
const READ = 'https://e.org/a';
const SENTENCE = 'The tower was built in 1530 by the guild.';
const PICTURE = { title: 'Tower view', url: 'https://img.example.org/tower-view.jpg', source: 'https://example.org/tower-page' };
const forever = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));

async function world({ ask, proof, repoPatch } = {}) {
  const { repo, app, contents } = fixture('en');
  const map = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(map));
  const node = await repo.createNote('Tower', 'gpt-6-luna', map, MAP, 'workspace');
  map.nodes.push(node);
  await repo.saveMap(MAP, map);
  await repo.updateNote(node.path, { prompt: 'Research the tower', detail: 'Old text.', aiDetail: 'result' });
  const log = { order: [], charts: [], writes: [], failures: [], progress: [] };
  const plugin = attachTopicRuns(withExpansionCoordinator({
    repo, settings: { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna', cliReasoning: 'low', aiTaskTimeoutMinutes: 1 }, running: new Set(),
    rebuildDerivedData: async () => {}, recordFailure: (label, error) => { log.failures.push(label); return String(error?.message ?? error); }, views: () => [], mutate: async work => work(),
    askModel: async (_context, _model, _reasoning, signal, _exchange, accepted) => {
      log.order.push('ask');
      if (ask) return ask({ accepted, signal });
      accepted();
      return { summary: 'S', detail: `${SENTENCE} [a](${READ})`, visualReferences: [], suggestions: [], sourceUrls: [READ] };
    }
  }));
  repo.settings = plugin.settings;
  plugin.researchProgress = { get: () => undefined, begin: (_path, _id, _now, model, style) => log.progress.push([model, style]), newAttempt() {}, stage() {}, preview() {}, markSlow() {}, end() {} };
  Object.assign(repo, repoPatch);
  const edits = { edits: [{ id: 'C1', chapter: 2, quote: SENTENCE, replacement: 'The tower was built in 1503 by the guild.' }] };
  const check = { id: 'C1', kind: 'fact', chapter: 2, quote: SENTENCE, verdict: 'problem', problem: 'wrong year', fixable: true, why: '', suggestion: 'use 1503', sources: [READ] };
  if (proof) {
    plugin.proofPorts = {
      aiCalls: () => ({ run: async (_prepared, options, finish) => { if (proof === 'waits') { log.order.push('proof'); return forever(options.signal); } return finish(JSON.stringify(options.topic.endsWith('fix') ? edits : { checks: [check], prior: [] }), {}); } }),
      pageFetch: () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: 'page text' }), parseHtml: x => x, timeoutMs: () => 60_000
    };
    plugin.imagePorts = { search: async () => [PICTURE], probe: async found => found, timeoutMs: () => 60_000 };
  }
  const { charts } = plugin.topicRuns;
  charts.addChartsAfterWrite = job => { log.order.push('charts'); log.charts.push(job); };
  const raw = () => contents.get(node.path);
  const run = options => plugin.topicRuns.start(node.path, 'research', {
    map, request: { task: 'go', researchMode: 'local', researchDepth: 'normal', visualMode: proof ? 'on' : 'off', referenceGroups: [], switches: { check: true } },
    ancestors: async () => '', userTexts: () => '', readRaw: async () => raw(),
    onStage: stage => log.order.push(stage.step),
    record: write => { log.order.push(`undo ${write.kind}`); log.writes.push(write); },
    charts: { map: () => map, record: write => log.writes.push(write) },
    ...options
  });
  return { repo, plugin, node, map, log, run, raw, note: () => repo.readNote(node.path, map), stop: () => plugin.topicRuns.stop(node.path) };
}

test('written: every stage in order, one undo record per write before the entry hears of it, the charts last', async () => {
  const h = await world({ proof: true });
  const before = h.raw();
  const outcome = await h.run();
  assert.equal(outcome.kind, 'written');
  assert.equal(outcome.result.summary, 'S');
  assert.deepEqual(h.log.order, ['ask', 'accepted', 'undo text', 'written', 'undo proof', 'corrected', 'textFinal', 'undo picture', 'pictured', 'charts']);
  const [text, proof, picture] = h.log.writes;
  assert.equal(text.before.detail, 'Old text.');
  assert.notEqual(text.before.status, 'running', 'undo never puts "running" back');
  assert.match(text.after.detail, /1530/);
  assert.match(proof.after.detail, /1503/);
  assert.equal(picture.before.detail, proof.after.detail, 'each step starts where the one before it ended');
  assert.ok(picture.after.detail.includes(PICTURE.url));
  const bytes = await text.bytes;
  assert.equal(bytes.before, before, 'the file as it was before the run marked it');
  assert.match(bytes.after, /1530/);
  assert.equal(h.log.charts[0].detail, (await h.note()).detail, 'the charts get the text as it was left');
  assert.equal(h.plugin.running.size, 0);
});

test('not started: a running card, a locked card, a card without a task and a refused model each say why and write nothing', async () => {
  for (const [name, prepare, options, message, asked] of [
    ['running', h => void h.plugin.topicRuns.begin(h.node.path, 'research'), {}, /./, 0],
    ['locked', h => h.repo.writeAiLocked(h.node.path, true), {}, /./, 0],
    ['no task', h => h.repo.updateNote(h.node.path, { prompt: '' }), { request: {} }, /./, 0],
    ['refused', () => {}, {}, /no login/, 1]
  ]) {
    const h = await world({ ask: async () => { throw new Error('no login'); } });
    await prepare(h);
    const outcome = await h.run(options);
    assert.equal(outcome.kind, 'not_started', name);
    assert.match(outcome.message, message, name);
    assert.equal(h.log.order.filter(step => step === 'ask').length, asked, name);
    assert.deepEqual(h.log.writes, [], name);
    assert.equal(h.log.order.includes('accepted'), false, name);
    assert.equal((await h.note()).detail, 'Old text.', name);
  }
});

test('stopped and failed: the note keeps its text; an answer that broke off without a stop is a failure', async () => {
  const stopped = await world({ ask: ({ accepted, signal }) => { accepted(); return forever(signal); } });
  const run = stopped.run();
  await until(() => stopped.log.order.includes('accepted'));
  stopped.stop();
  assert.equal((await run).kind, 'stopped');
  const failed = await world({ ask: async ({ accepted }) => { accepted(); throw new Error('quota'); } });
  assert.deepEqual({ ...await failed.run() }, { kind: 'failed', message: 'quota' });
  assert.equal((await failed.note()).status, 'error');
  assert.deepEqual(failed.log.failures, [S.load('i18n.ts').translate('en', 'log.ai_task_failed')]);
  const aborted = await world({ ask: async ({ accepted }) => { accepted(); throw Object.assign(new Error('x'), { name: 'AbortError' }); } });
  assert.equal((await aborted.run()).kind, 'failed');
  for (const h of [stopped, failed, aborted]) {
    assert.equal((await h.note()).detail, 'Old text.');
    assert.deepEqual([h.log.writes, h.log.charts, h.plugin.running.size], [[], [], 0]);
  }
});

test('an answer for a note that changed meanwhile is failed as outdated and writes nothing', async () => {
  const h = await world({ ask: async ({ accepted }) => { accepted(); await h.repo.updateNote(h.node.path, { detail: 'The user typed.' }); return { summary: 'S', detail: 'D', visualReferences: [], suggestions: [] }; } });
  const outcome = await h.run();
  assert.equal(outcome.kind, 'failed');
  assert.ok(outcome.message);
  assert.equal((await h.note()).detail, 'The user typed.');
  assert.deepEqual(h.log.writes, []);
});

test('a stop during the proofread: the card is written, its text can be undone, and no chart is asked for', async () => {
  const h = await world({ proof: 'waits' });
  const run = h.run();
  await until(() => h.log.order.includes('proof'));
  h.stop();
  assert.equal((await run).kind, 'written');
  assert.deepEqual(h.log.writes.map(write => write.kind), ['text']);
  assert.deepEqual(h.log.charts, []);
});

test('charts: no target asks for none; `owner` ends them; `hold` starts them later from the note as it is then, unless it changed', async () => {
  const none = await world();
  await none.run({ charts: undefined });
  assert.deepEqual(none.log.charts, []);
  const { signal } = new AbortController();
  for (const change of [false, true]) {
    const h = await world(); let go;
    await h.run({ charts: { map: () => h.map, record() {}, owner: signal, hold: start => { go = start; } } });
    assert.deepEqual(h.log.charts, [], 'held');
    const now = await h.note();
    if (change) await h.repo.updateNote(h.node.path, { detail: 'Typed since.' });
    await go(now, signal);
    assert.equal(h.log.charts.length, change ? 0 : 1);
    if (!change) assert.equal(h.log.charts[0].owner, signal);
  }
});

test('the charts of a card write the note as their own undo record, and nothing once the note changed', async () => {
  for (const change of [false, true]) {
    const h = await world();
    await h.run();
    const [job] = h.log.charts;
    if (change) await h.repo.updateNote(h.node.path, { detail: 'Typed since.' });
    const chart = `${job.detail}\n\n\`\`\`mermaid\nflowchart TD\n  A --> B\n\`\`\``;
    assert.equal(await job.apply(chart), !change);
    assert.deepEqual(h.log.writes.map(write => write.kind), change ? ['text'] : ['text', 'charts']);
    assert.equal((await h.note()).detail.includes('A --> B'), !change);
  }
});

test('the progress starts with the model that runs the task, and names the note style only when it is not the one every topic has', async () => {
  const style = (source, ref) => ({ template: undefined, recipe: { ref, source }, label: { fileName: 'std' }, contextFields: {}, issues: {} });
  const usual = S.load('ai/note-style-recipe.ts').KIND_DEFAULT_RECIPE.topic;
  for (const [source, ref, named] of [['kind', usual, false], ['kind', 'builtin:atomic', true], ['topic', usual, true]]) {
    const h = await world();
    await h.run({ runOnce: { model: 'gpt-6-sol', reasoning: 'low' }, request: { task: 'go', researchMode: 'local', visualMode: 'off', referenceGroups: [], runStyle: style(source, ref) } });
    assert.equal(h.log.progress.length, 1);
    const [[model, label]] = h.log.progress;
    assert.equal(model, 'gpt-6-sol');
    assert.equal(label !== undefined, named, `${source} ${ref}: ${label}`);
  }
});
