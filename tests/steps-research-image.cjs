// Packet 9: one picture search for a researched card that ended without a picture, inside the one shared card-research run
// (TopicRuns.startResearch), with the real run and doubles for the writing call, the image search and the proofread calls.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { runCard } = S;
const { core, fixture, DEFAULT_SETTINGS, obsidian, withExpansionCoordinator, attachTopicRuns, startResearch, until } = S;
const { loadSource } = require('./support-replay.cjs');
const { researchImageLine, setUiLanguage } = loadSource('export { researchImageLine } from "./experiences/visual-map/research-proof-lines"; export { setUiLanguage } from "./i18n";');

const MAP = 'Agent Workspace/Topics/map-a/Map.md';
const SENTENCE = 'The tower was built in 1530 by the guild.';
const PICTURE = { title: 'Tower view', url: 'https://img.example.org/tower-view.jpg', source: 'https://example.org/tower-page' };
const EMBED = `![Tower view](<${PICTURE.url}>)`;
const research = { researchMode: 'local', researchDepth: 'normal', visualMode: 'on', referenceGroups: [], switches: { check: true } };
const forever = signal => new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))));
const outcome = h => JSON.parse(JSON.stringify(h.log.done[0].image));
const brokenPicture = 'https://dead.example.org/gone.png';

const READ = 'https://e.org/a';
async function harness({ slots, proof = false, detail = `${SENTENCE}${proof ? ` [a](${READ})` : ''}\n\nThe guild met every spring.`, search, probe, timeoutMs = 60_000, noPort = false, parentTitle = 'Medieval Towns', title = 'Tower' } = {}) {
  const { repo, app, contents, files } = fixture('en');
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(mapDoc));
  const parent = await repo.createNote(parentTitle, 'gpt-6-luna', mapDoc, MAP, 'workspace');
  mapDoc.nodes.push(parent);
  const node = await repo.createNote(title, 'gpt-6-luna', mapDoc, MAP, 'workspace');
  await repo.updateNote(node.path, { prompt: 'Research the tower', detail: 'Old text.', aiDetail: 'result' });
  node.parentId = parent.id;
  mapDoc.nodes.push(node);
  await repo.saveMap(MAP, mapDoc);
  const log = { order: [], asked: [], search: [], probe: [], done: [], charts: [], stages: [], rawAtSearch: undefined, notices: [] };
  const host = withExpansionCoordinator({
    repo, settings: { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna', cliReasoning: 'low', aiTaskTimeoutMinutes: 1 }, running: new Set(),
    rebuildDerivedData: async () => {},
    recordFailure: (_label, error) => String(error?.message ?? error), views: () => [], mutate: async work => work(),
    confirmAiUsage: async (_model, run) => { await run(); return true; },
    researchProgress: { begin: (_p, id) => log.stages.push(['begin', id]), newAttempt() {}, stage: (_p, id, stage) => log.stages.push(['stage', stage]), end: (_p, id) => log.stages.push(['end', id]), preview() {}, markSlow() {} },
    askModel: async (_context, _model, _reasoning, _signal, _exchange, accepted) => {
      log.order.push('write'); log.asked.push(_context); accepted?.();
      return { summary: 'SUMMARYMARK from the model', detail, ...(slots ? { pictureSlots: slots } : {}), visualReferences: [], suggestions: [], sourceUrls: proof ? [READ] : [] };
    }
  });
  if (!noPort) host.imagePorts = {
    search: async (query, model, signal, run) => {
      await run?.admission?.reserve();
      log.order.push('image'); log.rawAtSearch ??= contents.get(node.path);
      log.search.push({ query, model, run });
      return search ? search(query, model, signal, run) : [PICTURE];
    },
    probe: async (found, signal) => { log.probe.push(found); return probe ? probe(found, signal) : found; },
    timeoutMs: () => timeoutMs
  };
  if (proof) {
    const edits = { edits: [{ id: 'C1', chapter: 2, quote: SENTENCE, replacement: 'The tower was built in 1503 by the guild.' }] };
    const check = { id: 'C1', kind: 'fact', chapter: 2, quote: SENTENCE, verdict: 'problem', problem: 'wrong year', fixable: true, why: '', suggestion: 'use 1503', sources: [READ] };
    host.proofPorts = {
      aiCalls: () => ({ run: async (_prepared, options, finish) => { log.order.push('proof'); return finish(JSON.stringify(options.topic.endsWith('fix') ? edits : { checks: [check], prior: [] }), {}); } }),
      pageFetch: () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: 'page text' }), parseHtml: x => x, timeoutMs: () => 60_000
    };
  }
  repo.settings = host.settings;
  const { VisualAgentMapView } = S.load('main.ts', { obsidian: { ...obsidian, Notice: class { constructor(message) { log.notices.push(message); } hide() {} } } });
  const view = new VisualAgentMapView({ app }, attachTopicRuns(host));
  view.chatHighlight.armHighlightFade = () => {};
  const hydrate = async () => { view.notes = new Map(await Promise.all(mapDoc.nodes.map(async n => [n.id, await repo.readNote(n.path, mapDoc)]))); };
  Object.assign(view, { path: MAP, map: mapDoc, contentEl: { querySelector: () => null }, render() {}, ancestorContext: async () => '' }); Object.assign(view.mapWrite ??= {}, { hydrate });
  view.plugin.topicRuns.charts.ask = job => { log.charts.push({ job, at: [...log.order] }); };
  await hydrate();
  const run = async (options = {}) => {
    const handle = await startResearch(host, node, { map: mapDoc, request: { task: 'go', ...research, ...(options.request ?? {}) }, done: result => { log.done.push(result); }, queueCharts: job => log.charts.push({ job, at: [...log.order] }), ...options.start });
    await handle?.finished;
    return handle;
  };
  return { repo, app, contents, files, host, view, node, log, run, hydrate, mapDoc, note: () => repo.readNote(node.path, mapDoc), raw: () => contents.get(node.path) };
}

test('setting on and a writing call with no images: one image search runs and its picture is in the saved note, after the write and before the charts', async () => {
  const h = await harness();
  await h.run();
  assert.deepEqual(h.log.order, ['write', 'image']);
  const note = await h.note();
  assert.ok(note.detail.includes(EMBED), 'the picture is in the Detail');
  assert.ok(note.detail.indexOf(SENTENCE) >= 0 && note.detail.indexOf(SENTENCE) < note.detail.indexOf(EMBED), 'the written text comes first');
  assert.deepEqual(outcome(h), { added: true });
  assert.equal(note.status, 'completed');
  assert.deepEqual(h.log.charts[0].at, ['write', 'image'], 'charts are queued after the picture');
  assert.ok(h.log.charts[0].job.detail.includes(EMBED) && h.log.charts[0].job.saved.detail.includes(EMBED));
  assert.equal(h.log.search[0].model, 'gpt-5.6-luna', 'the picture search runs on its own automatic model (the fast Codex model), not the content model');
  assert.deepEqual(h.log.stages.filter(([kind]) => kind === 'stage').map(([, stage]) => stage), ['image']);
});

test('the search is not made when the setting is off, when this run said no images, or when the host has no port', async () => {
  const off = await harness();
  await off.run({ request: { visualMode: 'off' } });
  assert.deepEqual(off.log.order, ['write']);
  assert.equal(off.log.done[0].image, undefined);
  const bare = await harness({ noPort: true });
  await bare.run();
  assert.deepEqual(bare.log.order, ['write']);
});

test('a candidate address with a backtick or backslash writes none of them into the saved note, and the encoded address counts as already there', async () => {
  const evil = { title: 'Tower `x`', url: 'https://img.example.org/t.jpg?`$=code`#a\\b', source: 'https://example.org/p?`$=code`' };
  const h = await harness({ search: async () => [evil] });
  await h.run();
  const note = await h.note();
  assert.equal(outcome(h).added, true);
  const added = note.detail.slice(note.detail.indexOf('!['));
  assert.doesNotMatch(added, /[`\\]/, 'nothing of the candidate is a backtick or backslash');
  assert.ok(added.includes('%60$=code%60') && added.includes('%5C'));
  const again = await harness({ detail: `${SENTENCE}\n\n`, search: async () => [evil, PICTURE] });
  await again.repo.updateNote(again.node.path, { detail: 'Old.\n\n![t](<https://img.example.org/t.jpg?%60$=code%60#a%5Cb>)' });
  await again.run({ request: { updateMode: 'top' } });
  assert.equal(again.log.search.length, 0, 'a note with a picture is not searched');
});

test('a note that already has a picture is not searched for; a picture the user had before a top write counts too', async () => {
  const withPicture = await harness({ detail: `${SENTENCE}\n\n![x](<https://img.example.org/own.jpg>)` });
  await withPicture.run();
  assert.deepEqual(withPicture.log.order, ['write']);
  const top = await harness({ detail: SENTENCE });
  await top.repo.updateNote(top.node.path, { detail: 'Old text.\n\n![mine](<https://img.example.org/mine.jpg>)' });
  await top.run({ request: { updateMode: 'top' } });
  assert.deepEqual(top.log.order, ['write']);
});

test('only a picture really in the saved note counts: one inside a code block is no picture', async () => {
  const h = await harness({ detail: `${SENTENCE}\n\n\`\`\`\n![x](<https://img.example.org/code.jpg>)\n\`\`\`` });
  await h.run();
  assert.deepEqual(h.log.order, ['write', 'image']);
  assert.ok((await h.note()).detail.includes(EMBED));
});

test('Brief (fast) searches too, and the book (options.pipeline) never does', async () => {
  const fast = await harness();
  await fast.run({ request: { researchDepth: 'fast' } });
  assert.deepEqual(fast.log.order, ['write', 'image']);
  const book = await harness();
  const pipeline = { authorize: () => true, onDiscarded() {}, onBudgetExhausted() {}, keepSummary: false };
  await book.run({ start: { pipeline } });
  assert.deepEqual(book.log.order, ['write'], 'the book keeps its own picture step');
});

test('the query is built from the parent title and this card title only, whatever the summary, note, instructions or references hold', async () => {
  const h = await harness();
  const referenceGroups = [{ id: 'g', title: 'REFGROUPMARK', documents: [{ path: 'r.md', name: 'REFDOCMARK', text: 'REFTEXTMARK' }] }];
  await h.repo.updateNote(h.node.path, { summary: 'OLDSUMMARYMARK', rules: 'RULESMARK' });
  await h.run({ request: { task: 'INSTRUCTIONMARK', instructions: 'INSTRUCTIONMARK', referenceGroups } });
  assert.equal(h.log.search.length, 1);
  assert.equal(h.log.search[0].query, 'Medieval Towns Tower');
  for (const mark of ['SUMMARYMARK', 'INSTRUCTIONMARK', 'REFDOCMARK', 'REFTEXTMARK', 'OLDSUMMARYMARK', 'RULESMARK', SENTENCE]) assert.equal(JSON.stringify(h.log.search).includes(mark), false, mark);
});

test('a root card is searched by its own title; a link or line break in a title never reaches the query', async () => {
  const h = await harness({ parentTitle: 'Parent https://evil.example.org/x?q=1', title: 'Tower\nwww.evil.example.org' });
  await h.run();
  assert.equal(h.log.search[0].query, 'Parent Tower');
  assert.equal(h.log.search[0].query.includes('evil'), false);
});

test('nothing found: the note stays byte-identical, the research succeeds and the outcome says none', async () => {
  for (const options of [{ search: async () => [] }, { probe: async () => [] }, { probe: async found => found.filter(item => item.url !== PICTURE.url) }]) {
    const h = await harness(options);
    await h.run();
    assert.equal(h.raw(), h.log.rawAtSearch);
    assert.equal(h.log.done.length, 1);
    assert.deepEqual(outcome(h), { added: false, skipped: 'none' });
    assert.equal((await h.note()).status, 'completed');
    assert.equal(h.log.search.length, 1, 'no retry');
  }
});

test('a picture whose thumbnail check failed is not used; the next loadable one is', async () => {
  const h = await harness({ search: async () => [{ ...PICTURE, url: brokenPicture }, PICTURE], probe: async found => found.filter(item => item.url === PICTURE.url) });
  await h.run();
  const note = await h.note();
  assert.ok(note.detail.includes(EMBED) && !note.detail.includes(brokenPicture));
});

const failures = [
  ['the search throws', () => { throw new Error('boom'); }, 'failed'],
  ['the budget refuses', () => { throw Object.assign(new Error('budget-exhausted'), { name: 'BudgetExhaustedError' }); }, 'budget']
];
for (const [name, search, reason] of failures) test(`${name}: the note stays byte-identical, the research succeeds, skipped is ${reason}`, async () => {
  const h = await harness({ search });
  await h.run();
  assert.equal(h.raw(), h.log.rawAtSearch);
  assert.equal((await h.note()).status, 'completed');
  assert.deepEqual(outcome(h), { added: false, skipped: reason });
  assert.equal(h.log.search.length, 1, 'no retry');
});

test('a counting admission that is full after the writing call: no picture search is made, the note is kept, the outcome says budget', async () => {
  const admission = { used: 1, async reserve() { if (this.used >= 1) throw Object.assign(new Error('budget-exhausted'), { name: 'BudgetExhaustedError' }); this.used++; } };
  const h = await harness();
  await h.run({ request: { admission } });
  assert.deepEqual(h.log.order, ['write'], 'the refused search was never made');
  const note = await h.note();
  assert.equal(note.status, 'completed');
  assert.ok(note.detail.includes(SENTENCE) && !note.detail.includes(EMBED));
  assert.deepEqual(outcome(h), { added: false, skipped: 'budget' });
});

test('the call carries the run admission, the usage map and a time limit', async () => {
  const admission = { reserve() {} };
  const h = await harness();
  await h.run({ request: { admission }, start: { usageMapPath: MAP } });
  assert.equal(h.log.search[0].run.admission, admission);
  assert.equal(h.log.search[0].run.usageMapPath, MAP);
  assert.ok(h.log.search[0].run.timeoutMs > h.host.imagePorts.timeoutMs());
});

test('Stop during the search: the topic stays running until it ends, the note is unchanged, a late reply is dropped', async () => {
  let release;
  const late = new Promise(resolve => { release = resolve; });
  const h = await harness({ search: () => late });
  const handle = await startResearch(h.host, h.node, { map: h.mapDoc, request: { task: 'go', ...research }, done: r => h.log.done.push(r), notify() {} });
  await until(() => h.log.search.length === 1);
  assert.equal(h.host.topicRuns.isRunning(h.node.path), true, 'registered while the search runs');
  assert.equal((await h.note()).status, 'completed', 'the note was written first');
  h.host.activeTasks.get(h.node.path).abort();
  await handle.finished;
  release([PICTURE]);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(h.raw(), h.log.rawAtSearch, 'the late reply never reaches the note');
  assert.equal(h.host.topicRuns.isRunning(h.node.path), false);
  assert.deepEqual(outcome(h), { added: false, skipped: 'stopped' });
});

test('the search has its own time limit: a provider that never answers ends as timeout', async () => {
  const h = await harness({ timeoutMs: 80, search: (_q, _m, signal) => forever(signal) });
  await h.run();
  assert.equal(h.raw(), h.log.rawAtSearch);
  assert.deepEqual(outcome(h), { added: false, skipped: 'timeout' });
  assert.equal((await h.note()).status, 'completed');
});

const dropped = [
  ['the user edited the note', async h => h.repo.updateNote(h.node.path, { summary: 'my own words' }), 'edited'],
  ['the topic was locked', async h => h.repo.writeAiLocked(h.node.path, true), 'locked'],
  ['the card was deleted', async h => { h.files.delete(h.node.path); h.contents.delete(h.node.path); }, 'gone']
];
for (const [name, act, reason] of dropped) test(`${name} during the search: the picture is dropped as ${reason} and nothing is overwritten`, async () => {
  let h;
  h = await harness({ search: async () => { await act(h); return [PICTURE]; } });
  await h.run();
  assert.deepEqual(outcome(h), { added: false, skipped: reason });
  if (reason !== 'gone') assert.equal(h.raw().includes(EMBED), false, 'the picture is not written');
  assert.equal(h.log.done.length, 1, 'the research still succeeded');
});

// An empty Detail is pure AI text after the research (the hash is recorded); 'Old text.' is the user's.
for (const start of ['Old text.', '']) test(`undo order (the real view): the picture first, then the proofread fix, then the research (from ${start ? 'user text' : 'an empty Detail'})`, async () => {
  const h = await harness({ proof: true });
  if (!start) { await h.repo.updateNote(h.node.path, { detail: '' }); await h.hydrate(); }
  const before = await h.note();
  await new Promise(resolve => runCard(h.view, h.node, { done: resolve, failed: message => { throw new Error(message); }, request: { task: 'go', ...research } }));
  assert.deepEqual(h.log.order, ['write', 'image', 'proof', 'proof']);
  const done = await h.note();
  assert.ok(done.detail.includes(EMBED) && done.detail.includes('built in 1503'));
  await h.view.history.undo().undo();
  const first = await h.note();
  assert.ok(!first.detail.includes(EMBED) && first.detail.includes('built in 1503'), 'first undo takes only the picture');
  await h.view.history.undo().undo();
  const second = await h.note();
  assert.ok(second.detail.includes('built in 1530') && !second.detail.includes('1503'), 'second undo takes the proofread fix');
  await h.view.history.undo().undo();
  assert.equal((await h.note()).detail, before.detail, 'third undo: the note before the research');
  assert.equal(h.view.history.canUndo, false);
  await h.view.history.redo().redo();
  await h.view.history.redo().redo();
  await h.view.history.redo().redo();
  assert.ok((await h.note()).detail.includes(EMBED));
});

test('order after the write: the picture is searched for during the proofread and written after it, then the charts', async () => {
  const h = await harness({ proof: true });
  await h.run();
  assert.deepEqual(h.log.order, ['write', 'image', 'proof', 'proof']);
  assert.deepEqual(h.log.charts[0].at, h.log.order);
  assert.ok(h.log.search.length === 1 && h.log.charts[0].job.detail.includes(EMBED) && h.log.charts[0].job.detail.includes('built in 1503'));
});

const OLD = '### Core conclusions\n\nOld sentence one.\n\nOld sentence two.';
test('top: the old text stays byte-identical and the picture goes after the text, before the update log', async () => {
  let h, before;
  h = await harness({ detail: `### Core conclusions\n\n${SENTENCE}`, search: async () => { before = (await h.note()).detail; return [PICTURE]; } });
  await h.repo.updateNote(h.node.path, { detail: OLD });
  await h.run({ request: { updateMode: 'top' } });
  const note = await h.note();
  assert.ok(note.detail.includes(EMBED));
  assert.ok(note.detail.includes('Old sentence one.\n\nOld sentence two.'), 'the old text is whole');
  assert.ok(note.detail.indexOf('Old sentence two.') < note.detail.indexOf(EMBED), 'the picture follows the old text');
  const at = note.detail.indexOf(EMBED), log = note.detail.indexOf('### Update log');
  assert.ok(log < 0 || at < log, 'never under the update log');
  assert.equal(note.detail.replace(`${EMBED}\n\n[Tower view](<${PICTURE.source}>)\n\n`, '').replace(`\n\n${EMBED}\n\n[Tower view](<${PICTURE.source}>)`, ''), before, 'everything the write left is unchanged, the picture is only added');
  assert.deepEqual(outcome(h), { added: true });
});

test('picture slots: one search for all of them, each picture after its paragraph', async () => {
  const slots = [{ section: 'History', after: 'The guild met', want: 'guild hall' }, { section: 'Height', after: '', want: 'tower section drawing' }];
  const second = { title: 'Drawing', url: 'https://img.example.org/drawing.jpg', source: 'https://example.org/drawing', slot: 2 };
  const h = await harness({ slots, detail: `### History\n\n${SENTENCE}\n\nThe guild met every spring.\n\n### Height\n\nIt is tall.`, search: async () => [second, { ...PICTURE, slot: 1 }] });
  await h.run();
  assert.equal(h.log.search.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.log.search[0].run.slots)), slots);
  const { detail } = await h.note();
  const order = ['The guild met every spring.', EMBED, '### Height', 'It is tall.', '![Drawing]'].map(text => detail.indexOf(text));
  assert.ok(order.every((at, i) => at >= 0 && (!i || order[i - 1] < at)), detail);
  assert.deepEqual(outcome(h), { added: true, count: 2 });
  setUiLanguage('zh-TW');
  assert.equal(researchImageLine([outcome(h)]), '找圖：加了 2 張圖');
});

test('picture slots: a reply that leaves out the slot number still lands, in the only slot or before the sources', async () => {
  const one = [{ section: 'History', after: 'The guild met', want: 'guild hall' }];
  const detail = `### History\n\n${SENTENCE}\n\nThe guild met every spring.\n\n### Height\n\nIt is tall.`;
  const h = await harness({ slots: one, detail, search: async () => [PICTURE] });
  await h.run();
  let saved = (await h.note()).detail;
  assert.ok(saved.indexOf('The guild met every spring.') < saved.indexOf(EMBED) && saved.indexOf(EMBED) < saved.indexOf('### Height'), saved);
  const two = [...one, { section: 'Height', after: '', want: 'tower section drawing' }];
  const h2 = await harness({ slots: two, detail, search: async () => [PICTURE] });
  await h2.run();
  saved = (await h2.note()).detail;
  assert.ok(saved.indexOf('It is tall.') < saved.indexOf(EMBED), 'which slot is unknown, so it goes at the end of the text');
  assert.deepEqual(outcome(h2), { added: true });
});

test('completion lines of the picture search, single and batch, zh-TW and en', () => {
  const add = { added: true }, none = { added: false, skipped: 'none' }, skip = reason => ({ added: false, skipped: reason });
  setUiLanguage('zh-TW');
  assert.equal(researchImageLine([]), undefined);
  assert.equal(researchImageLine([add]), '找圖：加了 1 張圖');
  assert.equal(researchImageLine([none]), '找圖：沒有找到合適的圖');
  assert.equal(researchImageLine([skip('timeout')]), '沒有找圖（逾時），筆記已保留');
  assert.equal(researchImageLine([skip('stopped')]), '沒有找圖（已停止），筆記已保留');
  assert.equal(researchImageLine([skip('budget')]), '沒有找圖（已達呼叫上限），筆記已保留');
  assert.equal(researchImageLine([skip('edited')]), '沒有找圖（筆記在找圖期間被修改），筆記已保留');
  assert.equal(researchImageLine([add, add, none, skip('failed')]), '找圖：2 張加了圖，1 張沒有找到合適的圖，1 張沒有找圖，筆記已保留');
  assert.equal(researchImageLine([none, none]), '找圖：2 張沒有找到合適的圖');
  setUiLanguage('en');
  assert.equal(researchImageLine([add]), 'Picture search: 1 picture added');
  assert.equal(researchImageLine([skip('locked')]), 'Not searched (the note was locked during the search); the note is kept');
  assert.equal(researchImageLine([add, none]), 'Picture search: 1 cards got a picture, no suitable picture was found for 1 cards');
  setUiLanguage('zh-TW');
});

// B2: what counts as a picture already in the note.
const YOUTUBE = '![](https://www.youtube.com/watch?v=dQw4w9WgXcQ)';
for (const [name, video] of [['YouTube', YOUTUBE], ['Facebook', '![](https://www.facebook.com/watch/?v=1234567890123)']])
  test(`B2: a note with only a ${name} video is searched for a picture, and the video stays`, async () => {
    const h = await harness({ detail: `${SENTENCE}\n\n${video}` });
    await h.run();
    assert.equal(h.log.search.length, 1);
    assert.equal(h.log.probe.length, 1, 'only the search result is probed, the video is not');
    const note = await h.note();
    assert.ok(note.detail.includes(video) && note.detail.includes(EMBED));
    assert.deepEqual(outcome(h), { added: true });
  });

test('B2: a note whose only web picture does not load is searched; the dead picture stays in the note', async () => {
  const dead = `![old](<${brokenPicture}>)`;
  const h = await harness({ detail: `${SENTENCE}\n\n${dead}`, probe: async found => found.filter(item => item.url !== brokenPicture) });
  await h.run();
  assert.equal(h.log.search.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.log.probe[0].map(item => item.url))), [brokenPicture], 'the note picture is probed first');
  const note = await h.note();
  assert.ok(note.detail.includes(dead) && note.detail.includes(EMBED));
  assert.deepEqual(outcome(h), { added: true });
});

test('B2: a web picture that loads, or any local picture, means no search; a local one is not probed', async () => {
  const alive = await harness({ detail: `${SENTENCE}\n\n![x](<https://img.example.org/own.jpg>)` });
  await alive.run();
  assert.equal(alive.log.search.length, 0);
  assert.equal(alive.log.done[0].image, undefined, 'no line for a note that has its picture');
  for (const local of ['![[tower.png]]', '![x](assets/tower.png)']) {
    const h = await harness({ detail: `${SENTENCE}\n\n${local}`, probe: async () => [] });
    for (const path of ['assets/tower.png', 'tower.png']) await h.app.vault.createBinary(path, new Uint8Array([1]));
    await h.run();
    assert.deepEqual([h.log.search.length, h.log.probe.length], [0, 0], local);
  }
});

test('B2: the check of the note picture ends with the time limit and with Stop, and starts no search', async () => {
  const slow = { detail: `${SENTENCE}\n\n![x](<${brokenPicture}>)` };
  const timed = await harness({ ...slow, timeoutMs: 80, probe: (_found, signal) => forever(signal) });
  await timed.run();
  assert.equal(timed.log.search.length, 0);
  assert.deepEqual(outcome(timed), { added: false, skipped: 'timeout' });
  const h = await harness({ ...slow, probe: (_found, signal) => forever(signal) });
  const handle = await startResearch(h.host, h.node, { map: h.mapDoc, request: { task: 'go', ...research }, done: r => h.log.done.push(r), notify() {}, queueCharts: job => h.log.charts.push(job) });
  await until(() => h.log.probe.length === 1);
  h.host.activeTasks.get(h.node.path).abort();
  await handle.finished;
  assert.equal(h.log.search.length, 0);
  assert.deepEqual(outcome(h), { added: false, skipped: 'stopped' });
  assert.equal(h.log.charts.length, 0);
});

test('B2: a check that cannot run adds no second picture and says so truthfully', async () => {
  const h = await harness({ detail: `${SENTENCE}\n\n![x](<${brokenPicture}>)`, probe: async () => { throw new Error('offline'); } });
  await h.run();
  assert.equal(h.log.search.length, 0);
  assert.equal(h.raw(), h.log.rawAtSearch ?? h.raw());
  assert.equal((await h.note()).detail.includes(EMBED), false);
  assert.deepEqual(outcome(h), { added: false, skipped: 'probe_failed' });
  setUiLanguage('zh-TW');
  assert.equal(researchImageLine([{ added: false, skipped: 'probe_failed' }]), '沒有找圖（無法檢查筆記裡原有的圖是否能顯示），筆記已保留');
  setUiLanguage('en');
  assert.equal(researchImageLine([{ added: false, skipped: 'probe_failed' }]), 'Not searched (the pictures already in the note could not be checked); the note is kept');
});

test('B2: only https public addresses are probed, at most six; a filtered or capped one leaves the state unknown', async () => {
  const bad = ['http://img.example.org/a.png', 'https://localhost/b.png', 'https://192.168.1.5/c.png', 'https://user:pw@img.example.org/d.png', 'https://[::1]/e.png'];
  const good = Array.from({ length: 7 }, (_, i) => `https://img.example.org/g${i}.png`);
  const embeds = urls => urls.map((u, i) => `![p${i}](<${u}>)`).join('\n\n');
  const run = async urls => {
    const h = await harness({ detail: `${SENTENCE}\n\n${embeds(urls)}`, probe: async () => [] });
    await h.run();
    return h;
  };
  const filtered = await run([...bad, good[0]]);
  assert.deepEqual(JSON.parse(JSON.stringify(filtered.log.probe[0].map(item => item.url))), [good[0]], 'only the public https address reaches the probe');
  assert.equal(filtered.log.search.length, 0);
  assert.deepEqual(outcome(filtered), { added: false, skipped: 'probe_failed' });
  const capped = await run(good);
  assert.deepEqual(JSON.parse(JSON.stringify(capped.log.probe[0].map(item => item.url))), good.slice(0, 6));
  assert.deepEqual(outcome(capped), { added: false, skipped: 'probe_failed' });
  const exact = await run(good.slice(0, 6));
  assert.equal(exact.log.search.length, 1, 'all probed and none loads: the search runs');
});

test('B2: a probe that returns nothing while offline adds no picture and says probe_failed', async () => {
  const h = await harness({ detail: `${SENTENCE}\n\n![x](<${brokenPicture}>)`, probe: async () => [] });
  // The run module of this test sees a browser that is offline.
  const offline = S.load('experiences/visual-map/topic-run.ts', { obsidian }, { navigator: { onLine: false } });
  h.host.topicRuns = new offline.TopicRuns(h.host.topicRuns.ports);
  await h.run();
  assert.equal(h.log.search.length, 0);
  assert.deepEqual(outcome(h), { added: false, skipped: 'probe_failed' });
});

// M1: Stop ends the card's AI work, charts included; a proofread that ran out of time still gets its charts.
test('M1: Stop during the picture search starts no chart call', async () => {
  const h = await harness({ search: (_q, _m, signal) => forever(signal) });
  const handle = await startResearch(h.host, h.node, { map: h.mapDoc, request: { task: 'go', ...research }, done: r => h.log.done.push(r), notify() {}, queueCharts: job => h.log.charts.push(job) });
  await until(() => h.log.search.length === 1);
  h.host.activeTasks.get(h.node.path).abort();
  await handle.finished;
  assert.equal(h.log.charts.length, 0);
});
test('M1: Stop during the proofread starts no chart call; a proofread that timed out or failed still gets them', async () => {
  const stalled = async (kind) => {
    const h = await harness({ proof: true });
    h.host.proofPorts = { ...h.host.proofPorts, timeoutMs: () => (kind === 'timeout' ? 80 : 60_000),
      aiCalls: () => ({ run: async (_p, options) => { h.log.order.push('proof'); if (kind === 'fail') throw new Error('boom'); return forever(options.signal); } }) };
    const handle = await startResearch(h.host, h.node, { map: h.mapDoc, request: { task: 'go', ...research, visualMode: 'off' }, done: r => h.log.done.push(r), notify() {}, queueCharts: job => h.log.charts.push(job) });
    if (kind === 'stop') { await until(() => h.log.order.includes('proof')); h.host.activeTasks.get(h.node.path).abort(); }
    await handle.finished;
    return h;
  };
  assert.equal((await stalled('stop')).log.charts.length, 0);
  const timed = await stalled('timeout');
  assert.equal(timed.log.charts.length, 1);
  assert.equal(timed.log.done[0].proof.skipped.reason, 'timeout');
  assert.equal((await stalled('fail')).log.charts.length, 1);
});

// L1
test('L1: a long parent title is shortened, the card own title is kept whole', async () => {
  const h = await harness({ parentTitle: 'Medieval ' + 'towns and cities '.repeat(10), title: 'Leaning Tower' });
  await h.run();
  const query = h.log.search[0].query;
  assert.ok(query.endsWith(' Leaning Tower') && query.startsWith('Medieval') && query.length <= 80, query);
});

// A local picture counts only when it has a picture extension and the file is in the vault.
const searches = async (detail, { files = [], probe } = {}) => {
  const h = await harness({ detail: `${SENTENCE}\n\n${detail}`, probe });
  for (const path of files) await h.app.vault.createBinary(path, new Uint8Array([1]));
  await h.run();
  return h;
};
test('B2: a local picture that is not in the vault, or is no picture file, does not stop the search', async () => {
  for (const missing of ['![x](images/invented.png)', '![[invented.png]]', '![x](paper.pdf)', '![[clip.mp4]]', '![x](Other%20note.md)']) {
    const h = await searches(missing, { files: ['paper.pdf', 'clip.mp4', 'Other note.md'] });
    assert.equal(h.log.search.length, 1, missing);
  }
  for (const [link, file] of [['![x](images/real%20one.png)', 'images/real one.png'], ['![[real.JPG|300]]', 'real.JPG'], ['![x](<images/a b.webp>)', 'images/a b.webp']]) {
    const h = await searches(link, { files: [file] });
    assert.equal(h.log.search.length, 0, link);
  }
});

test('B2: a picture link in inline code or in a fenced block inside a quote is text, not a picture', async () => {
  const quoted = '> ```md\n> ![x](<https://img.example.org/q.png>)\n> ```';
  for (const text of ['`![x](images/real.png)`', quoted]) {
    const h = await searches(text, { files: ['images/real.png'], probe: async () => [PICTURE] });
    assert.equal(h.log.search.length, 1, text);
    assert.deepEqual(h.log.probe.map(list => list.length), [1], 'only the search result is probed');
  }
});

test('B2: a data:image link is probed like a web one, with no request to a host', async () => {
  const data = 'data:image/png;base64,AAAA';
  const live = await searches(`![x](${data})`, { probe: async found => found });
  assert.deepEqual(JSON.parse(JSON.stringify(live.log.probe[0].map(item => item.url))), [data]);
  assert.equal(live.log.search.length, 0);
  const dead = await searches(`![x](${data})`, { probe: async () => [] });
  assert.equal(dead.log.search.length, 1, 'a data picture that does not load is searched for again, as a dead web picture is');
});

test('B2: an address with parentheses, or with a single-quoted title, is read whole', async () => {
  for (const [link, url] of [['![x](https://u.org/F_(a).jpg)', 'https://u.org/F_(a).jpg'], ["![x](https://u.org/a.jpg 'Tower')", 'https://u.org/a.jpg']]) {
    const h = await searches(link, { probe: async () => [] });
    assert.deepEqual(JSON.parse(JSON.stringify(h.log.probe[0].map(item => item.url))), [url], link);
  }
});

test('with web research off no picture is searched for, also when the chat asked for pictures', async () => {
  for (const off of [h => { h.host.settings.webResearch = false; return {}; }, () => ({ switches: { web: false, charts: true } })]) {
    const h = await harness();
    await h.run({ request: off(h) });
    assert.equal(h.log.search.length, 0);
    assert.equal(h.log.done.length, 1, 'the note is still written');
  }
});

test('topic chat with the web switch off and 「要找圖／要找影片」: the request keeps the words, and nothing asks for or searches pictures or videos', async () => {
  const { visualGuidance, mayReturnVisualReferences } = S.load('ai/visual-guidance.ts');
  const { pictureSlotsWanted } = S.load('core/steps/task/prompt-policy.ts');
  const chat = async web => {
    const h = await harness();
    h.view.plugin.settings.webResearch = web;
    const run = await h.view.topicChatWork.runTopicChatResearch(h.node, 'en', 'go', new AbortController().signal, undefined, undefined, true, { visualMode: 'on', videoMode: 'on' });
    assert.equal(run.failure, undefined);
    return { h, run, context: h.log.asked[0] };
  };
  const off = await chat(false);
  assert.deepEqual([off.context.visualMode, off.context.videoMode, off.context.researchMode, off.context.switches.web], ['on', 'on', 'local', false]);
  // What the prompt says about pictures and videos is what it says with both switched off.
  assert.deepEqual(visualGuidance(off.context, 'en'), visualGuidance({ ...off.context, visualMode: 'off', videoMode: 'off' }, 'en'));
  assert.equal(mayReturnVisualReferences(off.context), false);
  assert.equal(pictureSlotsWanted(off.context), false);
  assert.deepEqual(off.h.log.search, []);
  assert.equal(off.run.media, S.load('i18n.ts').t('ui.research_media_web_off'));
  // The same words with the web on do search, so the checks above can tell the two apart.
  const on = await chat(true);
  assert.equal(on.h.log.search.length, 1);
});
