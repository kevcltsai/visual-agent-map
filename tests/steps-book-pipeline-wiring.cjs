// Picture-book pipeline wiring (03a part 4): the plugin owns BookPipelineRuns, the view supplies the author call, the image
// probe and the backup, a closing view stops the run, and a conversation chain or multi-research blocks it. Unit level: the view
// methods run on plain objects that carry only what they read; real Obsidian behavior (an image actually loading) is UI evidence.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian, withMoves } = require('./support.cjs');
const dom = require('./support-dom.cjs');

const images = [];
const timers = [];
class FakeImg {
  constructor() { this.src = ''; this.naturalWidth = 0; images.push(this); }
}
const windowValues = {
  createFragment: dom.createFragment,
  createEl: tag => { assert.equal(tag, 'img'); return new FakeImg(); },
  setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; },
  clearTimeout: id => { if (timers[id - 1]) timers[id - 1].live = false; },
  clearInterval: () => {}
};
const MODULES = load('main.ts', { obsidian }, windowValues);
const { VisualAgentMapView } = MODULES;
const Plugin = MODULES.default;
const proto = VisualAgentMapView.prototype;
const records = load('experiences/visual-map/note-write-record.ts', { obsidian }, windowValues).NoteWriteRecord.prototype;
const same = (actual, expected) => assert.equal(JSON.stringify(actual), JSON.stringify(expected));

/** The view's own BookStart over a plain fake view (the fake is its own session). */
const startOf = view => Reflect.get(proto, 'bookStart', Object.assign(view, { session: view }));

test('wiring: the plugin owns BookPipelineRuns with the public entries; dispose refuses further starts', async () => {
  const plugin = new Plugin({}, { id: 'vam', version: '0.0.0' });
  for (const method of ['startBookPipeline', 'stopBookPipeline', 'resumeBookPipeline', 'confirmBookGate1', 'undoBookStructure', 'rerunBookCard', 'confirmBookSeam', 'getBookPipelineProgress'])
    assert.equal(typeof plugin[method], 'function', method);
  assert.equal(plugin.getBookPipelineProgress('Nothing.md'), undefined);
  await plugin.stopBookPipeline('Nothing.md');
  plugin.bookPipelineRuns.dispose();
  await assert.rejects(plugin.startBookPipeline('Nothing.md'), error => error.code === 'disposed');
});

test('wiring: onunload disposes the runner (start refused afterwards)', async () => {
  const plugin = new Plugin({}, { id: 'vam', version: '0.0.0' });
  let disposed = 0;
  plugin.bookPipelineRuns.dispose = () => { disposed++; };
  try { Plugin.prototype.onunload.call(plugin); } catch { /* the rest of unload needs a real app */ }
  assert.equal(disposed, 1);
});

test('blocked: true while a conversation chain runs or a multi-research batch is running, false otherwise', () => {
  const make = (over = {}) => ({ path: 'M.vam', bookBar: {}, runAvailability: { multiResearchKey: () => 'multi-research:M.vam' }, chatTurns: { round: null }, plugin: { expansionBatches: new Map() }, ...over });
  const blocked = view => startOf(view).bookPipelineBlocked();
  assert.equal(blocked(make()), false);
  assert.equal(blocked(make({ chatTurns: { round: {} } })), true);
  assert.equal(blocked(make({ bookBar: { bookPlanApplying: true } })), true, 'the chief editor writing the plan blocks "direction is right"');
  assert.equal(blocked(make({ plugin: { expansionBatches: new Map([['multi-research:M.vam', { status: 'running' }]]) } })), true);
  assert.equal(blocked(make({ plugin: { expansionBatches: new Map([['multi-research:M.vam', { status: 'done' }]]) } })), false);
});

test('switching maps leaves (unsubscribes from) the old map\'s run (source-level), and an author call with no view of the map is cancelled and stops that map, never a failure', async () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map/view.ts'), 'utf8');
  const open = source.indexOf('private async openMapInMutation(');
  const head = source.slice(open, open + 1200);
  assert.match(head, /if \(!movedPaths\.same\(path, this\.path\)\) \{\s*this\.treeProofMenu\.treePicker\?\.pop\.close\(\);\s*\/\/[^\n]*\n\s*if \(this\.path\) void this\.plugin\.bookPipelineRuns\?\.stop\(this\.path\)/);
  const plugin = new Plugin({}, { id: 'vam', version: '0.0.0' });
  plugin.views = () => [{ mapPath: 'Other.vam' }];
  const stops = [];
  plugin.bookPipelineRuns.stop = async path => { stops.push(path); };
  const out = await plugin.bookPipelineRuns.ports.author({ mapPath: 'M.vam', nodeId: 'n1' });
  same(out, { outcome: 'cancelled' });
  same(stops, ['M.vam']);
});

test('plugin blocked port: a view of that map that is blocked blocks; another map does not', () => {
  const conclude = { bookWritten() {} };
  const plugin = new Plugin({}, { id: 'vam', version: '0.0.0' });
  plugin.views = () => [{ mapPath: 'A.vam', bookPipelineBlocked: () => true, conclude }, { mapPath: 'B.vam', bookPipelineBlocked: () => false, conclude }];
  // The ports object is private to the runner; observe it through start's refusal.
  return assert.rejects(plugin.startBookPipeline('A.vam'), error => error.code === 'blocked');
});

test('a run that ends tells one view of its map: open in two tabs, its chapters are read and paid for once', async () => {
  const told = [], view = (mapPath, name) => ({ mapPath, bookPipelineBlocked: () => false, conclude: { bookWritten: path => told.push([name, path]) } });
  const plugin = new Plugin({}, { id: 'vam', version: '0.0.0' });
  plugin.views = () => [view('B.vam', 'other'), view('A.vam', 'first tab'), view('A.vam', 'second tab')];
  plugin.bookPipelineRuns.ports.settled('A.vam', 1);
  await new Promise(resolve => setTimeout(resolve, 20));
  same(told, [['first tab', 'A.vam']]);
});

test('closing the view stops that map\'s run: wiring in onClose (source-level, like the other onClose wiring tests)', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map/view.ts'), 'utf8');
  const start = source.indexOf('async onClose()');
  const close = source.slice(start, source.indexOf('\n  }\n', start));
  assert.match(close, /if \(this\.path\) void this\.plugin\.bookPipelineRuns\?\.stop\(this\.path\);/);
  // And the plugin entry it calls is the runner's stop: a map with no run resolves at once.
  return new Plugin({}, { id: 'vam', version: '0.0.0' }).stopBookPipeline('M.vam');
});

const probe = (url, signal = new AbortController().signal) => {
  const before = images.length;
  const plugin = new Plugin({}, { id: 'vam', version: '0.0.0' });
  plugin.views = () => [];
  const result = plugin.bookPipelineRuns.ports.probeImage(url, signal);
  return { img: images[before], result };
};

test('probeImage port: a loaded https image is ok with no referrer; error, empty image, timeout and abort are not', async () => {
  let p = probe('https://example.com/a.png');
  assert.equal(p.img.referrerPolicy, 'no-referrer');
  assert.equal(p.img.src, 'https://example.com/a.png');
  p.img.naturalWidth = 10; p.img.onload();
  same(await p.result, { ok: true });
  p = probe('https://example.com/b.png'); p.img.onerror();
  same(await p.result, { ok: false, reason: 'load_failed' });
  p = probe('https://example.com/c.png'); p.img.onload();
  same(await p.result, { ok: false, reason: 'empty' });
  const t0 = timers.length;
  p = probe('https://example.com/d.png');
  assert.equal(timers[t0].ms, 8000);
  timers[t0].fn();
  same(await p.result, { ok: false, reason: 'timeout' });
  const controller = new AbortController();
  p = probe('https://example.com/e.png', controller.signal); controller.abort();
  same(await p.result, { ok: false, reason: 'aborted' });
});

test('probeImage port: loads the picture with no map view open (an annotation or the editor menu runs from a chapter note alone)', async () => {
  const plugin = new Plugin({}, { id: 'vam', version: '0.0.0' });
  plugin.views = () => [];
  const before = images.length;
  const result = plugin.bookPipelineRuns.ports.probeImage('https://example.com/f.png', new AbortController().signal);
  const img = images[before];
  assert.ok(img, 'an image load was started');
  assert.equal(img.src, 'https://example.com/f.png');
  img.naturalWidth = 10; img.onload();
  same(await result, { ok: true });
});

function authorView(behaviour) {
  const calls = [];
  const view = {
    map: { nodes: [{ id: 'n1', path: 'N1.md' }] }, bookBar: { bookAuthoring: new Map() },
    plugin: { repo: { knowledgeRefIO: () => ({}) }, logs: { appendLog() {} } },
    researchRun: { researchCard: async (...args) => { calls.push(args); return behaviour(...args); } }
  };
  const input = (over = {}) => ({
    mapPath: 'M.vam', nodeId: 'n1', path: 'N1.md', settings: { reader: 'kids' }, language: 'zh-TW', model: 'sonnet', reasoning: 'low',
    signal: new AbortController().signal, admission: { reserve: async () => {} }, authorize: () => true, finalize: c => c, ...over
  });
  return { view, calls, input };
}

test('runBookAuthor: calls researchCard as a rewrite without charts, with admission, no content log and the pipeline guard; written on done', async () => {
  const h = authorView(async () => ({ kind: 'written', result: {} }));
  const input = h.input();
  same(await startOf(h.view).runBookAuthor(input), { outcome: 'written' });
  const [child, { signal, choices, charts, book }] = h.calls[0];
  assert.equal(child.id, 'n1'); assert.equal(signal, input.signal); assert.equal(charts, false);
  assert.equal(choices.rewrite, true); assert.equal(choices.researchMode, 'research');
  // A chapter gets no map sources and follows no research plan.
  same(choices.referenceGroups, []); assert.equal(h.calls[0][1].plan, 'none');
  same(choices.runOnce, { model: 'sonnet', reasoning: 'low' });
  assert.match(choices.requirements, /reader: kids/);
  assert.equal(book.request.admission, input.admission); assert.equal(book.request.noContentLog, true);
  assert.equal(book.pipeline.authorize, input.authorize); assert.equal(book.pipeline.finalize, input.finalize);
});

test('runBookAuthor: a chapter of a map that got another name since the run read it is still written; another note under that id is not', () => withMoves(async () => {
  const moved = load('main.ts', { obsidian }, windowValues).VisualAgentMapView.prototype; // This program and the test share what moved.
  const h = authorView(async () => ({ kind: 'written', result: {} })), run = () => Reflect.get(moved, 'bookStart', Object.assign(h.view, { session: h.view })).runBookAuthor(h.input({ path: 'Topics/Old/Notes/N1.md' }));
  h.view.map.nodes[0].path = 'Topics/New/Notes/N1.md';
  same(await run(), { outcome: 'failed', reason: 'missing' });
  process.vamMovedPaths?.moved('Topics/Old', 'Topics/New');
  same(await run(), { outcome: 'written' });
}));

test('runBookAuthor: keepSummary and whole requirements (the expansion) reach researchCard; a normal write has neither', async () => {
  const h = authorView(async () => ({ kind: 'written', result: {} }));
  await startOf(h.view).runBookAuthor(h.input({ keepSummary: true, requirements: 'EXPAND' }));
  await startOf(h.view).runBookAuthor(h.input());
  assert.equal(h.calls[0][1].book.pipeline.keepSummary, true); assert.equal(h.calls[0][1].choices.requirements, 'EXPAND');
  assert.equal('keepSummary' in h.calls[1][1].book.pipeline, false);
});

test('runBookAuthor: inPlace (a fix or expansion of a chapter that has its text, live v6 Y) asks with searchOptional and keeps the status on failure; a first draft has neither', async () => {
  const h = authorView(async () => ({ kind: 'written', result: {} }));
  await startOf(h.view).runBookAuthor(h.input({ inPlace: true, keepSummary: true, requirements: 'EXPAND' }));
  await startOf(h.view).runBookAuthor(h.input());
  assert.equal(h.calls[0][1].book.request.searchOptional, true); assert.equal(h.calls[0][1].book.pipeline.keepStatusOnFailure, true);
  assert.equal('searchOptional' in h.calls[1][1].book.request, false); assert.equal('keepStatusOnFailure' in h.calls[1][1].book.pipeline, false);
});

test('runBookAuthor: every author call (first draft and inPlace) carries bookPictures so the generic picture restore does not run', async () => {
  const h = authorView(async () => ({ kind: 'written', result: {} }));
  await startOf(h.view).runBookAuthor(h.input({ inPlace: true }));
  await startOf(h.view).runBookAuthor(h.input());
  assert.equal(h.calls[0][1].book.request.bookPictures, true); assert.equal(h.calls[1][1].book.request.bookPictures, true);
});

test('runBookAuthor: the card\'s image slots reach the author requirements; no slots (or an input without the field) gives the rules and no plan block', async () => {
  const h = authorView(async () => ({ kind: 'written', result: {} }));
  await startOf(h.view).runBookAuthor(h.input({ slots: [{ index: 1, kind: 'map', explains: 'the route', anchor: 'after paragraph 1' }] }));
  assert.match(h.calls[0][1].choices.requirements, /Image slots: when an image plan is given/); assert.match(h.calls[0][1].choices.requirements, /- slot 1: kind "map", explains "the route"/);
  await startOf(h.view).runBookAuthor(h.input({ slots: [] }));
  await startOf(h.view).runBookAuthor(h.input());
  assert.ok(!/Image plan for this chapter/.test(h.calls[1][1].choices.requirements)); assert.equal(h.calls[2][1].choices.requirements, h.calls[1][1].choices.requirements);
});

test('runBookAuthor: forces the book-chapter template for the run (never the card\'s own template); what the research does with it: steps-note-writeback.cjs', async () => {
  const h = authorView(async () => ({ kind: 'written', result: {} }));
  await startOf(h.view).runBookAuthor(h.input());
  assert.equal(h.calls[0][1].book.template, 'book-chapter');
});

test('runBookAuthor: budget exhaustion is its own outcome (not failed, no thrown error)', async () => {
  const h = authorView(async () => ({ kind: 'failed', why: 'budget' }));
  same(await startOf(h.view).runBookAuthor(h.input()), { outcome: 'budget-exhausted' });
});

test('runBookAuthor: aborted -> cancelled; stale message -> discarded; other error -> failed (code only); unknown card -> failed', async () => {
  const controller = new AbortController();
  let h = authorView(async () => { controller.abort(); throw new Error('stopped'); });
  same(await startOf(h.view).runBookAuthor(h.input({ signal: controller.signal })), { outcome: 'cancelled' });
  h = authorView(async () => { throw new Error('boom secret text'); });
  same(await startOf(h.view).runBookAuthor(h.input()), { outcome: 'failed', reason: 'author_failed' });
  h = authorView(async () => ({ kind: 'written', result: {} }));
  assert.equal((await startOf(h.view).runBookAuthor(h.input({ nodeId: 'zz' }))).outcome, 'failed');
});

test('runBookAuthor: discarded comes from the reason of the outcome, never from the message text', async () => {
  let h = authorView(async () => ({ kind: 'failed', why: 'outdated', message: 'any wording at all' }));
  same(await startOf(h.view).runBookAuthor(h.input()), { outcome: 'discarded' });
  const { t } = load('i18n.ts');
  h = authorView(async () => ({ kind: 'failed', message: t('ui.the_topic_changed_so_the_outdated_ai_result_was_not_saved') }));
  same(await startOf(h.view).runBookAuthor(h.input()), { outcome: 'failed', reason: 'author_failed' });
});

test('bookBackupNote: wraps writebackHooks().backupNote; a missing hook is not ok', async () => {
  const seen = [];
  const view = { writebackHooks: () => ({ backupNote: async (p, c) => { seen.push([p, c]); return { ok: true, path: 'Backups/N1.md' }; } }) };
  same(await records.bookBackupNote.call(view, 'N1.md', 'text'), { ok: true, path: 'Backups/N1.md' });
  same(seen, [['N1.md', 'text']]);
  same(await records.bookBackupNote.call({ writebackHooks: () => ({}) }, 'N1.md', 'x'), { ok: false });
});

test('runBookAuthor: open source check appends the open-pages rule to the requirements (also a whole-requirements expansion) and every call asks with sourceCheck; summary keeps today\'s requirements', async () => {
  const { BOOK_OPEN_SOURCES_RULE, bookAuthorRequirements } = require('./support.cjs').load('core/book-pipeline/settings.ts');
  const h = authorView(async () => ({ kind: 'written', result: {} }));
  await startOf(h.view).runBookAuthor(h.input());
  await startOf(h.view).runBookAuthor(h.input({ sourceCheck: 'summary' }));
  await startOf(h.view).runBookAuthor(h.input({ sourceCheck: 'open' }));
  await startOf(h.view).runBookAuthor(h.input({ sourceCheck: 'open', requirements: 'EXPAND' }));
  const plain = bookAuthorRequirements({ reader: 'kids' }, undefined, undefined);
  assert.equal(h.calls[0][1].choices.requirements, plain); assert.equal(h.calls[1][1].choices.requirements, plain);
  assert.equal(h.calls[2][1].choices.requirements, `${plain}\n\n${BOOK_OPEN_SOURCES_RULE}`);
  assert.equal(h.calls[3][1].choices.requirements, `EXPAND\n\n${BOOK_OPEN_SOURCES_RULE}`);
  assert.deepEqual(h.calls.map(call => call[1].book.request.sourceCheck), ['summary', 'summary', 'open', 'open']);
});

test('figures wiring: production passes the compose port and the Mermaid parser port; the compose port goes through aiCalls', async () => {
  const plugin = new Plugin({}, { id: 'vam', version: '0.0.0' });
  const ports = plugin.bookPipelineRuns.ports;
  assert.equal(typeof ports.composeFigures, 'function');
  assert.equal(typeof ports.mermaidSyntax, 'function', 'a chart is never written without the parser');
  let seen;
  plugin.aiCalls.run = async (prepared, options, parse) => { seen = options; return parse('{"blocks":[]}'); };
  const out = await ports.composeFigures({ language: 'en', model: 'm', reasoning: 'low', chapter: 'c', sections: [], points: [], mustKeep: [], slots: [], ceiling: 100, unit: 'words' }, { signal: new AbortController().signal });
  assert.deepEqual(JSON.parse(JSON.stringify(out)), []);
  assert.ok(seen, 'the call went through aiCalls');
});

test('figures wiring: production passes the check port; it goes through aiCalls with the model of the request (the proof model), text only, no content log', async () => {
  const plugin = new Plugin({}, { id: 'vam', version: '0.0.0' });
  const ports = plugin.bookPipelineRuns.ports;
  assert.equal(typeof ports.checkFigures, 'function');
  let seen;
  plugin.aiCalls.run = async (prepared, options, parse) => { seen = options; return parse('{"checks":[{"id":1,"supported":true,"retells":false,"dangling":false,"missing":[],"reason":""}]}'); };
  const out = await ports.checkFigures({ language: 'en', model: 'proof-m', reasoning: 'low', chapter: 'c', blocks: [{ id: 1, draft: 'd', title: 't', body: 'b', text: 'x' }], mustKeep: [] }, { signal: new AbortController().signal });
  assert.deepEqual(JSON.parse(JSON.stringify(out)), [{ id: 1, supported: true, retells: false, dangling: false, missing: [], reason: '' }]);
  assert.equal(seen.model, 'proof-m'); assert.equal(seen.noContentLog, true); assert.equal(seen.task.textOnly, true); assert.equal(seen.task.searchBudget, 0);
});
