// Picture-book toolbar (no panel): the runner finish path, the seam label, the bar ETA and the card right-click rerun. Part A drives a real
// BookPipelineRuns (fake AI ports, real repository fixture) to gate 2; part B runs the view's own methods on the stand-in DOM.
// Real Obsidian look, focus ring and the 400px pane are UI evidence for the tester.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { loadSource } = require('./support-replay.cjs');

const root = path.resolve(__dirname, '..');
const notices = [];
const bundle = loadSource(`
export * from "./experiences/visual-map/book-pipeline-ui";
export { BookReviewMemory, runTrackedRerun } from "./experiences/visual-map/book-pipeline-review";
export { BookPipelineRuns, BookPipelineRunError } from "./experiences/visual-map/book-pipeline-run";
export { VisualAgentMapView } from "./experiences/visual-map/view";
export { setUiLanguage, t } from "./i18n";
export { shortHash } from "./core/book-pipeline/image-slots";
export { bookStructure } from "./core/book-pipeline/structure";
export { BookStructurePanel } from "./experiences/visual-map/book-structure-panel";
export { BookBar } from "./experiences/visual-map/book-bar";
export { lengthSummary } from "./core/book-pipeline/length-summary";
`, { obsidian: { ...S.obsidian, Modal: dom.makeModal(), Notice: dom.makeNotice(notices), Component: class {}, MarkdownRenderChild: class {} } }, { createFragment: dom.createFragment, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, window: { setTimeout, clearTimeout, setInterval, clearInterval } });
const { setUiLanguage } = bundle;
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
// The book menu rows close the menu and then run their action in a timer (setTimeout 0), so settle lets timers fire first.
const settle = async () => { await new Promise(resolve => setTimeout(resolve, 5)); for (let i = 0; i < 20; i++) await tick(); };
const defer = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const all = (el, cls) => dom.findAll(el, i => (i.cls ?? '').split(/\s+/).includes(cls));
const one = (el, cls) => all(el, cls)[0];
const texts = el => dom.findAll(el, i => i.text).map(i => i.text);
const EVIL = 'fine <img src=x onerror=alert(1)> ![pic](http://example.test/a.png)';


// ---- part A: real runner at gate 2 ----
const confirmDone = async (runs, mapPath) => { await runs.confirmGate1(mapPath); while (runs.isRunning(mapPath)) await new Promise(resolve => setImmediate(resolve)); };
async function rig() {
  setUiLanguage('zh-TW');
  const data = S.fixture('zh-TW');
  const { repo, contents } = data;
  const mapPath = await repo.createMap('Book');
  const doc = await repo.readMap(mapPath);
  const nodes = [];
  for (const title of ['Root', 'Da Vinci', 'Michelangelo']) nodes.push(await repo.createNote(title, 'model-a', doc, mapPath, 'workspace', { summary: `summary of ${title}` }));
  nodes.forEach((node, i) => { node.x = i * 300; node.y = 0; if (i) node.parentId = nodes[0].id; });
  await repo.updateMap(mapPath, d => { d.nodes.push(...nodes); });
  const stat = { author: [], proof: [] };
  const script = {
    proof: async request => ({ items: request.checklist.map(c => ({ id: c.id, type: c.type, status: 'met', note: EVIL, sources: [] })), aggregate: 'checked' }),
    author: async input => { await input.admission.reserve(); const note = await repo.readNote(input.path); const out = await repo.updateNoteGuarded(input.path, { detail: `Body of ${note.title}` }, { authorize: input.authorize, finalize: input.finalize }); return out === 'written' ? { outcome: 'written' } : { outcome: 'discarded' }; }
  };
  let queue = Promise.resolve();
  let ids = 0;
  const ports = {
    mutate: work => { const next = queue.then(work); queue = next.catch(() => undefined); return next; },
    readMap: p => repo.readMap(p), updateMap: (p, change) => repo.updateMap(p, change),
    readCard: async p => { const note = await repo.readNote(p); return { path: p, title: note.title, summary: note.summary, prompt: note.prompt, detail: note.detail, raw: contents.get(p), settings: note.bookSettings ?? {}, fields: { ...(note.pipelineStage ? { pipelineStage: note.pipelineStage } : {}), ...(note.bookRole ? { bookRole: note.bookRole } : {}), ...(note.pipelineRole ? { pipelineRole: note.pipelineRole } : {}), ...(note.pipelineIssue ? { pipelineIssue: note.pipelineIssue } : {}), ...(note.pipelineSeam ? { pipelineSeam: note.pipelineSeam } : {}) } }; },
    writePipelineFields: (p, patch) => repo.writePipelineFields(p, patch),
    updateNoteGuarded: (p, patch, options) => repo.updateNoteGuarded(p, patch, options),
    updateNoteRawGuarded: (p, transform, options) => repo.updateNoteRawGuarded(p, transform, options),
    runPlan: async (step, request, run) => {
      await run.admission.reserve();
      if (step.id === 'book-pipeline.global-plan') return { thread: 'one thread', cards: nodes.map((n, i) => ({ id: n.id, role: i ? 'body' : 'intro' })), materials: [{ name: 'm', use: 'u' }], decisions: {} };
      return { covers: `covers ${(request.chapters.findIndex(c => c.title === request.card.title) + 1)}`, entry: 'entry', handoff: 'handoff', previous: 'p', next: 'n', checklist: [{ id: 'C1', type: 'structure', text: 'has a beginning' }] };
    },
    runProofread: async (request, run) => { stat.proof.push(request); await run.admission.reserve(); return script.proof(request); },
    author: input => { stat.author.push(input.nodeId); return script.author(input); },
    probeImage: async () => ({ ok: true }),
    backupNote: async p => ({ ok: true, path: `${p}.bak` }),
    blocked: () => false,
    config: () => ({ planModel: 'm1', authorModel: 'm2', imageModel: 'm4', proofModel: 'm3', reasoning: 'low', language: 'zh-TW' }),
    now: () => '2026-11-17T00:00:00.000Z', newId: () => `run-${++ids}`, log() {}
  };
  const runs = new bundle.BookPipelineRuns(ports);
  await runs.start(mapPath);
  await confirmDone(runs, mapPath);
  // The run finishes by itself now; these tests are about a book saved at gate 2 (an older save), so it is put back there.
  await repo.updateMap(mapPath, d => { d.bookPipeline.phase = 'gate2'; d.bookPipeline.status = 'running'; delete d.bookPipeline.pauseReason; });
  const noteOf = new Map();
  const reload = async () => { for (const n of nodes) noteOf.set(n.id, await repo.readNote(n.path)); };
  return { repo, runs, nodes, mapPath, stat, script, reload, noteOf, stateOf: async () => (await repo.readMap(mapPath)).bookPipeline };
}
const rowOf = (panel, id) => all(panel, 'vam-book-panel-row').find(r => r.dataset.row === id && r.dataset.kind !== 'seam');
const unmetProof = async request => ({ items: request.checklist.map(c => ({ id: c.id, type: c.type, status: 'unmet', note: 'missing', sources: [] })), aggregate: 'needs-review' });




test('card label: a card with a seam shows the "seam to check" label with its reason as title', async () => {
  setUiLanguage('zh-TW');
  const header = dom.element('div');
  bundle.renderBookCardLabels(header, bundle.bookCardView({ pipelineStage: 'checked', pipelineSeam: 'x（第 2 張，版本 1）' }));
  const seam = one(header, 'is-seam');
  assert.equal(seam.text, '接縫需看');
  assert.ok(seam.attrs.title);
  assert.equal(seam.tag, 'span', 'nothing to press where the card has no menu for it');
  const pressed = [], card = dom.element('div');
  bundle.renderBookCardLabels(card, bundle.bookCardView({ pipelineStage: 'checked', pipelineSeam: 'x' }), undefined, undefined, el => pressed.push(el));
  assert.equal(one(card, 'is-seam').tag, 'button');
  assert.deepEqual(pressed, [one(card, 'is-seam')], 'the map gives it its menu');
  const plain = dom.element('div');
  bundle.renderBookCardLabels(plain, bundle.bookCardView({ pipelineStage: 'checked' }));
  assert.equal(all(plain, 'is-seam').length, 0);
});

test('bar ETA: shown only while planning or writing and only with an estimate (the runner gives none below five finished cards)', () => {
  setUiLanguage('zh-TW');
  const data = { v: 1, runId: 'r', phase: 'writing', status: 'running', order: ['a', 'b'], budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x' };
  const progress = over => ({ runId: 'r', phase: 'writing', status: 'running', active: true, total: 6, counts: { pending: 0, planned: 0, written: 6, checked: 0, 'needs-review': 0 }, budget: { used: 1, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x', busyCards: [], ...over });
  const draw = p => { const bar = dom.element('div'); bundle.renderBookBar(bar, bundle.bookBarState(data, p, () => undefined), { stop() {}, resume() {}, addBudget() {}, confirmGate1() {} }); return bar; };
  assert.equal(all(draw(progress({})), 'vam-book-bar-eta').length, 0, 'under five finished cards: no ETA');
  assert.equal(bundle.bookProgressText(bundle.bookBarState(data, progress({}), () => undefined)), '寫作中 · 已完成 0/6 章，正在寫第 1 章', 'the writing line is the done count plus the chapter in work');
  const shown = all(draw(progress({ etaSeconds: 600 })), 'vam-book-bar-eta');
  assert.equal(shown.length, 1);
  assert.ok(shown[0].text.includes('10'));
  assert.equal(all(draw(progress({ phase: 'gate2', active: false, etaSeconds: 600 })), 'vam-book-bar-eta').length, 0);
});

test('bar: the automatic fix round keeps the whole-book count; a first-time chapter in work is still named', () => {
  setUiLanguage('zh-TW');
  const data = { v: 1, runId: 'r', phase: 'writing', status: 'running', order: ['a', 'b', 'c', 'd'], budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x', autoFixes: { a: 1 } };
  const progress = current => ({ runId: 'r', phase: 'writing', status: 'running', active: true, total: 4, counts: { pending: 0, planned: 1, written: 0, checked: 2, 'needs-review': 1 }, budget: { used: 1, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x', busyCards: [], current });
  const text = current => bundle.bookProgressText(bundle.bookBarState(data, progress(current), () => undefined));
  assert.equal(text([{ nodeId: 'a', step: 'write', startedAt: 1 }]), '正在修正第 1 章・已完成 3／4 章', 'only the fix of chapter 1: named fix line with the whole-book count');
  assert.equal(text([{ nodeId: 'a', step: 'write', startedAt: 1 }, { nodeId: 'd', step: 'write', startedAt: 2 }]), '寫作中 · 已完成 3/4 章，正在寫第 4 章', 'a first-time chapter in work is the one named');
  assert.equal(text([{ nodeId: 'b', step: 'write', startedAt: 1 }]), '寫作中 · 已完成 3/4 章，正在寫第 2 章', 'no fix round: the done count and the chapter in work');
});

test('bar: a run saved in the old trial planning step reads as writing: the fix round keeps the whole-book done count; an initial write is still named', () => {
  setUiLanguage('zh-TW');
  const data = { v: 1, runId: 'r', phase: 'writing', status: 'running', order: ['a', 'b', 'c', 'd', 'e'], trial: ['a', 'b', 'c'], globalPlanned: true, budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x', autoFixes: { a: 1 } };
  const progress = current => ({ runId: 'r', phase: 'writing', status: 'running', active: true, total: 5, counts: { pending: 2, planned: 0, written: 0, checked: 3, 'needs-review': 0 }, budget: { used: 1, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x', busyCards: [], current });
  const text = current => bundle.bookProgressText(bundle.bookBarState(data, progress(current), () => undefined));
  assert.equal(text([{ nodeId: 'a', step: 'write', startedAt: 1 }]), '正在修正第 1 章・已完成 3／5 章', 'fix only: named fix line with the whole-book done count');
  assert.equal(text([{ nodeId: 'a', step: 'write', startedAt: 1 }, { nodeId: 'c', step: 'write', startedAt: 2 }]), '寫作中 · 已完成 3/5 章，正在寫第 3 章', 'initial write alongside a fix is named');
  assert.equal(text([{ nodeId: 'b', step: 'write', startedAt: 1 }]), '寫作中 · 已完成 3/5 章，正在寫第 2 章', 'a chapter in its first write is named');
});

test('bar (live v6): in the fix round the fix line names the chapter still being fixed as the fixes finish out of order, also for fixes that are not the first chapters', () => {
  setUiLanguage('zh-TW');
  const stages = {};
  const counts = () => {
    const done = Object.values(stages).filter(stage => stage === 'checked' || stage === 'needs-review').length;
    return { pending: 6 - 3, planned: 0, written: 3 - done, checked: done, 'needs-review': 0 };
  };
  const run = (order, trial) => {
    const data = { v: 1, runId: 'r', phase: 'writing', status: 'running', order, globalPlanned: true, budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x', autoFixes: Object.fromEntries(trial.map(id => [id, 1])) };
    const progress = current => ({ runId: 'r', phase: 'writing', status: 'running', active: true, total: order.length, counts: counts(), budget: { used: 1, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x', busyCards: [], current });
    return busy => bundle.bookProgressText(bundle.bookBarState(data, progress(busy.map((nodeId, i) => ({ nodeId, step: 'proof', startedAt: i + 1 }))), id => stages[id]));
  };
  // v6: the three trial fixes run together; chapter 3 finishes first, then chapter 1, then chapter 2.
  for (const key of Object.keys(stages)) delete stages[key];
  let text = run(['a', 'b', 'c', 'd', 'e', 'f'], ['a', 'b', 'c']);
  assert.equal(text(['a', 'b', 'c']), '正在修正第 1 章・已完成 0／6 章');
  stages.c = 'checked';
  assert.equal(text(['a', 'b', 'c']), '正在修正第 1 章・已完成 1／6 章', 'chapter 1 is still being fixed');
  stages.a = 'checked';
  assert.equal(text(['a', 'b']), '正在修正第 2 章・已完成 2／6 章', 'chapter 1 is done: chapter 2 is named');
  assert.equal(text(['b']), '正在修正第 2 章・已完成 2／6 章');
  // A trial picked from the middle of the book (reading order d, b, f): the chapter numbers are the book's.
  for (const key of Object.keys(stages)) delete stages[key];
  text = run(['a', 'b', 'c', 'd', 'e', 'f'], ['d', 'b', 'f']);
  assert.equal(text(['d', 'b', 'f']), '正在修正第 2 章・已完成 0／6 章');
  stages.b = 'needs-review';
  assert.equal(text(['d', 'f']), '正在修正第 4 章・已完成 1／6 章');
  stages.d = 'checked';
  assert.equal(text(['f']), '正在修正第 6 章・已完成 2／6 章');
  assert.equal(text([]), '正在修正第 6 章・已完成 2／6 章', 'between two steps of chapter 6\'s fix');
});

test('bar: the fix line follows the chapter still being fixed and keeps the fix label between its steps', () => {
  setUiLanguage('zh-TW');
  const trial = { v: 1, runId: 'r', phase: 'writing', status: 'running', order: ['a', 'b', 'c', 'd'], globalPlanned: true, budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x', autoFixes: { a: 1, b: 1, c: 1 } };
  const tp = current => ({ runId: 'r', phase: 'writing', status: 'running', active: true, total: 4, counts: { pending: 1, planned: 0, written: 2, checked: 1, 'needs-review': 0 }, budget: { used: 1, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x', busyCards: [], current });
  const done = { a: 'checked' };
  const ttext = current => bundle.bookProgressText(bundle.bookBarState(trial, tp(current), id => done[id]));
  // chapter 1 is proofread (counted done) but its step has not left the runner yet: chapter 2, still in its fix, is named
  assert.equal(ttext([{ nodeId: 'a', step: 'proof', startedAt: 1 }, { nodeId: 'b', step: 'write', startedAt: 2 }, { nodeId: 'c', step: 'write', startedAt: 3 }]), '正在修正第 2 章・已完成 1／4 章');
  const whole = { v: 1, runId: 'r', phase: 'writing', status: 'running', order: ['a', 'b', 'c', 'd', 'e', 'f'], budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x', autoFixes: { f: 1 } };
  const wp = current => ({ runId: 'r', phase: 'writing', status: 'running', active: true, total: 6, counts: { pending: 0, planned: 0, written: 1, checked: 5, 'needs-review': 0 }, budget: { used: 1, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x', busyCards: [], current });
  const stages = { a: 'checked', b: 'checked', c: 'checked', d: 'checked', e: 'checked', f: 'written' };
  const wtext = current => bundle.bookProgressText(bundle.bookBarState(whole, wp(current), id => stages[id]));
  assert.equal(wtext([{ nodeId: 'f', step: 'write', startedAt: 1 }]), '正在修正第 6 章・已完成 5／6 章');
  // between two steps of chapter 6's fix (nothing in work), never "writing chapter 6/6"
  assert.equal(wtext(undefined), '正在修正第 6 章・已完成 5／6 章');
  assert.equal(wtext([]), '正在修正第 6 章・已完成 5／6 章');
  // once chapter 6 is done, no fix line is left
  stages.f = 'needs-review';
  assert.equal(wtext(undefined), '寫作中 · 已完成 5/6 章，正在寫第 6 章');
});

test('bar: a map change shows the changed mode with the counts, three real buttons and no card id', () => {
  setUiLanguage('zh-TW');
  const data = { v: 1, runId: 'r', phase: 'writing', status: 'stopped', pauseReason: 'map', changed: { added: ['node-secret-1'], missing: ['node-secret-2'] }, order: ['node-secret-2', 'b'], budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x' };
  const state = bundle.bookBarState(data, undefined, () => undefined);
  assert.equal(state.mode, 'changed');
  const calls = [];
  const bar = dom.element('div');
  bundle.renderBookBar(bar, state, { stop: () => calls.push('stop'), resume() {}, addBudget() {}, confirmGate1() {}, mapChanged: { replan: () => calls.push('replan'), keep: () => calls.push('keep') } });
  assert.equal(one(bar, 'vam-book-map-changed').text, '心智圖變了：多 1 章、少 1 章');
  const buttons = dom.findAll(bar, i => i.tag === 'button' && !dom.hasCls(i, 'vam-run-toggle'));
  assert.equal(buttons.length, 3);
  assert.ok(one(bar, 'vam-book-map-replan') && one(bar, 'vam-book-map-keep') && one(bar, 'vam-book-stop'));
  assert.equal(JSON.stringify(dom.findAll(bar, () => true).map(i => [i.text, i.attrs ?? {}])).includes('node-secret'), false, 'no id in text or attributes');
  assert.equal(bundle.bookTitleText(state).includes('node-secret'), false);
  assert.equal(bundle.bookProgressText(state).includes('node-secret'), false);
  // The live progress count wins over the saved one.
  const live = bundle.bookBarState(data, { runId: 'r', phase: 'writing', status: 'stopped', active: false, pauseReason: 'map', mapChange: { added: 2, missing: 0 }, total: 2, counts: { pending: 2, planned: 0, written: 0, checked: 0, 'needs-review': 0 }, budget: { used: 1, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x', busyCards: [] }, () => undefined);
  assert.deepEqual(live.mapChange, { added: 2, missing: 0 });
});

test('bar: a run paused for a map change counts the map as it is now (a card removed or added after the pause counts at once)', () => {
  setUiLanguage('zh-TW');
  const data = { v: 1, runId: 'r', phase: 'writing', status: 'stopped', pauseReason: 'map', changed: { added: ['new'], missing: [] }, accepted: ['a', 'b', 'c'], order: ['a', 'b', 'c'], budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x' };
  const progress = { runId: 'r', phase: 'writing', status: 'stopped', active: false, pauseReason: 'map', mapChange: { added: 1, missing: 0 }, total: 3, counts: { pending: 3, planned: 0, written: 0, checked: 0, 'needs-review': 0 }, budget: { used: 1, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x', busyCards: [] };
  const text = mapIds => {
    const bar = dom.element('div');
    bundle.renderBookBar(bar, bundle.bookBarState(data, progress, () => undefined, mapIds), { stop() {}, resume() {}, addBudget() {}, confirmGate1() {}, mapChanged: { replan() {}, keep() {} } });
    return one(bar, 'vam-book-map-changed').text;
  };
  assert.equal(text(['a', 'b', 'c', 'new']), '心智圖變了：多 1 章、少 0 章', 'as it paused');
  assert.equal(text(['a', 'b', 'c']), '心智圖變了：多 0 章、少 0 章', 'the added card removed again: the stale "1 more" is gone');
  assert.equal(text(['a', 'c', 'new']), '心智圖變了：多 1 章、少 1 章', 'a chapter card deleted while paused');
  assert.equal(text(['a', 'c']), '心智圖變了：多 0 章、少 1 章');
  assert.equal(text(undefined), '心智圖變了：多 1 章、少 0 章', 'no map at hand: the runner\'s numbers');
});

test('bar: waiting at gate 1 or gate 2, or a finished book, shows the map-change line with live counts, and nothing when the map matches', () => {
  setUiLanguage('zh-TW');
  for (const phase of ['gate1', 'done']) {
    const data = { v: 1, runId: 'r', phase, status: 'running', order: ['a', 'b', 'c'], accepted: ['a', 'b', 'c'], ...(phase === 'gate1' ? { planReview: true, trial: ['a'] } : {}), budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x' };
    const line = mapIds => {
      const state = bundle.bookBarState(data, undefined, () => undefined, mapIds);
      assert.equal(state.mode, phase);
      const bar = dom.element('div');
      bundle.renderBookBar(bar, state, { stop() {}, resume() {}, addBudget() {}, confirmGate1() {} });
      return one(bar, 'vam-book-map-changed')?.text;
    };
    assert.equal(line(['a', 'b', 'c']), undefined, phase + ': same map, no line');
    assert.equal(line(undefined), undefined, phase + ': no map at hand');
    assert.equal(line(['a', 'b']), '心智圖變了：多 0 章、少 1 章', phase + ': a card removed');
    assert.equal(line(['a', 'b', 'c', 'n']), '心智圖變了：多 1 章、少 0 章', phase + ': a card added');
    assert.equal(line(['a', 'c', 'n', 'm']), '心智圖變了：多 2 章、少 1 章', phase + ': both');
  }
  // A finished book: the line only, never the replan/keep buttons (nothing is planned again on its own).
  const done = bundle.bookBarState({ v: 1, runId: 'r', phase: 'done', status: 'running', order: ['a', 'b'], accepted: ['a', 'b'], budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x' }, undefined, () => undefined, ['a', 'b', 'n']);
  const bar = dom.element('div');
  bundle.renderBookBar(bar, done, { stop() {}, resume() {}, addBudget() {}, confirmGate1() {}, mapChanged: { replan() {}, keep() {} } });
  assert.equal(one(bar, 'vam-book-map-changed')?.text, '心智圖變了：多 1 章、少 0 章');
  assert.equal(one(bar, 'vam-book-map-replan'), undefined, 'done: no replan button');
});

test('bar: a finished book reminds of every map change on one line, also while the runner is busy (a card rerun); a reorder reads without counts', () => {
  setUiLanguage('zh-TW');
  const base = { v: 1, runId: 'r', phase: 'done', order: ['a', 'b', 'c'], accepted: ['a', 'b', 'c'], budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x' };
  const live = { runId: 'r', phase: 'done', status: 'stopped', active: true, total: 3, counts: { pending: 0, planned: 0, written: 0, checked: 3, 'needs-review': 0 }, budget: { used: 1, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x', busyCards: [] };
  for (const [status, progress] of [['running', undefined], ['running', live]]) {
    const line = mapIds => {
      const bar = dom.element('div');
      bundle.renderBookBar(bar, bundle.bookBarState({ ...base, status }, progress, () => undefined, mapIds), { stop() {}, resume() {}, addBudget() {}, confirmGate1() {} });
      return one(bar, 'vam-book-map-changed')?.text;
    };
    const tag = status + (progress ? ' + active runner' : '');
    assert.equal(line(['a', 'b', 'c']), undefined, tag + ': same map, no line');
    assert.equal(line(['a', 'c']), '心智圖變了：多 0 章、少 1 章', tag + ': removed to unassigned');
    assert.equal(line(['a', 'm']), '心智圖變了：多 1 章、少 2 章', tag + ': two cards merged into a new one');
    assert.equal(line(['a', 'c', 'b']), '心智圖變了：章節順序不同', tag + ': a topic moved, nothing added or removed');
    assert.equal(line(['root', 'a', 'b', 'c']), '心智圖變了：多 1 章、少 0 章', tag + ': a card added');
  }
  // Not at a gate: a reorder alone is not reported there (the gates keep their counts line).
  const gate2 = bundle.bookBarState({ ...base, phase: 'gate2', status: 'running' }, undefined, () => undefined, ['a', 'c', 'b']);
  assert.equal(gate2.mapChange, undefined);
  setUiLanguage('en');
  const bar = dom.element('div');
  bundle.renderBookBar(bar, bundle.bookBarState({ ...base, status: 'running' }, undefined, () => undefined, ['c', 'b', 'a']), { stop() {}, resume() {}, addBudget() {}, confirmGate1() {} });
  assert.equal(one(bar, 'vam-book-map-changed').text, 'The map changed: the chapters are in a different order');
  setUiLanguage('zh-TW');
});

// ---- part B: the view ----
const MAP = 'Agent Workspace/Topics/map-bk2/Map.md';
async function viewRig({ book = true, phase = 'gate2' } = {}) {
  setUiLanguage('zh-TW');
  const { repo, app } = S.fixture('zh-TW', { linkIndex: true });
  const settings = { ...S.DEFAULT_SETTINGS, language: 'zh-TW', cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  const mapDoc = { id: 'map-bk2', title: 'BK', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-bk2');
  const ids = [];
  for (const key of ['root', 'a']) {
    const created = await repo.createNote(key, 'gpt-6-luna', mapDoc, MAP, 'workspace', { summary: `summary of ${key}` });
    Object.assign(created, { parentId: ids.length ? ids[0] : null, x: 0, y: mapDoc.nodes.length * 100 });
    mapDoc.nodes.push(created); ids.push(created.id);
  }
  if (book) mapDoc.bookPipeline = { v: 1, runId: 'r1', phase, status: 'running', order: ids, globalPlanned: true, attempts: { global: 1 }, revisions: {}, budget: { used: 1, limit: 300 }, revision: 1, startedAt: '2026-11-17T00:00:00.000Z', phaseStartedAt: '2026-11-17T00:00:00.000Z' };
  await app.vault.create(MAP, S.core.serializeMap(mapDoc));
  await repo.rebuildDerivedData();
  const calls = [];
  const plugin = S.withExpansionCoordinator({ repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false, mutate: work => Promise.resolve().then(work), getBookPipelineProgress: () => undefined, rerunBookCard: async (p, id) => { calls.push(['rerun', p, id]); } });
  S.attachTopicRuns(plugin);
  const view = new bundle.VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.mapCanvas.stageEl = dom.element('div'); view.contentEl = dom.element('div');
  view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)])));
  view.render = () => {};
  const log = [];
  view.chat = { isHero: false, isOpen: true, setOpen: (open, focus) => { log.push(['chat', open, !!focus]); } };
  const progress = over => { plugin.getBookPipelineProgress = () => over; };
  const menu = node => { const items = []; const m = { addItem(build) { const it = {}; const chain = { setTitle(v) { it.title = v; return chain; }, setWarning() { return chain; }, setIcon(v) { it.icon = v; return chain; }, setDisabled(v) { it.disabled = !!v; return chain; }, onClick(fn) { it.click = fn; return chain; } }; build(chain); items.push(it); return m; }, addSeparator() { items.push({ separator: true }); return m; }, hide() {} }; view.cardMenu.addCardMenuActions(m, node); return items; };
  const prog = (phase2, extra = {}) => ({ runId: 'r1', phase: phase2, status: 'running', active: false, total: 2, counts: { pending: 0, planned: 0, written: 0, checked: 2, 'needs-review': 0 }, budget: { used: 1, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x', busyCards: [], ...extra });
  return { view, plugin, log, calls, progress, menu, prog };
}


test('right-click: the rerun item and its disabled sub line show at gate 2 and done (not at gate 1, where a trial retry replaces it); busy or active disables; clicking calls rerunBookCard and rereads the card', async () => {
  const h = await viewRig();
  const node = h.view.map.nodes[1];
  h.progress(h.prog('gate1'));
  assert.ok(h.menu(node).every(i => i.title !== '重寫這一篇'), 'no rerun item at gate 1');
  for (const phase of ['gate2', 'done']) {
    h.progress(h.prog(phase));
    const items = h.menu(node);
    const at = items.findIndex(i => i.title === '重寫這一篇');
    assert.ok(at >= 0, phase);
    assert.equal(items[at].disabled, false);
    // The second line is a note (never the permanent grey "disabled" line it was): it describes the rerun while it can be used.
    assert.equal(items[at + 1].title, '約 2 分鐘，前後章只改銜接句');
    assert.notEqual(items[at + 1].disabled, true);
  }
  // When it cannot be used the second line says why.
  const why = progressOver => { h.progress(h.prog('gate2', progressOver)); const items = h.menu(node); const at = items.findIndex(i => i.title === '重寫這一篇'); return { disabled: items[at].disabled, line: items[at + 1].title }; };
  assert.deepEqual(why({ active: true }), { disabled: true, line: '圖文書正在執行，等它結束後再重跑' });
  assert.deepEqual(why({ busyCards: [node.id] }), { disabled: true, line: '這一張正在重跑' });
  assert.deepEqual(why({ rerun: { nodeId: node.id, startedAt: 1 } }), { disabled: true, line: '這一張正在重跑' });
  assert.deepEqual(why({ rerun: { nodeId: 'other', startedAt: 1 } }), { disabled: true, line: '另一張正在重跑' });
  h.view.chatTurns.chain = { current: {} };
  assert.deepEqual(why({}), { disabled: true, line: '對話進行中，等它結束後再重跑' });
  h.view.chatTurns.chain = { current: null };
  h.progress(h.prog('writing'));
  assert.equal(h.menu(node).some(i => i.title === '重寫這一篇'), false, 'not while planning or writing');
  h.progress(h.prog('gate2'));
  let reread = 0;
  h.view.bookBar.rereadBookCard = async () => { reread++; };
  h.menu(node).find(i => i.title === '重寫這一篇').click();
  for (let i = 0; i < 50 && !reread; i++) await settle();
  assert.deepEqual(h.calls, [['rerun', MAP, node.id]]);
  assert.equal(reread, 1);
});

test('right-click rerun through the view: "same result" lands on the review memory of the view, a changed result clears the old mark', async () => {
  const h = await viewRig();
  const node = h.view.map.nodes[1];
  h.progress(h.prog('gate2'));
  h.view.bookBar.rereadBookCard = async () => {};
    let next = { unchanged: true };
  h.plugin.rerunBookCard = async () => next;
  const click = async () => { h.menu(node).find(i => i.title === '重寫這一篇').click(); await settle(); };
  await click();
  assert.ok(h.view.chapterReview.memory.unchanged.has(node.id), 'the same result is remembered');
  next = { unchanged: false };
  await click();
  assert.ok(!h.view.chapterReview.memory.unchanged.has(node.id), 'a changed result clears it');
  assert.match(fs.readFileSync(path.join(root, 'experiences/visual-map/book-chapter-review.ts'), 'utf8'), /runTrackedRerun\(this\.memory, nodeId,/);
  assert.match(fs.readFileSync(path.join(root, 'experiences/visual-map/book-chapter-rewrite.ts'), 'utf8'), /dom\?\.setAttr\("aria-disabled", "true"\)/);
});

test('right-click: a map without bookPipeline gets the same items as before (no rerun item, no extra separator)', async () => {
  const h = await viewRig({ book: false });
  const node = h.view.map.nodes[1];
  const items = h.menu(node);
  assert.equal(items.some(i => /圖文書/.test(i.title ?? '')), false);
  const rebuilt = h.menu(node).map(i => i.title ?? '|');
  assert.equal(rebuilt.filter(x => x === '|').length, 4, 'the three separators it always had, and the one before Delete notes');
});

test('runTrackedRerun: the same result is remembered, a changed result or a new run clears it, a throw leaves it clear', async () => {
  const memory = new bundle.BookReviewMemory();
  await bundle.runTrackedRerun(memory, 'fail', async () => ({ unchanged: true }));
  assert.ok(memory.unchanged.has('fail'));
  await bundle.runTrackedRerun(memory, 'fail', async () => ({ unchanged: false }));
  assert.ok(!memory.unchanged.has('fail'), 'a changed result clears the old mark');
  await bundle.runTrackedRerun(memory, 'fail', async () => ({ unchanged: true }));
  let seen;
  await bundle.runTrackedRerun(memory, 'fail', async () => { seen = memory.unchanged.has('fail'); return undefined; });
  assert.equal(seen, false, 'cleared before the run starts');
  assert.ok(!memory.unchanged.has('fail'), 'a run with no result leaves it clear');
  await bundle.runTrackedRerun(memory, 'fail', async () => ({ unchanged: true }));
  await assert.rejects(() => bundle.runTrackedRerun(memory, 'fail', async () => { throw new Error('x'); }));
  assert.ok(!memory.unchanged.has('fail'));
});

// ---- T14: the chapter-role item of the card right-click menu ----
const roleMenu = (h, node, mode = 'sub') => {
  // A submenu-capable menu: every item can open a child menu (mode 'sub'); in mode 'flat' no item has setSubmenu, so all items land in one list.
  const make = () => {
    const items = [];
    const m = { items, addItem(build) {
      const it = {};
      const chain = { setTitle(v) { it.title = v; return chain; }, setWarning() { return chain; }, setIcon(v) { it.icon = v; return chain; }, setDisabled(v) { it.disabled = !!v; return chain; }, setChecked(v) { it.checked = v; return chain; }, onClick(fn) { it.click = fn; return chain; } };
      if (mode === 'sub') chain.setSubmenu = () => (it.sub = make());
      build(chain); items.push(it); return m;
    }, addSeparator() { return m; } };
    return m;
  };
  const m = make();
  h.view.cardMenu.addCardMenuActions(m, node);
  if (mode === 'flat') {
    const at = m.items.findIndex(i => i.title === '章節角色');
    return { items: m.items, at, choices: m.items.slice(at + 1, at + 6) };
  }
  // Under 更多, the role item lives in the "Picture book" submenu, with its own submenu of choices.
  const more = m.items.find(i => i.title === '更多')?.sub?.items ?? [];
  const book = more.find(i => i.title === '圖文書');
  const role = book?.sub?.items.find(i => i.title === '章節角色');
  return { items: more, at: role ? more.indexOf(book) : -1, choices: role?.sub?.items ?? [] };
};
const noteOf = (h, node) => h.view.plugin.repo.readNote(node.path);

test('T14 menu: a chapter card of a usable book has the role item with five choices, a submenu where there is one and flat items otherwise (keyboard reachable through the same menu); the current value is marked; i18n in three languages', async () => {
  const h = await viewRig();
  const node = h.view.map.nodes[1];
  await h.view.plugin.repo.writePipelineFields(node.path, { bookRole: 'body', pipelineRole: 'body' });
  await h.view.bookBar.rereadBookCard(node.id);
  for (const mode of ['sub', 'flat']) {
    const m = roleMenu(h, node, mode);
    assert.ok(m.at >= 0, mode);
    assert.deepEqual(m.choices.map(c => c.title), ['本文', '導讀', '素材導覽', '收尾', '交給 AI 決定'], mode);
    assert.deepEqual(m.choices.map(c => !!c.checked), [false, false, false, false, true], 'a pipeline role: the AI option is marked');
  }
  for (const [lang, expect] of [['en', ['Chapter role', 'Let AI decide']], ['zh-CN', ['章节角色', '交给 AI 决定']], ['zh-TW', ['章節角色', '交給 AI 決定']]]) {
    setUiLanguage(lang);
    const items = []; h.view.cardMenu.addCardMenuActions({ addItem(b) { const it = {}; const c = { setTitle(v) { it.title = v; return c; }, setWarning() { return c; }, setIcon() { return c; }, setDisabled() { return c; }, onClick() { return c; } }; b(c); items.push(it); return this; }, addSeparator() { return this; } }, node);
    assert.ok(items.some(i => i.title === expect[0]), lang);
    assert.ok(items.some(i => i.title === expect[1]), lang);
  }
  setUiLanguage('zh-TW');
});

test('T14 menu: absent on a non-chapter card (not in the book order) and on a map without a usable book', async () => {
  const h = await viewRig();
  const node = h.view.map.nodes[1];
  h.view.map.bookPipeline.order = [h.view.map.nodes[0].id];
  h.view.runAvailability.bookPipelineSeen = null;
  assert.equal(roleMenu(h, node).at, -1);
  const plain = await viewRig({ book: false });
  assert.equal(roleMenu(plain, plain.view.map.nodes[1]).at, -1);
});

test('T14 menu: a choice with no run writes book-role and book-role-by owner at once, the mark follows, and it survives a reopen; the same value is written too', async () => {
  const h = await viewRig();
  const node = h.view.map.nodes[1];
  h.progress(undefined);
  notices.length = 0;
  let m = roleMenu(h, node);
  m.choices[1].click();
  await settle();
  let note = await noteOf(h, node);
  assert.equal(note.bookRole, 'intro');
  assert.equal(note.bookRoleBy, 'owner');
  assert.ok(notices.some(n => n.includes('導讀') && !n.includes('正在執行')), 'no run: no deferral sentence');
  assert.deepEqual(roleMenu(h, node).choices.map(c => !!c.checked), [false, true, false, false, false]);
  // a reopen: a fresh view reads the same file
  h.view.notes.delete(node.id); await h.view.bookBar.rereadBookCard(node.id);
  assert.deepEqual(roleMenu(h, node).choices.map(c => !!c.checked), [false, true, false, false, false]);
  // the same value again still records the owner (a pipeline-written role chosen as is)
  await h.view.plugin.repo.writePipelineFields(node.path, { bookRole: 'body', pipelineRole: 'body', bookRoleBy: null });
  await h.view.bookBar.rereadBookCard(node.id);
  roleMenu(h, node).choices[0].click();
  await settle();
  note = await noteOf(h, node);
  assert.equal(note.bookRole, 'body');
  assert.equal(note.bookRoleBy, 'owner', 'same value is still the owner\'s');
});

test('T14 menu: handing the card to AI writes book-role-by ai and pipeline-role = book-role; a running book is told the change waits for the next load', async () => {
  const h = await viewRig({ phase: 'writing' });
  const node = h.view.map.nodes[1];
  await h.view.plugin.repo.writeBookRoleChoice(node.path, 'gallery');
  await h.view.bookBar.rereadBookCard(node.id);
  h.progress({ runId: 'r1', phase: 'writing', status: 'running', active: true, total: 2, counts: { pending: 0, planned: 0, written: 0, checked: 2, 'needs-review': 0 }, budget: { used: 1, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x' });
  h.view.runAvailability.bookPipelineSeen = null;
  notices.length = 0;
  roleMenu(h, node).choices[4].click();
  await settle();
  const note = await noteOf(h, node);
  assert.equal(note.bookRoleBy, 'ai');
  assert.equal(note.bookRole, 'gallery');
  assert.equal(note.pipelineRole, 'gallery');
  assert.ok(notices.some(n => n.includes('交給 AI') && n.includes('下次載入才生效')), 'says it takes effect from the next load');
});

// P8c: the AI proofread numbers on the bar, the plan review and the finished state.
const aiData = over => ({ v: 1, runId: 'r', revisions: {}, phase: 'writing', status: 'running', order: ['a', 'b', 'c', 'd'], accepted: ['a', 'b', 'c', 'd'], budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x', ...over });
const slot = over => ({ key: 'k', attempts: 0, round: 0, step: 'proof', checked: 0, fixed: 0, open: [], ...over });
const writingProgress = { runId: 'r', phase: 'writing', status: 'running', active: true, total: 4, counts: { pending: 0, planned: 0, written: 1, checked: 2, 'needs-review': 1 }, budget: { used: 1, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x', busyCards: [], current: [{ nodeId: 'c', step: 'proof', startedAt: 1 }] };

test('P8c bar: the AI numbers count chapters in a fix round and the same open items as the closing page; a done slot is not fixing', () => {
  const data = aiData({
    aiProof: {
      a: slot({ step: 'fix', round: 1, fixed: 1, checked: 5 }),
      b: slot({ step: 'fix', done: true, fixed: 2, open: [{ problem: 'p', reason: 'r' }, { problem: 'q', reason: 'r' }] }),
      c: slot({ done: true, incomplete: true, open: [] })
    },
    bookProof: slot({ done: true, fixed: 4, open: [{ problem: 'z', reason: 'r' }] })
  });
  const state = bundle.bookBarState(data, writingProgress, () => undefined);
  // fixing: only a; open: 2 (b) + 1 (c incomplete) + 1 (book) + 1 (needs-review chapter); fixed: 1 + 2 + 4
  assert.equal(JSON.stringify(state.ai), JSON.stringify({ fixing: 1, open: 5, advisory: 0, fixed: 7 }));
  assert.equal(JSON.stringify(bundle.bookBarState(aiData({}), writingProgress, () => undefined).ai), JSON.stringify({ fixing: 0, open: 1, advisory: 0, fixed: 0 }), 'no slots: only the chapter needing a look');
});

test('P8c bar: while running the bar says how many chapters the AI is fixing and how many issues are open; nothing asks the owner to review', () => {
  setUiLanguage('zh-TW');
  const data = aiData({ aiProof: { a: slot({ step: 'fix', round: 1 }), b: slot({ done: true, open: [{ problem: 'p', reason: 'r' }] }) } });
  const bar = dom.element('div');
  bundle.renderBookBar(bar, bundle.bookBarState(data, writingProgress, () => undefined), { stop() {}, resume() {}, addBudget() {}, confirmGate1() {} });
  assert.equal(one(bar, 'vam-book-ai-counts').text, 'AI 修正中 1・仍有問題 2');
  assert.equal(one(bar, 'vam-book-say').children.some(child => child.cls?.includes('vam-book-ai-counts')), true, 'the AI numbers sit on the explanation line');
  const words = texts(bar).join('|');
  assert.ok(!/要你看|需人看|驗收|仍要完成/.test(words), words);
  // gate 2 is the writing state; nothing drives it after a reload, so it reads as stopped
  const gate2 = bundle.bookBarState(aiData({ phase: 'gate2' }), { ...writingProgress, phase: 'gate2' }, () => undefined);
  assert.equal(gate2.mode, 'writing');
  assert.equal(bundle.bookBarState(aiData({ phase: 'gate2' }), undefined, () => undefined).mode, 'stopped');
});

test('decision 6: a reload at either gate 1 stop (plan review or trial review) returns to the same gate, never "stopped"', () => {
  for (const planReview of [true, false]) {
    const data = aiData({ phase: 'gate1', trial: ['a'], ...(planReview ? { planReview: true } : {}) });
    const state = bundle.bookBarState(data, undefined, () => undefined);
    assert.equal(state.mode, 'gate1', `planReview ${planReview}`);
    assert.equal(state.planReview === true, planReview);
    assert.equal(bundle.bookBarState(data, { ...writingProgress, phase: 'gate1', active: false }, () => undefined).mode, 'gate1');
  }
});

test('P8c bar: the plan review has two buttons (go and stop) and one hint line; no summary or back-to-plan button, no counts sentence, no progress track', () => {
  setUiLanguage('zh-TW');
  const state = bundle.bookBarState(aiData({ phase: 'gate1', planReview: true, trial: ['a', 'b'] }), undefined, () => undefined);
  assert.equal(state.mode, 'gate1');
  assert.equal(state.planReview, true);
  const calls = [];
  const bar = dom.element('div');
  bundle.renderBookBar(bar, state, { stop() {}, resume() {}, addBudget() {}, confirmGate1: () => calls.push('go') });
  assert.equal(bundle.bookTitleText(state), '圖文書：全書企劃好了，看方向對不對');
  const buttons = dom.findAll(bar, i => i.tag === 'button').map(i => i.text);
  assert.deepEqual(buttons, ['方向對，開始寫', '停止', '細節']);
  one(bar, 'vam-book-confirm').click();
  assert.deepEqual(calls, ['go']);
  for (const cls of ['vam-book-open-plan', 'vam-book-back-to-plan']) assert.equal(one(bar, cls), undefined, cls + ' is gone');
  assert.equal(all(bar, 'mod-warning').length, 0, 'stop is no longer a warning button');
  const hint = one(bar, 'vam-book-plan-hint');
  assert.equal(hint.children.length, 1);
  assert.equal(hint.children[0].tag, 'b');
  assert.equal(hint.children[0].text, '想改就直接在 AI 對話裡跟總編輯說。');
  assert.equal(texts(bar).filter(x => x.includes('都企劃好了')).length, 0, 'no counts sentence');
  // The approved mockup keeps the track at the plan review: only plan lights are lit, so it has the plan colour only.
  const planTrack = one(bar, 'vam-book-track');
  assert.equal(planTrack.attrs['aria-valuenow'], String(state.model.lit));
  assert.equal(planTrack.attrs['aria-valuemax'], String(state.model.denominator));
  assert.deepEqual(all(planTrack, 'vam-book-seg').map(seg => seg.cls), state.model.segments.plan ? ['vam-book-seg is-plan'] : [], 'nothing written or proofread yet');
  assert.ok(!/試跑|跳過/.test(texts(bar).join('|')), 'no trial buttons');
});

test('a book that waits for the user leaves the map in view: the way on stays on its line, the rest stands in the details, and the map keeps half of the pane', () => {
  setUiLanguage('zh-TW');
  const state = bundle.bookBarState(aiData({ phase: 'gate1', planReview: true, trial: ['a', 'b'] }), undefined, () => undefined);
  const bar = dom.element('div');
  bundle.renderBookBar(bar, state, { stop() {}, resume() {}, addBudget() {}, confirmGate1() {} });
  const details = all(bar, 'vam-run-details');
  assert.equal(details.length, 1, 'what is more than the line has one place of its own');
  assert.ok(one(details[0], 'vam-book-plan-hint'), 'the sentence stands there');
  assert.equal(one(details[0], 'vam-book-confirm'), undefined, 'the way on does not');
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../styles.css'), 'utf8');
  assert.match(css, /^\.vam-workspace \{[^}]*min-height: 50%/m, 'whatever stands under the header, the map keeps half');
});

test('a long chapter title on the line can be cut by itself, the state around it stands apart, and the details have all of it', () => {
  setUiLanguage('zh-TW');
  const chapter = '種菜第一年要知道的每一件事'.repeat(6);
  const state = { ...bundle.bookBarState(aiData({ phase: 'done' }), undefined, () => undefined), updating: chapter, book: '陽台種菜' };
  const bar = dom.element('div');
  bundle.renderBookBar(bar, state, { stop() {}, resume() {}, addBudget() {}, confirmGate1() {} });
  const title = one(bar, 'vam-book-bar-title');
  assert.equal(texts(title).join(''), bundle.bookTitleText(state), 'nothing of the title is lost');
  assert.equal(one(title, 'vam-book-bar-chapter').text, chapter);
  assert.equal(one(title, 'vam-book-bar-name').text, '陽台種菜');
  assert.deepEqual(all(one(bar, 'vam-run-details'), 'vam-book-bar-full-name').map(item => item.text), ['陽台種菜', chapter]);
});

test('P8c bar: a finished book shows the chapters, what the AI fixed and the open issues, with a button to the closing page', () => {
  setUiLanguage('zh-TW');
  const data = aiData({ phase: 'done', aiProof: { a: slot({ done: true, fixed: 3, open: [{ problem: 'p', reason: 'r' }] }), b: slot({ done: true, fixed: 2 }) }, bookProof: slot({ done: true, fixed: 1, open: [{ problem: 'q', reason: 'r' }] }) });
  const state = bundle.bookBarState(data, undefined, () => undefined);
  assert.equal(state.mode, 'done');
  const calls = [];
  const bar = dom.element('div');
  bundle.renderBookBar(bar, state, { stop() {}, resume() {}, addBudget() {}, confirmGate1() {}, openIssues: () => calls.push('issues') });
  assert.equal(bundle.bookTitleText(state), '圖文書：還有 2 項要你看', 'a must-fix problem left: never "finished"');
  assert.equal(one(bar, 'vam-book-done-counts'), undefined, 'the title says it once');
  assert.equal(state.mustItems.length, state.ai.open, 'the list has as many items as the closing page\'s "to fix"');
  assert.ok(!/已完成/.test(texts(bar).join('|')), 'no finished wording anywhere on the bar');
  const button = one(bar, 'vam-book-open-issues');
  assert.equal(button.text, '看仍有問題');
  button.click();
  assert.deepEqual(calls, ['issues']);
  assert.ok(!/驗收|仍要完成|下一章要看/.test(texts(bar).join('|')));
  // nothing open still says so in numbers, never an empty line
  const clean = dom.element('div');
  bundle.renderBookBar(clean, bundle.bookBarState(aiData({ phase: 'done' }), undefined, () => undefined), { stop() {}, resume() {}, addBudget() {}, confirmGate1() {}, openIssues() {} });
  assert.equal(one(clean, 'vam-book-done-counts').text, '4 章・AI 修了 0 處・仍有問題 0 項');
  assert.equal(one(clean, 'vam-book-open-issues'), undefined, 'and no button to a page with nothing on it');
});

test('severity: the done line counts only must-fix items; advisory-only reads "N 章完成・分享前可看 M 項提示", links to 看提示 and offers no 再修一輪', () => {
  setUiLanguage('zh-TW');
  const draw = (data, issueOf = () => undefined) => {
    const state = bundle.bookBarState(data, undefined, () => 'checked', undefined, undefined, undefined, issueOf, undefined, undefined, () => ({ body: 'now', locked: false, own: false, held: false }));
    const bar = dom.element('div');
    bundle.renderBookBar(bar, state, { stop() {}, resume() {}, addBudget() {}, confirmGate1() {}, openIssues() {}, fixAgain: { asking: false, ask() {}, cancel() {}, confirm() {} } });
    return { state, bar };
  };
  const issues = { a: 'images unmet: images:under:1:3 images:off:2 cover:off', b: 'source notice: facts_unverified', c: 'image notice: image_1' };
  // advisory only: 2 picture causes + cover (chapter a), the unverified source (b) and an AI source_unreachable item = 5 notices
  const data = aiData({ phase: 'done', aiProof: { a: slot({ done: true, fixed: 3, open: [{ problem: 'p', reason: 'source_unreachable' }] }) } });
  const soft = draw(data, id => issues[id]);
  assert.equal(soft.state.ai.open, 0); assert.equal(soft.state.ai.advisory, 5);
  assert.equal(one(soft.bar, 'vam-book-done-counts').text, '4 章完成・分享前可看 5 項提示');
  assert.equal(one(soft.bar, 'vam-book-open-issues').text, '看提示');
  assert.equal(dom.findAll(soft.bar, i => i.cls?.includes('vam-book-fix-again')).length, 0, 'no fix-again without a must-fix item');
  // a must-fix item (a needs-review chapter, an AI item still present) brings the old line, the old link and 再修一輪 back
  const hard = draw(aiData({ phase: 'done', aiProof: { a: slot({ done: true, open: [{ problem: 'p', reason: 'still_present' }, { problem: 'q', reason: 'source_unreachable' }] }) } }));
  assert.equal(hard.state.ai.open, 1); assert.equal(hard.state.ai.advisory, 1);
  assert.equal(bundle.bookTitleText(hard.state), '圖文書：還有 1 項要你看', 'a must-fix item: not finished');
  assert.equal(one(hard.bar, 'vam-book-open-issues').text, '看仍有問題');
  assert.equal(dom.findAll(hard.bar, i => i.cls?.includes('vam-book-fix-again')).length, 1);
  // a needs-review chapter stored by an older run with only picture tokens has no must cause: no open item, its pictures are the hint (as on the page)
  const old = bundle.bookBarState(aiData({ phase: 'done' }), undefined, id => (id === 'a' ? 'needs-review' : 'checked'), undefined, undefined, undefined, id => (id === 'a' ? 'images unmet: images:off:2' : undefined));
  assert.equal(old.ai.open, 0); assert.equal(old.ai.advisory, 1);
  // "proof unmet" + a picture token: one must-fix item (the proof) and one hint (the pictures), as on the page
  const unmet = bundle.bookBarState(aiData({ phase: 'done' }), undefined, id => (id === 'a' ? 'needs-review' : 'checked'), undefined, undefined, undefined, id => (id === 'a' ? 'proof unmet: V1 images:off:2' : undefined));
  assert.equal(unmet.ai.open, 1); assert.equal(unmet.ai.advisory, 1);
  // over-length only (an older run): no must item either
  const over = bundle.bookBarState(aiData({ phase: 'done' }), undefined, id => (id === 'a' ? 'needs-review' : 'checked'), undefined, undefined, undefined, id => (id === 'a' ? 'length unmet: length:over:400:200-300:字:v2' : undefined));
  assert.equal(over.ai.open, 0); assert.equal(over.ai.advisory, 1);
});

test('the count of hints: × closes it; closed, the book does not claim to have no problems (a skipped one is among the hints) and 看提示 stays', () => {
  setUiLanguage('zh-TW');
  const data = aiData({ phase: 'done', aiProof: { a: slot({ done: true, open: [{ id: '1', quote: 'q', problem: 'p', reason: 'still_present', skipped: true }, { id: '2', quote: 'q', problem: 'p', reason: 'citation' }] }) } });
  const state = bundle.bookBarState(data, undefined, () => 'checked');
  assert.equal(state.ai.advisory, 2);
  let closed = 0;
  const draw = hints => {
    const bar = dom.element('div');
    bundle.renderBookBar(bar, state, { stop() {}, resume() {}, addBudget() {}, confirmGate1() {}, openIssues() {}, hints });
    return bar;
  };
  const shown = draw({ closed: false, close: () => closed++ });
  assert.equal(one(shown, 'vam-book-done-counts').text, '4 章完成・分享前可看 2 項提示');
  one(shown, 'vam-book-hints-close').click();
  assert.equal(closed, 1);
  const away = draw({ closed: true, close() {} });
  assert.equal(one(away, 'vam-book-done-counts').text, '4 章');
  assert.equal(dom.findAll(away, i => i.cls?.includes('vam-book-hints-close')).length, 0);
  assert.equal(one(away, 'vam-book-open-issues').text, '看提示');
});

test('T4 done bar: 讀這本書 (mod-cta) and 分享 show only in the done state; read opens the root, share calls the callback; three languages', () => {
  const draw = (data, actions) => {
    const bar = dom.element('div');
    bundle.renderBookBar(bar, bundle.bookBarState(data, undefined, () => 'checked'), { stop() {}, resume() {}, addBudget() {}, confirmGate1() {}, openIssues() {}, ...actions });
    return bar;
  };
  const calls = [];
  setUiLanguage('zh-TW');
  const zh = draw(aiData({ phase: 'done' }), { read: () => calls.push('read'), share: () => calls.push('share') });
  assert.equal(one(zh, 'vam-book-read').text, '讀這本書');
  assert.ok(one(zh, 'vam-book-read').cls.includes('mod-cta'));
  assert.equal(one(zh, 'vam-book-share').text, '分享');
  assert.ok(!one(zh, 'vam-book-share').cls.includes('mod-cta'));
  one(zh, 'vam-book-read').click(); one(zh, 'vam-book-share').click();
  assert.deepEqual(calls, ['read', 'share']);
  for (const lang of ['en', 'zh-CN']) { setUiLanguage(lang); const b = draw(aiData({ phase: 'done' }), { read() {}, share() {} }); assert.ok(one(b, 'vam-book-read').text && !/^ui\./.test(one(b, 'vam-book-read').text)); assert.ok(one(b, 'vam-book-share').text && !/^ui\./.test(one(b, 'vam-book-share').text)); }
  setUiLanguage('zh-TW');
  for (const phase of ['writing', 'gate2']) assert.equal(all(draw(aiData({ phase }), { read() {}, share() {} }), 'vam-book-read').length, 0, phase);
  assert.equal(all(draw(aiData({ phase: 'done' }), {}), 'vam-book-read').length, 0, 'no callback, no button');
});

test('P8c bar: a finished book whose every chapter was locked and nothing checked has no closing page, so no button to it; one chapter open keeps it', () => {
  setUiLanguage('zh-TW');
  const done = { done: true };
  const proof = { a: slot(done), b: slot(done), c: slot(done), d: slot(done) };
  const draw = data => { const bar = dom.element('div'); bundle.renderBookBar(bar, bundle.bookBarState(data, undefined, () => undefined), { stop() {}, resume() {}, addBudget() {}, confirmGate1() {}, openIssues() {} }); return bar; };
  const allLocked = draw(aiData({ phase: 'done', aiProof: proof, bookProof: slot({ done: true, incomplete: true, locked: ['a', 'b', 'c', 'd'] }) }));
  assert.equal(one(allLocked, 'vam-book-open-issues'), undefined, 'no button to a page that was not written');
  assert.ok(one(allLocked, 'vam-book-done-counts'), 'the counts line stays');
  const someOpen = draw(aiData({ phase: 'done', aiProof: proof, bookProof: slot({ done: true, incomplete: true, locked: ['a', 'b', 'c'] }) }));
  assert.ok(one(someOpen, 'vam-book-open-issues'), 'one chapter not locked: the page is written, the button stays');
});

test('B33-z bar: the button follows the runner\'s saved decision (closingSkipped), whatever the bar could count itself; older saves keep the B33-x rule', () => {
  setUiLanguage('zh-TW');
  const done = { done: true, checked: 2 };
  const proof = { a: slot(done), b: slot(done), c: slot(done), d: slot(done) };
  const book = slot({ done: true, checked: 3, incomplete: true, locked: ['b'] });
  const draw = data => { const bar = dom.element('div'); bundle.renderBookBar(bar, bundle.bookBarState(data, undefined, () => 'checked'), { stop() {}, resume() {}, addBudget() {}, confirmGate1() {}, openIssues() {} }); return bar; };
  assert.equal(one(draw(aiData({ phase: 'done', aiProof: proof, bookProof: book, closingSkipped: true })), 'vam-book-open-issues'), undefined, 'saved as skipped: no button');
  assert.ok(one(draw(aiData({ phase: 'done', aiProof: proof, bookProof: book, closingSkipped: false })), 'vam-book-open-issues'), 'saved as written (say, a cover item): the button');
  const allLocked = slot({ done: true, incomplete: true, locked: ['a', 'b', 'c', 'd'] });
  assert.ok(one(draw(aiData({ phase: 'done', aiProof: { a: slot({ done: true }), b: slot({ done: true }), c: slot({ done: true }), d: slot({ done: true }) }, bookProof: allLocked, closingSkipped: false })), 'vam-book-open-issues'), 'the saved decision wins over the older rule');
  assert.ok(one(draw(aiData({ phase: 'done', aiProof: proof, bookProof: book })), 'vam-book-open-issues'), 'an older save, partly locked: the button as before');
});
test('B33-v bar: a chapter skipped as locked is not counted as still open; only a real failure next to it is', () => {
  setUiLanguage('en');
  const done = { done: true, checked: 2 };
  const proof = { a: slot(done), b: slot(done), c: slot(done), d: slot(done) };
  const counts = data => { const bar = dom.element('div'); bundle.renderBookBar(bar, bundle.bookBarState(data, undefined, () => 'checked'), { stop() {}, resume() {}, addBudget() {}, confirmGate1() {}, openIssues() {} }); return (one(bar, 'vam-book-done-counts') ?? one(bar, 'vam-book-bar-title')).text; };
  const partLocked = slot({ done: true, checked: 3, incomplete: true, locked: ['b'] });
  assert.match(counts(aiData({ phase: 'done', aiProof: proof, bookProof: partLocked, closingSkipped: true })), /· 0 still open$/, 'locked b, the rest solved: nothing open');
  const oneFailed = { ...proof, c: slot({ done: true, incomplete: true }) };
  assert.match(counts(aiData({ phase: 'done', aiProof: oneFailed, bookProof: partLocked })), /1 left for you to look at$/, 'locked b and a failed c: only c, and a book with a must-fix problem is not "finished"');
  const notLocked = slot({ done: true, checked: 3, incomplete: true });
  assert.match(counts(aiData({ phase: 'done', aiProof: proof, bookProof: notLocked })), /1 left for you to look at$/, 'an unfinished whole-book check with nothing locked is still open');
  setUiLanguage('zh-TW');
});
test('B33-v bar: the en done counts are singular for 1 and plural for 2 (chapters, places); zh keeps its sentence', () => {
  const counts = data => { const bar = dom.element('div'); bundle.renderBookBar(bar, bundle.bookBarState(data, undefined, () => undefined), { stop() {}, resume() {}, addBudget() {}, confirmGate1() {}, openIssues() {} }); return one(bar, 'vam-book-done-counts').text; };
  setUiLanguage('en');
  assert.equal(counts(aiData({ phase: 'done', order: ['a'], accepted: ['a'], aiProof: { a: slot({ done: true, fixed: 1 }) } })), '1 chapter · AI fixed 1 place · 0 still open');
  assert.equal(counts(aiData({ phase: 'done', order: ['a', 'b'], accepted: ['a', 'b'], aiProof: { a: slot({ done: true, fixed: 2 }) } })), '2 chapters · AI fixed 2 places · 0 still open');
  setUiLanguage('zh-CN');
  assert.equal(counts(aiData({ phase: 'done', order: ['a'], accepted: ['a'], aiProof: { a: slot({ done: true, fixed: 1 }) } })), '1 章・AI 修了 1 处・仍有问题 0 项');
  setUiLanguage('zh-TW');
  assert.equal(counts(aiData({ phase: 'done', order: ['a', 'b'], accepted: ['a', 'b'], aiProof: { a: slot({ done: true, fixed: 2 }) } })), '2 章・AI 修了 2 處・仍有問題 0 項');
});
test('B33-z: the notice for chapters skipped as locked names them, in each UI language', () => {
  setUiLanguage('zh-TW');
  assert.equal(bundle.lockedSkippedNotice(['甲', '乙']), 'AI 校對略過了已鎖定的章：甲、乙。其他章都沒有問題。');
  setUiLanguage('zh-CN');
  assert.equal(bundle.lockedSkippedNotice(['甲']), 'AI 校对略过了已锁定的章：甲。其他章都没有问题。');
  setUiLanguage('en');
  assert.equal(bundle.lockedSkippedNotice(['A', 'B']), 'The AI proofread skipped these locked chapters: A, B. Nothing else is open.');
  setUiLanguage('zh-TW');
});
test('bar: with a book structure the fix line names the card by its place (preface / chapter / section) and counts cards', () => {
  const order = ['p', 'c1', 's1', 'c2'];
  const places = { p: { kind: 'preface' }, c1: { kind: 'chapter', chapter: 1 }, s1: { kind: 'section', chapterId: 'c1', sectionIndex: 1, sectionCount: 1 }, c2: { kind: 'chapter', chapter: 2 } };
  const structure = { placeOf: id => places[id], chapters: ['c1', 'c2'], sectionsOf: id => (id === 'c1' ? ['s1'] : []), trialOf: () => ['p', 'c1', 's1'], neighboursOf: () => ({}) };
  const titles = { p: '前言', c1: '沒有錢的世界', s1: '以物易物', c2: 'x' };
  const data = { v: 1, runId: 'r', phase: 'writing', status: 'running', order, trial: ['p', 'c1', 's1'], globalPlanned: true, budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x', autoFixes: { p: 1, c1: 1, s1: 1 } };
  const progress = { runId: 'r', phase: 'writing', status: 'running', active: true, total: 4, counts: { pending: 1, planned: 0, written: 0, checked: 3, 'needs-review': 0 }, budget: { used: 1, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x', busyCards: [] };
  const text = (language, nodeId) => { setUiLanguage(language); return bundle.bookProgressText(bundle.bookBarState(data, { ...progress, current: [{ nodeId, step: 'write', startedAt: 1 }] }, () => undefined, undefined, structure, id => titles[id])); };
  assert.equal(text('zh-TW', 'p'), '正在修正前言・已完成 3／4 張卡');
  assert.equal(text('zh-TW', 'c1'), '正在修正第 1 章・已完成 3／4 張卡', 'the first chapter is chapter 1, not 2');
  assert.equal(text('zh-TW', 's1'), '正在修正「以物易物」・已完成 3／4 張卡');
  assert.equal(text('zh-CN', 'c1'), '正在修正第 1 章・已完成 3／4 张卡');
  assert.equal(text('en', 'c1'), 'Fixing chapter 1 · 3/4 cards done');
  // A run whose trial is not the structure's keeps the old wording.
  setUiLanguage('zh-TW');
  const old = bundle.bookProgressText(bundle.bookBarState({ ...data, trial: ['c1', 's1'] }, { ...progress, current: [{ nodeId: 'c1', step: 'write', startedAt: 1 }] }, () => undefined, undefined, structure, id => titles[id]));
  assert.equal(old, '正在修正第 2 章・已完成 3／4 章', 'old wording kept');
  assert.ok(!old.includes('張卡'));
});

test('bar: a finished book with a preface, 8 chapters and 14 sections says 8 chapters, not the card count; an old state without structure falls back to cards', () => {
  setUiLanguage('zh-TW');
  const order = ['p'];
  const places = { p: { kind: 'preface' } };
  const chapters = [];
  const sectionsOf = {};
  for (let c = 1; c <= 8; c++) {
    const id = `c${c}`;
    order.push(id); chapters.push(id); places[id] = { kind: 'chapter', chapter: c }; sectionsOf[id] = [];
    const n = c <= 6 ? 2 : 1;
    for (let k = 1; k <= n; k++) { const sid = `${id}s${k}`; order.push(sid); sectionsOf[id].push(sid); places[sid] = { kind: 'section', chapterId: id, sectionIndex: k, sectionCount: n }; }
  }
  assert.equal(order.length, 23);
  const structure = { placeOf: id => places[id], chapters, sectionsOf: id => sectionsOf[id] ?? [], trialOf: () => [], neighboursOf: () => ({}) };
  const data = aiData({ phase: 'done', order, accepted: order, aiProof: {} });
  const draw = st => { const bar = dom.element('div'); bundle.renderBookBar(bar, st, { stop() {}, resume() {}, addBudget() {}, confirmGate1() {}, openIssues() {} }); return one(bar, 'vam-book-done-counts').text; };
  assert.equal(draw(bundle.bookBarState(data, undefined, () => undefined, undefined, structure)), '8 章・AI 修了 0 處・仍有問題 0 項');
  assert.equal(draw(bundle.bookBarState(data, undefined, () => undefined)), '23 章・AI 修了 0 處・仍有問題 0 項', 'no structure: the card count, no throw');
});

test('bar: with a book structure the writing and done counts say cards, not chapters; without one the old chapter wording stays', () => {
  const places = { p: { kind: 'preface' }, c1: { kind: 'chapter', chapter: 1 }, s1: { kind: 'section', chapterId: 'c1', sectionIndex: 1, sectionCount: 1 }, c2: { kind: 'chapter', chapter: 2 } };
  const structure = { placeOf: id => places[id], chapters: ['c1', 'c2'], sectionsOf: id => (id === 'c1' ? ['s1'] : []), trialOf: () => ['p', 'c1', 's1'], neighboursOf: () => ({}) };
  const order = ['p', 'c1', 's1', 'c2'];
  const base = { v: 1, runId: 'r', status: 'running', order, trial: ['p', 'c1', 's1'], globalPlanned: true, budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x' };
  const progress = phase => ({ runId: 'r', phase, status: 'running', active: true, total: 4, counts: { pending: 1, planned: 0, written: 0, checked: 3, 'needs-review': 0 }, budget: { used: 1, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x', busyCards: [], current: [{ nodeId: 'c2', step: 'write', startedAt: 1 }] });
  const text = (language, phase, struct) => { setUiLanguage(language); return bundle.bookProgressText(bundle.bookBarState({ ...base, phase }, progress(phase), () => undefined, undefined, struct, id => id)); };
  assert.equal(text('zh-TW', 'writing', structure), '寫作中 · 已完成 3/4 張卡，正在寫第 4 張卡');
  assert.equal(text('en', 'writing', structure), 'Writing · 3/4 cards done, Now writing card 4');
  assert.equal(text('zh-TW', 'planning', structure), '正在企劃第 4／4 張卡，已完成 3／4 張卡');
  assert.equal(text('zh-CN', 'planning', structure), '正在企划第 4／4 张卡，已完成 3／4 张卡');
  assert.equal(text('zh-TW', 'writing', undefined), '寫作中 · 已完成 3/4 章，正在寫第 4 章', 'no structure: unchanged');
  assert.equal(text('zh-TW', 'planning', undefined), '正在企劃第 4／4 章，已完成 3／4 章', 'no structure: unchanged');
});

// ---- structure edit list (gate 1) ----
const structureCase = () => {
  const node = (id, parentId, title) => ({ id, parentId, title });
  const before = { rootId: 'r', nodes: [node('r', null, 'Book'), node('a', 'r', 'Alpha'), node('b', 'r', 'Beta'), node('d', 'b', 'Digital'), node('t', 'r', 'Trust'), node('f', 'r', 'Future')] };
  const evil = 'fine <img src=x onerror=alert(1)> ![pic](http://example.test/a.png)';
  const applied = [
    { id: 'o1', op: { id: 'o1', kind: 'move', card: 't', parent: 'r', after: 'a', reason: 'trust first' }, before: { parent: 'r', after: 'b', title: 'Trust' } },
    { id: 'o2', op: { id: 'o2', kind: 'merge', card: 'd', into: 'f', reason: evil }, before: { parent: 'b', title: 'Digital' } },
    { id: 'o3', op: { id: 'o3', kind: 'add', title: 'Bitcoin', summary: 's', parent: 'f', ref: 'n', reason: 'an example' }, before: { parent: null, title: '' } },
    { id: 'o4', op: { id: 'o4', kind: 'rename', card: 'n', title: 'Bitcoin and CBDC', reason: 'clearer' }, before: { parent: 'f', title: 'Bitcoin' } },
    { id: 'o5', op: { id: 'o5', kind: 'rename', card: 'a', title: 'Before money', reason: 'consistent' }, before: { parent: 'r', title: 'Alpha' } }
  ];
  const titles = { r: 'Book', a: 'Before money', t: 'Trust', b: 'Beta', f: 'Future', n: 'Bitcoin and CBDC' };
  const parents = { a: 'r', t: 'r', b: 'r', f: 'r', n: 'f' };
  const order = ['r', 'a', 't', 'b', 'f', 'n'];
  const structure = bundle.bookStructure(order, id => parents[id], 'r');
  const edit = { runId: 'r1', applied, rejected: [{ id: 'x', code: 'locked' }, { id: 'y', code: 'cycle' }], before, archived: { d: 'Archive/Digital.md' } };
  const data = (over = {}, extra = {}) => ({ v: 1, runId: 'r1', phase: 'gate1', status: 'running', order, planReview: true, globalPlanned: true, budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x', structureEdit: { ...edit, ...over }, ...extra });
  const state = d => bundle.bookBarState(d, undefined, () => undefined, undefined, structure, id => titles[id]);
  const draw = (st, actions = {}) => { const bar = dom.element('div'); const out = bundle.renderBookBar(bar, st, { stop() {}, resume() {}, addBudget() {}, confirmGate1() {}, ...actions }); return { bar, out }; };
  return { data, state, draw, evil };
};

test('structure list: gate 1 lists each change with its kind, where it went and why; the summary line and the not-applied line are plain words', () => {
  setUiLanguage('zh-TW');
  const { data, state, draw, evil } = structureCase();
  const { bar } = draw(state(data()), { undoStructure() {} });
  const box = one(bar, 'vam-book-structure');
  assert.equal(box.attrs.role, 'group');
  assert.equal(box.attrs['aria-label'], '總編輯的結構調整');
  assert.deepEqual(all(box, 'vam-book-structure-kind').map(k => k.text), ['移動', '合併', '新增', '改名', '改名']);
  assert.deepEqual(all(box, 'vam-book-structure-text').map(k => k.text), [
    '「Trust」第 3 章 → 第 2 章',
    '「Digital」（Beta的節）併入「Future」',
    '「Future」下新增一節「Bitcoin」',
    '「Bitcoin」→「Bitcoin and CBDC」',
    '「Alpha」→「Before money」'
  ]);
  const whys = all(box, 'vam-book-structure-why');
  assert.equal(whys[0].children?.[0]?.text ?? texts(whys[0])[0], 'trust first');
  assert.ok(texts(whys[1]).includes(evil), 'reason stays literal text, never markup');
  assert.equal(dom.findAll(whys[1], i => i.tag === 'img' || i.tagName === 'IMG').length, 0);
  assert.deepEqual(all(box, 'vam-book-structure-sum').map(k => k.text), ['5 處結構調整 ·']);
  assert.ok(texts(box).includes('另有 2 項沒套用：碰到你改過的卡、不符合結構規則。'));
  // The chapter-count line and "undo all" (with its cost note) are gone; only per-item undo is left.
  assert.ok(!texts(box).some(x => x.includes('現在 ') || x.includes('全部還原')), 'no now/before count line, no undo-all note');
  assert.equal(one(box, 'vam-book-structure-undo-all'), undefined);
  assert.equal(all(box, 'vam-book-structure-undo').length, 5, 'every change keeps its own undo');
  // With no fold state the rows are shown, in the list container; no toggle or accept can exist without handlers.
  assert.ok(one(box, 'vam-book-structure-list'));
  assert.equal(one(box, 'vam-book-structure-toggle'), undefined);
});

test('structure list: a change made after an undone one is shown against the tree without the undone one (undo, then a chat move of the same card)', () => {
  setUiLanguage('zh-TW');
  const node = (id, parentId, title) => ({ id, parentId, title });
  const before = { rootId: 'r', nodes: [node('r', null, 'Book'), node('a', 'r', 'Alpha'), node('b', 'r', 'Beta')] };
  const applied = [
    { id: 'o1', op: { id: 'o1', kind: 'remove', card: 'a', reason: 'x' }, before: { parent: 'r', title: 'Alpha' } },
    { id: 'o2', op: { id: 'o2', kind: 'move', card: 'a', parent: 'r', after: 'b', reason: 'y' }, before: { parent: 'r', after: null, title: 'Alpha' } }
  ];
  const titles = { r: 'Book', a: 'Alpha', b: 'Beta' };
  const data = { v: 1, runId: 'r1', phase: 'gate1', status: 'running', order: ['r', 'b', 'a'], planReview: true, globalPlanned: true, budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x', structureEdit: { runId: 'r1', applied, rejected: [], before, undone: ['o1'] } };
  const st = bundle.bookBarState(data, undefined, () => undefined, undefined, bundle.bookStructure(['r', 'b', 'a'], id => 'r', 'r'), id => titles[id]);
  const rows = st.structureEdit.items;
  assert.equal(rows.find(i => i.id === 'o2').text, '「Alpha」第 1 章 → 第 2 章');
  assert.equal(rows.find(i => i.id === 'o1').undone, true);
  assert.match(rows.find(i => i.id === 'o1').text, /Alpha/);
});

test('structure list: nothing shows without changes, outside the plan review, or when nothing was applied or refused; the bar is then the same as before', () => {
  setUiLanguage('zh-TW');
  const { data, state, draw } = structureCase();
  const plain = data({ applied: [], rejected: [] });
  assert.equal(state(plain).structureEdit, undefined);
  assert.equal(one(draw(state(plain)).bar, 'vam-book-structure'), undefined);
  const noEdit = { ...data() }; delete noEdit.structureEdit;
  assert.equal(state(noEdit).structureEdit, undefined);
  assert.equal(state(data({}, { phase: 'writing', planReview: undefined })).structureEdit, undefined, 'only at the plan review');
  assert.equal(state(data({}, { planReview: undefined })).structureEdit, undefined);
  assert.equal(JSON.stringify({ ...state(plain), structureEdit: undefined }), JSON.stringify(state(noEdit)));
  const capOnly = state(data({ applied: [], rejected: [], overCap: true }));
  const text = texts(one(draw(capOnly).bar, 'vam-book-structure'));
  assert.ok(text.includes('總編輯提的修改超過上限（每本最多 6 項），這次都沒套用。'));
  assert.ok(!text.some(x => x.includes('全部還原')), 'no undo-all when nothing stands');
  assert.equal(one(draw(capOnly, { structureFold: { expanded: false, toggle() {} } }).bar, 'vam-book-structure-head'), undefined, 'cap-only: no head line, the sentence stays visible even when folded');
  assert.ok(texts(one(draw(capOnly, { structureFold: { expanded: false, toggle() {} } }).bar, 'vam-book-structure')).includes('總編輯提的修改超過上限（每本最多 6 項），這次都沒套用。'));
});

test('structure list: a change that leans on another names it for the undo button; an undone change shows "已還原" and no button', () => {
  setUiLanguage('zh-TW');
  const { data, state, draw } = structureCase();
  const calls = [];
  const { bar } = draw(state(data({ undone: ['o5'] })), { undoStructure: ids => calls.push(ids) });
  const rows = all(bar, 'vam-book-structure-row');
  const row3 = rows.find(r => r.dataset.op === 'o3');
  const button = one(row3, 'vam-book-structure-undo');
  const dep = dom.findAll(bar, i => i.id === button.attrs['aria-describedby']);
  assert.equal(dep.length, 1);
  assert.equal(dep[0].text, '還原這項也會還原：改名「Bitcoin and CBDC」');
  assert.equal(button.attrs['aria-label'], '還原：「Future」下新增一節「Bitcoin」');
  assert.equal(one(rows.find(r => r.dataset.op === 'o1'), 'vam-book-structure-undo').attrs['aria-describedby'], undefined);
  const done = rows.find(r => r.dataset.op === 'o5');
  assert.equal(one(done, 'vam-book-structure-undo'), undefined);
  assert.ok(texts(done).some(x => x.includes('已還原')));
  assert.deepEqual(all(one(bar, 'vam-book-structure'), 'vam-book-structure-sum').map(k => k.text), ['4 處結構調整 ·'], 'an undone change no longer counts');
  assert.equal(one(bar, 'vam-book-structure-undo-all'), undefined, 'there is no undo-all');
  button.listeners?.click?.[0]?.({ stopPropagation() {} });
  assert.equal(JSON.stringify(calls), JSON.stringify([['o3']]));
  // Every change undone: the head says so and no undo stays.
  const allUndone = draw(state(data({ undone: ['o1', 'o2', 'o3', 'o4', 'o5'] })), { undoStructure() {} }).bar;
  assert.deepEqual(all(allUndone, 'vam-book-structure-sum').map(k => k.text), ['結構調整都已還原 ·']);
  assert.equal(all(allUndone, 'vam-book-structure-undo').length, 0);
});

test('structure list: the archived-note link opens the parked note; busy disables every undo; a failed undo leaves one line; no undo handler, no undo buttons', () => {
  setUiLanguage('zh-TW');
  const { data, state, draw } = structureCase();
  const opened = [];
  const click = el => el.listeners?.click?.[0]?.({ stopPropagation() {} });
  const link = draw(state(data()), { undoStructure() {}, openArchived: p => opened.push(p) }).bar;
  const archived = all(link, 'vam-book-structure-archived');
  assert.equal(archived.length, 1, 'only the merged card has a parked note');
  assert.equal(archived[0].text, '看封存的筆記');
  click(archived[0]);
  assert.deepEqual(opened, ['Archive/Digital.md']);
  const busy = draw(state(data()), { undoStructure() {}, structureUndo: 'busy' }).bar;
  assert.ok(all(busy, 'vam-book-structure-undo').length > 0 && all(busy, 'vam-book-structure-undo').every(b => b.attrs.disabled === 'true'));
  assert.equal(all(busy, 'vam-book-structure-undo-all').length, 0, 'no undo-all button to disable');
  assert.ok(texts(busy).includes('還原中，請稍候…'));
  const failed = draw(state(data()), { undoStructure() {}, structureUndo: 'failed' }).bar;
  assert.ok(texts(failed).includes('還原沒有成功，心智圖已回到還原前的樣子。'));
  assert.equal(all(failed, 'vam-book-structure-undo').some(b => b.attrs.disabled), false, 'the owner can try again');
  const none = draw(state(data())).bar;
  assert.equal(all(none, 'vam-book-structure-undo').length, 0);
  assert.equal(all(none, 'vam-book-structure-undo-all').length, 0);
  setUiLanguage('en');
  const en = draw(state(data()), { undoStructure() {} }).bar;
  assert.ok(texts(en).includes('5 structure changes ·'));
  setUiLanguage('zh-TW');
});

test('structure list: folded it is one head line with a toggle, no "accept" (owner 2026-12-09: it changed nothing); the toggle opens the rows; the key changes when the editor changes something new', () => {
  setUiLanguage('zh-TW');
  const { data, state, draw } = structureCase();
  const calls = [];
  const click = el => el.listeners?.click?.[0]?.({ stopPropagation() {} });
  const fold = expanded => ({ expanded, toggle: () => calls.push('toggle') });
  // Folded: head (sum + toggle), no rows, no list, no accept button.
  const folded = draw(state(data()), { undoStructure() {}, structureFold: fold(false) }).bar;
  const box = one(folded, 'vam-book-structure');
  const head = one(box, 'vam-book-structure-head');
  assert.equal(one(head, 'vam-book-structure-sum').text, '5 處結構調整 ·');
  const toggle = one(head, 'vam-book-structure-toggle');
  assert.equal(toggle.text, '檢視 ▸');
  assert.equal(toggle.attrs['aria-expanded'], 'false');
  assert.equal(toggle.attrs['aria-controls'], 'vam-book-structure-list');
  assert.equal(one(head, 'vam-book-structure-accept'), undefined, 'no accept button');
  assert.ok(!texts(folded).includes('接受調整'));
  assert.equal(all(box, 'vam-book-structure-row').length, 0, 'no rows while folded');
  assert.equal(one(box, 'vam-book-structure-list'), undefined);
  assert.equal(one(box, 'vam-book-structure-skipped'), undefined, 'the not-applied lines are inside the list too');
  click(toggle);
  assert.deepEqual(calls, ['toggle']);
  // Expanded: the rows, the not-applied line and the list container the toggle points at; the toggle reads "hide".
  const open = one(draw(state(data()), { undoStructure() {}, structureFold: fold(true) }).bar, 'vam-book-structure');
  assert.equal(all(open, 'vam-book-structure-row').length, 5);
  assert.equal(one(open, 'vam-book-structure-list').id, 'vam-book-structure-list');
  assert.equal(one(open, 'vam-book-structure-toggle').text, '收起 ▾');
  assert.equal(one(open, 'vam-book-structure-toggle').attrs['aria-expanded'], 'true');
  assert.ok(texts(open).includes('另有 2 項沒套用：碰到你改過的卡、不符合結構規則。'));
  const key = state(data()).structureEdit.key;
  assert.notEqual(state(data({ applied: data().structureEdit.applied.slice(0, 2) })).structureEdit.key, key);
  assert.equal(state(data({ undone: ['o5'] })).structureEdit.key, key, 'an undo is not a new set of changes');
});

test('structure undo: the keyboard goes to the next remaining undo button, else to "start writing"; refusals read in plain words; undo all uses the runner\'s affected rule', async () => {
  setUiLanguage('zh-TW');
  const proto = bundle.VisualAgentMapView.prototype;
  const focused = [];
  const el = name => ({ focus: () => focused.push(name) });
  const world = { undos: [el('u1'), el('u2')], confirm: el('go') };
  const fake = (at, focus) => ({ closed: false, bookBarFocus: focus, bookStructurePanel: { bookStructureFocusAt: at }, contentEl: { querySelectorAll: () => world.undos, querySelector: sel => (sel === '.vam-book-confirm' ? world.confirm : null) } });
  bundle.BookBar.prototype.applyBookBarFocus.call(fake(0, 'structure-undo'));
  bundle.BookBar.prototype.applyBookBarFocus.call(fake(5, 'structure-undo'));
  bundle.BookBar.prototype.applyBookBarFocus.call(fake(-1, 'structure-undo'));
  world.undos = [];
  bundle.BookBar.prototype.applyBookBarFocus.call(fake(0, 'structure-undo'));
  assert.equal(JSON.stringify(focused), JSON.stringify(['u1', 'u2', 'go', 'go']));
  // The fold toggle and the accepted plan review have their own targets.
  const asked = [];
  const sel = focus => ({ closed: false, bookBarFocus: focus, contentEl: { querySelector: s => ({ focus: () => asked.push(s) }) } });
  bundle.BookBar.prototype.applyBookBarFocus.call(sel('structure-toggle'));
  bundle.BookBar.prototype.applyBookBarFocus.call(sel('plan-go'));
  assert.deepEqual(asked, ['.vam-book-structure-toggle', '.vam-book-confirm']);
  const text = code => bundle.BookStructurePanel.prototype.structureUndoRefusalText.call({}, new bundle.BookPipelineRunError(code));
  assert.equal(text('missing'), '找不到封存的筆記，沒有還原任何東西。');
  assert.equal(text('stale'), '心智圖剛被改過，沒有還原；請再按一次。');
  assert.equal(text('busy'), bundle.bookRefusalText(new bundle.BookPipelineRunError('busy')));
  assert.equal(text('not_gate1'), bundle.bookRefusalText(new bundle.BookPipelineRunError('not_gate1')));
  setUiLanguage('en');
  assert.equal(text('stale'), 'The map was just changed, so nothing was undone. Press undo again.');
  setUiLanguage('zh-TW');
});

test('fix again focus: opening the card puts the keyboard on Cancel, closing it gives it back to the 再修一輪 button; nothing happens without a target', () => {
  const proto = bundle.VisualAgentMapView.prototype;
  const asked = [];
  const fake = focus => ({ closed: false, bookBarFocus: focus, contentEl: { querySelector: sel => ({ focus: () => asked.push(sel) }) } });
  bundle.BookBar.prototype.applyBookBarFocus.call(fake('again-cancel'));
  bundle.BookBar.prototype.applyBookBarFocus.call(fake('again-opener'));
  assert.deepEqual(asked, ['.vam-book-fix-again-cancel', '.vam-book-fix-again']);
  const gone = { closed: false, bookBarFocus: 'again-opener', contentEl: { querySelector: () => null } };
  bundle.BookBar.prototype.applyBookBarFocus.call(gone);
  assert.equal(gone.bookBarFocus, null, 'the request is used up');
  const proto2 = bundle.VisualAgentMapView.prototype;
  const asking = { bookAbandonAsking: 'p', bookFixAgainAsking: null, closed: true };
  bundle.BookBar.prototype.askBookFixAgain.call(asking, 'p', true);
  assert.deepEqual([asking.bookAbandonAsking, asking.bookFixAgainAsking], [null, 'p'], 'asking one clears the other');
  bundle.BookBar.prototype.askBookAbandon.call(asking, 'p', true);
  assert.deepEqual([asking.bookAbandonAsking, asking.bookFixAgainAsking], ['p', null]);
});

// ---- "Book settings" beside Stop (2026-11-25) ----
const settingsBundle = loadSource(`
export { BookSettingsViewModal } from "./experiences/visual-map/book-pipeline-start-modal";
export { effectiveSettings } from "./core/book-pipeline/settings";
export { parseBookPlanDecisions } from "./core/book-pipeline/plan-text";
export { setUiLanguage, t } from "./i18n";
`, { obsidian: { ...S.obsidian, Modal: dom.makeModal(), Notice: dom.makeNotice([]) } }, { createFragment: dom.createFragment });
const settingsData = (over = {}) => ({ v: 1, runId: 'r', phase: 'writing', status: 'running', order: ['a', 'b', 'c'], budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x', ...over });
const drawSettings = (state, actions) => { const bar = dom.element('div'); bundle.renderBookBar(bar, state, { stop() {}, resume() {}, addBudget() {}, confirmGate1() {}, ...actions }); return bar; };
const buttonTexts = bar => dom.findAll(bar, i => i.tag === 'button').map(b => b.text);

test('book settings button: planning, writing, plan review, budget and map-changed bars each show it once, right before Stop', () => {
  setUiLanguage('zh-TW');
  const cases = {
    planning: settingsData({ phase: 'planning' }),
    writing: settingsData(),
    gate1: settingsData({ phase: 'gate1', planReview: true, trial: ['a'], globalPlanned: true }),
    budget: settingsData({ status: 'stopped', pauseReason: 'budget' }),
    changed: settingsData({ status: 'stopped', pauseReason: 'map', changed: { added: ['x'], missing: ['y'] } })
  };
  for (const [mode, data] of Object.entries(cases)) {
    const live = { runId: 'r', phase: data.phase, status: 'running', active: true, total: 3, counts: { pending: 3, planned: 0, written: 0, checked: 0, 'needs-review': 0 }, budget: { used: 1, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x' };
    const state = bundle.bookBarState(data, data.status === 'running' ? live : undefined, () => undefined);
    assert.equal(state.mode, mode);
    const bar = drawSettings(state, { showSettings() {} });
    const names = buttonTexts(bar);
    assert.equal(names.filter(n => n === '書本設定').length, 1, `${mode}: one book settings button`);
    assert.equal(names.indexOf('書本設定') + 1, names.indexOf('停止'), `${mode}: right before Stop`);
  }
});

test('book settings button: map changed + rerun draw one Stop (both stopped the same run) and one settings button; no action, no button; a click calls the action; stopped/done bars (no Stop) show none', () => {
  setUiLanguage('zh-TW');
  const changed = bundle.bookBarState(settingsData({ status: 'stopped', pauseReason: 'map', changed: { added: ['x'], missing: ['y'] } }), undefined, () => undefined);
  const two = drawSettings({ ...changed, rerun: true }, { showSettings() {} });
  assert.equal(all(two, 'vam-book-stop').length, 1, 'one run, one stop');
  assert.equal(all(two, 'vam-book-settings-view').length, 1);
  assert.equal(all(drawSettings(changed, {}), 'vam-book-settings-view').length, 0, 'a bar drawn without the action shows none');
  const calls = [];
  const live = { runId: 'r', phase: 'writing', status: 'running', active: true, total: 3, counts: { pending: 3, planned: 0, written: 0, checked: 0, 'needs-review': 0 }, budget: { used: 1, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x' };
  const bar = drawSettings(bundle.bookBarState(settingsData(), live, () => undefined), { showSettings: () => calls.push('settings') });
  one(bar, 'vam-book-settings-view').click();
  assert.deepEqual(calls, ['settings']);
  const stopped = bundle.bookBarState(settingsData({ status: 'stopped', pauseReason: 'user' }), undefined, () => undefined);
  assert.equal(all(drawSettings(stopped, { showSettings() {} }), 'vam-book-settings-view').length, 0);
});

test('book settings modal: six labels with their values, the empty-field line for a missing one, the hint and Close; values are plain text', () => {
  settingsBundle.setUiLanguage('zh-TW');
  const modal = new settingsBundle.BookSettingsViewModal({}, { reader: EVIL, goal: '  ', tone: 'calm' });
  modal.open();
  const dts = dom.findAll(modal.contentEl, i => i.tag === 'dt').map(i => i.text);
  const dds = dom.findAll(modal.contentEl, i => i.tag === 'dd');
  assert.deepEqual(dts, ['讀者', '學習目標', '想看的角度', '語氣', '每章最多字數', '寫作風格']);
  assert.equal(dds[0].text, EVIL, 'set as text, never parsed');
  assert.equal(dds[0].children.length, 0);
  assert.deepEqual(dds.map(d => d.text).slice(1), ['留空 → 由總編輯決定', '留空 → 由總編輯決定', 'calm', '留空 → 由總編輯決定', '留空 → 由總編輯決定']);
  assert.ok(texts(modal.contentEl).some(x => x.includes('要改，先按「停止」，再跟總編輯說')));
  const close = dom.findAll(modal.modalEl, i => i.tag === 'button' && i.text === '關閉')[0];
  assert.ok(close);
  close.click();
  assert.equal(modal.closeCount, 1);
});

test('book settings modal: with a source check there is a seventh row showing the mode (default summary, open when stored); without one the six rows are unchanged', () => {
  settingsBundle.setUiLanguage('zh-TW');
  const rows = mode => { const modal = new settingsBundle.BookSettingsViewModal({}, { reader: 'r' }, mode); modal.open(); return [dom.findAll(modal.contentEl, i => i.tag === 'dt').map(i => i.text), dom.findAll(modal.contentEl, i => i.tag === 'dd').map(i => i.text)]; };
  assert.equal(rows(undefined)[0].length, 6);
  const summary = rows('summary'), open = rows('open');
  assert.equal(summary[0].length, 7); assert.equal(summary[0][6], '來源核對'); assert.equal(summary[1][6], '看摘要');
  assert.equal(open[1][6], '打開原文');
});

test('book settings: the shown values are the root frontmatter first, then the plan decisions', () => {
  const raw = '## 全書企劃\n\n### 編輯決定\n- 語氣：plan tone\n- 讀者：plan reader\n';
  const decided = settingsBundle.parseBookPlanDecisions(raw);
  const shown = settingsBundle.effectiveSettings({ reader: 'own reader' }, decided);
  assert.equal(shown.reader, 'own reader');
  assert.equal(shown.tone ?? '', decided.tone ?? '');
});

/** The view's own BookStart over a plain fake view (the fake is its own session). */
const startOf = view => Reflect.get(bundle.VisualAgentMapView.prototype, 'bookStart', Object.assign(view, { session: view }));

test('book settings: the view reads the root card and opens the modal with the effective values; an unreadable root or no root gives a Notice and no modal', async () => {
  setUiLanguage('zh-TW');
  const proto = bundle.VisualAgentMapView.prototype;
  const opened = [];
  const view = (readBookCardForChat, nodes) => ({ map: { nodes }, app: {}, plugin: { readBookCardForChat }, uiParts: { openMapModal: m => { opened.push(m); return m; } } });
  const before = notices.length;
  await startOf(view(async () => ({ settings: { reader: 'own' }, raw: '' }), [{ id: 'k', path: 'k.md', parentId: 'r' }, { id: 'r', path: 'r.md' }])).showBookSettings();
  assert.equal(opened.length, 1);
  assert.equal(opened[0].values.reader, 'own');
  await startOf(view(async () => { throw new Error('gone'); }, [{ id: 'r', path: 'r.md' }])).showBookSettings();
  await startOf(view(async () => ({ settings: {}, raw: '' }), [])).showBookSettings();
  assert.equal(opened.length, 1, 'no modal for a failed read or a map without a root');
  assert.equal(notices.length - before, 2);
});

test('T6 budget bar: one mod-cta "加額度繼續（約 X 萬 token）" with X computed to finish the chapters left; one click passes X to addBudget; stop and give-up are plain links; no number box; the title counts wrapped-up and remaining chapters', () => {
  setUiLanguage('zh-TW');
  const got = [];
  const stages = { a: 'checked', b: 'needs-review' };
  const state = bundle.bookBarState(settingsData({ status: 'stopped', pauseReason: 'budget', budget: { used: 100, limit: 400, tokensUsed: 9_900_000, tokenLimit: 10_000_000 } }), undefined, id => stages[id]);
  assert.equal(JSON.stringify(state.budgetWrap), JSON.stringify({ done: 2, left: 1, addTokens: 2_110_000 }), 'two started chapters x 7 + one chapter left x 15 + the whole-book 5 = 34 calls = 2,210,000 tokens, less the 100,000 left, in whole 10-thousands');
  const bar = drawSettings(state, { addBudget: n => got.push(n), stop: () => got.push('stop'), abandon: { asking: false, ask: () => got.push('abandon'), cancel() {}, confirm() {} } });
  assert.equal(bundle.bookTitleText(state), '額度快用完：寫好的 2 章已收尾，還差 1 章');
  assert.equal(dom.findAll(bar, i => i.tag === 'input').length, 0, 'the number box is gone');
  const buttons = dom.findAll(bar, i => i.tag === 'button');
  const ctas = buttons.filter(b => (b.cls ?? '').split(/\s+/).includes('mod-cta'));
  assert.equal(ctas.length, 1, 'one primary button'); assert.equal(ctas[0].text, '加額度繼續（約 211 萬 token）');
  const link = text => buttons.find(b => b.text === text && (b.cls ?? '').split(/\s+/).includes('vam-book-link'));
  assert.ok(link('停止')); assert.ok(link('放棄這本'), 'no menu in the bar: give-up stays a plain link');
  assert.equal(buttons.some(b => /再加/.test(b.text)), false);
  ctas[0].click(); link('停止').click(); link('放棄這本').click();
  assert.deepEqual(got, [2_110_000, 'stop', 'abandon'], 'one click hands X over');
  for (const [lang, text] of [['en', 'Add budget and continue (about 2.1M tokens)'], ['zh-CN', '加额度继续（约 211 万 token）']]) {
    setUiLanguage(lang);
    assert.equal(dom.findAll(drawSettings(state, {}), i => i.tag === 'button' && (i.cls ?? '').includes('mod-cta'))[0].text, text, lang);
  }
  setUiLanguage('zh-TW');
  // nothing wrapped up yet (all three chapters left), room left counts against X
  const none = bundle.bookBarState(settingsData({ status: 'stopped', pauseReason: 'budget', budget: { used: 1, limit: 400, tokensUsed: 0, tokenLimit: 10_000_000 } }), undefined, () => undefined);
  assert.equal(none.budgetWrap.left, 3); assert.equal(none.budgetWrap.addTokens, 10_000, '3 x 19 + 5 = 62 calls fit the 10,000,000 left: never below one 10-thousand');
});

test('T6 old runs: a stored budget pause (call-line only, no token limit, no wrap-up) still shows a working continue button that adds tokens', () => {
  setUiLanguage('zh-TW');
  const got = [];
  const state = bundle.bookBarState(settingsData({ status: 'stopped', pauseReason: 'budget', budget: { used: 400, limit: 400 } }), undefined, () => undefined);
  assert.equal(state.mode, 'budget'); assert.equal(state.budgetWrap.left, 3);
  const bar = drawSettings(state, { addBudget: n => got.push(n) });
  const go = dom.findAll(bar, i => i.tag === 'button' && (i.cls ?? '').includes('mod-cta'));
  assert.equal(go.length, 1); go[0].click();
  assert.equal(got.length, 1); assert.ok(got[0] > 0 && got[0] % 10_000 === 0, 'a positive whole-10-thousand amount the run accepts');
});

test('book settings modal: with a token limit the last row shows "N 萬" (stored) or "跟著預估" (automatic); not passed = no row', () => {
  settingsBundle.setUiLanguage('zh-TW');
  const rows = limit => { const modal = new settingsBundle.BookSettingsViewModal({}, { reader: 'r' }, 'summary', limit); modal.open(); return [dom.findAll(modal.contentEl, i => i.tag === 'dt').map(i => i.text), dom.findAll(modal.contentEl, i => i.tag === 'dd').map(i => i.text)]; };
  assert.equal(rows(undefined)[0].length, 7, 'no token limit passed: unchanged');
  const auto = rows(null), set = rows(30_000_000);
  assert.equal(auto[0][7], 'token 上限'); assert.equal(auto[1][7], '跟著預估');
  assert.equal(set[1][7], '3,000 萬');
});

test('T6 budget deadlock: from a budget pause with 6 chapters waiting for an AI fix and no room, one press of the bar\'s addTokens passes the wrap-up gate and every fix starts', () => {
  const machine = S.load('core/book-pipeline/machine.ts');
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  let data = machine.newBookPipeline({ runId: 'r', order: ids, now: '2026-11-16T00:00:00.000Z', budgetLimit: 1000, tokenLimit: 10_000_000 });
  delete data.trial; data.phase = 'writing'; data.globalPlanned = true; data.planEdited = true;
  data.aiProof = Object.fromEntries(ids.map(id => [id, { key: 'k', attempts: 1, round: 0, step: 'fix', checked: 1, fixed: 0, open: [{ reason: 'x' }] }]));
  const stages = Object.fromEntries(ids.map(id => [id, 'checked']));
  data.budget.tokensUsed = 10_000_000; // left = 0
  const hold = d => JSON.parse(JSON.stringify(machine.nextActions(d, stages, new Set(), { aiProof: true })));
  assert.equal(hold(data).hold, 'budget', 'at the limit: wrap-up hold');
  data = machine.pauseForBudget(data);
  const state = bundle.bookBarState(data, undefined, id => stages[id]);
  assert.equal(state.mode, 'budget');
  data = machine.addTokenBudget(data, state.budgetWrap.addTokens);
  const plan = hold(data);
  assert.equal(plan.hold, undefined, 'one press is enough: no re-pause');
  assert.equal(plan.actions.length, 6); assert.ok(plan.actions.every(a => a.type === 'ai_fix'));
});

test('picture notices (images:*, image_*, cover:off) are never counted as unmet structure, on the card and on the closing review', () => {
  setUiLanguage('zh-TW');
  const review = S.load('experiences/visual-map/book-pipeline-review.ts');
  for (const issue of ['image notice: images:drawn', 'structure unmet: images:drawn', 'structure unmet: image_1 images:drawn cover:off']) {
    const view = bundle.bookCardView({ pipelineStage: 'checked', pipelineIssue: issue });
    assert.ok(!/結構未達成/.test(view.issueText ?? ''), `${issue}: ${view.issueText}`);
    const card = review.gate2Cards({ order: ['n1'], titleOf: () => 'T', noteOf: () => ({ prompt: '', detail: '', pipelineStage: 'checked', pipelineIssue: issue }) })[0];
    assert.equal(card.structureUnmet, 0, issue);
  }
  const mixed = bundle.bookCardView({ pipelineStage: 'checked', pipelineIssue: 'structure unmet: C2 images:drawn' });
  assert.match(mixed.issueText, /1/);
});

// ---- plan gate length block (book length first, packet 6b) ----
const lengthCase = () => {
  const parents = { a: 'r', b: 'r', c: 'r', d: 'r', e: 'c' };
  const titles = { r: 'Book', a: 'Alpha', b: 'Beta' };
  const before = { rootId: 'r', nodes: [{ id: 'r', parentId: null, title: 'Book' }, { id: 'a', parentId: 'r', title: 'Alpha' }, { id: 'b', parentId: 'r', title: 'Beta' }, { id: 'c', parentId: 'r', title: 'Gamma' }, { id: 'e', parentId: 'c', title: 'Gamma one' }, { id: 'd', parentId: 'r', title: 'Delta' }] };
  const applied = [
    { id: 'o1', op: { id: 'o1', kind: 'remove', card: 'c', reason: 'off topic <b>x</b>' }, before: { parent: 'r', title: 'Gamma', subtree: ['e'] } },
    { id: 'o2', op: { id: 'o2', kind: 'merge', card: 'd', into: 'a', reason: 'program:fit_chapter' }, before: { parent: 'r', title: 'Delta' } },
    { id: 'o3', op: { id: 'o3', kind: 'remove', card: 'z', reason: 'undone one' }, before: { parent: 'r', title: 'Zed' } }
  ];
  const data = (over = {}, plan = {}) => ({
    v: 1, runId: 'r1', phase: 'gate1', status: 'running', order: ['r', 'a', 'b'], planReview: true, globalPlanned: true, budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x',
    lengthPlan: { minutes: 30, unit: 'words', total: 0, round: 0, weights: {}, ...plan },
    leftOut: { c: {}, d: { into: 'a' }, z: {} },
    chapters: { r: { title: 'Book', path: 'r.md' }, a: { title: 'Alpha', path: 'a.md' }, b: { title: 'Beta', path: 'b.md' } },
    structureEdit: { runId: 'r1', applied, rejected: [], before, undone: ['o3'] },
    ...over
  });
  const summary = d => bundle.lengthSummary(d, id => parents[id]);
  const state = (d, length = summary(d)) => bundle.bookBarState(d, undefined, () => undefined, undefined, undefined, id => titles[id], undefined, undefined, length);
  const control = (over = {}) => ({ expanded: true, toggle() {}, ...over });
  const draw = (st, actions = {}) => { const bar = dom.element('div'); bundle.renderBookBar(bar, st, { stop() {}, resume() {}, addBudget() {}, confirmGate1() {}, ...actions }); return bar; };
  return { data, summary, state, control, draw };
};
const clickEl = el => el.listeners?.click?.[0]?.({ stopPropagation() {} });

test('length block: the line carries the numbers of lengthSummary, the preface is not a chapter, merged shows its target and left out a translated reason', () => {
  setUiLanguage('zh-TW');
  const { data, summary, state, control, draw } = lengthCase();
  const d = data();
  const sum = summary(d);
  assert.ok(sum.expectedMinutes > 0);
  const bar = draw(state(d), { length: control(), undoStructure() {} });
  const line = one(bar, 'vam-book-length-line').text;
  assert.equal(line, `保留 ${sum.kept.length - 1}・合併 ${sum.merged.length}・沒放進 ${sum.leftOut.length}・最多約 ${sum.expectedMinutes} 分鐘`);
  assert.equal(sum.kept.length, 3, 'root, Alpha, Beta');
  assert.ok(line.startsWith('保留 2・'), 'the preface is not counted as a chapter');
  assert.deepEqual(all(bar, 'vam-book-length-tag').map(x => x.text), ['前言']);
  assert.equal(all(bar, 'vam-book-length-card')[0].children[0].text, 'Book', 'the tag sits on the first kept card');
  const merged = all(bar, 'vam-book-length-row').find(r => r.dataset.op === 'o2');
  assert.equal(one(merged, 'vam-book-length-name').text, 'Delta → 併入「Alpha」');
  assert.equal(one(merged, 'vam-book-length-why').text, '為了符合你選的長度，這一章沒放進來', 'the program reason is words, not the code');
  const left = all(bar, 'vam-book-length-row').find(r => r.dataset.op === 'o1');
  assert.equal(one(left, 'vam-book-length-why').text, 'off topic <b>x</b>', 'the editor reason is plain text');
  assert.equal(all(bar, 'vam-book-length-row').length, 2, 'the undone remove is not listed');
  // the structure list keeps the other changes and does not repeat a taken-out card
  assert.equal(state(d).structureEdit?.items.some(i => i.kind === 'remove' || i.kind === 'merge') ?? false, false);
  setUiLanguage('en');
  assert.equal(one(draw(state(d), { length: control() }), 'vam-book-length-line').text, `Kept 2 · merged 1 · left out 1 · up to about ${sum.expectedMinutes} min`);
  setUiLanguage('zh-TW');
});

test('structure list beside the length block: undoing the rename of a merge does not say every change is undone while the merge stands; the list points to the length block', () => {
  setUiLanguage('zh-TW');
  const { data, state, control, draw } = lengthCase();
  const d = data();
  const rename = { id: 'o4', op: { id: 'o4', kind: 'rename', card: 'a', title: 'Alpha and Delta', reason: 'merged' }, before: { parent: 'r', title: 'Alpha' } };
  d.structureEdit = { ...d.structureEdit, applied: [...d.structureEdit.applied, rename], undone: ['o3', 'o4'] };
  const st = state(d);
  assert.equal(st.structureEdit.active, 0, 'the rename is undone');
  assert.equal(st.structureEdit.elsewhere, 2, 'the remove and the merge still stand, listed in the length block');
  const bar = draw(st, { length: control(), undoStructure() {}, structureFold: { expanded: false, toggle() {} } });
  const head = one(bar, 'vam-book-structure-sum').text;
  assert.notEqual(head, '結構調整都已還原 ·');
  assert.equal(head, '這裡列的調整都已還原 ·');
  assert.equal(one(bar, 'vam-book-structure-elsewhere').text, '另有 2 處合併或沒放進書的調整還在，列在上方「這本書的長度」，按「看明細 ▸」可以逐項還原。');
  // with nothing left elsewhere the head says all is undone, and no pointer line
  const back = data();
  back.structureEdit = { ...back.structureEdit, applied: [...back.structureEdit.applied, rename], undone: ['o1', 'o2', 'o3', 'o4'] };
  const bar2 = draw(state(back), { length: control(), undoStructure() {} });
  assert.equal(one(bar2, 'vam-book-structure-sum').text, '結構調整都已還原 ·');
  assert.equal(all(bar2, 'vam-book-structure-elsewhere').length, 0);
  setUiLanguage('en');
  assert.equal(one(draw(state(d), { length: control() }), 'vam-book-structure-elsewhere').text, '2 more changes (merged or left-out chapters) still stand. They are listed under “Length of this book” above; open “Details ▸” to undo them one by one.');
  setUiLanguage('zh-TW');
});

test('chat line after a structure change does not send the owner to a list that may not hold the change', () => {
  setUiLanguage('zh-TW');
  assert.ok(!bundle.t('ui.map_chat_line_book_struct_none').includes('結構清單'));
  assert.ok(!bundle.t('ui.map_chat_line_book_struct_0_1').includes('結構清單'));
});

test('length block: put back calls the undo with that op id; a chapter says how many sections come back; busy and refused states', () => {
  setUiLanguage('zh-TW');
  const { data, state, control, draw } = lengthCase();
  const calls = [];
  const bar = draw(state(data()), { length: control(), undoStructure: ids => calls.push(ids) });
  const rows = all(bar, 'vam-book-length-row');
  const leftRow = rows.find(r => r.dataset.op === 'o1');
  const mergedRow = rows.find(r => r.dataset.op === 'o2');
  assert.equal(one(leftRow, 'vam-book-length-sections').text, '放回來時會連同底下 1 節一起回來');
  assert.equal(all(mergedRow, 'vam-book-length-sections').length, 0, 'a merged card has no sections line');
  clickEl(one(leftRow, 'vam-book-length-undo'));
  clickEl(one(mergedRow, 'vam-book-length-undo'));
  assert.equal(JSON.stringify(calls), '[["o1"],["o2"]]');
  assert.equal(one(leftRow, 'vam-book-length-undo').text, '放回來');
  assert.equal(one(mergedRow, 'vam-book-length-undo').text, '還原');
  const busy = draw(state(data()), { length: control(), undoStructure() {}, structureUndo: 'busy' });
  assert.ok(all(busy, 'vam-book-length-undo').length === 2 && all(busy, 'vam-book-length-undo').every(b => b.attrs.disabled === 'true'));
  assert.ok(texts(busy).includes('還原中，請稍候…'));
  const refused = draw(state(data()), { length: control(), undoStructure() {}, structureUndo: 'failed' });
  assert.ok(texts(refused).includes('還原沒有成功，心智圖已回到還原前的樣子。'));
  assert.ok(all(refused, 'vam-book-length-undo').every(b => !b.attrs.disabled), 'the owner can try again');
  assert.equal(all(draw(state(data()), { length: control() }), 'vam-book-length-undo').length, 0, 'no undo handler, no put back');
  const folded = draw(state(data()), { length: control({ expanded: false }) });
  assert.equal(all(folded, 'vam-book-length-groups').length, 0);
  assert.equal(one(folded, 'vam-book-length-toggle').attrs['aria-expanded'], 'false');
  assert.equal(all(folded, 'vam-book-length-line').length, 1, 'the line stays when folded');
});

test('length block: the thin-content line only when planned < requested; the done time only with lengthPlan.actual; no lengthPlan draws the old gate', () => {
  setUiLanguage('zh-TW');
  const { data, state, control, draw } = lengthCase();
  const thin = (plan) => all(draw(state(data({}, plan)), { length: control() }), 'vam-book-length-thin');
  assert.equal(thin({}).length, 0, 'no planned: no line');
  assert.equal(thin({ planned: 30 }).length, 0, 'planned equal to the request: no line');
  assert.equal(thin({ planned: 45 }).length, 0, 'planned above the request: no line');
  const short = thin({ planned: 10 });
  assert.equal(short.length, 1);
  assert.equal(short[0].text, '你選 30 分鐘；這張圖最多約夠 10 分鐘，內容少時會短很多');
  // done time
  const doneData = (plan = {}) => ({ ...data({}, plan), phase: 'done', status: 'running', planReview: undefined });
  const doneBar = d => draw(bundle.bookBarState(d, undefined, () => undefined));
  assert.ok(texts(doneBar(doneData({ actual: 27 }))).includes('讀完約 27 分鐘'));
  assert.equal(texts(doneBar(doneData())).some(x => x.startsWith('讀完約')), false);
  const noPlan = data(); delete noPlan.lengthPlan;
  assert.equal(texts(doneBar({ ...noPlan, phase: 'done', status: 'running', planReview: undefined })).some(x => x.startsWith('讀完約')), false);
  // a run without lengthPlan: no block, the same bar as before
  const plain = data(); delete plain.lengthPlan; delete plain.leftOut;
  const stOld = bundle.bookBarState(plain, undefined, () => undefined);
  assert.equal(stOld.length, undefined);
  assert.equal(all(draw(stOld, { length: control() }), 'vam-book-length').length, 0);
  assert.equal(JSON.stringify(state(plain, undefined)), JSON.stringify(stOld));
  // only the plan review shows it
  assert.equal(state(data({ planReview: undefined })).length, undefined);
});

test('length block: the archive wording only for a run whose structureEdit.archived holds that card', () => {
  setUiLanguage('zh-TW');
  const { data, state, draw } = lengthCase();
  const remove = (archived, withLength) => {
    const d = data({}, {}); delete d.lengthPlan; // the structure list (old gate) is where the wording lives
    d.structureEdit = { ...d.structureEdit, ...(archived ? { archived } : {}), undone: [] };
    d.structureEdit.applied = [d.structureEdit.applied[0]];
    return texts(draw(state(d, undefined), { undoStructure() {} })).filter(x => x.includes('Gamma'));
  };
  const text = list => list.join('|');
  assert.ok(text(remove({ c: 'Archive/Gamma.md' })).includes('移到封存'), 'an older run that parked the note');
  assert.equal(text(remove(undefined)).includes('封存'), false, 'a run without archived: stays on the map');
  assert.equal(text(remove({ other: 'Archive/Other.md' })).includes('移到封存'), false, 'archived holds another card only');
  assert.ok(text(remove(undefined)).includes('留在心智圖上'));
});

test('book words say what the program does (Sophia trial 2026-12-20): no promise the behaviour breaks, in all three languages', () => {
  const read = (lang, key, ...args) => { setUiLanguage(lang); return bundle.t(key, ...args); };
  for (const lang of ['zh-TW', 'zh-CN', 'en']) {
    // An empty whole-book field is decided by the plan, not filled from the grey example.
    assert.doesNotMatch(read(lang, 'ui.book_start_settings'), /不填就用它|leave a field empty to use it/, lang);
    // The per-chapter ceiling sits in the whole-book settings: there is no "Advanced settings" block.
    assert.doesNotMatch(read(lang, 'ui.book_start_length_smaller'), /進階設定|高级设置|Advanced settings/, lang);
    // Inside words and the retired engine: plain words.
    assert.doesNotMatch(read(lang, 'ui.book_kind_illustrated_desc'), /跟現在一樣|跟现在一样|Same as before/, lang);
    assert.doesNotMatch(read(lang, 'ui.book_v2_notice'), /新版|newer engine/, lang);
    // The plan title does not name a button the bar may not have.
    assert.doesNotMatch(read(lang, 'ui.book_plan_title_book'), /方向對|方向对|Direction is right/, lang);
    // The chat may be folded away: the hint does not say where it is.
    assert.doesNotMatch(read(lang, 'ui.book_bar_plan_hint'), /左邊|左边|on the left/, lang);
    // The must list is drawn above the sentence.
    assert.doesNotMatch(read(lang, 'ui.book_say_unfinished_sub'), /下面|下方|below/, lang);
    // The percentage counts steps: "100%" beside "not finished yet" must not read as a finished book.
    assert.match(read(lang, 'ui.book_foot_0', 100), /流程|steps/, lang);
    // Removing the book keeps the book's text on the cards, not the research they had; other book sections stay.
    for (const key of ['ui.book_remove_body', 'ui.book_abandon_body', 'ui.book_abandoned'])
      assert.doesNotMatch(read(lang, key), /全部保留|只拿掉了圖文書的提示框|只去掉了图文书的提示框|only the picture-book hint boxes were removed/, `${lang} ${key}`);
    assert.match(read(lang, 'ui.book_remove_body'), /不會變回寫書前|不会变回写书前|before the book does not come back/, lang);
    // One name for the rerun button.
    assert.equal(read(lang, 'ui.book_panel_rerun_card'), read(lang, 'ui.book_note_attention_rerun'), lang);
  }
  setUiLanguage('zh-TW');
});

test('fix again: one stop button while a round retries a chapter (Sophia trial 2026-12-20 showed two side by side; both stopped the same run)', () => {
  setUiLanguage('zh-TW');
  const stops = [];
  const draw = (data, progress) => {
    const bar = dom.element('div');
    bundle.renderBookBar(bar, bundle.bookBarState(data, progress, () => 'checked'), { stop: () => stops.push('stop'), resume() {}, addBudget() {}, confirmGate1() {}, openIssues() {} });
    return bar;
  };
  const round = { ...writingProgress, phase: 'done', again: { done: 0, total: 1 }, rerun: { nodeId: 'a', startedAt: 1 } };
  const bar = draw(aiData({ phase: 'done' }), round);
  assert.match(one(bar, 'vam-book-done-counts').text, /^AI 修正中 0 \/ 1・仍有問題 \d+$/);
  const buttons = all(bar, 'vam-book-stop');
  assert.equal(buttons.length, 1, 'the round and the chapter retried in it are one run: one stop');
  buttons[0].click();
  assert.deepEqual(stops, ['stop']);
  // A single-card rerun on a finished book (no round) keeps its own stop.
  assert.equal(all(draw(aiData({ phase: 'done' }), { ...round, again: undefined }), 'vam-book-stop').length, 1);
});

test('the one stop says what the book is about, read from the plan in the root\'s note file (it stands outside the card\'s text), and paints again once', async () => {
  const file = new S.obsidian.TFile('Notes/Book.md');
  let raw = '## 詳細內容\n\n<!-- visual-agent-map:detail:start -->\n\n<!-- visual-agent-map:detail:end -->\n\n> [!vam-book]- 全書企劃\n> ### 全書主線\n> 錢一直是大家的默契。後面還有。\n>\n> ### 編輯決定\n';
  let painted = 0;
  const app = { vault: { getAbstractFileByPath: path => (path === file.path ? file : null), cachedRead: async () => raw } };
  const bar = new bundle.BookBar({ app: () => app, closed: () => false, render: () => { painted++; }, canvas: () => ({}), contentEl: () => ({}) });
  assert.equal(bar.threadOf(file.path), undefined);
  await settle();
  assert.equal(painted, 1);
  assert.equal(bar.threadOf(file.path), '錢一直是大家的默契。後面還有。');
  await settle();
  assert.equal(painted, 1, 'the same text paints nothing');
  raw = raw.replace('默契', '約定');
  bar.threadOf(file.path);
  await settle();
  assert.equal(bar.threadOf(file.path), '錢一直是大家的約定。後面還有。');
  assert.equal(bar.threadOf('Notes/Other.md'), undefined, 'never the thread of another book');
});
