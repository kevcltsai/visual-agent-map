// Picture-book pipeline screen (03b): the top progress bar, the card labels, the toolbar entry and the refusal messages.
// Unit level on a stand-in DOM; the real Obsidian look (colors, narrow toolbar, focus ring) is UI evidence for the tester.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const support = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { loadSource } = require('./support-replay.cjs');

const root = path.resolve(__dirname, '..');
const MAP = 'Agent Workspace/Topics/map-bk1/Map.md';
const notices = [];
// The suggestion timeout is held so a test can fire it by hand; an <option> is a stand-in element like the real one (text, value).
const timers = { hold: false, held: [] };
class OptionStub { constructor(text, value) { const o = dom.element('option', { text }); o.optionValue = value; o.value = value; o.disabled = false; return o; } }
// One bundle, so the view, the screen parts and the language setting share one copy of the interface language.
const bundle = loadSource(`
export * from "./experiences/visual-map/book-pipeline-ui";
export { bookChapterCalls, bookWholeCalls, bookStartEstimate, bookStartEstimateText, bookSettingsPatch, BookStartModal, BOOK_SUGGEST_TIMEOUT_MS } from "./experiences/visual-map/book-pipeline-start-modal";
export { deletedChapterTitles, mentionedDeletedChapters, renderBookSettingsFields } from "./experiences/visual-map/book-pipeline-start-modal";
export { BookStepError } from "./core/steps/book-pipeline/base";
export { BookPipelineRunError, stepCounts } from "./experiences/visual-map/book-pipeline-run";
export { readBookPipeline } from "./core/book-pipeline/model";
export { fixAgainPlan } from "./core/book-pipeline/machine";
export { bookStructure } from "./core/book-pipeline/structure";
export { OPEN_ISSUES_MARKER } from "./core/book-pipeline/open-issues";
export { reviewEntries, putProgramCallout, collapseReviewCallouts, markReviewHandled } from "./experiences/visual-map/book-pipeline-review";
export { VisualAgentMapView } from "./experiences/visual-map/view";
export { setUiLanguage, t } from "./i18n";
`, { obsidian: { ...support.obsidian, Modal: dom.makeModal(), Notice: dom.makeNotice(notices), Component: class {}, MarkdownRenderChild: class {} } }, { createFragment: dom.createFragment, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, Option: OptionStub, window: { setTimeout: (fn, ms) => (ms === 20000 && timers.hold ? (timers.held.push(fn), 99) : setTimeout(fn, ms)), clearTimeout, setInterval, clearInterval } });
const { setUiLanguage, t: tr } = bundle;
const legacy = require('./support-legacy-boxes.cjs')(bundle);
const { OPEN_ISSUES_MARKER } = bundle;
const ui = bundle, runModule = bundle, model = bundle, bundleStart = bundle;
const flat = text => text.replace(/\s+/g, ' ');
const view_ts = flat(fs.readFileSync(path.join(root, 'experiences/visual-map/view.ts'), 'utf8'));
const main_ts = fs.readFileSync(path.join(root, 'main.ts'), 'utf8');
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const lang = language => { setUiLanguage(language); };
const texts = el => dom.findAll(el, i => i.text).map(i => i.text);
const bookData = (over = {}) => ({
  v: 1, runId: 'r1', phase: 'writing', status: 'running', order: ['a', 'b', 'c', 'd'], globalPlanned: true, attempts: { global: 1 }, revisions: {},
  budget: { used: 12, limit: 300 }, revision: 1, startedAt: '2026-11-17T00:00:00.000Z', phaseStartedAt: '2026-11-17T00:00:00.000Z', ...over
});
const progress = (over = {}) => ({
  runId: 'r1', phase: 'writing', status: 'running', active: true, total: 4,
  counts: { pending: 0, planned: 1, written: 1, checked: 1, 'needs-review': 1 }, budget: { used: 12, limit: 300 },
  startedAt: '2026-11-17T00:00:00.000Z', phaseStartedAt: '2026-11-17T00:00:00.000Z', ...over
});
const noStage = () => undefined;
const calls = () => { const log = []; return { log, actions: { stop: () => log.push('stop'), resume: () => log.push('resume'), addBudget: () => log.push('add'), confirmGate1: () => log.push('confirm') } }; };
const draw = (data, prog, stageOf = noStage, withRestart = false) => {
  const parent = dom.element('div');
  const c = calls();
  if (withRestart) c.actions.restart = () => c.log.push('restart');
  const state = ui.bookBarState(data, prog, stageOf);
  const bar = ui.renderBookBar(parent, state, c.actions);
  return { parent, bar, state, ...c };
};
const buttonsOf = bar => dom.findAll(bar, i => i.tag === 'button');
const track = bar => dom.find(bar, i => i.attrs.role === 'progressbar');

test('bar: running writing phase shows the phase, one plain sentence with the progress, a stop button and a progressbar with aria values and a text alternative; no stage list', () => {
  lang('zh-TW');
  const d = draw(bookData(), progress({ current: [{ nodeId: 'a', step: 'proof', startedAt: 1 }] }));
  assert.equal(d.bar.attrs.role, 'group');
  assert.ok(texts(d.bar).includes('圖文書：寫作、找圖與校對中'));
  assert.equal(dom.findAll(d.bar, i => i.tag === 'li').length, 0, 'no five-stage list');
  assert.equal(dom.find(d.bar, i => i.cls.includes('vam-book-now-text')).text, '寫作中 · 已完成 2/4 章');
  assert.equal(dom.find(d.bar, i => i.cls.includes('vam-book-now-at')).text, '正在寫第 1 章');
  const t = track(d.bar);
  // The fill counts finished chapters only (proofread + needs a person): 1 checked + 1 needs-review.
  assert.deepEqual([t.attrs['aria-valuemin'], t.attrs['aria-valuemax'], t.attrs['aria-valuenow']], ['0', '4', '2']);
  assert.equal(t.attrs['aria-valuetext'], '寫作中 · 已完成 2/4 章，正在寫第 1 章');
  assert.deepEqual(buttonsOf(d.bar).map(b => b.text), ['停止']);
  const segs = dom.findAll(t, i => i.cls.includes('vam-book-seg'));
  assert.equal(segs.length, 2, 'only finished chapters fill the track: no planned or written segment');
  assert.ok(segs.every(seg => /is-checked|is-needs-review/.test(seg.cls)), JSON.stringify(segs.map(seg => seg.cls)));
  assert.ok(!segs.some(seg => /is-planned|is-written/.test(seg.cls)));
  assert.equal(dom.findAll(d.bar, i => (i.cls ?? '').includes('mod-warning')).length, 0, 'stop is no longer a warning button');
  buttonsOf(d.bar)[0].click();
  assert.deepEqual(d.log, ['stop']);
  assert.equal(dom.findAll(d.bar, i => /分鐘/.test(i.text ?? '')).length, 0, 'no remaining-time number in stage 1');
  assert.ok(!texts(d.bar).some(x => /全書企劃|逐章企劃|找圖 |校對 \d/.test(x)), JSON.stringify(texts(d.bar)));
});

test('bar: every phase and status has its own words (zh-TW, en, zh-CN); gate 2 and a gate 1 without a plan review read as writing', () => {
  const words = {
    'zh-TW': { planning: '圖文書：企劃中', gate1: '圖文書：全書企劃好了，看方向對不對', writing: '圖文書：寫作、找圖與校對中', done: '圖文書：已完成', stopped: '圖文書：已停止', budget: '圖文書：額度用完' },
    en: { planning: 'Picture book: Planning', gate1: 'Picture book: Whole-book plan ready, check the direction', writing: 'Picture book: Writing, finding pictures and proofreading', done: 'Picture book: Finished', stopped: 'Picture book: Stopped', budget: 'Picture book: Call budget used up' },
    'zh-CN': { planning: '图文书：企划中', gate1: '图文书：全书企划好了，看方向对不对', writing: '图文书：写作、找图与校对中', done: '图文书：已完成', stopped: '图文书：已停止', budget: '图文书：额度用完' }
  };
  for (const [language, expected] of Object.entries(words)) {
    lang(language);
    for (const phase of ['planning', 'gate1', 'writing', 'gate2']) {
      const over = phase === 'gate1' ? { phase, planReview: true, trial: ['a'] } : { phase };
      assert.equal(ui.bookTitleText(ui.bookBarState(bookData(over), progress({ phase }), noStage)), expected[phase === 'gate2' ? 'writing' : phase], `${language} ${phase}`);
    }
    assert.equal(ui.bookTitleText(ui.bookBarState(bookData({ phase: 'gate1', trial: ['a'] }), progress({ phase: 'gate1' }), noStage)), expected.writing, `${language} gate1 without a plan review`);
    assert.equal(ui.bookTitleText(ui.bookBarState(bookData({ phase: 'done' }), undefined, noStage)), expected.done, `${language} done`);
    assert.equal(ui.bookTitleText(ui.bookBarState(bookData({ status: 'stopped' }), progress({ status: 'stopped', active: false }), noStage)), expected.stopped);
    assert.equal(ui.bookTitleText(ui.bookBarState(bookData(), progress({ status: 'stopped', active: false, pauseReason: 'budget' }), noStage)), expected.budget);
  }
  lang('zh-TW');
});

test('bar: a stopped run says stopped, names the phase, and offers "continue from where it stopped" (which calls resume)', () => {
  lang('zh-TW');
  const d = draw(bookData({ status: 'stopped' }), progress({ status: 'stopped', active: false }));
  assert.ok(texts(d.bar).includes('圖文書：已停止'));
  assert.ok(texts(d.bar).includes('已停止 · 完成 2/4 章'), 'finished = proofread + needs a person, no phase name');
  assert.ok(!texts(d.bar).some(x => x.includes('停在')), 'the old "stopped in the … phase" line is gone');
  assert.equal(dom.findAll(d.bar, i => (i.cls ?? '').includes('mod-warning')).length, 0);
  assert.equal(track(d.bar).attrs['aria-valuenow'], '2');
  assert.deepEqual(buttonsOf(d.bar).map(b => b.text), ['從停處繼續']);
  buttonsOf(d.bar)[0].click();
  assert.deepEqual(d.log, ['resume']);
});

test('bar: after a reload the runner knows nothing; a saved "running" with nothing driving it reads as stopped, counts come from the cards', () => {
  lang('zh-TW');
  const stages = { a: 'checked', b: 'checked', c: 'written' };
  const d = draw(bookData(), undefined, id => stages[id]);
  assert.ok(texts(d.bar).includes('圖文書：已停止'));
  assert.deepEqual([d.state.counts.checked, d.state.counts.written, d.state.counts.pending, d.state.total], [2, 1, 1, 4]);
  assert.deepEqual(buttonsOf(d.bar).map(b => b.text), ['從停處繼續']);
  const saved = draw(bookData({ status: 'stopped', pauseReason: 'budget' }), undefined, noStage);
  assert.equal(saved.state.mode, 'budget');
});

test('bar: budget exhausted shows the used-up line with "add 100" and "stop"; add 100 resumes with the extra', () => {
  lang('zh-TW');
  const d = draw(bookData({ status: 'stopped', pauseReason: 'budget' }), progress({ status: 'stopped', active: false, pauseReason: 'budget', budget: { used: 300, limit: 300 } }));
  assert.ok(texts(d.bar).includes('額度用完：已用 300／300 次'));
  assert.deepEqual(buttonsOf(d.bar).map(b => b.text), ['再加 100 次', '停止']);
  buttonsOf(d.bar)[0].click(); buttonsOf(d.bar)[1].click();
  assert.deepEqual(d.log, ['add', 'stop']);
});

test('bar: at gate 1 the confirm button shows (and calls confirmGate1); not in other phases', () => {
  lang('zh-TW');
  const gate = draw(bookData({ phase: 'gate1', planReview: true }), progress({ phase: 'gate1', active: false }));
  assert.ok(buttonsOf(gate.bar).some(b => b.text === '方向對，開始寫'));
  assert.ok(texts(gate.bar).includes('圖文書：全書企劃好了，看方向對不對'));
  buttonsOf(gate.bar).find(b => b.text === '方向對，開始寫').click();
  assert.deepEqual(gate.log, ['confirm']);
  for (const phase of ['planning', 'writing', 'gate2'])
    assert.ok(!buttonsOf(draw(bookData({ phase }), progress({ phase })).bar).some(b => b.text === '方向對，開始寫'), phase);
  assert.ok(!buttonsOf(draw(bookData({ phase: 'gate1' }), progress({ phase: 'gate1' })).bar).some(b => b.text === '方向對，開始寫'), 'a gate 1 without a plan review is writing');
});

test('bar: a bar with nothing finished still has valid aria values (total 0 does not divide)', () => {
  const d = draw(bookData({ order: [] }), progress({ total: 0, counts: { pending: 0, planned: 0, written: 0, checked: 0, 'needs-review': 0 } }));
  const t = track(d.bar);
  assert.deepEqual([t.attrs['aria-valuemax'], t.attrs['aria-valuenow']], ['0', '0']);
  assert.equal(dom.findAll(t, i => i.cls.includes('vam-book-seg')).length, 0);
});

test('gate press cancelled while waiting: the sentence is about the gate button, not about notes', () => {
  for (const language of ['zh-TW', 'en', 'zh-CN']) {
    lang(language);
    const text = ui.bookRefusalText(new runModule.BookPipelineRunError('gate_cancelled'));
    assert.notEqual(text, ui.bookRefusalText(new runModule.BookPipelineRunError('cancelled')), language);
    assert.ok(!/備註|备注|notes/.test(text), `${language}: ${text}`);
  }
});

test('bar: while a gate press waits for the ending drive, a plain waiting line shows; otherwise none', () => {
  lang('zh-TW');
  const on = draw(bookData({ phase: 'gate1', status: 'running' }), progress({ phase: 'gate1', gateWaiting: true }));
  const off = draw(bookData({ phase: 'gate1', status: 'running' }), progress({ phase: 'gate1' }));
  assert.ok(dom.findAll(on.bar, i => (i.cls ?? '').includes('vam-book-gate-waiting')).length === 1);
  assert.ok(dom.findAll(on.bar, i => i.text === '正在收尾上一步，好了就套用你剛按的按鍵。').length === 1);
  assert.equal(dom.findAll(off.bar, i => (i.cls ?? '').includes('vam-book-gate-waiting')).length, 0);
});

test('write failed: author_failed has its own plain sentence that says the card is unchanged and keeps the failure words', () => {
  for (const [language, unchanged] of [['zh-TW', /維持原樣/], ['zh-CN', /保持原样/], ['en', /unchanged/]]) {
    lang(language);
    const text = ui.bookIssueText('write failed: author_failed');
    assert.match(text, unchanged, language);
  }
  lang('zh-TW');
  assert.match(ui.bookIssueText('write failed: author_failed'), /寫作呼叫失敗/);
});

test('paint: the partial repaint of loaded cards computes the book structure once for the batch, like the full paint', () => {
  const at = view_ts.indexOf('private rebuildLoadedCards(');
  const body = view_ts.slice(at, view_ts.indexOf('this.drawEdges()', at));
  assert.match(body, /this\.paintBookStructure = \{ value: this\.bookStructureNow\(\) \}/);
  assert.match(body, /this\.paintBookStructure = null/);
});

test('refusal text: every refusal code has a Chinese sentence in all three languages; unknown errors get the generic line; nothing throws', async () => {
  const codes = ['busy', 'blocked', 'root', 'exists', 'unusable', 'missing', 'finished', 'budget', 'disposed', 'unreadable', 'not_gate1', 'gate_cancelled'];
  for (const language of ['zh-TW', 'en', 'zh-CN']) {
    lang(language);
    const seen = new Set();
    for (const code of codes) {
      const text = ui.bookRefusalText(new runModule.BookPipelineRunError(code));
      assert.ok(text && !text.startsWith('ui.'), `${language} ${code}`);
      seen.add(text);
    }
    assert.equal(seen.size, codes.length, `${language}: one sentence per code`);
  }
  lang('zh-TW');
  assert.equal(ui.bookRefusalText(new Error('boom')), '圖文書流水線無法執行：執行失敗');
  assert.equal(ui.bookRefusalText('weird'), '圖文書流水線無法執行：執行失敗');
  for (const language of ['zh-TW', 'en', 'zh-CN']) {
    lang(language);
    const raw = 'Paragraph rewrite refused: new character';
    for (const error of [new bundle.BookStepError(raw), new Error(raw), raw]) {
      const text = ui.bookRefusalText(error);
      assert.ok(!/refused|character|ui\./.test(text), `${language}: no raw message in "${text}"`);
    }
    assert.notEqual(ui.bookErrorReason(new bundle.BookStepError('x')), ui.bookErrorReason(new Error('x')));
  }
  lang('zh-TW');
  const messages = [];
  await ui.runBookEntry(() => Promise.reject(new runModule.BookPipelineRunError('root')), m => messages.push(m));
  await ui.runBookEntry(() => Promise.resolve(), m => messages.push(m));
  assert.equal(messages.length, 1);
  assert.match(messages[0], /根議題/);
});

test('issue text: neutral codes become Chinese reasons; unknown codes get the generic sentence', () => {
  lang('zh-TW');
  assert.equal(ui.bookIssueText('write failed: invalid_reply'), '寫作失敗：AI 回覆格式不符');
  assert.equal(ui.bookIssueText('plan failed: failed'), '企劃失敗：執行失敗');
  assert.equal(ui.bookIssueText('proof failed: no_open_page'), '校對時一個來源頁都打不開，無法核對。請按「重跑這張」，或打開卡片自己查證。');
  assert.equal(ui.bookIssueText('proof failed: no_body'), '這張卡還沒有正文，沒東西可校對。請按「重跑這張」重寫，或打開卡片自己補上內文。');
  assert.equal(ui.bookIssueText('write failed: no_body'), 'AI 這次沒寫出正文，卡片維持原樣。請按「重跑這張」再寫一次。');
  for (const code of ['no_body', 'empty_list', 'unparsable', 'missing_item', 'duplicate_item', 'unknown_item', 'no_open_page', 'invalid_reply', 'failed']) { const text = ui.bookIssueText(`proof failed: ${code}`); assert.ok(!/校對失敗|地圖|[a-z]+_[a-z]+/.test(text), `${code}: ${text}`); assert.ok(text.includes('這張'), code); }
  assert.equal(ui.bookIssueText('proof unmet: C1 C3'), '校對未達成項目：C1 C3');
  const generic = '需要人工查看（原因代碼無法辨識）。';
  for (const unknown of ['write failed: brand_new_code', 'something else', '', 'write failed: __proto__', 'proof failed: constructor']) assert.equal(ui.bookIssueText(unknown), generic, unknown);
});

test('issue text: every code the runner, the proof and the author wiring can produce has its own sentence in all three languages', () => {
  const codes = ['missing', 'card_removed', 'backup_failed', 'discarded', 'empty_list', 'no_body', 'invalid_reply', 'invalid_step', 'failed', 'author_failed', 'unparsable', 'missing_item', 'duplicate_item', 'unknown_item', 'no_open_page', 'all_facts_unverified', 'unsafe_body', 'no_view', 'fix_no_edits', 'fix_lost_text'];
  for (const language of ['zh-TW', 'zh-CN', 'en']) {
    lang(language);
    const generic = ui.bookIssueText('write failed: brand_new_code');
    for (const code of codes) assert.notEqual(ui.bookIssueText(`write failed: ${code}`), generic, `${language} ${code}`);
  }
});

test('card view: five stage labels and four role labels, each with words; a card with no stage reads "to plan"', () => {
  lang('zh-TW');
  const stages = { undefined: '待企劃', planned: '已企劃', written: '已寫', checked: '已校', 'needs-review': '需人看' };
  for (const [stage, text] of Object.entries(stages)) assert.equal(ui.bookCardView({ pipelineStage: stage === 'undefined' ? undefined : stage }).stageText, text);
  const roles = { intro: '導讀', body: '本文', gallery: '素材導覽', closing: '收尾' };
  for (const [role, text] of Object.entries(roles)) assert.equal(ui.bookCardView({ bookRole: role }).roleText, text);
  assert.equal(ui.bookCardView({ bookRole: 'weird' }).roleText, undefined);
  assert.equal(ui.bookCardView({ pipelineStage: 'bogus' }).stage, 'pending');
});

test('card view: summary prefix follows the stage; the reason shows only on needs-review cards', () => {
  lang('zh-TW');
  assert.equal(ui.bookCardView({}).summaryPrefix, undefined);
  assert.equal(ui.bookCardView({ pipelineStage: 'planned' }).summaryPrefix, '本章會講：');
  for (const stage of ['written', 'checked', 'needs-review']) assert.equal(ui.bookCardView({ pipelineStage: stage }).summaryPrefix, '實際講了：');
  assert.equal(ui.bookCardView({ pipelineStage: 'needs-review', pipelineIssue: 'proof unmet: C1' }).issueText, '需人看：校對未達成項目：C1');
  assert.equal(ui.bookCardView({ pipelineStage: 'checked', pipelineIssue: 'write failed: failed' }).issueText, undefined);
  assert.equal(ui.bookCardView({ pipelineStage: 'needs-review' }).issueText, undefined, 'no issue text, no line');
});

test('card labels: dot-and-word state beside a role tag; the writing state shows "writing" with a clock and no stage chip', () => {
  lang('zh-TW');
  const header = dom.element('div');
  ui.renderBookCardLabels(header, ui.bookCardView({ pipelineStage: 'checked', bookRole: 'body' }));
  const [state, role] = header.children;
  assert.deepEqual([state.cls, state.text, role.cls, role.text], ['vam-status vam-book-state is-checked', '已校', 'vam-book-role', '本文']);
  const writingHeader = dom.element('div');
  let tracked = null;
  ui.renderBookCardLabels(writingHeader, ui.bookCardView({ pipelineStage: 'planned', bookRole: 'gallery' }), { track: el => { tracked = el; el.setText('0:42'); } });
  const chip = writingHeader.children[0];
  assert.match(chip.cls, /vam-status-running/);
  assert.equal(chip.children[0].text, '寫作中');
  assert.equal(tracked.text, '0:42');
  assert.equal(tracked.attrs['aria-hidden'], 'true', 'the clock is not read out each second');
  assert.equal(writingHeader.children[1].text, '素材導覽');
});

// ---- the view: a real renderNode on a fake vault, with and without bookPipeline ----
async function harness({ book, stages = {}, issue, phase }) {
  const { repo, app } = support.fixture('zh-TW', { linkIndex: true });
  const settings = { ...support.DEFAULT_SETTINGS, language: 'zh-TW', cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  const mapDoc = { id: 'map-bk1', title: 'BK', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-bk1');
  const ids = {};
  for (const [key, parent] of [['root', null], ['a', 'root'], ['b', 'root']]) {
    const created = await repo.createNote(key, 'gpt-6-luna', mapDoc, MAP, 'workspace', { summary: `summary of ${key}` });
    Object.assign(created, { parentId: parent ? ids[parent] : null, x: 0, y: mapDoc.nodes.length * 100 });
    mapDoc.nodes.push(created); ids[key] = created.id;
  }
  if (book) mapDoc.bookPipeline = bookData({ order: [ids.root, ids.a, ids.b], ...(phase ? { phase } : {}) });
  await app.vault.create(MAP, support.core.serializeMap(mapDoc));
  await repo.rebuildDerivedData();
  notices.length = 0;
  setUiLanguage('zh-TW');
  const { VisualAgentMapView } = bundle;
  const entries = [];
  const ctl = { calls: [], saves: [], impl: async () => ({}) };
  const plugin = support.withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), pendingSuggestions: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    mutate: work => Promise.resolve().then(work),
    getBookPipelineProgress: () => undefined,
    argumentRuns: { isRunning: () => false },
    modelLabel: model => `M:${model}`,
    availableModels: () => ['claude:sonnet', 'claude:opus', 'claude:haiku'],
    saveSettings: async () => { ctl.saves.push({ ...settings }); },
    suggestBookSettings: (input, signal) => { ctl.calls.push({ input, signal }); return ctl.impl(input, signal); },
    startBookPipeline: async (p, o) => { entries.push(o ? ['start', p, o] : ['start', p]); },
    stopBookPipeline: async p => { entries.push(['stop', p]); },
    resumeBookPipeline: async (p, o) => { entries.push(['resume', p, o]); },
    confirmBookGate1: async p => { entries.push(['confirm', p]); },
    abandonBookPipeline: async p => { entries.push(['abandon', p]); },
    fixBookAgain: async p => { entries.push(['again', p]); }
  });
  support.attachTopicRuns(plugin);
  const view = new VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.stageEl = dom.element('div'); view.contentEl = dom.element('div');
  view.focusNode = () => {}; view.openDetails = () => {}; view.labelCard = () => {};
  view.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  await view.hydrate();
  for (const [key, stage] of Object.entries(stages)) Object.assign(view.notes.get(ids[key]), { pipelineStage: stage, bookRole: key === 'root' ? 'intro' : 'body', ...(stage === 'needs-review' ? { pipelineIssue: issue } : {}) });
  view.render = () => { view.rendered = (view.rendered ?? 0) + 1; };
  view.selection.moveTabStop(view.defaultTabStop(view.map.nodes));
  const paint = () => { view.stageEl = dom.element('div'); view.cardEls.clear(); for (const n of view.map.nodes) view.renderNode(n); return view.stageEl; };
  return { view, ids, paint, entries, notices, plugin, ctl };
}
/** The toolbar entry opens the start card; pressing its Start button runs the entry. */
async function startFromCard(h) {
  await h.view.startBookPipelineFromUi();
  const modal = h.view.bookStartModal;
  assert.ok(modal?.isOpen, 'the start card is open');
  dom.findAll(modal.modalEl, i => i.tag === 'button').find(b => b.text === '開始').click();
  await dom.tick();
}
const cardClasses = stage => new Set(dom.findAll(stage, () => true).flatMap(i => i.classes));

test('view: a map without bookPipeline draws no new element on any card, even when a note carries pipeline fields', async () => {
  const h = await harness({ book: false, stages: { a: 'checked', b: 'needs-review' }, issue: 'write failed: failed' });
  const classes = cardClasses(h.paint());
  for (const name of classes) assert.ok(!/book/.test(name), name);
  assert.equal(dom.findAll(h.view.stageEl, i => (i.text ?? '').includes('實際講了')).length, 0);
  assert.equal(dom.find(h.view.stageEl, i => i.cls.includes('vam-card-book-issue')), undefined);
  const toolbar = dom.element('div');
  h.view.renderBookPipelineBar(toolbar);
  assert.equal(toolbar.children.length, 0);
});

test('view: an unreadable bookPipeline key draws no bar and no labels (the entries refuse it with a message)', async () => {
  const h = await harness({ book: true, stages: { a: 'checked' } });
  h.view.map = { ...h.view.map, bookPipeline: { v: 99 } };
  const toolbar = dom.element('div');
  h.view.renderBookPipelineBar(toolbar);
  assert.equal(toolbar.children.length, 0);
  assert.equal(dom.find(h.paint(), i => i.cls.includes('vam-book-state')), undefined);
});

test('toolbar button is a primary button beside the map actions and the command has the same name (source)', () => {
  assert.match(view_ts, /headerActions\.createEl\("button", \{ cls: "mod-cta vam-book-button", text: t\("ui\.book_button"\) \}\)/);
  assert.match(view_ts, /bookButton\.addEventListener\("click", \(\) => void this\.startBookPipelineFromUi\(\)\)/);
  assert.match(main_ts, /addLocalizedCommand\("book-pipeline", "ui\.command_book_pipeline"/);
  for (const language of ['zh-TW', 'en', 'zh-CN']) {
    setUiLanguage(language);
    assert.equal(tr('ui.command_book_pipeline'), tr('ui.book_button'));
  }
  lang('zh-TW');
});

test('styles: the bar wraps full width inside the toolbar, buttons are focus-visible, colors are theme variables, no !important', () => {
  const book = css.slice(css.indexOf('/* Picture-book pipeline (03b)'));
  assert.match(book, /\.vam-book-bar \{[^}]*flex: 1 1 100%/);
  assert.match(book, /\.vam-book-bar-top \{[^}]*flex-wrap: wrap/);
  assert.match(book, /\.vam-book-bar button:focus-visible/);
  assert.match(book, /\.vam-book-button:focus-visible/);
  assert.ok(!/!important/.test(book));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(book) && !/rgb\(/.test(book), 'no hard-coded colors');
});

test('the model reads the saved key the bar relies on', () => {
  assert.equal(model.readBookPipeline({ bookPipeline: bookData() }).kind, 'usable');
});

test('bar: a run that stopped by itself shows the reason in words (three languages) and a retry button, never the raw code; an owner stop does not', () => {
  const expected = { 'zh-TW': ['停在「企劃中」階段：AI 回覆格式不符，重試多次仍失敗', '重試'], en: ['Stopped in the Planning phase: The AI reply did not fit the format after several tries', 'Retry'], 'zh-CN': ['停在“企划中”阶段：AI 回复格式不符，重试多次仍失败', '重试'] };
  for (const [language, [line, retry]] of Object.entries(expected)) {
    lang(language);
    const data = bookData({ phase: 'planning', status: 'stopped', pauseReason: 'failed', failureCode: 'invalid_reply', globalPlanned: false });
    for (const prog of [undefined, progress({ phase: 'planning', status: 'stopped', active: false, pauseReason: 'failed', failureCode: 'invalid_reply' })]) {
      const d = draw(data, prog);
      assert.ok(texts(d.bar).includes(line), `${language} ${line}`);
      assert.deepEqual(buttonsOf(d.bar).map(b => b.text), [retry]);
      assert.equal(texts(d.bar).some(x => x.includes('invalid_reply')), false);
      buttonsOf(d.bar)[0].click();
      assert.deepEqual(d.log, ['resume']);
    }
  }
  lang('zh-TW');
  assert.match(ui.bookFailureText('internal_TypeError'), /未預期/);
  const plainStop = draw(bookData({ phase: 'planning', status: 'stopped' }), undefined);
  assert.deepEqual(buttonsOf(plainStop.bar).map(b => b.text), ['從停處繼續']);
});

test('model: failureCode must be a neutral code; a pauseReason of failed is readable', () => {
  assert.equal(model.readBookPipeline({ bookPipeline: bookData({ status: 'stopped', pauseReason: 'failed', failureCode: 'backup_failed' }) }).kind, 'usable');
  assert.equal(model.readBookPipeline({ bookPipeline: bookData({ status: 'stopped', pauseReason: 'failed', failureCode: 'has space' }) }).kind, 'unusable');
  assert.equal(model.readBookPipeline({ bookPipeline: bookData({ pauseReason: 'other' }) }).kind, 'unusable');
});

test('a checked card with unmet structure items shows only a small count; a checked card without them, and a malformed issue, show nothing', () => {
  setUiLanguage('zh-TW');
  assert.equal(ui.bookCardView({ pipelineStage: 'checked', pipelineIssue: 'image notice: image_3 image_6_mismatch' }).issueText, '通過，2 處可留意');
  assert.equal(ui.bookCardView({ pipelineStage: 'checked', pipelineIssue: 'structure unmet: C2 C3' }).issueText, '結構 2 項未達成');
  assert.equal(ui.bookCardView({ pipelineStage: 'checked' }).issueText, undefined);
  assert.equal(ui.bookCardView({ pipelineStage: 'checked', pipelineIssue: 'whatever <b>' }).issueText, undefined);
  assert.equal(ui.bookCardView({ pipelineStage: 'written', pipelineIssue: 'structure unmet: C2' }).issueText, undefined);
});

test('slots: a card with only picture problems shows "n spots worth a look", not "structure n unmet"; real structure items stay counted apart', () => {
  setUiLanguage('zh-TW');
  assert.equal(ui.bookCardView({ pipelineStage: 'checked', pipelineIssue: 'structure unmet: image_1 image_count' }).issueText, '通過，2 處可留意');
  assert.equal(ui.bookCardView({ pipelineStage: 'checked', pipelineIssue: 'structure unmet: C2 C3' }).issueText, '結構 2 項未達成');
  assert.equal(ui.bookCardView({ pipelineStage: 'checked', pipelineIssue: 'structure unmet: C2 image_1 image_marker' }).issueText, '結構 1 項未達成；2 處可留意');
  setUiLanguage('en');
  assert.equal(ui.bookCardView({ pipelineStage: 'checked', pipelineIssue: 'structure unmet: image_1' }).issueText, 'Passed, 1 spot(s) worth a look');
  setUiLanguage('zh-CN');
  assert.equal(ui.bookCardView({ pipelineStage: 'checked', pipelineIssue: 'structure unmet: image_1' }).issueText, '通过，1 处可留意');
  setUiLanguage('zh-TW');
});

test('bar: a saved done of the same run is final even when the runner record still says gate2', () => {
  const state = ui.bookBarState(bookData({ phase: 'done', status: 'running' }), progress({ phase: 'gate2', active: false }), noStage);
  assert.equal(state.phase, 'done'); assert.equal(state.mode, 'done');
  assert.equal(ui.bookBarState(bookData({ phase: 'done' }), progress({ runId: 'r2', phase: 'planning' }), noStage).phase, 'planning', 'a newer run is not hidden');
});

// ---- T3: the start card and the plain-words progress ----
const openCard = async h => { await h.view.startBookPipelineFromUi(); return h.view.bookStartModal; };
const cardButton = (modal, text) => dom.findAll(modal.modalEl, i => i.tag === 'button').find(b => b.text === text);
const rootPath = h => h.view.map.nodes.find(n => n.id === h.ids.root).path;

/** Shown on screen as far as a stand-in DOM can tell: no ancestor is hidden or a closed <details>. The real computed style is checked live. */
const shown = el => { for (let n = el; n; n = n.parent) if (n.hidden || (n.tag === 'details' && !n.open)) return false; return true; };
const field = (modal, label) => dom.findAll(modal.modalEl, i => i.tag === 'textarea').find(f => f.attrs['aria-label'] === label);

test('start: a map with a root and no chapter cards opens no card; the entry gives its plain refusal', async () => {
  const h = await harness({ book: false });
  h.view.map.nodes = h.view.map.nodes.filter(n => n.id === h.ids.root);
  await h.view.startBookPipelineFromUi();
  assert.equal(h.view.bookStartModal, null);
  assert.equal(h.entries.length, 1);
});

// ---- the start card's grey suggestions (T1 P1b) ----
const SUGGEST = { reader: '對心理學有興趣的一般大人', goal: '能用日常例子說出主要概念', angle: '從日常現象進到理論', tone: '親切、少用術語', length: '約 1,500 字', style: '先舉例，再說概念' };
const pending = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

test('suggestions: the patch helper keeps typed text over a suggestion and ignores suggestions for a cleared prefilled field', () => {
  const s = bundleStart;
  assert.equal(JSON.stringify(s.bookSettingsPatch({}, { reader: '', tone: ' x ' }, { reader: 'R', tone: 'T', goal: 'G' })), JSON.stringify({ reader: 'R', tone: 'x' }));
  assert.equal(JSON.stringify(s.bookSettingsPatch({ tone: 'warm' }, { tone: '' }, { tone: 'T' })), JSON.stringify({ tone: null }));
  assert.equal(JSON.stringify(s.bookSettingsPatch({}, { reader: '' }, { reader: 'a\nb' })), JSON.stringify({ reader: 'a b' }));
});

test('start card: the estimate counts every step of a chapter (plan, write and its one automatic redo, two expand passes, two picture searches each with a language retry, the author check, the AI proofread with its fix rounds) and the whole-book layer', () => {
  const start = bundleStart;
  assert.equal(JSON.stringify(start.bookChapterCalls()), JSON.stringify({ plan: 1, write: 4, images: 4, look: 3, diagram: 1, proof: 2, aiProof: 5 }));
  const per = start.bookChapterCalls();
  assert.equal(per.plan + per.write + per.images + per.look + per.diagram + per.proof + per.aiProof, 20, 'at most 20 calls a chapter (only the first write searches for pictures; at most 3 looks; one diagram call)');
  assert.equal(start.bookWholeCalls(3), 7, 'three cards: one more call, the chief editor\'s pass over the plans');
  assert.equal(start.bookWholeCalls(2), 6, 'the whole-book plan, the whole-book AI proofread and 2 x (fix + re-check)');
  assert.equal(start.bookWholeCalls(1), 1, 'one chapter: nothing to compare across chapters');
  assert.equal(start.bookStartEstimate(10, 4).calls, 207, '7 + 20 x 10 (the covers add nothing: the real maximum)');
  assert.equal(start.bookStartEstimate(10, 10).calls, 207, 'the trial size does not change the calls (no second trial fix round)');
  assert.equal(start.bookStartEstimate(2, 2).calls, 46);
  assert.equal(start.bookStartEstimate(1, 1).calls, 21, 'one card: 1 + 20, no whole-book proofread');
  assert.equal(start.bookStartEstimate(15, 3).calls, 307, 'the worst case of 15 cards is above the 300 limit: the run pauses there, and the card says so');
  assert.equal(start.bookStartEstimate(15, 3).limit, 300);
  assert.equal(start.bookStartEstimate(20, 99).calls, start.bookStartEstimate(20, 20).calls, 'a trial cannot be larger than the book');
  // Time: the 20 s plan, the trial round and three rounds of five, each card plan + 2 x (write + author check) + 2 searches + 2 expand writes + the AI
  // proofread (1 check + 2 x (fix as a write + check); an assumption, not measured), then the whole-book AI proofread the same way.
  const owner = { plan: 'claude:opus', write: 'claude:sonnet', images: 'claude:haiku', proof: 'claude:sonnet' };
  const aiProof = 19 + 2 * (63 + 19);
  const perCard = 20 + 2 * (63 + 19) + 2 * 55 + 3 * 55 + 2 * 63 + aiProof; // 3 picture looks timed like a picture call
  assert.equal(start.bookStartEstimate(15, 3, owner).seconds, 20 + 20 + 4 * perCard + aiProof);
  assert.equal(start.bookStartEstimate(15, 3).seconds, 20 + 20 + 4 * perCard + aiProof, 'no models: the measured ones');
  // Another model scales its step: Sonnet for pictures doubles the picture time.
  assert.equal(start.bookStartEstimate(1, 3, { ...owner, images: 'claude:sonnet' }).seconds, 20 + 20 + 2 * (63 + 19) + 2 * 110 + 3 * 110 + 2 * 63 + aiProof);
  assert.equal(JSON.stringify(start.bookStartEstimate(0, 3)), JSON.stringify({ cards: 0, calls: 1, limit: 300, seconds: 20 }));
  // The chief editor's one pass over the plans (three cards or more) is timed like one plan call; below three cards it adds nothing (two cards: none).
  assert.equal(start.bookStartEstimate(3, 3, owner).seconds - start.bookStartEstimate(2, 2, owner).seconds, 20, 'a third card adds the plan edit (same rounds) and nothing else');
  // Rounds: the trial in rounds of five, then the rest in rounds of five (BOOK_POOL = 5).
  assert.equal(start.bookStartEstimate(10, 4, owner).seconds, 20 + 20 + (1 + 2) * perCard + aiProof, '4 trial cards: 1 round; 6 more: 2 rounds');
  assert.equal(start.bookStartEstimate(10, 10, owner).seconds, 20 + 20 + 2 * perCard + aiProof, '10 trial cards: 2 rounds');
  lang('zh-TW');
  assert.equal(start.bookStartEstimateText(start.bookStartEstimate(15, 3)), '15 張卡 · 約 55 分鐘 · 約 307 次 AI 呼叫');
  lang('en');
  assert.equal(start.bookStartEstimateText(start.bookStartEstimate(15, 3)), "15 cards · about 55 minutes · about 307 AI calls");
  lang('zh-TW');
});

test('bar: the sentence names the chapter being written out of the total (never a title from a note), and the whole-book plan and chapter plans have their own words; unknown cards are ignored; nothing running means no line', () => {
  lang('zh-TW');
  const order = ['a', 'b', 'c', 'd', 'e'];
  const prog = progress({ total: 5, counts: { pending: 0, planned: 0, written: 2, checked: 1, 'needs-review': 0 },
    current: [{ nodeId: 'd', step: 'images', startedAt: 1 }, { nodeId: 'c', step: 'write', startedAt: 2 }] });
  const parent = dom.element('div');
  ui.renderBookBar(parent, ui.bookBarState(bookData({ order }), prog, noStage), calls().actions);
  const now = dom.find(parent, i => i.cls.includes('vam-book-now-text'));
  assert.equal(now.text, '寫作中 · 已完成 1/5 章');
  assert.equal(dom.find(parent, i => i.cls.includes('vam-book-now-at')).text, '正在寫第 3 章');
  assert.equal(ui.bookProgressText(ui.bookBarState(bookData({ order }), prog, noStage)), '寫作中 · 已完成 1/5 章，正在寫第 3 章', 'the aria text is both parts');
  const withCurrent = (current, over = {}) => ui.bookBarState(bookData({ phase: 'planning', globalPlanned: false, ...over }), progress({ phase: 'planning', current }), noStage);
  const s = withCurrent([{ nodeId: 'a', step: 'plan', startedAt: 1 }, { nodeId: 'global', step: 'plan', startedAt: 1 }]);
  assert.equal(s.current.step, 'global');
  assert.equal(ui.bookProgressText(s), '正在規劃全書，已完成 2／4 章');
  const chapters = withCurrent([{ nodeId: 'b', step: 'plan', startedAt: 1 }], { globalPlanned: true });
  assert.equal(ui.bookProgressText(chapters), '正在企劃第 2／4 章，已完成 2／4 章');
  assert.equal(withCurrent([{ nodeId: 'zzz', step: 'write', startedAt: 1 }]).current, undefined);
  assert.equal(ui.bookBarState(bookData(), progress({ active: false, current: [{ nodeId: 'a', step: 'write', startedAt: 1 }] }), noStage).current, undefined);
  const gate = dom.element('div');
  ui.renderBookBar(gate, ui.bookBarState(bookData({ phase: 'gate1' }), progress({ phase: 'gate1', active: false }), noStage), calls().actions);
  assert.equal(dom.find(gate, i => i.cls.includes('vam-book-now')), undefined);
  // Without a current card (a reload) the number comes from the settled cards, never past the total.
  lang('en');
  assert.equal(ui.bookProgressText(ui.bookBarState(bookData(), progress({ counts: { pending: 0, planned: 0, written: 0, checked: 4, 'needs-review': 0 } }), noStage)), 'Writing · 4/4 chapters done, Now writing chapter 4');
  lang('zh-TW');
});

test('bar: the remaining time sits on the "now" line and only when the runner gave one (it gives none below five finished cards)', () => {
  lang('zh-TW');
  const cur = [{ nodeId: 'a', step: 'write', startedAt: 1 }];
  const draw2 = over => { const parent = dom.element('div'); ui.renderBookBar(parent, ui.bookBarState(bookData(), progress({ current: cur, ...over }), noStage), calls().actions); return parent; };
  assert.equal(dom.find(draw2({}), i => i.cls.includes('vam-book-bar-eta')), undefined);
  assert.equal(dom.find(draw2({ etaSeconds: 130 }), i => i.cls.includes('vam-book-bar-eta')).text, '約剩 2 分鐘');
  assert.equal(dom.find(draw2({}), i => i.cls.includes('vam-book-now')).children.length, 3, 'the sentence, the chapter in work and the AI numbers; no time');
  assert.equal(dom.find(draw2({ etaSeconds: 130 }), i => i.cls.includes('vam-book-now')).children.length, 4);
});

test('bar: a saved v1 map is only read: the data is not changed, and after a reload the progress comes from the cards\' stages', () => {
  lang('zh-TW');
  const data = bookData({ phase: 'writing', status: 'running' });
  const frozen = JSON.stringify(data);
  const stages = { a: 'checked', b: 'written', c: 'planned', d: undefined };
  const state = ui.bookBarState(data, undefined, id => stages[id]);
  assert.equal(JSON.stringify(state.counts), JSON.stringify({ pending: 1, planned: 1, written: 1, checked: 1, 'needs-review': 0 }));
  assert.equal(state.current, undefined);
  assert.equal(JSON.stringify(data), frozen);
  assert.equal(Object.keys(data).includes('current') || Object.keys(data).includes('steps'), false);
});

test('card labels: the label says which step the card is in (planning, writing, finding pictures, proofreading) and keeps the clock', () => {
  lang('zh-TW');
  const words = { plan: '企劃中', write: '寫作中', images: '找圖中', proof: '校對中' };
  for (const [step, word] of Object.entries(words)) {
    const header = dom.element('div');
    let ticked = false;
    ui.renderBookCardLabels(header, ui.bookCardView({ pipelineStage: 'planned' }), { step, track: el => { ticked = true; el.setText('0:07'); } });
    const chip = header.children[0];
    assert.equal(chip.children[0].text, word);
    assert.match(chip.cls, new RegExp(`is-${step}`));
    assert.ok(ticked && chip.children[1].text === '0:07');
  }
  for (const language of ['en', 'zh-CN']) { lang(language); const header = dom.element('div'); ui.renderBookCardLabels(header, ui.bookCardView({}), { step: 'images', track() {} }); assert.ok(header.children[0].children[0].text.length > 0); }
  lang('zh-TW');
});

test('bar: 31 cards with 5 needing a look at gate 2 or done: the bar draws no running sentence and no stage list; the runner step counts keep their rule (S1)', () => {
  lang('zh-TW');
  const counts = { pending: 0, planned: 0, written: 0, checked: 26, 'needs-review': 5 };
  for (const phase of ['gate2', 'done']) {
    const order = Array.from({ length: 31 }, (_, i) => 'c' + i);
    const state = ui.bookBarState(bookData({ phase, order }), undefined, id => (Number(id.slice(1)) < 26 ? 'checked' : 'needs-review'));
    const parent = dom.element('div');
    ui.renderBookBar(parent, state, calls().actions);
    assert.equal(dom.findAll(parent, i => i.tag === 'li').length, 0, phase);
    assert.equal(dom.find(parent, i => i.cls.includes('vam-book-now')), undefined, phase);
  }
  assert.equal(JSON.stringify(runModule.stepCounts(counts, 0, { settled: true })), JSON.stringify({ plan: 31, write: 31, images: 31, proof: 31 }));
  assert.equal(JSON.stringify(runModule.stepCounts(counts, 0, { proofFailed: 2 })), JSON.stringify({ plan: 31, write: 28, images: 28, proof: 26 }));
  assert.equal(JSON.stringify(runModule.stepCounts(counts)), JSON.stringify({ plan: 31, write: 26, images: 26, proof: 26 }));
});

// ---- T5: the rerun line of the bar, the card chip, the finish question ----
test('T3 bar: a single-card rerun draws no rerun line (no title, no clock, no three steps): no stage list either, just the stop button (the one-line rerun hint went with the panel, owner OK 7-5)', () => {
  lang('zh-TW');
  const order = ['a', 'b', 'c'];
  const prog = progress({ phase: 'gate2', total: 3, current: [{ nodeId: 'b', step: 'write', startedAt: 5 }], rerun: { nodeId: 'b', startedAt: 777 } });
  const parent = dom.element('div');
  const c = calls();
  const state = ui.bookBarState(bookData({ order, phase: 'gate2' }), prog, noStage);
  assert.equal(state.rerun, true);
  ui.renderBookBar(parent, state, c.actions);
  assert.equal(dom.find(parent, i => i.classes.includes('vam-book-rerun')), undefined, 'no rerun row');
  assert.ok(!texts(parent).some(x => /正在重跑|重跑中|\d:\d\d/.test(x)), JSON.stringify(texts(parent)));
  assert.equal(dom.findAll(parent, i => i.tag === 'li').length, 0, 'no stage list');
  assert.ok(!texts(parent).includes('某一章不滿意？可以只重跑那一章，不用整本重來。'), 'the rerun hint is gone');
  assert.deepEqual(buttonsOf(parent).map(b => b.text), ['停止']);
  buttonsOf(parent)[0].click();
  assert.deepEqual(c.log, ['stop']);
});

test('T3 card chip: a card being rerun says 處理中 with no clock and keeps the step in the tooltip; a plain working card still has its clock', () => {
  lang('zh-TW');
  const header = dom.element('div');
  let ticked = 0;
  ui.renderBookCardLabels(header, ui.bookCardView({ pipelineStage: 'needs-review' }), { step: 'proof', rerun: true, track: el => { ticked++; el.setText('0:41'); } });
  const chip = header.children[0];
  assert.match(chip.cls, /is-rerun/);
  assert.equal(chip.children.length, 1);
  assert.equal(chip.children[0].text, '處理中');
  assert.equal(chip.attrs.title, '校對中');
  assert.equal(ticked, 0, 'no clock is started for a rerun');
});

test('fix1: the start card works on a Modal whose isOpen is a writable base property (no subclass getter shadows it)', () => {
  const { loadSource: load } = require('./support-replay.cjs');
  const b = load(`
export { BookStartModal } from "./experiences/visual-map/book-pipeline-start-modal";
`, { obsidian: { ...support.obsidian, Modal: dom.makeModal() } }, { createFragment: dom.createFragment, Option: OptionStub, window: { setTimeout, clearTimeout } });
  const settings = { reader: '', goal: '', angle: '', tone: '', length: '', style: '' };
  const start = new b.BookStartModal({}, { cards: 3, models: { plan: 'a', write: 'b', images: 'c', proof: 'd' }, modelChoice: { options: () => ['a'], label: x => x, onChange() {} }, settings, onStart() {} });
  start.open();
  assert.equal(start.isShown, true);
  assert.equal(start.isOpen, true, 'the base class owns isOpen');
  start.close();
  assert.equal(start.isShown, false);
  assert.equal(start.isOpen, false);
  // Every member the start card adds (prototype and instance) is checked against the real Obsidian Modal declaration: a same-name member would shadow or be written by the base class.
  const dts = fs.readFileSync(path.join(root, 'node_modules/obsidian/obsidian.d.ts'), 'utf8');
  const modalDecl = dts.slice(dts.indexOf('export class Modal '), dts.indexOf('export class Modal ') + 4000).split(/\n}\n/)[0];
  const baseMembers = new Set([...modalDecl.matchAll(/^\s{4}(?:static\s+)?(?:readonly\s+)?(\w+)\s*[(:?]/gm)].map(m => m[1]));
  for (const must of ['open', 'close', 'onOpen', 'onClose', 'titleEl', 'contentEl', 'modalEl', 'scope', 'app']) assert.ok(baseMembers.has(must), `parsed d.ts has Modal.${must}`);
  const own = [...Object.getOwnPropertyNames(b.BookStartModal.prototype), ...Object.keys(start).filter(k => !(k in new (dom.makeModal())({})))].filter(k => !['constructor', 'onOpen', 'onClose'].includes(k));
  assert.deepEqual(own.filter(k => baseMembers.has(k)), [], 'no start-card member shares a name with an Obsidian Modal member');
  for (const name of ['BookStartModal']) {
    for (const key of ['isOpen', 'app', 'scope', 'contentEl', 'titleEl', 'modalEl']) {
      assert.equal(Object.getOwnPropertyDescriptor(b[name].prototype, key), undefined, `${name} must not define ${key} on its prototype`);
    }
  }
});

test('T5 bar: a run saved in the old trial planning step gets no trial wording any more; the whole-book plan and a run without a trial keep their words', () => {
  lang('zh-TW');
  const trialState = (current, over = {}) => ui.bookBarState(bookData({ phase: 'planning', trial: ['a', 'b', 'c'], ...over }), progress({ phase: 'planning', current }), noStage);
  assert.equal(ui.bookProgressText(trialState([{ nodeId: 'b', step: 'write', startedAt: 1 }])), '正在企劃第 2／4 章，已完成 2／4 章');
  assert.equal(ui.bookProgressText(trialState([{ nodeId: 'global', step: 'plan', startedAt: 1 }])), '正在規劃全書，已完成 2／4 章', 'the whole-book plan comes first');
  assert.equal(ui.bookProgressText(trialState([{ nodeId: 'b', step: 'plan', startedAt: 1 }], { trial: undefined })), '正在企劃第 2／4 章，已完成 2／4 章', 'an older run');
  for (const language of ['en', 'zh-CN']) {
    lang(language);
    assert.ok(!/rial|试跑/.test(ui.bookProgressText(trialState([{ nodeId: 'a', step: 'plan', startedAt: 1 }]))), language);
  }
  lang('zh-TW');
});

test('stop and restart: stop shows at gate 1 and gate 2 (not at done); a stopped run in any phase before done shows continue, restart and give up; a budget pause and a running run show no restart', () => {
  lang('zh-TW');
  for (const phase of ['gate1', 'gate2']) {
    // gate 2 is the writing state now: a running run with a stop button
    const d = draw(bookData(phase === 'gate1' ? { phase, planReview: true } : { phase }), progress({ phase, active: phase === 'gate2' }), noStage, true);
    assert.ok(buttonsOf(d.bar).some(b => b.text === '停止'), `stop at ${phase}`);
    buttonsOf(d.bar).find(b => b.text === '停止').click();
    assert.deepEqual(d.log, ['stop']);
  }
  const done = draw(bookData({ phase: 'done' }), progress({ phase: 'done', active: false }), noStage, true);
  assert.ok(!buttonsOf(done.bar).some(b => b.text === '停止'), 'no stop when done');
  const rerunning = draw(bookData({ phase: 'gate2' }), progress({ phase: 'gate2', rerun: { nodeId: 'a', startedAt: 1 } }), noStage, true);
  assert.equal(buttonsOf(rerunning.bar).filter(b => b.text === '停止').length, 1, 'a rerun at a gate has one stop button');
  for (const phase of ['planning', 'writing', 'gate1', 'gate2']) {
    const d = draw(bookData({ status: 'stopped', phase }), progress({ status: 'stopped', active: false, phase }), noStage, true);
    assert.deepEqual(buttonsOf(d.bar).map(b => b.text), ['從停處繼續', '重新設定再開始'], phase + ' (no abandon without the action)');
    buttonsOf(d.bar)[1].click();
    assert.deepEqual(d.log, ['restart']);
  }
  const running = draw(bookData(), progress(), noStage, true);
  assert.ok(!buttonsOf(running.bar).some(b => b.text === '重新設定再開始'));
  const budget = draw(bookData({ status: 'stopped', pauseReason: 'budget' }), progress({ status: 'stopped', active: false, pauseReason: 'budget' }), noStage, true);
  assert.ok(!buttonsOf(budget.bar).some(b => b.text === '重新設定再開始'));
  const gate1Stopped = draw(bookData({ status: 'stopped', phase: 'gate1' }), progress({ status: 'stopped', active: false, phase: 'gate1' }), noStage, true);
  assert.ok(!buttonsOf(gate1Stopped.bar).some(b => b.text === '方向對，開始寫'), 'a stopped gate 1 shows no confirm beside the three choices');
});

test('abandon: stopped, budget pause and done show the entry (放棄這本 / 改回一般心智圖); running and the waiting gates do not; the confirmation card has the notes-kept sentence, Cancel and confirm', () => {
  lang('zh-TW');
  const abandon = (asking = false) => { const log = []; return { log, abandon: { asking, ask: () => log.push('ask'), cancel: () => log.push('cancel'), confirm: () => log.push('confirm') } }; };
  const drawWith = (data, prog, a) => { const c = calls(); c.actions.abandon = a.abandon; c.actions.restart = () => undefined; const parent = dom.element('div'); return renderedBar(parent, data, prog, c); };
  const renderedBar = (parent, data, prog, c) => ui.renderBookBar(parent, ui.bookBarState(data, prog, noStage), c.actions);
  const labelOf = (data, prog) => { const a = abandon(); const bar = drawWith(data, prog, a); return [buttonsOf(bar).map(b => b.text), a, bar]; };
  let [texts1, a1, bar1] = labelOf(bookData({ status: 'stopped', phase: 'gate1' }), progress({ status: 'stopped', active: false, phase: 'gate1' }));
  assert.deepEqual(texts1, ['從停處繼續', '重新設定再開始', '放棄這本']);
  buttonsOf(bar1).find(b => b.text === '放棄這本').click();
  assert.deepEqual(a1.log, ['ask']);
  assert.ok(texts1.includes('放棄這本'));
  const budgetTexts = labelOf(bookData({ status: 'stopped', pauseReason: 'budget' }), progress({ status: 'stopped', active: false, pauseReason: 'budget' }))[0];
  assert.ok(budgetTexts.includes('放棄這本'));
  assert.deepEqual(labelOf(bookData({ phase: 'done' }), progress({ phase: 'done', active: false }))[0].filter(x => x.includes('改回') || x.includes('放棄')), ['改回一般心智圖']);
  for (const phase of ['writing', 'gate1', 'gate2']) assert.ok(!labelOf(bookData(phase === 'gate1' ? { phase, planReview: true } : { phase }), progress({ phase, active: phase !== 'gate1' }))[0].some(x => x === '放棄這本' || x === '改回一般心智圖'), phase);
  for (const data of [bookData({ status: 'stopped', phase: 'writing' }), bookData({ phase: 'done' })]) {
    const a = abandon(true);
    const bar = drawWith(data, progress({ phase: data.phase, status: data.status, active: false }), a);
    const card = dom.find(bar, i => i.cls.includes('vam-book-abandon-card'));
    assert.ok(card, 'the card is drawn in the bar (no window.confirm)');
    if (data.phase === 'done') {
      // A finished book is not "given up": no 放棄 anywhere, it says the book is kept, and the confirm is not a warning.
      assert.ok(!texts(card).join('').includes('放棄'), 'done: no 放棄 wording');
      assert.ok(texts(card).includes('改回一般心智圖？'));
      assert.ok(texts(card).some(x => x.includes('這本書已經完成，章節正文和圖片全部保留')));
      const confirm = dom.find(card, i => i.cls.includes('vam-book-abandon-confirm'));
      assert.equal(confirm.text, '改回一般心智圖');
      assert.ok(!confirm.cls.includes('mod-warning'));
    } else {
      assert.ok(texts(card).some(x => x.includes('已寫好的章節正文會保留，只會拿掉圖文書放進筆記的提示框')));
      assert.ok(texts(card).includes('放棄這本圖文書？'));
    }
    assert.ok(!/地圖/.test(texts(card).join('')));
    dom.find(card, i => i.cls.includes('vam-book-abandon-cancel')).click();
    dom.find(card, i => i.cls.includes('vam-book-abandon-confirm')).click();
    assert.deepEqual(a.log, ['cancel', 'confirm']);
  }
});

// ---- T3: the toolbar replaces the panel (no side column, no toggle, no finish modal) ----
const aiSlot = (done, open, fixed) => ({ key: 'k', attempts: 1, round: 0, step: 'fix', checked: 1, fixed, done, open: Array.from({ length: open }, (_, i) => ({ id: `i${i}`, quote: 'q', problem: 'p', reason: 'r' })) });
const WRAPPED = '==x==%%備註#1：y%%';
async function gateRig({ phase, stages = {}, trialNotes = [], planReview = false }) {
  const h = await harness({ book: true, phase, stages });
  h.view.map.bookPipeline = bookData({ phase, status: 'running', order: [h.ids.root, h.ids.a, h.ids.b], trial: [h.ids.root, h.ids.a, h.ids.b], ...(planReview ? { planReview: true } : {}) });
  h.plugin.getBookPipelineProgress = () => progress({ phase, active: false, total: 3, counts: { pending: 0, planned: 0, written: 0, checked: 3, 'needs-review': 0 } });
  h.plugin.finishBookRun = async p => { h.entries.push(['finish', p]); };
  h.plugin.startBookTrial = async p => { h.entries.push(['trial', p]); };
  h.plugin.backBookToPlan = async p => { h.entries.push(['back', p]); };
  const vault = h.view.app.vault;
  for (const [key, text] of trialNotes) {
    const file = vault.getAbstractFileByPath(h.view.map.nodes.find(n => n.id === h.ids[key]).path);
    await vault.process(file, () => text);
  }
  const drawBar = () => { const t = dom.element('div'); h.view.renderBookPipelineBar(t); return t.children[0]; };
  const click = (bar, text) => buttonsOf(bar).find(b => b.text === text).click();
  const labels = bar => buttonsOf(bar).map(b => b.text);
  return { ...h, drawBar, click, labels };
}

test('toolbar writing and planning: the done count and the chapter in work, the stop button, and no ETA without an estimate', () => {
  lang('zh-TW');
  const d = draw(bookData(), progress({ current: [{ nodeId: 'a', step: 'write', startedAt: 1 }] }));
  assert.equal(ui.bookProgressText(d.state), '寫作中 · 已完成 2/4 章，正在寫第 1 章');
  assert.ok(texts(d.bar).includes('寫作中 · 已完成 2/4 章') && texts(d.bar).includes('正在寫第 1 章'), JSON.stringify(texts(d.bar)));
  assert.equal(dom.findAll(d.bar, i => i.cls.includes('vam-book-bar-eta')).length, 0);
  assert.deepEqual(buttonsOf(d.bar).map(b => b.text), ['停止']);
  d.bar.children.length && buttonsOf(d.bar)[0].click();
  assert.deepEqual(d.log, ['stop']);
});

test('toolbar words: the plan review and done sentences and buttons read in English and Simplified Chinese; zh-TW never says 地圖', () => {
  for (const [language, want] of [['en', ['To change anything, just tell the chief editor on the left.', 'Direction is right, start writing', 'AI fixing 1 · still open 2', '3 chapters · AI fixed 5 places · 2 still open', 'See what is still open']], ['zh-CN', ['想改就直接跟左边的总编辑说。', '方向对，开始写', 'AI 修正中 1・仍有问题 2', '3 章・AI 修了 5 处・仍有问题 2 项', '看仍有问题']]]) {
    lang(language);
    assert.equal(tr('ui.book_bar_plan_hint'), want[0]);
    assert.equal(tr('ui.book_bar_plan_go'), want[1]);
    assert.equal(tr('ui.book_bar_ai_0_1', 1, 2), want[2]);
    // B33-v: the counts come in as counted words ("3 chapters", "5 places"), so en can say "1 chapter"
    assert.equal(tr('ui.book_bar_done_0_1_2', tr('ui.book_bar_chapters_0', 3), tr('ui.book_bar_places_0', 5), 2), want[3]);
    assert.equal(tr('ui.book_bar_open_issues'), want[4]);
  }
  lang('zh-TW');
  for (const key of ['ui.book_bar_plan_go', 'ui.book_bar_ai_0_1', 'ui.book_bar_done_0_1_2', 'ui.book_bar_open_issues', 'ui.book_bar_open_issues_missing', 'ui.book_bar_plan_hint', 'ui.book_progress_writing_0_1', 'ui.book_progress_at_chapter_0', 'ui.book_stopped_done_0_1', 'ui.book_struct_show', 'ui.book_struct_hide']) assert.ok(!/地圖/.test(tr(key, 1, 2, 3)), key);
  // The removed plan-review strings are gone from all three languages.
  for (const file of ['zh-TW', 'zh-CN', 'en']) for (const key of ['ui.book_bar_open_plan', 'ui.book_bar_back_to_plan', 'ui.book_bar_plan_edit_hint', 'ui.book_bar_plan_ready_0', 'ui.book_bar_plan_ready_struct_0', 'ui.book_bar_plan_ready_struct_0_1', 'ui.book_stopped_at_0_1_2', 'ui.book_struct_undo_all', 'ui.book_struct_reopen', 'ui.book_struct_now_0_1_2_3']) assert.ok(!fs.readFileSync(path.join(root, 'i18n', file + '.ts'), 'utf8').includes(`"${key}"`), `${file} ${key}`);
});

test('toolbar source: the panel, its toggle and the finish modal are gone from the view, the plugin and the styles', () => {
  const view = fs.readFileSync(path.join(root, 'experiences/visual-map/view.ts'), 'utf8');
  for (const name of ['bookPanel', 'mountBookPanel', 'bookSideEl', 'paintBookPanel', 'BookFinishModal']) assert.ok(!view.includes(name), name);
  assert.ok(!main_ts.includes('retryBookTrial'));
  assert.ok(!/\.vam-book-panel|\.vam-book-side|\.vam-book-trial|\.vam-book-finish-line/.test(css));
  for (const file of ['book-pipeline-panel.ts', 'book-pipeline-panel2.ts', 'book-pipeline-finish-modal.ts']) assert.equal(fs.existsSync(path.join(root, 'experiences/visual-map', file)), false, file);
});

// ---- the review boxes in the notes (T4): a tick in a chapter note resolves it in the bar; opening the map reconciles ----
async function boxRig({ stage = 'needs-review', seam } = {}) {
  const g = await gateRig({ phase: 'gate2' });
  const calls = { collapse: [], reconcile: [], seam: [], renders: 0, drain: [], tick: [], keep: [], handled: [], reopen: [] };
  g.plugin.bookHandEdits = { drain: async path => { calls.drain.push(path); }, tick: async (path, id) => { calls.tick.push([path, id]); }, keep: async (path, accept) => { calls.keep.push(accept ? [path, 'accept'] : path); } };
  g.plugin.bookCallouts = { collapse: async path => { calls.collapse.push(path); return 'written'; }, reconcile: async path => { calls.reconcile.push(path); }, // Like the product, it writes the "handled" title into the note: a later resolution reads it and does not record the answer again.
markHandled: async path => { calls.handled.push(path); await g.view.app.vault.process(g.view.app.vault.getAbstractFileByPath(path), bundle.markReviewHandled); return 'written'; }, reopen: async path => { calls.reopen.push(path); return 'written'; } };
  // The fold waits three seconds in the product; here it waits for the next timer turn (see `folded`).
  g.view.bookFoldDelayMs = 0;
  g.plugin.confirmBookSeam = async (path, id) => { calls.seam.push([path, id]); };
  g.view.rereadBookCard = async () => {};
  const node = g.view.map.nodes.find(n => n.id === g.ids.a);
  await g.plugin.repo.writePipelineFields(node.path, { pipelineStage: stage, bookRole: 'body', ...(stage === 'needs-review' ? { pipelineIssue: 'x' } : {}), ...(seam ? { pipelineSeam: seam } : {}) });
  const fresh = async () => { const n = await g.plugin.repo.readNote(node.path); return bundle.reviewEntries({ order: [g.ids.a], titleOf: () => n.title, noteOf: () => n })[0]; };
  const file = g.view.app.vault.getAbstractFileByPath(node.path);
  const writeBox = async ({ ticked, fp }) => {
    const e = await fresh();
    await g.view.app.vault.process(file, raw => {
      const text = bundle.putProgramCallout(raw, legacy.reviewCallout(e.card, ['x'], undefined, fp ?? e.fp, 'r1'));
      return ticked ? text.replace('[ ]', '[x]') : text;
    });
    return e;
  };
  g.view.render = () => { calls.renders++; };
  const modified = async () => { g.view.onBookNoteModified(node.path); await g.view.bookNoteChain; };
  const folded = async () => { await new Promise(resolve => setTimeout(resolve, 5)); await g.view.bookNoteChain; };
  const attention = () => Array.from(g.view.bookReviewCards(g.view.map.bookPipeline), c => c.id).filter(id => id === g.ids.a);
  return { ...g, calls, node, fresh, writeBox, modified, folded, attention };
}
// ---- T9: a hand-edited chapter's box (keep / rewrite) and the rerun question (G) ----
const { stampDetail, keepDetail, integrityFpRaw } = support.load('core/book-pipeline/body-integrity.ts');
async function handRig() {
  const r = await boxRig();
  await r.plugin.repo.writePipelineFields(r.node.path, { pipelineIssue: 'write failed: hand_edited' });
  await r.plugin.repo.updateNote(r.node.path, { detail: stampDetail('第一段。\n\n第二段。').replace('第二段', '第三段') });
  const e = await r.fresh();
  assert.equal(e.card.handEdited, true);
  const file = r.view.app.vault.getAbstractFileByPath(r.node.path);
  await r.view.app.vault.process(file, raw => bundle.putProgramCallout(raw, legacy.reviewCallout(e.card, ['x'], undefined, e.fp, 'r1', { op: 'op1', ifp: e.card.bodyFp })));
  const tickAt = at => r.view.app.vault.process(file, raw => { let n = 0; return raw.replace(/\[ \]/g, m => (n++ === at ? '[x]' : m)); });
  return { ...r, e, tickAt };
}

async function askRig({ edited = true } = {}) {
  const g = await gateRig({ phase: 'done' });
  const calls = [];
  g.plugin.rerunBookCard = async (p, id, options) => { calls.push([p, id, options]); return {}; };
  g.view.rereadBookCard = async () => {};
  const node = g.view.map.nodes.find(n => n.id === g.ids.a);
  const text = (word = '第二段') => stampDetail('第一段。\n\n第二段。').replace('第二段', word);
  const type = async detail => { await g.plugin.repo.updateNote(node.path, { detail }); g.view.notes.set(g.ids.a, await g.plugin.repo.readNote(node.path)); };
  await type(edited ? text('第三段') : stampDetail('第一段。\n\n第二段。'));
  const file = () => g.view.app.vault.getAbstractFileByPath(node.path);
  const fpNow = async () => integrityFpRaw(await g.view.app.vault.read(file()));
  const asked = () => dom.find(g.drawBar(), i => i.cls.includes('vam-book-rerun-ask'));
  return { ...g, calls, node, type, text, fpNow, asked };
}
// 章節文字歸屬 (text-ownership-fixes 03): decision G asks only for a hand-edited text; a kept program text holds no edits.

test('review box: the chapter callouts have their own look in the stylesheet (vam-trial info, vam-review the AI purple, light and dark) and vam-book stays hidden', () => {
  assert.match(css, /\.callout\[data-callout="vam-trial"\] \{[^}]*--callout-color: var\(--color-blue-rgb\)/);
  assert.match(css, /^\.callout\[data-callout="vam-review"\] \{[^}]*--callout-color: 113, 82, 216/m);
  assert.match(css, /^\.theme-dark \.callout\[data-callout="vam-review"\] \{[^}]*--callout-color: 166, 140, 255/m);
  assert.match(css, /\.callout\[data-callout="vam-book"\] \{ display: none; \}/);
});

const sameJ = (a, b, m) => assert.equal(JSON.stringify(a), JSON.stringify(b), m);
// ---- T14: the deleted-chapter hint of the start card ----
test('T14 hint: a chapter in the snapshot whose id left the map is named; a rename, a same-name chapter still present, a general word and old data without a snapshot are not', () => {
  const snap = { c1: { title: '研磨', path: 'a.md' }, c2: { title: '沖煮', path: 'b.md' }, c3: { title: '烘焙', path: 'c.md' } };
  const cur = (...pairs) => new Map(pairs);
  // c1 deleted; c2 renamed (id still there); c3 deleted but another chapter has the same name now
  sameJ(bundle.deletedChapterTitles(snap, cur(['c2', '沖泡新名'], ['x9', '烘焙'])), ['研磨']);
  sameJ(bundle.deletedChapterTitles(snap, cur(['c1', '研磨'], ['c2', '沖煮'], ['c3', '烘焙'])), [], 'nothing deleted');
  sameJ(bundle.deletedChapterTitles(undefined, cur()), [], 'older data: no hint');
  sameJ(bundle.mentionedDeletedChapters('想看研磨的細節與咖啡', ['研磨']), ['研磨']);
  sameJ(bundle.mentionedDeletedChapters('想看咖啡的細節', ['研磨']), [], 'a general topic word that never was a chapter');
  sameJ(bundle.mentionedDeletedChapters('Grind it fine', ['grind']), ['grind'], 'case-insensitive');
  // review-c 3: "研磨" was deleted while "研磨與萃取" still exists
  sameJ(bundle.mentionedDeletedChapters('寫到研磨與萃取的關係', ['研磨'], ['研磨與萃取']), [], 'a deleted name inside a present chapter name is not a mention');
  sameJ(bundle.mentionedDeletedChapters('研磨與萃取，還有研磨本身', ['研磨'], ['研磨與萃取']), ['研磨'], 'a separate mention still warns');
  sameJ(bundle.mentionedDeletedChapters('研磨與萃取', ['研磨'], ['研磨', '研磨與萃取']), [], 'longest present title is removed first');
});

test('T14 hint: the warning line sits under the field that names a deleted chapter, follows the edit, never blocks, and speaks three languages', () => {
  const field = (lang, titles, current) => { lang_(lang); const parent = dom.element('div'); const f = bundle.renderBookSettingsFields(parent, current, titles); return { parent, f }; };
  const lang_ = l => setUiLanguage(l);
  const hints = parent => dom.findAll(parent, i => i.cls.includes('vam-book-start-hint'));
  const { parent, f } = field('zh-TW', ['研磨'], { angle: '從研磨切入', tone: '輕鬆' });
  const shown = hints(parent).filter(h => !h.cls.includes('is-empty'));
  assert.equal(shown.length, 1, 'only the field that names it');
  assert.equal(shown[0].text, '這裡提到已不在心智圖上的章：研磨\n要的話改掉這段文字；不改也會照目前的章來寫。');
  assert.equal(shown[0].attrs.role, 'status');
  assert.equal(f.areas.get('angle').attrs['aria-describedby'], 'vam-book-start-angle-hint');
  assert.equal(shown[0].attrs.id, 'vam-book-start-angle-hint');
  // the owner edits the field: the line goes, and comes back when typed again
  const area = f.areas.get('angle');
  area.value = '從沖煮切入'; area.listeners.input.forEach(fn => fn());
  assert.equal(hints(parent).filter(h => !h.cls.includes('is-empty')).length, 0, 'gone once the name is removed');
  area.value = '研磨與沖煮'; area.listeners.input.forEach(fn => fn());
  assert.equal(hints(parent).filter(h => !h.cls.includes('is-empty')).length, 1);
  assert.ok(!f.areas.get('angle').disabled, 'the field stays editable');
  assert.equal(field('en', ['Grind'], { goal: 'about grind' }).parent && hints(field('en', ['Grind'], { goal: 'about grind' }).parent).find(h => !h.cls.includes('is-empty')).text, 'This mentions a chapter that is no longer on the map: Grind\nChange this text if you like; if you leave it, the book follows the chapters the map has now.');
  assert.equal(hints(field('zh-CN', ['研磨'], { goal: '研磨' }).parent).find(h => !h.cls.includes('is-empty')).text, '这里提到已不在心智图上的章：研磨\n要的话改掉这段文字；不改也会照目前的章来写。');
  setUiLanguage('zh-TW');
  assert.equal(hints(field('zh-TW', [], { goal: '研磨' }).parent).filter(h => !h.cls.includes('is-empty')).length, 0, 'no deleted chapter: no hint');
});

// ---- P4: preface / chapter / section on the cards, headings, gate words ----
// root r = preface; a, b = chapters; a1, a2 = sections of a.
const structOf = (order = ['r', 'a', 'a1', 'a2', 'b']) => {
  const parents = { a: 'r', b: 'r', a1: 'a', a2: 'a' };
  return bundle.bookStructure(order, id => parents[id], 'r');
};
const gateData = (over = {}) => bookData({ phase: 'gate1', status: 'running', order: ['r', 'a', 'a1', 'a2', 'b'], trial: ['r', 'a', 'a1', 'a2'], planReview: true, ...over });
const drawStruct = (data, prog, structure) => {
  const parent = dom.element('div');
  const state = ui.bookBarState(data, prog, noStage, undefined, structure);
  const bar = ui.renderBookBar(parent, state, { stop() {}, resume() {}, addBudget() {}, confirmGate1() {} });
  return { state, texts: texts(bar), buttons: buttonsOf(bar).map(b => b.text), hasTrack: !!track(bar) };
};

test('P4 card label: preface / chapter n / section from the structure replace the role chip; no place = old role chip, old card unchanged', () => {
  const st = structOf();
  const want = { zh: ['前言', '第 1 章', '節', '第 2 章'], en: ['Preface', 'Chapter 1', 'Section', 'Chapter 2'], cn: ['前言', '第 1 章', '节', '第 2 章'] };
  for (const [language, key] of [['zh-TW', 'zh'], ['en', 'en'], ['zh-CN', 'cn']]) {
    lang(language);
    assert.deepEqual(['r', 'a', 'a1', 'b'].map(id => ui.bookCardView({ bookRole: 'body' }, false, false, false, st.placeOf(id)).placeText), want[key]);
  }
  lang('zh-TW');
  const withPlace = ui.bookCardView({ bookRole: 'intro' }, false, false, false, st.placeOf('a'));
  const header = dom.element('div');
  ui.renderBookCardLabels(header, withPlace);
  assert.deepEqual(texts(header).filter(x => x === '第 1 章' || x === '導讀'), ['第 1 章']);
  const old = ui.bookCardView({ bookRole: 'intro', pipelineStage: 'planned', prompt: '請寫' });
  assert.equal(old.placeText, undefined);
  assert.equal(old.points, undefined);
  assert.equal(old.roleText, '導讀');
  assert.equal(old.summaryPrefix, '本章會講：');
  const h2 = dom.element('div');
  ui.renderBookCardLabels(h2, old);
  assert.ok(texts(h2).includes('導讀'));
});

test('P4 gate words: the plan review counts, buttons and progress use the new strings in place; an old saved trial keeps the old wording; no trial buttons', () => {
  lang('zh-TW');
  const st = structOf();
  const a = drawStruct(gateData(), progress({ phase: 'gate1', active: false, total: 5 }), st);
  assert.ok(!a.texts.some(x => x.includes('都企劃好了')), 'the counts sentence is gone: ' + a.texts.join('|'));
  assert.deepEqual(a.buttons, ['方向對，開始寫', '停止']);
  assert.ok(a.texts.includes('想改就直接跟左邊的總編輯說。'), a.texts.join('|'));
  assert.equal(a.hasTrack, false, 'plan review: no progress track');
  const noSections = structOf(['r', 'a', 'b']);
  const b = drawStruct(gateData({ order: ['r', 'a', 'b'], trial: ['r', 'a'] }), progress({ phase: 'gate1', active: false, total: 3 }), noSections);
  assert.ok(!b.texts.some(x => x.includes('都企劃好了')));
  assert.deepEqual(b.buttons, ['方向對，開始寫', '停止']);
  // Without a plan review a gate 1 is writing: no plan sentence, no confirm, no trial wording.
  const c = drawStruct(gateData({ planReview: undefined }), progress({ phase: 'gate1', active: false, total: 5 }), st);
  assert.ok(!c.texts.some(x => x.includes('試跑的') || x.includes('都企劃好了')), c.texts.join('|'));
  assert.ok(!c.buttons.includes('方向對，開始寫') && !c.buttons.includes('打開前言') && !c.buttons.includes('打開第 1 章'), c.buttons.join('|'));
  // Progress lines.
  const plan = ui.bookProgressText(ui.bookBarState(bookData({ phase: 'planning', planReview: true, order: ['r', 'a', 'a1', 'a2', 'b'], trial: ['r', 'a', 'a1', 'a2'] }), progress({ phase: 'planning', total: 5, current: [{ nodeId: 'a1', step: 'plan', startedAt: 1 }] }), noStage, undefined, st));
  assert.match(plan, /正在企劃第 3／5 張卡/);
  // Old saved trial (first 3 cards, not the structure's): the old wording stays.
  const old = drawStruct(gateData({ trial: ['r', 'a', 'a1'] }), progress({ phase: 'gate1', active: false, total: 5 }), st);
  assert.equal(old.state.structure, undefined);
  assert.ok(!old.texts.some(x => x.includes('都企劃好了')));
  assert.deepEqual(old.buttons, ['方向對，開始寫', '停止']);
  // No structure at all: old wording.
  assert.equal(drawStruct(gateData(), progress({ phase: 'gate1', active: false, total: 5 }), undefined).state.structure, undefined);
});

// ---- fix again: the done bar's button, its confirmation card and the running line ----
const slot = (over = {}) => ({ key: 'k', attempts: 0, round: 2, step: 'proof', done: true, checked: 3, fixed: 1, open: [], ...over });
const item = (id, reason = 'not_fixed') => ({ id, quote: 'q' + id, problem: 'p', reason });
const againData = (aiProof, bookProof) => bookData({ phase: 'done', aiProof, ...(bookProof ? { bookProof } : {}) });
const againActions = (asking = false) => { const log = []; return { log, fixAgain: { asking, ask: () => log.push('ask'), cancel: () => log.push('cancel'), confirm: () => log.push('confirm') } }; };
const drawAgain = (data, prog, a, extra = {}) => {
  const c = calls(); c.actions.fixAgain = a.fixAgain; c.actions.openIssues = () => {}; c.actions.abandon = { asking: false, ask() {}, cancel() {}, confirm() {}, ...extra };
  const parent = dom.element('div');
  return ui.renderBookBar(parent, ui.bookBarState(data, prog, id => (id === 'c' ? 'needs-review' : undefined)), c.actions);
};
const doneProg = (over = {}) => progress({ phase: 'done', active: false, counts: { pending: 0, planned: 0, written: 0, checked: 4, 'needs-review': 0 }, ...over });
const doneProgStatus = (over = {}) => doneProg({ counts: { pending: 0, planned: 0, written: 0, checked: 3, 'needs-review': 1 }, ...over });
const classOf = (bar, cls) => dom.find(bar, i => i.cls.includes(cls));

test('fix again (bar): the button shows only when a round has something to fix, sits between the issues link and the remove button, and aria-expanded follows the asking state', () => {
  lang('zh-TW');
  const withItems = againData({ a: slot({ open: [item('1')] }) });
  const a = againActions();
  const bar = drawAgain(withItems, doneProg(), a);
  assert.deepEqual(buttonsOf(bar).map(b => b.text), ['看仍有問題', '再修一輪', '改回一般心智圖']);
  const btn = buttonsOf(bar).find(b => b.text === '再修一輪');
  assert.equal(btn.attrs['aria-expanded'], 'false');
  btn.click();
  assert.deepEqual(a.log, ['ask']);
  const asking = drawAgain(withItems, doneProg(), againActions(true));
  assert.equal(buttonsOf(asking).find(b => b.text === '再修一輪').attrs['aria-expanded'], 'true');
  // nothing fixable: no items, only excluded reasons, an incomplete slot -> no button
  for (const data of [againData({}), againData({ a: slot({ open: [item('1', 'unfixable'), item('2', 'hand_edited')] }) }), againData({ a: slot({ incomplete: true, open: [item('1')] }) })])
    assert.ok(!buttonsOf(drawAgain(data, doneProg(), againActions())).some(b => b.text === '再修一輪'));
  // no action provided -> no button; a book not done -> no button
  const c = calls(); c.actions.abandon = { asking: false, ask() {}, cancel() {}, confirm() {} };
  assert.ok(!buttonsOf(ui.renderBookBar(dom.element('div'), ui.bookBarState(withItems, doneProg(), noStage), c.actions)).some(b => b.text === '再修一輪'));
  const writing = drawAgain(bookData({ aiProof: { a: slot({ open: [item('1')] }) } }), progress(), againActions());
  assert.ok(!buttonsOf(writing).some(b => b.text === '再修一輪'));
  // a single-card rerun in progress at a finished book: no second job offered
  assert.ok(!buttonsOf(drawAgain(withItems, doneProg({ active: true, rerun: { nodeId: 'a', startedAt: 1 } }), againActions())).some(b => b.text === '再修一輪'));
});

test('fix again (card): numbers come from fixAgainPlan, a zero clause is left out, the book-only plan reads sensibly, cancel and Escape close, the go button confirms, and the abandon card wins when both are asked', () => {
  lang('zh-TW');
  const data = againData({ a: slot({ open: [item('1'), item('2', 'still_present')] }), b: slot({ open: [item('3', 'still_present')] }) });
  const plan = bundle.fixAgainPlan(data, 1);
  const a = againActions(true);
  const bar = drawAgain(data, doneProgStatus(), a);
  const card = classOf(bar, 'vam-book-fix-again-card');
  assert.ok(card);
  assert.equal(card.attrs.role, 'group');
  assert.equal(card.attrs['aria-label'], '讓 AI 再修一輪？');
  assert.ok(texts(card).includes('讓 AI 再修一輪？'));
  assert.equal(JSON.stringify({ c: plan.chapters, i: plan.items, k: plan.calls, s: plan.stubborn, t: plan.statusItems }), JSON.stringify({ c: 2, i: 3, k: 4, s: 2, t: 1 }));
  assert.ok(texts(card).includes('2 章還有 3 項 AI 校對問題，每章修一次、再查一次，大約 4 次 AI 呼叫。額度不夠的部分會一起加上。'));
  assert.ok(texts(card).includes('其中 2 項已經修過 2 輪，可能還是修不掉。另外 1 項是章節狀態（校對沒過、圖片對不上），這一輪不處理。'));
  assert.deepEqual(buttonsOf(card).map(b => b.text), ['取消', '開始修']);
  assert.ok(classOf(card, 'vam-book-fix-again-go').cls.includes('mod-cta'));
  // zero clauses are omitted: no stubborn
  const noStubborn = classOf(drawAgain(againData({ a: slot({ open: [item('1')] }) }), doneProgStatus(), againActions(true)), 'vam-book-fix-again-card');
  assert.ok(texts(noStubborn).includes('另外 1 項是章節狀態（校對沒過、圖片對不上），這一輪不處理。'));
  assert.ok(!texts(noStubborn).join('').includes('0 項') && !texts(noStubborn).join('').includes('已經修過'));
  // no status chapters: the stubborn clause alone
  const noStatus = bundle.bookBarState(data, doneProg(), noStage);
  const cardNoStatus = classOf(ui.renderBookBar(dom.element('div'), noStatus, { ...calls().actions, fixAgain: againActions(true).fixAgain }), 'vam-book-fix-again-card');
  assert.ok(texts(cardNoStatus).includes('其中 2 項已經修過 2 輪，可能還是修不掉。'));
  assert.ok(!texts(cardNoStatus).join('').includes('章節狀態'));
  // neither: no note paragraph at all
  const plain = ui.renderBookBar(dom.element('div'), bundle.bookBarState(againData({ a: slot({ open: [item('1')] }) }), doneProg(), noStage), { ...calls().actions, fixAgain: againActions(true).fixAgain });
  assert.equal(classOf(plain, 'vam-book-fix-again-note'), undefined);
  // only the whole-book slot has items
  const bookOnly = ui.renderBookBar(dom.element('div'), bundle.bookBarState(againData({}, slot({ open: [item('9')] })), doneProg(), noStage), { ...calls().actions, fixAgain: againActions(true).fixAgain });
  assert.ok(texts(classOf(bookOnly, 'vam-book-fix-again-card')).includes('全書校對還有 1 項問題，修一次、再查一次，大約 2 次 AI 呼叫。額度不夠的部分會一起加上。'));
  // cancel, Escape, confirm
  dom.find(card, i => i.cls.includes('vam-book-fix-again-cancel')).click();
  dom.find(card, i => i.cls.includes('vam-book-fix-again-go')).click();
  const esc = { key: 'Escape', stopped: false, prevented: false, stopPropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; } };
  card.listeners.keydown.forEach(fn => fn(esc));
  assert.deepEqual(a.log, ['cancel', 'confirm', 'cancel']);
  assert.ok(esc.stopped && esc.prevented);
  // both asked: only the abandon card is drawn
  const both = drawAgain(data, doneProgStatus(), againActions(true), { asking: true });
  assert.ok(classOf(both, 'vam-book-abandon-card') && !classOf(both, 'vam-book-fix-again-card'));
  // other languages have every key
  for (const language of ['en', 'zh-CN']) {
    lang(language);
    const l = drawAgain(data, doneProg(), againActions(true));
    const text = texts(classOf(l, 'vam-book-fix-again-card')).join('|');
    assert.ok(!/ui\.book/.test(text) && text.includes('2') && text.includes('3') && text.includes('4'), language);
  }
  lang('zh-TW');
});

test('fix again (running): the bar says AI 修正中 done / total with the open count and a single stop; no button, link or remove while it runs; the finished bar is the done bar again', () => {
  lang('zh-TW');
  const data = againData({ a: slot({ open: [item('1')] }) });
  const a = againActions();
  const c = calls(); c.actions.fixAgain = a.fixAgain; c.actions.abandon = { asking: false, ask() {}, cancel() {}, confirm() {} };
  const state = ui.bookBarState(data, doneProg({ active: true, again: { done: 7, total: 20 } }), noStage);
  const bar = ui.renderBookBar(dom.element('div'), state, c.actions);
  assert.ok(texts(bar).includes('圖文書：AI 修正中'));
  assert.ok(texts(bar).includes('AI 修正中 7 / 20・仍有問題 1'));
  assert.deepEqual(buttonsOf(bar).map(b => b.text), ['停止']);
  buttonsOf(bar)[0].click();
  assert.deepEqual(c.log, ['stop']);
  const after = drawAgain(data, doneProg(), againActions());
  assert.ok(texts(after).includes('圖文書：已完成'));
  assert.ok(buttonsOf(after).some(b => b.text === '再修一輪'));
  // a stale `again` from a progress record whose drive ended is not drawn
  assert.ok(!ui.bookBarState(data, doneProg({ active: false, again: { done: 1, total: 2 } }), noStage).again);
  for (const language of ['en', 'zh-CN']) {
    lang(language);
    assert.ok(!/ui\.book/.test(texts(ui.renderBookBar(dom.element('div'), state, c.actions)).join('|')), language);
  }
  lang('zh-TW');
});

// ---- the start card's chat with the chief editor (2026-11-25) ----
const chatInput = modal => dom.findAll(modal.modalEl, i => i.tag === 'input' && i.attrs.id === 'vam-book-chat-input')[0];
const chatSend = modal => dom.findAll(modal.modalEl, i => i.tag === 'button' && (i.cls ?? '').includes('vam-book-chat-send'))[0];
const byCls = (modal, cls) => dom.findAll(modal.modalEl, i => (i.cls ?? '').split(/\s+/).includes(cls));
const say = (modal, text) => { chatInput(modal).value = text; chatInput(modal).fire('input'); chatSend(modal).click(); };
const chatHarness = async (impl, { suggest = true, existing } = {}) => {
  const h = await harness({ book: false });
  h.ctl.impl = async () => SUGGEST;
  h.plugin.editBookSettings = (input, signal) => { h.edits.push({ input, signal }); return impl(input, signal); };
  h.edits = [];
  if (existing) await h.plugin.repo.writeBookSettings(rootPath(h), existing);
  const modal = await openCard(h);
  if (suggest) { await dom.tick(); await dom.tick(); await dom.tick(); }
  return { h, modal };
};
const CHANGED = { goal: '新的學習目標', tone: '像說書人講懸案' };

test('chat: a card without editSettings has no request box (and the fields are not folded)', async () => {
  const h = await harness({ book: false });
  h.ctl.impl = async () => SUGGEST;
  const modal = new bundleStart.BookStartModal({}, { cards: 3, models: { plan: 'a', write: 'b', images: 'c', proof: 'd' }, modelChoice: { options: () => ['a'], label: x => x, onChange() {} }, settings: {}, onStart() {} });
  modal.open();
  assert.equal(chatInput(modal), undefined);
  assert.equal(byCls(modal, 'vam-book-start-ask').length, 0);
  assert.equal(dom.find(modal.modalEl, i => i.tag === 'details'), undefined);
  modal.close();
  // V3.3 P5.1a: the side-by-side chat column is gone; the request box is one column at every width.
  assert.match(css, /\.vam-book-start-ask \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  assert.doesNotMatch(css, /\.vam-book-start-split/);
});
