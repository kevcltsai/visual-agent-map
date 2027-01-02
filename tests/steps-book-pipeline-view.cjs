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
export { bookChapterCalls, bookWholeCalls, bookStartEstimate, bookStartEstimateText, bookSettingsPatch, BookStartModal, BOOK_SUGGEST_TIMEOUT_MS, BOOK_TIME_CALIBRATION } from "./experiences/visual-map/book-pipeline-start-modal";
export { BOOK_TIME_RUNS, bookOptionalShare } from "./core/book-pipeline/estimate";
export { deletedChapterTitles, mentionedDeletedChapters, renderBookSettingsFields } from "./experiences/visual-map/book-pipeline-start-modal";
export { BookStepError } from "./core/steps/book-pipeline/base";
export { BookPipelineRunError, stepCounts } from "./experiences/visual-map/book-pipeline-run";
export { readBookPipeline } from "./core/book-pipeline/model";
export { giveUpV2Book } from "./experiences/visual-map/book-v2";
export { bookProofKey } from "./core/book-pipeline/round-plan";
export { aiProofKey } from "./core/book-pipeline/ai-proof";
export { bookStructure } from "./core/book-pipeline/structure";
export { OPEN_ISSUES_MARKER } from "./core/book-pipeline/open-issues";
export { reviewEntries, putProgramCallout, collapseReviewCallouts, markReviewHandled } from "./experiences/visual-map/book-pipeline-review";
export { VisualAgentMapView } from "./experiences/visual-map/view";
export { BookBar } from "./experiences/visual-map/book-bar";
export { setUiLanguage, t } from "./i18n";
`, { obsidian: { ...support.obsidian, Modal: dom.makeModal(), Notice: dom.makeNotice(notices), Component: class {}, MarkdownRenderChild: class {} } }, { createFragment: dom.createFragment, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, Option: OptionStub, window: { setTimeout: (fn, ms) => (ms === 20000 && timers.hold ? (timers.held.push(fn), 99) : setTimeout(fn, ms)), clearTimeout, setInterval, clearInterval } });
const { setUiLanguage, t: tr } = bundle;
const legacy = require('./support-legacy-boxes.cjs')(bundle);
const { OPEN_ISSUES_MARKER } = bundle;
const ui = bundle, runModule = bundle, model = bundle, bundleStart = bundle;
const flat = text => text.replace(/\s+/g, ' ');
const view_ts = flat(['view.ts', 'book-bar.ts', 'book-start.ts'].map(name => fs.readFileSync(path.join(root, 'experiences/visual-map', name), 'utf8')).join('\n'));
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
// What the book itself offers; the key that opens the details (run-stack.ts) is not one of them.
const buttonsOf = bar => dom.findAll(bar, i => i.tag === 'button' && !dom.hasCls(i, 'vam-run-toggle'));
const track = bar => dom.find(bar, i => i.attrs.role === 'progressbar');
/** Each book card's three lights, in map order: "plan:on write:run proof:off". */
const cardLights = stage => dom.findAll(stage, i => (i.cls ?? '').split(/\s+/).includes('vam-book-lights'))
  .map(row => row.children.map(light => light.cls.replace(/^vam-book-light is-(\w+) is-(\w+)$/, '$1:$2')).join(' '));

test('bar: running writing phase shows the phase, one plain sentence with the progress, a stop button and a progressbar with aria values and a text alternative; no stage list', () => {
  lang('zh-TW');
  const stages = { a: 'checked', b: 'needs-review', c: 'written', d: 'planned' };
  const d = draw(bookData(), progress({ current: [{ nodeId: 'a', step: 'proof', startedAt: 1 }] }), id => stages[id]);
  assert.equal(d.bar.attrs.role, 'group');
  assert.ok(texts(d.bar).includes('圖文書：寫作、找圖與校對中'));
  assert.equal(dom.findAll(d.bar, i => i.tag === 'li').length, 0, 'no five-stage list');
  // The one plain sentence is the explanation line; the done count and the chapter in work stay for screen readers.
  const say = dom.find(d.bar, i => i.cls.includes('vam-book-say-main'));
  assert.equal(say.text, '② 寫作、③ 校對同時在跑：寫完一張就馬上校對。');
  assert.equal(say.attrs['aria-description'], '寫作中 · 已完成 2/4 章，正在寫第 3 章');
  const t = track(d.bar);
  // Only lit lights fill the track: plan 4 cards + whole-book plan + chief editor = 6, writing 3 (a, b, c), proofread 0 (a is in
  // its proofread, b needs a look); the denominator is 4 cards x 3 + 3 whole-book jobs.
  assert.deepEqual([t.attrs['aria-valuemin'], t.attrs['aria-valuemax'], t.attrs['aria-valuenow']], ['0', '15', '9']);
  assert.equal(t.attrs['aria-valuetext'], '流程完成 60%');
  assert.deepEqual(buttonsOf(d.bar).map(b => b.text), ['停止']);
  const segs = dom.findAll(t, i => i.cls.includes('vam-book-seg'));
  assert.deepEqual(segs.map(seg => seg.cls), ['vam-book-seg is-plan', 'vam-book-seg is-write'], 'no proofread segment while nothing is proofread');
  assert.deepEqual([d.state.model.segments.plan, d.state.model.segments.write, d.state.model.segments.proof], [6, 3, 0]);
  assert.equal(dom.findAll(d.bar, i => (i.cls ?? '').includes('mod-warning')).length, 0, 'stop is no longer a warning button');
  buttonsOf(d.bar)[0].click();
  assert.deepEqual(d.log, ['stop']);
  assert.equal(dom.findAll(d.bar, i => /分鐘/.test(i.text ?? '')).length, 0, 'no remaining-time number in stage 1');
  assert.ok(!texts(d.bar).some(x => /全書企劃|逐章企劃|找圖 |校對 \d/.test(x)), JSON.stringify(texts(d.bar)));
});

test('bar: every phase and status has its own words (zh-TW, en, zh-CN); gate 2 and a gate 1 without a plan review read as writing', () => {
  const words = {
    'zh-TW': { planning: '圖文書：企劃中', gate1: '圖文書：全書企劃好了，看方向對不對', writing: '圖文書：寫作、找圖與校對中', done: '圖文書：已完成', stopped: '圖文書：已停止', budget: '額度快用完：寫好的 2 章已收尾，還差 2 章', review: '圖文書：等你確認' },
    en: { planning: 'Picture book: Planning', gate1: 'Picture book: Whole-book plan ready, check the direction', writing: 'Picture book: Writing, finding pictures and proofreading', done: 'Picture book: Finished', stopped: 'Picture book: Stopped', budget: 'Budget almost used up: 2 chapters wrapped up, 2 to go', review: 'Picture book: Waiting for your confirmation' },
    'zh-CN': { planning: '图文书：企划中', gate1: '图文书：全书企划好了，看方向对不对', writing: '图文书：写作、找图与校对中', done: '图文书：已完成', stopped: '图文书：已停止', budget: '额度快用完：写好的 2 章已收尾，还差 2 章', review: '图文书：等你确认' }
  };
  for (const [language, expected] of Object.entries(words)) {
    lang(language);
    for (const phase of ['planning', 'gate1', 'writing', 'gate2']) {
      const over = phase === 'gate1' ? { phase, planReview: true, trial: ['a'] } : { phase };
      assert.equal(ui.bookTitleText(ui.bookBarState(bookData(over), progress({ phase }), noStage)), expected[phase === 'gate2' ? 'writing' : phase], `${language} ${phase}`);
    }
    // Decision 7: a gate 1 after the trial (no plan review, a trial) waits for the owner's look at the trial; one with neither is writing.
    assert.equal(ui.bookTitleText(ui.bookBarState(bookData({ phase: 'gate1', trial: ['a'] }), progress({ phase: 'gate1', active: false }), noStage)), expected.review, `${language} gate1 after the trial`);
    assert.equal(ui.bookTitleText(ui.bookBarState(bookData({ phase: 'gate1' }), progress({ phase: 'gate1' }), noStage)), expected.writing, `${language} gate1 without a plan review or a trial`);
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

test('bar: budget pause shows the wrap-up title, one "加額度繼續" with the computed amount and a stop link; one click adds and resumes', () => {
  lang('zh-TW');
  const d = draw(bookData({ status: 'stopped', pauseReason: 'budget' }), progress({ status: 'stopped', active: false, pauseReason: 'budget', budget: { used: 300, limit: 300 } }));
  assert.ok(texts(d.bar).includes('額度快用完：寫好的 2 章已收尾，還差 2 章'));
  assert.deepEqual(buttonsOf(d.bar).map(b => b.text), ['加額度繼續（約 267 萬 token）', '停止']);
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
  // No cards: the denominator is the 3 whole-book jobs only (never 0, so nothing divides by zero); lit = whole-book plan + chief.
  assert.deepEqual([t.attrs['aria-valuemax'], t.attrs['aria-valuenow']], ['3', '2']);
  assert.equal(t.attrs['aria-valuetext'], '流程完成 67%');
  const segs = dom.findAll(t, i => i.cls.includes('vam-book-seg'));
  assert.deepEqual(segs.map(seg => seg.cls), ['vam-book-seg is-plan']);
  assert.ok(segs.every(seg => Number.isFinite(parseFloat(seg.style.width))), 'every segment width is a number');
  const none = ui.bookProgressOf(bookData({ order: [], globalPlanned: false, phase: 'planning' }), undefined, noStage);
  assert.equal(ui.bookFootText({ ...none, denominator: 0, lit: 0 }), '流程完成 0%', 'a zero denominator reads 0%, not NaN');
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
  const pass = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/card-paint-pass.ts'), 'utf8');
  const at = pass.indexOf('  rebuildLoadedCards(');
  assert.match(pass.slice(at, pass.indexOf('this.drawEdges()', at)), /this\.drawCards\(cut =>/, 'the batch draws through the shared paint set-up');
  const shared = pass.slice(pass.indexOf('  drawCards(draw'), at);
  assert.match(shared, /this\.paintBookStructure = \{ value: this\.bookStructurePanel\.bookStructureNow\(\) \}/);
  assert.match(shared, /this\.paintBookStructure = null/);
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
  assert.match(messages[0], /最上層卡片/);
});

test('issue text: neutral codes become Chinese reasons; unknown codes get the generic sentence', () => {
  lang('zh-TW');
  assert.equal(ui.bookIssueText('write failed: invalid_reply'), '寫作失敗：AI 回覆格式不符');
  assert.equal(ui.bookIssueText('plan failed: failed'), '企劃失敗：執行失敗');
  assert.equal(ui.bookIssueText('proof failed: no_open_page'), '校對時一個來源頁都打不開，無法核對。請按「重寫這一篇」，或打開卡片自己查證。');
  assert.equal(ui.bookIssueText('proof failed: no_body'), '這張卡還沒有正文，沒東西可校對。請按「重寫這一篇」重寫，或打開卡片自己補上內文。');
  assert.equal(ui.bookIssueText('write failed: no_body'), 'AI 這次沒寫出正文，卡片維持原樣。請按「重寫這一篇」再寫一次。');
  // A fix round that brought no text back: the chapter keeps its text, the line says so and still names what is open.
  const kept = ui.bookIssueText('write failed: fix_no_body + proof unmet: P1 images:off:1');
  assert.ok(kept.startsWith('這次自動修正沒成功：AI 沒交回正文，所以沒有改動，原本的內容還在。'), kept);
  assert.doesNotMatch(kept, /沒寫出正文|沒有正文/);
  for (const code of ['no_body', 'empty_list', 'unparsable', 'missing_item', 'duplicate_item', 'unknown_item', 'no_open_page', 'invalid_reply', 'failed']) { const text = ui.bookIssueText(`proof failed: ${code}`); assert.ok(!/校對失敗|地圖|[a-z]+_[a-z]+/.test(text), `${code}: ${text}`); assert.ok(/這張|這一篇/.test(text), code); }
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

test('view: a card left out of the book carries a chip, merged ones name the target by its current title; it follows the data and goes with it', async () => {
  const h = await harness({ book: true, phase: 'gate1', keys: ['root', 'a', 'b', 'c'] });
  const chips = () => dom.findAll(h.paint(), i => i.cls === 'vam-book-leftout').map(i => i.text);
  assert.deepEqual(chips(), [], 'a run without leftOut draws nothing new');
  const raw = h.view.map.bookPipeline;
  h.view.map.bookPipeline = { ...raw, leftOut: { [h.ids.a]: {}, [h.ids.b]: { into: h.ids.c } } };
  assert.deepEqual(chips(), ['不在這本書', '已併入〈c〉'], 'repainted from the same map object, no reopen');
  const chip = dom.findAll(h.paint(), i => i.cls === 'vam-book-leftout')[1];
  assert.equal(chip.attrs?.title ?? chip.title, '已併入〈c〉', 'the full text is also the tooltip, as readable text for a screen reader');
  h.view.notes.get(h.ids.c).title = 'C2';
  assert.deepEqual(chips(), ['不在這本書', '已併入〈C2〉'], 'the target was renamed');
  h.view.notes.delete(h.ids.c);
  assert.deepEqual(chips(), ['不在這本書', '不在這本書'], 'the target is gone: the first text');
  h.view.map.bookPipeline = { ...raw, leftOut: { [h.ids.b]: { into: h.ids.c } } };
  assert.deepEqual(chips(), ['不在這本書'], 'a card put back loses its chip');
  h.view.map.bookPipeline = undefined;
  assert.deepEqual(chips(), [], 'an abandoned book (plain mind map) has no chip');
  for (const language of ['en', 'zh-CN']) { lang(language); const header = dom.element('div'); ui.renderBookLeftOut(header, { into: 'x' }, 'T'); ui.renderBookLeftOut(header, {}); assert.ok(texts(header).every(text => text.length > 2)); }
  lang('zh-TW');
  assert.match(css, /\.vam-book-leftout \{[^}]*white-space: nowrap/);
});

test('view: proof marks (needs-review pill, issue line, seam pill) show at gate 2 and are hidden once the book is done; other pills stay', async () => {
  const marks = async phase => {
    const h = await harness({ book: true, phase, stages: { root: 'planned', a: 'checked', b: 'needs-review' }, issue: 'write failed: invalid_reply' });
    Object.assign(h.view.notes.get(h.ids.a), { pipelineIssue: 'structure unmet: C1', pipelineSeam: 'x' });
    const stage = h.paint();
    return { states: dom.findAll(stage, i => i.cls.includes('vam-book-state')).map(i => i.text), lights: cardLights(stage), issues: dom.findAll(stage, i => i.cls.includes('vam-card-book-issue')).length, roles: dom.findAll(stage, i => i.cls === 'vam-book-role').length };
  };
  // The planned / checked / needs-review pills are now the three lights (approved mockup); b's write failed, so its writing light is orange.
  const lights = ['plan:on write:off proof:off', 'plan:on write:on proof:on', 'plan:on write:warn proof:off'];
  const gate2 = await marks('gate2');
  assert.deepEqual(gate2.states, ['接縫需看']);
  assert.deepEqual(gate2.lights, lights);
  assert.equal(gate2.issues, 2);
  const done = await marks('done');
  assert.deepEqual(done.states, [], 'no seam pill once done');
  // The mockup's finished book ("done, but N cards need your look") keeps the orange light; only the issue line goes.
  assert.deepEqual(done.lights, lights);
  assert.equal(done.issues, 0);
  assert.equal(done.roles, 3, 'role tags stay');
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
async function harness({ book, stages = {}, issue, phase, keys = ['root', 'a', 'b'], realTree = false }) {
  const { repo, app } = support.fixture('zh-TW', { linkIndex: true });
  const settings = { ...support.DEFAULT_SETTINGS, language: 'zh-TW', cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  const mapDoc = { id: 'map-bk1', title: 'BK', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-bk1');
  const ids = {};
  for (const [key, parent] of keys.map(key => [key, key === 'root' ? null : 'root'])) {
    const created = await repo.createNote(key, 'gpt-6-luna', mapDoc, MAP, 'workspace', { summary: `summary of ${key}` });
    Object.assign(created, { parentId: parent ? ids[parent] : null, x: 0, y: mapDoc.nodes.length * 100 });
    mapDoc.nodes.push(created); ids[key] = created.id;
  }
  if (book) mapDoc.bookPipeline = bookData({ order: keys.map(key => ids[key]), ...(phase ? { phase } : {}) });
  await app.vault.create(MAP, support.core.serializeMap(mapDoc));
  await repo.rebuildDerivedData();
  notices.length = 0;
  setUiLanguage('zh-TW');
  const { VisualAgentMapView } = bundle;
  const entries = [];
  const languages = [];
  const ctl = { calls: [], saves: [], impl: async () => ({}) };
  const plugin = support.withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    mutate: work => Promise.resolve().then(work),
    getBookPipelineProgress: () => undefined,
    modelLabel: model => `M:${model}`,
    availableModels: () => ['claude:sonnet', 'claude:opus', 'claude:haiku'],
    saveSettings: async () => { ctl.saves.push({ ...settings }); },
    suggestBookSettings: (input, signal) => { ctl.calls.push({ input, signal }); return ctl.impl(input, signal); },
    startBookPipeline: async (p, o) => { const { language, ...rest } = o ?? {}; languages.push(language); entries.push(Object.keys(rest).length ? ['start', p, rest] : ['start', p]); },
    stopBookPipeline: async p => { entries.push(['stop', p]); },
    resumeBookPipeline: async (p, o) => { entries.push(['resume', p, o]); },
    confirmBookGate1: async p => { entries.push(['confirm', p]); },
    abandonBookPipeline: async p => { entries.push(['abandon', p]); },
    fixBookAgain: async p => { entries.push(['again', p]); }
  });
  support.attachTopicRuns(plugin);
  const view = new VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.mapCanvas.stageEl = dom.element('div'); view.contentEl = dom.element('div');
  // Most tests here start the card on a map the start does not turn into a book tree first; the `realTree` cases do.
  if (!realTree) view.bookStart.bookTreePreview = () => null;
  view.mapCamera.focusNode = () => {}; view.openDetails = () => {}; view.cardMarks.labelCard = () => {};
  view.mapWrite.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  await view.mapWrite.hydrate();
  for (const [key, stage] of Object.entries(stages)) Object.assign(view.notes.get(ids[key]), { pipelineStage: stage, bookRole: key === 'root' ? 'intro' : 'body', ...(stage === 'needs-review' ? { pipelineIssue: issue } : {}) });
  view.render = () => { view.rendered = (view.rendered ?? 0) + 1; };
  view.selection.moveTabStop(view.keyboardNav.defaultTabStop(view.map.nodes));
  const paint = () => { view.mapCanvas.stageEl = dom.element('div'); view.mapCanvas.cardEls.clear(); for (const n of view.map.nodes) view.renderNode(n); return view.mapCanvas.stageEl; };
  return { view, ids, paint, entries, languages, notices, plugin, ctl, repo, app };
}
/** The toolbar entry opens the start card; pressing its Start button runs the entry. */
async function startFromCard(h) {
  await h.view.startBookPipelineFromUi();
  const modal = h.view.bookStart.bookStartModal;
  assert.ok(modal?.isOpen, 'the start card is open');
  dom.findAll(modal.modalEl, i => i.tag === 'button').find(b => b.text === '開始').click();
  await dom.tick();
}
const cardClasses = stage => new Set(dom.findAll(stage, () => true).flatMap(i => i.classes));

test('view: a map without bookPipeline draws no new element on any card, even when a note carries pipeline fields', async () => {
  const h = await harness({ book: false, stages: { a: 'checked', b: 'needs-review' }, issue: 'write failed: failed' });
  const classes = cardClasses(h.paint());
  for (const name of classes) assert.ok(!/book/.test(name), name);
  assert.equal(dom.findAll(h.view.mapCanvas.stageEl, i => (i.text ?? '').includes('實際講了')).length, 0);
  assert.equal(dom.find(h.view.mapCanvas.stageEl, i => i.cls.includes('vam-card-book-issue')), undefined);
  const toolbar = dom.element('div');
  h.view.bookBar.renderBookPipelineBar(toolbar);
  assert.equal(toolbar.children.length, 0);
});

test('view: a bookPipeline map shows the stage and role labels, the summary prefixes, and the reason inside the needs-review card; the old chips stay', async () => {
  const h = await harness({ book: true, stages: { root: 'planned', a: 'checked', b: 'needs-review' }, issue: 'write failed: invalid_reply' });
  const stage = h.paint();
  assert.equal(dom.findAll(stage, i => i.cls.includes('vam-book-state')).length, 0, 'the lights replace the state pills');
  // While writing, a checked chapter whose AI proofread is still due is not proofread yet (decision 1: proofread includes the AI's).
  assert.deepEqual(cardLights(stage), ['plan:on write:off proof:off', 'plan:on write:on proof:off', 'plan:on write:warn proof:off']);
  const warnLight = dom.find(stage, i => (i.cls ?? '').includes('is-write is-warn'));
  assert.equal(warnLight.attrs['aria-label'], '寫作：' + tr('ui.book_light_warn'), 'the state is in words for screen readers');
  assert.deepEqual(dom.findAll(stage, i => i.cls === 'vam-book-role').map(i => i.text), ['前言', '第 1 章', '第 2 章']);
  assert.deepEqual(dom.findAll(stage, i => i.cls.includes('vam-book-summary-prefix')).map(i => i.text), ['本章會講：', '實際講了：', '實際講了：']);
  assert.deepEqual(dom.findAll(stage, i => i.cls.includes('vam-card-book-issue')).map(i => i.text), ['需人看：寫作失敗：AI 回覆格式不符']);
  const summary = dom.find(stage, i => i.cls.includes('vam-card-summary'));
  assert.equal(summary.children[0].cls, 'vam-book-summary-prefix', 'the prefix comes first');
  assert.equal(h.view.notes.get(h.ids.a).summary, 'summary of a', 'the note text is not changed');
  // The three state chips this test counted are now each card's row of three lights.
  assert.deepEqual(dom.findAll(stage, i => i.cls === 'vam-book-lights').map(row => row.children.length), [3, 3, 3], 'every book card draws its three lights');
});

test('view: a card the author step is writing shows "writing" and a ticking clock, and the entry is cleaned up with the view', async () => {
  const h = await harness({ book: true, stages: { a: 'planned' } });
  const path = h.view.map.nodes.find(n => n.id === h.ids.a).path;
  h.view.bookBar.bookAuthoring.set(path, Date.now() - 42_000);
  const stage = h.paint();
  const light = dom.find(stage, i => (i.cls ?? '') === 'vam-book-light is-write is-run');
  assert.ok(light, 'the writing light blinks');
  assert.equal(light.attrs['aria-label'], '寫作：進行中');
  const clock = dom.find(light, i => (i.cls ?? '') === 'vam-book-light-clock');
  assert.match(clock.text, /0:4\d/);
  assert.ok(h.view.researchStageClock.researchElapsed.has(clock), 'the existing one-second tick owns the clock');
  assert.equal(dom.findAll(stage, i => (i.cls ?? '').includes('is-run')).length, 1, 'only that card blinks');
  assert.match(view_ts, /this\.bookBar\.bookAuthoring\.clear\(\);/);
  assert.match(view_ts, /finally \{ this\.bookBar\.bookAuthoring\.delete\(node\.path\);/);
});

test('rerun wording: the button on every book card (preface, chapter, section), the note box button and the card menu item share one label that does not say "chapter", and every sentence that names the button uses it (three languages)', () => {
  for (const language of ['zh-TW', 'zh-CN', 'en']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'i18n', `${language}.ts`), 'utf8');
    const value = key => { const m = src.match(new RegExp(`"${key.replace(/\./g, '\\.')}":\\s*\n?\\s*("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*')`)); assert.ok(m, `${language}: ${key}`); return m[1].slice(1, -1); };
    const label = value('ui.book_panel_rerun_card');
    assert.equal(value('ui.book_note_attention_rerun'), label, language);
    assert.equal(value('ui.book_card_menu_rerun'), label, language);
    assert.doesNotMatch(label, /章|chapter|card|張|张/i, `${language}: ${label}`);
    const named = [...src.matchAll(/[「“"]((?:重跑|重寫|重写|Rerun|Rewrite)[^」”"]{0,20})[」”"]/g)].map(m => m[1]).filter(name => /這一[章張篇]|这一[章张篇]|this (?:chapter|card|part)/i.test(name));
    assert.ok(named.length > 5, language);
    for (const name of named) assert.equal(name, label, `${language}: a sentence names "${name}"`);
    assert.doesNotMatch(src, /再重跑這一章|再重跑这一章|then rerun this chapter|可以重跑這一章|可以重跑这一章/, language);
  }
});

test('T3 card button: gate 2 and done book cards carry "重寫這一篇" in the tool row; it runs the rerun, is disabled with the reason while another card, the whole book or a chat is busy; none at gate 1, while writing, or on a plain map', async () => {
  const h = await harness({ book: true, stages: { a: 'checked', b: 'needs-review' }, issue: 'write failed: invalid_reply' });
  const calls2 = [];
  h.plugin.rerunBookCard = async (p, id) => { calls2.push([p, id]); return {}; };
  h.view.bookBar.rereadBookCard = async () => {};
  const rerunButtons = stage => dom.findAll(stage, i => i.tag === 'button' && i.cls.includes('vam-node-rerun'));
  const withProgress = over => { h.plugin.getBookPipelineProgress = () => progress({ phase: 'gate2', active: false, ...over }); h.view.runAvailability.bookPipelineSeen = null; };
  withProgress({});
  const stage = h.paint();
  const buttons = rerunButtons(stage);
  assert.equal(buttons.length, 3, 'every book card');
  assert.ok(buttons.every(b => /重寫這一篇/.test(texts(b).join('')) && !b.disabled));
  assert.ok(buttons.every(b => dom.findAll(stage, i => i.cls.includes('vam-node-header')).some(t => t.children.includes(b))), 'in the card header, which always shows (not the hover-only tool row)');
  assert.ok(buttons.every(b => !dom.findAll(stage, i => i.cls.includes('vam-node-tools')).some(t => t.children.includes(b))));
  buttons[1].click();
  await dom.tick();
  assert.deepEqual(calls2, [[MAP, h.ids.a]]);
  assert.ok(h.view.rendered >= 1, 'the map repaints afterwards');
  withProgress({ phase: 'done' });
  assert.equal(rerunButtons(h.paint()).length, 0, 'gone once the review is finished (the right-click item stays)');
  withProgress({ rerun: { nodeId: h.ids.a, startedAt: 1 }, active: true });
  const busy = rerunButtons(h.paint());
  assert.ok(busy.every(b => b.disabled), 'one rerun at a time');
  assert.equal(busy[1].attrs.title, '這一張正在重跑');
  assert.equal(busy[2].attrs.title, '這一張正在重跑'.replace('這一張', '另一張') );
  withProgress({ active: true });
  assert.equal(rerunButtons(h.paint())[0].attrs.title, '圖文書正在執行，等它結束後再重跑');
  withProgress({ busyCards: [h.ids.b] });
  assert.equal(rerunButtons(h.paint())[2].attrs.title, '這一張正在重跑');
  withProgress({});
  h.view.chatTurns.chain = { current: {} };
  assert.equal(rerunButtons(h.paint())[0].attrs.title, '對話進行中，等它結束後再重跑');
  h.view.chatTurns.chain = { current: null };
  for (const phase of ['gate1', 'writing', 'planning']) { withProgress({ phase }); assert.equal(rerunButtons(h.paint()).length, 0, phase); }
  const plain = await harness({ book: false, stages: { a: 'checked' } });
  assert.equal(rerunButtons(plain.paint()).length, 0);
  assert.match(css, /\.vam-node-header > \.vam-node-rerun \{ display: inline-flex;[^}]*white-space: nowrap; \}/);
  assert.doesNotMatch(css, /vam-node-rerun[^{]*\{[^}]*display: none/);
  assert.match(css, /\.vam-viewport\.is-zoomed-out \.vam-node-header > \.vam-node-rerun \{[^}]*position: absolute;[^}]*font-size: 0;[^}]*transform: scale\(calc\(0\.6 \/ var\(--vam-zoom, 1\)\)\);[^}]*transform-origin: right bottom;/);
  withProgress({});
  h.view.map.bookPipeline.order = [h.ids.root, h.ids.a];
  const partial = rerunButtons(h.paint());
  assert.equal(partial.length, 2, 'a card that is not in the book order has no rerun button');
  assert.ok(partial.every(b => b.disabled === false || !b.disabled));
  assert.equal(h.view.chapterRewrite.why(h.view.map.nodes.find(n => n.id === h.ids.b), true), undefined, 'nor a right-click item');
});

test('T3 view close: no rerun clock is left on a one-second timer (the card chip of a rerun starts none)', async () => {
  const h = await harness({ book: true, stages: { a: 'checked' } });
  h.plugin.getBookPipelineProgress = () => progress({ phase: 'gate2', active: true, current: [{ nodeId: h.ids.a, step: 'write', startedAt: 5 }], rerun: { nodeId: h.ids.a, startedAt: 5 } });
  h.view.runAvailability.bookPipelineSeen = null;
  const stage = h.paint();
  const chip = dom.find(stage, i => i.cls.includes('is-rerun'));
  assert.equal(chip.children[0].text, '處理中');
  assert.equal(h.view.researchStageClock.researchElapsed.size, 0);
  assert.equal(h.view.researchStageClock.researchTick, null, 'no interval was created');
});

test('view: the bar draws for a book map from getBookPipelineProgress and its buttons call the plugin entries with this map', async () => {
  const h = await harness({ book: true });
  h.view.map.bookPipeline.planReview = true;
  h.plugin.getBookPipelineProgress = p => (p === MAP ? progress({ phase: 'gate1', active: false }) : undefined);
  const toolbar = dom.element('div');
  h.view.bookBar.renderBookPipelineBar(toolbar);
  const bar = toolbar.children[0];
  assert.ok(dom.hasCls(bar, 'vam-book-bar') && dom.hasCls(bar, 'vam-run'));
  const confirm = buttonsOf(bar).find(b => b.text === '方向對，開始寫');
  confirm.click();
  await dom.tick();
  assert.equal(JSON.stringify(h.entries), JSON.stringify([['confirm', MAP]]));
  assert.equal(h.view.rendered, 1, 'the map repaints after the entry');
  h.plugin.getBookPipelineProgress = () => progress({ status: 'stopped', active: false, pauseReason: 'budget' });
  const second = dom.element('div');
  h.view.bookBar.renderBookPipelineBar(second);
  buttonsOf(second.children[0]).find(b => /^加額度繼續/.test(b.text)).click();
  await dom.tick();
  assert.equal(JSON.stringify(h.entries[1]), JSON.stringify(['resume', MAP, { addTokens: 2670000 }]));
});

test('view: an unreadable bookPipeline key draws no bar and no labels (the entries refuse it with a message)', async () => {
  const h = await harness({ book: true, stages: { a: 'checked' } });
  h.view.map = { ...h.view.map, bookPipeline: { v: 99 } };
  const toolbar = dom.element('div');
  h.view.bookBar.renderBookPipelineBar(toolbar);
  assert.equal(toolbar.children.length, 0);
  assert.equal(dom.find(h.paint(), i => i.cls.includes('vam-book-state')), undefined);
});

test('toolbar button and command: start calls the plugin entry; a refusal is a message, never an unhandled rejection', async () => {
  const h = await harness({ book: false });
  await startFromCard(h);
  assert.equal(JSON.stringify(h.entries), JSON.stringify([['start', MAP]]));
  for (const code of ['busy', 'blocked', 'root', 'exists', 'unusable']) {
    h.plugin.startBookPipeline = async () => { throw new runModule.BookPipelineRunError(code); };
    await startFromCard(h);
  }
  assert.equal(h.notices.length, 5);
  assert.match(h.notices[2], /最上層卡片/);
  h.plugin.startBookPipeline = async () => { throw new TypeError('network down'); };
  await startFromCard(h);
  assert.match(h.notices[5], /圖文書流水線無法執行/);
});

test('toolbar button is a primary button beside the map actions and the command has the same name (source)', () => {
  const header_ts = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map/header-bar.ts'), 'utf8');
  assert.match(header_ts, /headerActions\.createEl\("button", \{ cls: "mod-cta vam-book-button", text: t\("ui\.book_button"\) \}\)/);
  assert.match(header_ts, /bookButton\.addEventListener\("click", \(\) => void this\.bookStart\.startBookPipelineFromUi\(\)\)/);
  assert.match(main_ts, /addLocalizedCommand\("book-pipeline", "ui\.command_book_pipeline"/);
  for (const language of ['zh-TW', 'en', 'zh-CN']) {
    setUiLanguage(language);
    assert.equal(tr('ui.command_book_pipeline'), tr('ui.book_button'));
  }
  lang('zh-TW');
});

test('styles: the bar wraps full width inside the toolbar, buttons are focus-visible, colors are theme variables, no !important', () => {
  // Up to the tree-changes section appended after it (its yellow and purple tags are fixed colours of their own).
  const book = css.slice(css.indexOf('/* Picture-book pipeline (03b)'), css.indexOf('/* Tree changes:'));
  assert.match(css, /\.vam-run-row \{[^}]*flex-wrap: wrap/);
  assert.match(css, /\.vam-workspace \{[^}]*min-height: 50%/, 'the map keeps half of the pane');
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
// Everything but the kind sits under "More settings" (owner 2026-12-22): opened here, as the owner would, unless a test asks for the first screen.
const openCard = async (h, folded = false) => {
  await h.view.startBookPipelineFromUi();
  const modal = h.view.bookStart.bookStartModal, more = modal?.isOpen && !folded ? dom.find(modal.modalEl, i => i.tag === 'details') : null;
  if (more) { more.open = true; more.fire('toggle'); }
  return modal;
};
const cardButton = (modal, text) => dom.findAll(modal.modalEl, i => i.tag === 'button').find(b => b.text === text);
const rootPath = h => h.view.map.nodes.find(n => n.id === h.ids.root).path;

/** Shown on screen as far as a stand-in DOM can tell: no ancestor is hidden or a closed <details>. The real computed style is checked live. */
const shown = el => { for (let n = el; n; n = n.parent) if (n.hidden || (n.tag === 'details' && !n.open)) return false; return true; };
const field = (modal, label) => dom.findAll(modal.modalEl, i => i.tag === 'textarea').find(f => f.attrs['aria-label'] === label);

test('start card: opens with the estimate (every step counted, about minutes), the settings under "More settings", no model list; nothing starts yet', async () => {
  const h = await harness({ book: false });
  const modal = await openCard(h);
  assert.ok(modal.isOpen);
  assert.equal(h.entries.length, 0, 'nothing starts before the owner presses Start');
  const all = texts(modal.modalEl);
  assert.ok(all.includes('約 13 分鐘 · 約 842 萬 token（估計值，不是上限）'), all.join('|'));
  assert.ok(all.includes('AI 會企劃、寫作、找圖、校對每一章；第 1 章寫好後停下來給你看。'), 'one intro sentence holds the old promise lines');
  assert.ok(!all.some(x => /只會停一次|重跑那一章|前言 \+/.test(x)), 'no promise lines, no breakdown (the call-limit hint now says the book stops and asks when the limit is used up)');
  assert.equal(dom.findAll(modal.modalEl, i => i.tag === 'details').length, 1, 'one fold for everything with a ready value');
  const areas = dom.findAll(modal.modalEl, i => i.tag === 'textarea');
  assert.equal(areas.length, 6);
  for (const area of areas) assert.ok(shown(area), 'each field is on screen');
  assert.deepEqual(dom.findAll(modal.modalEl, i => i.tag === 'select').map(i => i.attrs.id), ['vam-book-start-language', 'vam-book-start-model-plan', 'vam-book-start-model-write', 'vam-book-start-model-images', 'vam-book-start-model-proof'], 'the book language and the model of each step');
  assert.deepEqual(dom.findAll(modal.modalEl, i => i.tag === 'button').map(b => b.text), ['書的語言：繁體中文', '想讀：1 小時', '取消', '開始']);
  // DOM order: kind, intro, "More settings", then the estimate in the action bar.
  const order = dom.findAll(modal.modalEl, () => true);
  const at = cls => order.findIndex(i => i.cls.split(' ').includes(cls));
  const places = ['vam-book-kind', 'vam-modal-intro', 'vam-book-start-more', 'vam-book-start-settings', 'vam-book-start-estimate'].map(at);
  assert.ok(places[0] >= 0 && places.every((n, i) => !i || places[i - 1] < n), places.join(','));
  assert.equal(dom.focusedNow().text, '開始', 'the keyboard starts on Start: Enter begins the book');
  cardButton(modal, '取消').click();
  assert.equal(modal.isOpen, false);
  assert.equal(h.entries.length, 0, 'Cancel starts nothing');
});

test('start card: the book language shows the content language by default (not the interface\'s); Start hands the shown or changed language to the run', async () => {
  const h = await harness({ book: false });
  const modal = await openCard(h);
  const select = () => dom.findAll(modal.modalEl, i => i.tag === 'select' && i.attrs.id === 'vam-book-start-language')[0];
  assert.equal(select().value, 'zh-TW');
  cardButton(modal, '開始').click();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(h.languages, ['zh-TW']);
  const again = await harness({ book: false });
  const second = await openCard(again);
  const pick = dom.findAll(second.modalEl, i => i.tag === 'select' && i.attrs.id === 'vam-book-start-language')[0];
  pick.value = 'en'; pick.change();
  cardButton(second, '開始').click();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(again.languages, ['en']);
});

test('start card: a model picked under "More settings" is saved when Start is pressed, before the run; Cancel saves nothing', async () => {
  const pick = modal => { const list = dom.findAll(modal.modalEl, i => i.tag === 'select' && i.attrs.id === 'vam-book-start-model-write')[0]; list.value = 'claude:haiku'; list.change(); };
  const h = await harness({ book: false });
  const modal = await openCard(h);
  pick(modal); cardButton(modal, '取消').click();
  assert.equal(h.ctl.saves.length, 0);
  const second = await openCard(h), save = h.plugin.saveSettings;
  h.plugin.saveSettings = async () => { assert.equal(h.entries.length, 0, 'saved before the run starts'); await save(); };
  pick(second); cardButton(second, '開始').click();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(h.ctl.saves.length, 1); assert.equal(h.ctl.saves[0].bookWriteModel, 'claude:haiku');
  assert.equal(h.entries.length, 1, 'and the run starts');
});

test('no element of ours is named is-loading: Obsidian draws its own progress line on that class', () => {
  const files = ['experiences', 'ui', 'core'].flatMap(dir => fs.readdirSync(path.join(root, dir), { recursive: true }).filter(f => String(f).endsWith('.ts')).map(f => path.join(dir, String(f))));
  for (const file of ['styles.css', ...files]) assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), /["'`.]is-loading\b/, file);
});

test('start card: the first screen makes no AI call; the suggestions are asked for once, when "More settings" is opened', async () => {
  const h = await harness({ book: false });
  h.ctl.impl = async () => SUGGEST;
  const modal = await openCard(h, true);
  await dom.tick(); await dom.tick();
  assert.equal(h.ctl.calls.length, 0);
  const more = dom.find(modal.modalEl, i => i.tag === 'details');
  for (const open of [true, false, true]) { more.open = open; more.fire('toggle'); }
  await dom.tick();
  assert.equal(h.ctl.calls.length, 1);
  cardButton(modal, '取消').click();
  assert.equal(h.ctl.saves.length, 0); assert.equal(h.entries.length, 0);
});

test('start: a title alone opens the card too (owner 2026-12-23): it says VAM plans the chapters, and the estimate counts a whole book', async () => {
  const h = await harness({ book: false });
  h.view.map.nodes = h.view.map.nodes.filter(n => n.id === h.ids.root);
  await h.view.startBookPipelineFromUi();
  const modal = h.view.bookStart.bookStartModal;
  assert.ok(modal && modal.isOpen);
  const all = texts(modal.modalEl);
  assert.ok(all.includes('只有一個題目，章節由 VAM 排'), all.join('|').slice(0, 400));
  assert.ok(!all.includes('整棵都用'));
  const tokens = Number(/約 ([\d,]+) 萬 token/.exec(all.join('|'))[1].replace(/,/g, ''));
  assert.ok(tokens > 400, `more than one card: ${tokens}`);
  assert.equal(h.entries.length, 0);
  modal.close();
});

// ---- the start card's grey suggestions (T1 P1b) ----
const SUGGEST = { reader: '對心理學有興趣的一般大人', goal: '能用日常例子說出主要概念', angle: '從日常現象進到理論', tone: '親切、少用術語', length: '約 1,500 字', style: '先舉例，再說概念' };
const pending = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

test('suggestions: one call on the picture model\'s entry with only the root title, summary and first-level chapter titles; they show as grey italic placeholders, the fields stay empty', async () => {
  const h = await harness({ book: false });
  h.ctl.impl = async () => SUGGEST;
  const modal = await openCard(h);
  await dom.tick(); await dom.tick(); await dom.tick();
  assert.equal(h.ctl.calls.length, 1);
  const input = h.ctl.calls[0].input;
  assert.deepEqual(Object.keys(input).sort(), ['chapters', 'language', 'mapPath', 'summary', 'title']);
  assert.equal(input.mapPath, MAP);
  assert.equal(JSON.stringify(input.chapters), JSON.stringify(['a', 'b']));
  for (const [label, key] of [['讀者', 'reader'], ['學習目標', 'goal'], ['想看的角度', 'angle'], ['語氣', 'tone'], ['每章最多字數', 'length'], ['寫作風格', 'style']]) {
    const area = field(modal, label);
    assert.equal(area.attrs.placeholder, SUGGEST[key]);
    assert.equal(area.value, '', 'the suggestion is a placeholder, not text the owner would have to delete');
    assert.ok(area.hasClass('vam-book-start-suggested'));
    assert.ok(shown(area));
  }
  assert.ok(!texts(modal.modalEl).includes('AI 正在依主題想建議，好了會以灰字提示在空白的框裡'), 'the waiting line is gone');
  // The grey italic look is real CSS on the placeholder (computed look: checked live).
  assert.match(css, /\.vam-book-start-field\.vam-book-start-suggested::placeholder \{[^}]*font-style: italic[^}]*color: var\(--vam-muted, var\(--text-muted\)\)/);
  modal.close();
});

test('suggestions: failure, a timeout (20 s) and a late answer leave the fields on the default hint and the card still starts', async () => {
  // failure
  let h = await harness({ book: false });
  const failing = pending(); h.ctl.impl = () => failing.promise;
  let modal = await openCard(h);
  assert.ok(texts(modal.modalEl).includes('AI 正在依主題想建議，好了會以灰字提示在空白的框裡'));
  failing.reject(new Error('boom')); await dom.tick(); await dom.tick();
  assert.equal(field(modal, '讀者').attrs.placeholder, '留空 → 由總編輯決定');
  assert.ok(!texts(modal.modalEl).includes('AI 正在依主題想建議，好了會以灰字提示在空白的框裡'));
  cardButton(modal, '開始').click(); await dom.tick(); await dom.tick();
  assert.equal(JSON.stringify(h.entries), JSON.stringify([['start', MAP]]));
  assert.equal((await h.plugin.repo.readNote(rootPath(h))).bookSettings, undefined, 'nothing written');
  // timeout: the held timer fires, the call is aborted and a later answer is dropped
  timers.hold = true; timers.held.length = 0;
  h = await harness({ book: false });
  const slow = pending(); h.ctl.impl = () => slow.promise;
  modal = await openCard(h);
  await dom.tick();
  assert.equal(timers.held.length, 1, 'one 20 s timer');
  assert.equal(bundleStart.BOOK_SUGGEST_TIMEOUT_MS, 20000);
  timers.held[0](); await dom.tick(); await dom.tick();
  assert.equal(h.ctl.calls[0].signal.aborted, true);
  assert.equal(field(modal, '讀者').attrs.placeholder, '留空 → 由總編輯決定');
  slow.resolve(SUGGEST); await dom.tick(); await dom.tick();
  assert.equal(field(modal, '讀者').attrs.placeholder, '留空 → 由總編輯決定', 'an answer after the timeout is dropped');
  cardButton(modal, '開始').click(); await dom.tick(); await dom.tick();
  assert.equal(h.entries.length, 1);
  timers.hold = false; timers.held.length = 0;
  // late: the card is closed by Start, then the answer arrives
  h = await harness({ book: false });
  const late = pending(); h.ctl.impl = () => late.promise;
  modal = await openCard(h);
  cardButton(modal, '開始').click(); await dom.tick(); await dom.tick();
  assert.equal(h.ctl.calls[0].signal.aborted, true, 'closing aborts the call');
  late.resolve(SUGGEST); await dom.tick(); await dom.tick();
  assert.equal((await h.plugin.repo.readNote(rootPath(h))).bookSettings, undefined, 'a suggestion after Start writes nothing');
  assert.equal(h.entries.length, 1);
});

test('suggestions: typed text is never replaced; Start writes typed text as typed and never a suggestion (owner 2026-12-09: blank = the chief editor decides)', async () => {
  const h = await harness({ book: false });
  await h.plugin.repo.writeBookSettings(rootPath(h), { reader: 'kids' });
  const answer = pending(); h.ctl.impl = () => answer.promise;
  const modal = await openCard(h);
  await dom.tick(); await dom.tick();
  assert.equal(h.ctl.calls.length, 1);
  field(modal, '語氣').value = '  嚴肅  的語氣 ';     // typed before the suggestion arrives
  answer.resolve({ ...SUGGEST, style: '' });
  await dom.tick(); await dom.tick(); await dom.tick();
  assert.equal(field(modal, '語氣').value, '  嚴肅  的語氣 ', 'the owner\'s text is untouched');
  assert.equal(field(modal, '讀者').value, 'kids', 'a prefilled field shows its value, not a suggestion');
  assert.equal(field(modal, '讀者').attrs.placeholder, '留空 → 由總編輯決定');
  cardButton(modal, '開始').click(); await dom.tick(); await dom.tick();
  const root = await h.plugin.repo.readNote(rootPath(h));
  assert.equal(JSON.stringify(root.bookSettings), JSON.stringify({ reader: 'kids', tone: '嚴肅 的語氣' }), 'the typed tone, reader kept, no suggestion written');
});

test('suggestions: typed before the answer, then cleared, then Start writes nothing for that field (the owner never saw the suggestion)', async () => {
  const h = await harness({ book: false });
  const answer = pending(); h.ctl.impl = () => answer.promise;
  const modal = await openCard(h);
  await dom.tick(); await dom.tick();
  field(modal, '語氣').value = 'my tone';
  answer.resolve(SUGGEST);
  await dom.tick(); await dom.tick(); await dom.tick();
  assert.equal(field(modal, '讀者').attrs.placeholder, SUGGEST.reader, 'an untouched field shows the suggestion');
  field(modal, '語氣').value = '';
  cardButton(modal, '開始').click(); await dom.tick(); await dom.tick();
  const root = await h.plugin.repo.readNote(rootPath(h));
  assert.equal(root.bookSettings, undefined, 'nothing written: not the cleared tone, not the reader that only showed its suggestion');
});

test('suggestions: a root with all six fields filled opens the card with no call and no "thinking" line', async () => {
  const h = await harness({ book: false });
  await h.plugin.repo.writeBookSettings(rootPath(h), { reader: 'a', goal: 'b', angle: 'c', tone: 'd', length: 'e', style: 'f' });
  const modal = await openCard(h);
  await dom.tick(); await dom.tick();
  assert.equal(h.ctl.calls.length, 0);
  assert.equal(texts(modal.modalEl).includes('AI 正在依主題想建議，好了會以灰字提示在空白的框裡'), false);
});

test('suggestions: the patch helper writes typed text, removes a cleared field and leaves an empty field empty', () => {
  const s = bundleStart;
  assert.equal(JSON.stringify(s.bookSettingsPatch({}, { reader: '', tone: ' x ' })), JSON.stringify({ tone: 'x' }));
  assert.equal(JSON.stringify(s.bookSettingsPatch({ tone: 'warm' }, { tone: '' })), JSON.stringify({ tone: null }));
  assert.equal(JSON.stringify(s.bookSettingsPatch({}, { reader: 'a\nb' })), JSON.stringify({ reader: 'a b' }));
});

test('start card: the estimate counts every step of a chapter (plan, write and its one automatic redo, one picture search with a language retry, the author check, the AI proofread with its fix rounds) and the whole-book layer', () => {
  const start = bundleStart;
  assert.equal(JSON.stringify(start.bookChapterCalls()), JSON.stringify({ plan: 1, write: 2, images: 2, look: 3, diagram: 1, proof: 2, aiProof: 5 }));
  const per = start.bookChapterCalls();
  assert.equal(per.plan + per.write + per.images + per.look + per.diagram + per.proof + per.aiProof, 16, 'at most 16 calls a chapter (only the first write searches for pictures; at most 3 looks; one diagram call)');
  assert.equal(start.bookWholeCalls(3), 8, 'three cards: one more call, the chief editor\'s pass over the plans, and one chapter read-through at most');
  assert.equal(start.bookWholeCalls(2), 6, 'the whole-book plan, the whole-book AI proofread and 2 x (fix + re-check)');
  assert.equal(start.bookWholeCalls(1), 1, 'one chapter: nothing to compare across chapters');
  assert.equal(start.bookStartEstimate(10, 4).calls, 206, '11 + 16 x 10 = 171 (the covers add nothing: the real maximum; 11 = 7 + 4 chapter read-throughs at most) and a fifth for retries');
  assert.equal(start.bookStartEstimate(10, 10).calls, 206, 'the trial size does not change the calls (no second trial fix round)');
  assert.equal(start.bookStartEstimate(2, 2).calls, 46, '38 and a fifth for retries');
  assert.equal(start.bookStartEstimate(1, 1).calls, 21, 'one card: 1 + 16, no whole-book proofread, a fifth for retries');
  assert.equal(start.bookStartEstimate(15, 3).calls, 305, '254 calls and a fifth for retries');
  assert.equal(start.bookStartEstimate(15, 3).tokens, Math.round(Math.round(305 * 0.41) * 51_100), 'tokens shown = the expected calls x 51,100, every model counted (the 65,000 bound is the limit, not the estimate)');
  assert.equal(start.bookStartEstimate(20, 3).limit, 404 * 65_000, 'automatic limit = the estimate itself (retries already in it)');
  assert.equal(start.bookStartEstimate(10, 4).limit, 20_000_000, 'a small book: the 20 million floor');
  assert.equal(start.bookStartEstimate(15, 3).mayExceed, false, 'automatic never warns');
  assert.equal(start.bookStartEstimate(15, 3, undefined, 5_000_000).limit, 5_000_000);
  assert.equal(start.bookStartEstimate(15, 3, undefined, 5_000_000).mayExceed, true, 'a typed limit below the estimate warns');
  assert.equal(start.bookStartEstimate(15, 3, undefined, 305 * 65_000).mayExceed, false);
  assert.equal(start.bookStartEstimate(20, 99).calls, start.bookStartEstimate(20, 20).calls, 'a trial cannot be larger than the book');
  // Time: the expected run (the measured call share), not the worst case. A card: plan + the write with the picture search beside it
  // + the author check + the AI check, then the optional calls at the share; the cards in waves of eight; x the calibration 0.5.
  const owner = { plan: 'claude:opus', write: 'claude:sonnet', images: 'claude:haiku', proof: 'claude:sonnet' };
  const share = start.bookOptionalShare();
  assert.ok(share > 0.2 && share < 0.35, `an illustrated card makes about a quarter of its optional calls (${share})`);
  const perCard = 20 + Math.max(63, 55) + 2 * 19 + share * (3 * (63 + 19) + 3 * 55);
  const bookProof = 19 + share * 2 * (63 + 19);
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`);
  near(start.bookStartEstimate(15, 3, owner).seconds, 0.5 * (20 + 20 + 3 * perCard + bookProof));
  near(start.bookStartEstimate(15, 3).seconds, start.bookStartEstimate(15, 3, owner).seconds);
  { const zero = start.bookStartEstimate(0, 3); assert.deepEqual([zero.cards, zero.calls, zero.tokens, zero.limit, zero.mayExceed, zero.ownerLimit, zero.seconds], [0, 2, 102_200, 20_000_000, false, false, 10]); }
  near(start.bookStartEstimate(3, 3, owner).seconds - start.bookStartEstimate(2, 2, owner).seconds, 0.5 * 20);
  // Waves: the trial in waves of eight, then the rest in waves of eight (BOOK_POOL = 8).
  near(start.bookStartEstimate(10, 4, owner).seconds, 0.5 * (20 + 20 + 2 * perCard + bookProof));
  near(start.bookStartEstimate(17, 8, owner).seconds, 0.5 * (20 + 20 + 3 * perCard + bookProof));
  lang('zh-TW');
  assert.equal(start.bookStartEstimateText(start.bookStartEstimate(15, 3)), '約 7 分鐘 · 約 639 萬 token（估計值，不是上限）');
  lang('en');
  assert.equal(start.bookStartEstimateText(start.bookStartEstimate(15, 3)), "About 7 minutes · about 6.4M tokens (an estimate, not a limit)");
  lang('zh-TW');
});

test('start card (2026-11-23 mockup 11): while the suggestions load a spinner shows beside the line and the fields shimmer, both gone when they arrive', async () => {
  const h = await harness({ book: false });
  const answer = pending(); h.ctl.impl = () => answer.promise;
  const modal = await openCard(h);
  const settings = dom.find(modal.modalEl, i => i.cls.includes('vam-book-start-settings'));
  assert.ok(settings.hasClass('is-suggesting'));
  assert.ok(!settings.hasClass('is-loading'), "Obsidian styles that class itself: a purple line lay on the heading");
  assert.ok(dom.find(modal.modalEl, i => i.cls.includes('vam-book-start-spinner')));
  answer.resolve(SUGGEST); await dom.tick(); await dom.tick(); await dom.tick();
  assert.ok(!settings.hasClass('is-suggesting'), 'the shimmer stops when the suggestions arrive');
  assert.equal(dom.find(modal.modalEl, i => i.cls.includes('vam-book-start-spinner')), undefined);
  assert.equal(field(modal, '讀者').attrs.placeholder, SUGGEST.reader);
  // Motion is CSS, with Obsidian variables, and stops for reduced motion.
  assert.match(css, /\.vam-book-start-spinner \{[^}]*border-top-color: var\(--vam-accent, var\(--interactive-accent\)\)[^}]*animation: vam-book-start-spin/);
  assert.match(css, /\.is-suggesting \.vam-book-start-field:placeholder-shown \+ \.vam-book-start-shimmer \{[^}]*animation: vam-book-start-shimmer/);
  const wraps = dom.findAll(modal.modalEl, i => i.cls.includes('vam-book-start-field-wrap'));
  assert.ok(wraps.length > 0, 'the fields have wrappers');
  for (const wrap of wraps) assert.deepEqual(wrap.children.map(c => c.tag + '.' + c.classes[0]), ['textarea.vam-book-start-field', 'span.vam-book-start-shimmer'], 'the shimmer directly follows its field (the CSS uses `field:placeholder-shown + shimmer`)');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.vam-book-start-spinner, [^}]*animation: none; \}/);
  assert.doesNotMatch(css, /\.vam-book-start-estimate \{[^}]*font-weight/, 'the cost line is not bold');
  modal.close();
});

test('start card: Start without touching the fields writes nothing to the root topic and starts once, even when pressed twice; the map file is not touched', async () => {
  const h = await harness({ book: false });
  await h.plugin.repo.writeBookSettings(rootPath(h), { reader: 'kids', tone: 'warm' });
  const before = h.plugin.repo.app?.vault ? undefined : undefined;
  void before;
  const writes = [];
  const original = h.plugin.repo.writeBookSettings.bind(h.plugin.repo);
  h.plugin.repo.writeBookSettings = (path, patch) => { writes.push([path, patch]); return original(path, patch); };
  const modal = await openCard(h);
  const fields = dom.findAll(modal.modalEl, i => i.tag === 'textarea');
  assert.equal(fields.find(f => f.attrs['aria-label'] === '讀者').value, 'kids', 'prefilled with the current value');
  assert.equal(fields.find(f => f.attrs['aria-label'] === '語氣').value, 'warm');
  const go = cardButton(modal, '開始');
  go.click(); go.click();
  await dom.tick();
  assert.equal(writes.length, 0);
  assert.equal(JSON.stringify(h.entries), JSON.stringify([['start', MAP]]));
});

const radiosOf = modal => dom.findAll(modal.modalEl, i => i.tag === 'input' && i.attrs.type === 'radio' && i.attrs.name === 'vam-book-reading');
const pickTime = (modal, at) => { const r = radiosOf(modal); r.forEach((x, i) => { x.checked = i === at; }); r[at].fire('change'); };

test('length first: Start writes the chosen reading time to the root note BEFORE the run starts (the runner reads it from there); a saved time is preselected; nothing else is rewritten', async () => {
  const h = await harness({ book: false });
  const seen = [];
  h.plugin.startBookPipeline = async () => { seen.push((await h.plugin.repo.readNote(rootPath(h))).bookReadingMinutes); h.entries.push(['start', MAP]); };
  let modal = await openCard(h);
  assert.equal(radiosOf(modal).findIndex(r => r.checked), 1, '1 hour by default');
  pickTime(modal, 0);
  cardButton(modal, '開始').click();
  await dom.tick(); await dom.tick();
  assert.deepEqual(seen, [30], 'the note already held 30 when the run started');
  modal = await openCard(h);
  assert.equal(radiosOf(modal).findIndex(r => r.checked), 0, 'the saved 30 is preselected next time');
  pickTime(modal, 2);
  cardButton(modal, '開始').click();
  await dom.tick(); await dom.tick();
  assert.deepEqual(seen, [30, 180]);
  assert.equal((await h.plugin.repo.readNote(rootPath(h))).bookReadingMinutes, 180);
});

test('length first: when saving the reading time fails the run does not start (no other length is used) and the owner gets a notice', async () => {
  const h = await harness({ book: false });
  h.plugin.repo.writeBookReadingMinutes = async () => { throw new Error('disk full'); };
  const modal = await openCard(h);
  pickTime(modal, 0);
  cardButton(modal, '開始').click();
  await dom.tick(); await dom.tick();
  assert.equal(h.entries.length, 0, 'startBookPipeline was never called');
  assert.ok(h.notices.length >= 1, 'a notice says why');
  assert.equal((await h.plugin.repo.readNote(rootPath(h))).bookReadingMinutes, undefined, 'the note is as it was');
});

test('length first: the same time as saved is not rewritten; a root without a time opens fine (old books)', async () => {
  const h = await harness({ book: false });
  await h.plugin.repo.writeBookReadingMinutes(rootPath(h), 60);
  const writes = [];
  const original = h.plugin.repo.writeBookReadingMinutes.bind(h.plugin.repo);
  h.plugin.repo.writeBookReadingMinutes = (path, minutes) => { writes.push(minutes); return original(path, minutes); };
  const modal = await openCard(h);
  cardButton(modal, '開始').click();
  await dom.tick(); await dom.tick();
  assert.equal(writes.length, 0);
  assert.equal(h.entries.length, 1);
});

test('start card: only the fields the owner changed are written, to the root topic only; clearing a prefilled field removes it; other fields keep their bytes', async () => {
  const h = await harness({ book: false });
  await h.plugin.repo.writeBookSettings(rootPath(h), { reader: 'kids', tone: 'warm' });
  const modal = await openCard(h);
  const field = label => dom.findAll(modal.modalEl, i => i.tag === 'textarea').find(f => f.attrs['aria-label'] === label);
  field('讀者').value = '  kids   ';      // same after whitespace is squashed: not touched
  field('語氣').value = '';               // cleared: removed
  field('想看的角度').value = 'sleep science'; // new
  cardButton(modal, '開始').click();
  await dom.tick(); await dom.tick();
  const root = await h.plugin.repo.readNote(rootPath(h));
  assert.equal(JSON.stringify(root.bookSettings), JSON.stringify({ reader: 'kids', angle: 'sleep science' }));
  const other = await h.plugin.repo.readNote(h.view.map.nodes.find(n => n.id === h.ids.a).path);
  assert.equal(other.bookSettings, undefined, 'a non-root card is not written');
  assert.equal(JSON.stringify(h.entries), JSON.stringify([['start', MAP]]));
});

test('start card: a map that already has a run opens no card (the entry answers with its own sentence); a second press while the card is open opens no second one', async () => {
  const withRun = await harness({ book: true });
  await withRun.view.startBookPipelineFromUi();
  assert.equal(withRun.view.bookStart.bookStartModal, null);
  assert.equal(JSON.stringify(withRun.entries), JSON.stringify([['start', MAP]]));
  const h = await harness({ book: false });
  const first = await openCard(h);
  await h.view.startBookPipelineFromUi();
  assert.equal(h.view.bookStart.bookStartModal, first);
});

test('start card: closing clears the focus timer, the view closes an open card with itself, and the entry is the same for the command', async () => {
  const h = await harness({ book: false });
  const modal = await openCard(h);
  assert.notEqual(modal.focusTimer, null);
  modal.close();
  assert.equal(modal.focusTimer, null, 'the focus timer is cleared on close');
  assert.equal(modal.isOpen, false);
  assert.match(view_ts, /this\.closed = true; this\.bookStart\.bookStartModal\?\.close\(\); this\.bookStart\.bookStartModal = null;/);
  assert.match(main_ts, /view\.startBookPipelineFromUi\(\)/);
});

test('start card: Escape closes it without starting', async () => {
  const h = await harness({ book: false });
  const modal = await openCard(h);
  assert.equal(modal.scope.press('Escape'), false);
  assert.equal(modal.isOpen, false);
  assert.equal(h.entries.length, 0);
});

test('bar: the sentence names the chapter being written out of the total (never a title from a note), and the whole-book plan and chapter plans have their own words; unknown cards are ignored; nothing running means no line', () => {
  lang('zh-TW');
  const order = ['a', 'b', 'c', 'd', 'e'];
  const prog = progress({ total: 5, counts: { pending: 0, planned: 0, written: 2, checked: 1, 'needs-review': 0 },
    current: [{ nodeId: 'd', step: 'images', startedAt: 1 }, { nodeId: 'c', step: 'write', startedAt: 2 }] });
  const parent = dom.element('div');
  ui.renderBookBar(parent, ui.bookBarState(bookData({ order }), prog, noStage), calls().actions);
  // The sentence with the chapter in work is the explanation line's text for screen readers (the lights show it on the cards).
  const now = dom.find(parent, i => i.cls.includes('vam-book-say-main'));
  assert.equal(now.attrs['aria-description'], '寫作中 · 已完成 1/5 章，正在寫第 3 章');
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
  assert.equal(dom.find(gate, i => i.cls.includes('vam-book-say')), undefined, 'a stopped run keeps its own sentence, no explanation line');
  // Without a current card (a reload) the number comes from the settled cards, never past the total.
  lang('en');
  assert.equal(ui.bookProgressText(ui.bookBarState(bookData(), progress({ counts: { pending: 0, planned: 0, written: 0, checked: 4, 'needs-review': 0 } }), noStage)), 'Writing · 4/4 chapters done, Now writing chapter 4');
  lang('zh-TW');
});

test('bar: no percentage in words; the remaining time stands on the line and only when the runner gave one (it gives none below five finished cards)', () => {
  lang('zh-TW');
  const cur = [{ nodeId: 'a', step: 'write', startedAt: 1 }];
  const draw2 = over => { const parent = dom.element('div'); ui.renderBookBar(parent, ui.bookBarState(bookData(), progress({ current: cur, ...over }), noStage), calls().actions); return parent; };
  assert.equal(dom.find(draw2({}), i => i.cls.includes('vam-book-bar-eta')), undefined);
  assert.equal(dom.find(draw2({ etaSeconds: 130 }), i => i.cls.includes('vam-book-bar-eta')).text, '約剩 2 分鐘');
  const line = bar => dom.find(bar, i => dom.hasCls(i, 'vam-run-row')).children.some(c => dom.hasCls(c, 'vam-book-bar-eta'));
  assert.deepEqual([line(draw2({})), line(draw2({ etaSeconds: 130 }))], [false, true]);
  assert.equal(line(draw2({ etaSeconds: 130, active: false })), false, 'nothing drives the run: no time left');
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

test('view: a card the runner is finding pictures for shows "找圖中" from the runner\'s sub-step; the author call of this view still reads "寫作中"', async () => {
  const h = await harness({ book: true, stages: { a: 'planned', b: 'written' } });
  const noteA = h.view.map.nodes.find(n => n.id === h.ids.a);
  const noteB = h.view.map.nodes.find(n => n.id === h.ids.b);
  h.plugin.getBookPipelineProgress = () => progress({ current: [{ nodeId: h.ids.a, step: 'images', startedAt: Date.now() - 12_000 }, { nodeId: h.ids.b, step: 'proof', startedAt: Date.now() - 5_000 }] });
  let stage = h.paint();
  // Finding pictures is part of writing (decision 1): a's writing light blinks; b's proofread light blinks; each with its clock.
  const running = st => dom.findAll(st, i => /^vam-book-light is-\w+ is-run$/.test(i.cls ?? '')).map(l => [l.cls, dom.find(l, c => c.cls === 'vam-book-light-clock')?.text]);
  assert.deepEqual(running(stage).map(r => r[0]), ['vam-book-light is-write is-run', 'vam-book-light is-proof is-run']);
  assert.match(running(stage)[0][1], /0:1\d/, 'the clock runs from the runner\'s start of the sub-step');
  assert.match(running(stage)[1][1], /0:0\d/);
  h.view.bookBar.bookAuthoring.set(noteA.path, Date.now() - 3_000);
  stage = h.paint();
  assert.deepEqual(running(stage).map(r => r[0]), ['vam-book-light is-write is-run', 'vam-book-light is-proof is-run'], 'the author call of this view is the same writing light, not a second one');
  void noteB;
  assert.match(view_ts, /refreshBookProgress\(\): void \{ if \(!this\.closed && this\.runAvailability\.hasBookPipeline\(\)\) this\.render\(\);/);
  assert.match(main_ts, /progressed: mapPath =>[\s\S]*?refreshBookProgress\(\)/);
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

test('start card: a finished map opens the card again; a running, gate, stopped or unreadable map still answers with its own sentence (S2)', async () => {
  const done = await harness({ book: false });
  const map = done.view.map; map.bookPipeline = bookData({ phase: 'done', order: [done.ids.root, done.ids.a, done.ids.b] });
  const card = await openCard(done);
  assert.ok(card?.isOpen, 'a finished map confirms again');
  assert.equal(done.entries.length, 0);
  for (const phase of ['planning', 'gate1', 'writing', 'gate2']) {
    const h = await harness({ book: true });
    h.view.map.bookPipeline = bookData({ phase, order: [h.ids.root, h.ids.a, h.ids.b] });
    await h.view.startBookPipelineFromUi();
    assert.equal(h.view.bookStart.bookStartModal, null, phase);
    assert.equal(h.entries.length, 1, phase);
  }
  const stopped = await harness({ book: true });
  stopped.view.map.bookPipeline = bookData({ status: 'stopped', order: [stopped.ids.root] });
  await stopped.view.startBookPipelineFromUi();
  assert.equal(stopped.view.bookStart.bookStartModal, null);
  assert.equal(stopped.entries.length, 1);
  const unreadable = await harness({ book: true });
  unreadable.view.map.bookPipeline = { v: 99 };
  await unreadable.view.startBookPipelineFromUi();
  assert.equal(unreadable.view.bookStart.bookStartModal, null);
  assert.equal(unreadable.entries.length, 1);
});

test('start card: a map the entry would refuse is refused before the card opens (M2); a chat chain holding the map refuses before any setting is written (M3)', async () => {
  const many = await harness({ book: false });
  many.view.map.nodes.find(n => n.id === many.ids.a).parentId = null;
  await many.view.startBookPipelineFromUi();
  assert.equal(many.view.bookStart.bookStartModal, null, 'no card for a map the entry would refuse');
  assert.equal(many.entries.length, 1, 'the entry answers with its refusal');
  const h = await harness({ book: false });
  const writes = [];
  h.plugin.repo.writeBookSettings = async (path, patch) => { writes.push([path, patch]); };
  const modal = await openCard(h);
  h.view.chatTurns.chain = { current: {} };
  dom.findAll(modal.modalEl, i => i.tag === 'textarea').find(f => f.attrs['aria-label'] === '讀者').value = 'kids';
  cardButton(modal, '開始').click();
  await dom.tick(); await dom.tick();
  assert.equal(writes.length, 0, 'blocked: nothing written');
  assert.equal(h.entries.length, 0, 'blocked: nothing started');
  assert.ok(notices.length > 0, 'the owner is told');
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

test('T5 view wiring: "global" is never a card; the menu note is not a disabled grey line', () => {
  assert.doesNotMatch(view_ts, /trackRerunClock|book_rerun_elapsed/);
  assert.match(view_ts, /item\.nodeId === nodeId && item\.nodeId !== "global"/);
  assert.ok(!/item\.setTitle\(t\("ui\.book_card_menu_rerun_sub"\)\)\.setDisabled\(true\)/.test(view_ts));
  assert.doesNotMatch(css, /vam-book-rerun-clock/);
  assert.match(css, /\.vam-book-menu-note \{[^}]*pointer-events: none/);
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

test('abandon: stopped, budget pause and done show the entry (放棄這本 / 改回一般心智圖); the plan review waiting for the owner too, a run at work does not; the confirmation card has the notes-kept sentence, Cancel and confirm', () => {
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
  const waiting = labelOf(bookData({ phase: 'gate1', planReview: true }), progress({ phase: 'gate1', active: false }));
  assert.ok(waiting[0].includes('放棄這本'), 'no stop first: ' + waiting[0].join('|'));
  for (const phase of ['writing', 'gate2']) assert.ok(!labelOf(bookData({ phase }), progress({ phase, active: true }))[0].some(x => x === '放棄這本' || x === '改回一般心智圖'), phase);
  for (const data of [bookData({ status: 'stopped', phase: 'writing' }), bookData({ phase: 'done' })]) {
    const a = abandon(true);
    const bar = drawWith(data, progress({ phase: data.phase, status: data.status, active: false }), a);
    const card = dom.find(bar, i => i.cls.includes('vam-book-abandon-card'));
    assert.ok(card, 'the card is drawn in the bar (no window.confirm)');
    if (data.phase === 'done') {
      // A finished book is not "given up": no 放棄 anywhere, it says the book is kept, and the confirm is not a warning.
      assert.ok(!texts(card).join('').includes('放棄'), 'done: no 放棄 wording');
      assert.ok(texts(card).includes('改回一般心智圖？'));
      // It says what really happens: the cards keep the book's text (the earlier text is in the backups) and other book sections stay.
      assert.ok(texts(card).some(x => x.includes('章節卡片會保留書的正文和圖片，不會變回寫書前的內容') && x.includes('會留著')));
      assert.ok(!texts(card).some(x => x.includes('全部保留')));
      const confirm = dom.find(card, i => i.cls.includes('vam-book-abandon-confirm'));
      assert.equal(confirm.text, '改回一般心智圖');
      assert.ok(!confirm.cls.includes('mod-warning'));
    } else {
      assert.ok(texts(card).some(x => x.includes('已寫好的章節會保留書的正文，不會變回寫書前的內容')));
      assert.ok(texts(card).includes('放棄這本圖文書？'));
    }
    assert.ok(!/地圖/.test(texts(card).join('')));
    dom.find(card, i => i.cls.includes('vam-book-abandon-cancel')).click();
    dom.find(card, i => i.cls.includes('vam-book-abandon-confirm')).click();
    assert.deepEqual(a.log, ['cancel', 'confirm']);
  }
});

test('abandon (view): asking shows the card; Cancel clears it without an entry; confirm calls the plugin entry once with this map; running stays without the entry', async () => {
  const h = await harness({ book: true, phase: 'writing' });
  h.view.map.bookPipeline.status = 'stopped';
  h.plugin.getBookPipelineProgress = () => progress({ status: 'stopped', active: false });
  const draw1 = () => { const t = dom.element('div'); h.view.bookBar.renderBookPipelineBar(t); return t.children[0]; };
  buttonsOf(draw1()).find(b => b.text === '放棄這本').click();
  assert.equal(h.view.rendered, 1);
  assert.ok(dom.find(draw1(), i => i.cls.includes('vam-book-abandon-card')));
  dom.find(draw1(), i => i.cls.includes('vam-book-abandon-cancel')).click();
  assert.equal(dom.find(draw1(), i => i.cls.includes('vam-book-abandon-card')), undefined);
  assert.equal(h.entries.length, 0);
  buttonsOf(draw1()).find(b => b.text === '放棄這本').click();
  dom.find(draw1(), i => i.cls.includes('vam-book-abandon-confirm')).click();
  await dom.tick();
  assert.equal(JSON.stringify(h.entries), JSON.stringify([['abandon', MAP]]));
  assert.equal(dom.find(draw1(), i => i.cls.includes('vam-book-abandon-card')), undefined, 'the card closes once confirmed');
  delete h.view.map.bookPipeline;
  assert.equal((await openCard(h))?.isOpen, true, 'after the book is given up, 圖文書 opens the start card as for a fresh map');
});

test('restart (view): a run stopped at a gate opens the card and Start forwards the restart flag; a running gate and a plain gate refuse', async () => {
  for (const phase of ['gate1', 'gate2']) {
    const g = await harness({ book: true });
    g.view.map.bookPipeline = bookData({ status: 'stopped', phase, order: [g.ids.root, g.ids.a, g.ids.b] });
    await g.view.startBookPipelineFromUi({ restart: true });
    assert.ok(g.view.bookStart.bookStartModal?.isOpen, phase);
    cardButton(g.view.bookStart.bookStartModal, '開始').click(); await dom.tick();
    assert.equal(JSON.stringify(g.entries), JSON.stringify([['start', MAP, { restart: true }]]), phase);
    const running = await harness({ book: true });
    running.view.map.bookPipeline = bookData({ status: 'running', phase, order: [running.ids.root, running.ids.a, running.ids.b] });
    await running.view.startBookPipelineFromUi({ restart: true });
    assert.equal(running.view.bookStart.bookStartModal, null, 'a waiting gate is not restarted');
  }
});

test('restart: the card opens with the current settings; Start replaces the stopped run (restart flag, settings written first); Cancel leaves everything; gate and running runs refuse a restart', async () => {
  const h = await harness({ book: false });
  await h.plugin.repo.writeBookSettings(rootPath(h), { reader: 'kids', tone: 'warm' });
  h.view.map.bookPipeline = bookData({ status: 'stopped', phase: 'planning', order: [h.ids.root, h.ids.a, h.ids.b] });
  await h.view.startBookPipelineFromUi({ restart: true });
  let modal = h.view.bookStart.bookStartModal;
  assert.ok(modal?.isOpen, 'the card opens for a stopped run');
  assert.equal(field(modal, dom.findAll(modal.modalEl, i => i.tag === 'textarea')[0].attrs['aria-label']).value.length > 0, true, 'prefilled');
  assert.ok(dom.findAll(modal.modalEl, i => i.tag === 'textarea').some(f => f.value === 'warm'), 'the saved tone is shown');
  assert.equal(h.entries.length, 0);
  cardButton(modal, '取消').click(); await dom.tick();
  assert.equal(h.entries.length, 0, 'Cancel starts nothing');
  assert.equal(h.view.map.bookPipeline.status, 'stopped', 'the stopped run is untouched');
  h.view.bookStart.bookStartModal = null;
  await h.view.startBookPipelineFromUi({ restart: true });
  modal = h.view.bookStart.bookStartModal;
  dom.findAll(modal.modalEl, i => i.tag === 'textarea').find(f => f.value === 'warm').value = 'cold';
  cardButton(modal, '開始').click(); await dom.tick();
  assert.equal(JSON.stringify(h.entries), JSON.stringify([['start', MAP, { restart: true }]]));
  for (const phase of ['done']) {
    const g = await harness({ book: true });
    g.view.map.bookPipeline = bookData({ status: 'running', phase, order: [g.ids.root, g.ids.a, g.ids.b] });
    await g.view.startBookPipelineFromUi({ restart: true });
    if (phase === 'done') { assert.ok(g.view.bookStart.bookStartModal?.isOpen, 'done opens its normal card'); assert.equal(g.entries.length, 0); }
    else { assert.equal(g.view.bookStart.bookStartModal, null, phase); assert.equal(g.entries.length, 1, phase); assert.equal(g.entries[0].length, 2, 'no restart flag is forwarded for ' + phase); }
  }
  const running = await harness({ book: true });
  running.view.map.bookPipeline = bookData({ phase: 'planning', order: [running.ids.root, running.ids.a, running.ids.b] });
  await running.view.startBookPipelineFromUi({ restart: true });
  assert.equal(running.view.bookStart.bookStartModal, null);
});

// ---- T3: the toolbar replaces the panel (no side column, no toggle, no finish modal) ----
const aiSlot = (done, open, fixed) => ({ key: 'k', attempts: 1, round: 0, step: 'fix', checked: 1, fixed, done, open: Array.from({ length: open }, (_, i) => ({ id: `i${i}`, quote: 'q', problem: 'p', reason: 'r' })) });
const WRAPPED = '==x==%%備註#1：y%%';
async function gateRig({ phase, stages = {}, trialNotes = [], planReview = false }) {
  const h = await harness({ book: true, phase, stages });
  h.view.map.bookPipeline = bookData({ phase, status: 'running', order: [h.ids.root, h.ids.a, h.ids.b], trial: [h.ids.root, h.ids.a, h.ids.b], ...(planReview ? { planReview: true } : {}) });
  h.plugin.getBookPipelineProgress = () => progress({ phase, active: false, total: 3, counts: { pending: 0, planned: 0, written: 0, checked: 3, 'needs-review': 0 } });
  h.plugin.startBookTrial = async p => { h.entries.push(['trial', p]); };
  h.plugin.backBookToPlan = async p => { h.entries.push(['back', p]); };
  const vault = h.view.app.vault;
  for (const [key, text] of trialNotes) {
    const file = vault.getAbstractFileByPath(h.view.map.nodes.find(n => n.id === h.ids[key]).path);
    await vault.process(file, () => text);
  }
  const drawBar = () => { const t = dom.element('div'); h.view.bookBar.renderBookPipelineBar(t); return t.children[0]; };
  const click = (bar, text) => buttonsOf(bar).find(b => b.text === text).click();
  const labels = bar => buttonsOf(bar).map(b => b.text);
  return { ...h, drawBar, click, labels };
}

test('toolbar plan review: the title and one hint; the buttons are try a few, "direction is right", book settings and stop; no summary button, no counts sentence; a plan-only track; each button calls its own entry', async () => {
  lang('zh-TW');
  const g = await gateRig({ phase: 'gate1', planReview: true, stages: { root: 'planned', a: 'planned', b: 'planned' } });
  const bar = g.drawBar();
  assert.ok(texts(bar).includes('圖文書：' + tr('ui.book_phase_plan_review')), JSON.stringify(texts(bar)));
  assert.ok(!texts(bar).some(x => x.includes('都企劃好了')), 'the counts sentence is gone');
  assert.ok(texts(bar).includes('想改就直接在 AI 對話裡跟總編輯說。'), JSON.stringify(texts(bar)));
  assert.equal(dom.find(bar, i => (i.cls ?? '').includes('vam-book-plan-hint')).children[0].tag, 'b', 'the hint is one bold line');
  // The approved mockup: with a trial, try a few cards first or write them all; no back-to-plan button at the plan review.
  assert.deepEqual(g.labels(bar), ['先試寫 3 張', '方向對，全部開始寫', '書本設定', '停止', '放棄這本']);
  const planTrack = track(bar);
  assert.ok(planTrack, 'the track shows at the plan review (the mockup), with plan lights only');
  assert.deepEqual(dom.findAll(planTrack, i => i.cls.includes('vam-book-seg')).map(seg => seg.cls), ['vam-book-seg is-plan']);
  g.click(bar, '停止'); await dom.tick();
  g.click(g.drawBar(), '方向對，全部開始寫'); await dom.tick();
  g.click(g.drawBar(), '先試寫 3 張'); await dom.tick();
  assert.equal(JSON.stringify(g.entries), JSON.stringify([['stop', MAP], ['confirm', MAP], ['trial', MAP]]), 'each button calls its own entry at once; no back entry');
  assert.equal(dom.find(g.drawBar(), i => i.cls.includes('vam-book-gate1-ask')), undefined);
  assert.equal(dom.find(g.drawBar(), i => i.cls.includes('vam-book-panel') || i.cls.includes('vam-book-side')), undefined, 'no panel and no toggle');
});

test('toolbar plan review: there is no "open summary" or "back to the plan" button any more; the view has no such actions; the run stays at the gate', async () => {
  lang('zh-TW');
  const g = await gateRig({ phase: 'gate1', planReview: true, stages: { root: 'planned', a: 'planned', b: 'planned' } });
  const bar = g.drawBar();
  for (const cls of ['vam-book-open-plan', 'vam-book-back-to-plan']) assert.equal(dom.find(bar, i => (i.cls ?? '').includes(cls)), undefined, cls);
  assert.ok(!g.labels(bar).some(x => x === '打開全書摘要' || x === '回去改企劃'));
  for (const name of ['openPlan', 'editPlan', 'openBookNote']) assert.ok(!view_ts.includes(name), name);
  assert.equal(g.entries.length, 0);
  assert.deepEqual(g.labels(g.drawBar()), ['先試寫 3 張', '方向對，全部開始寫', '書本設定', '停止', '放棄這本'], 'still waiting at the gate');
});

test('toolbar plan review with notes not applied: "direction is right" confirms at once, there is no ask card', async () => {
  lang('zh-TW');
  const g = await gateRig({ phase: 'gate1', planReview: true, trialNotes: [['root', `a ${WRAPPED}`], ['a', `b ${WRAPPED} ${WRAPPED.replace('#1', '#2')}`]] });
  g.click(g.drawBar(), '方向對，全部開始寫'); await dom.tick();
  assert.equal(JSON.stringify(g.entries), JSON.stringify([['confirm', MAP]]));
  assert.equal(dom.find(g.drawBar(), i => i.cls.includes('vam-book-gate1-ask')), undefined, 'no ask card, before or after');
  assert.equal(dom.find(g.drawBar(), i => i.cls.includes('vam-book-ask-go')), undefined);
});

test('toolbar plan review counterexamples: a refused confirm is a message, not a throw; once the run moved on the confirm button is gone; a gate 1 without a plan review reads as writing and offers no confirm', async () => {
  lang('zh-TW');
  const g = await gateRig({ phase: 'gate1', planReview: true });
  g.plugin.confirmBookGate1 = async () => { throw new Error('not now'); };
  g.click(g.drawBar(), '方向對，全部開始寫'); await dom.tick(); await dom.tick();
  assert.ok(notices.length > 0, 'the refusal reaches the owner');
  assert.equal(dom.find(g.drawBar(), i => i.cls.includes('vam-book-gate1-ask')), undefined);
  g.view.map.bookPipeline = bookData({ phase: 'writing', order: [g.ids.root, g.ids.a, g.ids.b] });
  g.plugin.getBookPipelineProgress = () => progress({ phase: 'writing' });
  assert.ok(!g.labels(g.drawBar()).some(x => x.startsWith('方向對') || x.startsWith('先試寫')));
  const old = await gateRig({ phase: 'gate1' });
  delete old.view.map.bookPipeline.trial;
  const oldBar = old.drawBar();
  assert.ok(!old.labels(oldBar).includes('方向對，開始寫'), old.labels(oldBar).join('|'));
  assert.ok(!texts(oldBar).some(x => x.includes('試跑的') || x.includes('企劃好了，等你看')));
  assert.equal(dom.find(oldBar, i => i.cls.includes('vam-book-confirm')), undefined);
});

test('chat "continue" while the run waits at the plan review confirms the plan through confirmBookGate1; not while writing', async () => {
  lang('zh-TW');
  const g = await gateRig({ phase: 'gate1', planReview: true });
  const reply = await g.view.bookStart.bookGate1FromChat();
  assert.equal(reply, tr('ui.book_chat_gate1_confirmed'));
  assert.equal(JSON.stringify(g.entries), JSON.stringify([['confirm', MAP]]));
  assert.equal(g.view.rendered, 1, 'the map is drawn again');
  const refused = await gateRig({ phase: 'gate1', planReview: true });
  refused.plugin.confirmBookGate1 = async () => { throw new Error('nope'); };
  assert.equal(typeof (await refused.view.bookStart.bookGate1FromChat()), 'string', 'a refusal is an answer in words, not a throw');
  const busy = await gateRig({ phase: 'gate1', planReview: true });
  busy.plugin.getBookPipelineProgress = () => progress({ phase: 'gate1', active: true });
  assert.equal(busy.view.bookStart.bookGate1FromChat(), null, 'a driving run is not waiting');
  const writing = await gateRig({ phase: 'writing' });
  writing.plugin.getBookPipelineProgress = () => progress({ phase: 'writing', active: true });
  assert.equal(writing.view.bookStart.bookGate1FromChat(), null);
  assert.deepEqual(writing.entries, []);
});

test('toolbar writing and planning: the done count and the chapter in work, the stop button, and no ETA without an estimate', () => {
  lang('zh-TW');
  const d = draw(bookData(), progress({ current: [{ nodeId: 'a', step: 'write', startedAt: 1 }] }));
  assert.equal(ui.bookProgressText(d.state), '寫作中 · 已完成 2/4 章，正在寫第 1 章');
  assert.equal(dom.find(d.bar, i => i.cls.includes('vam-book-say-main')).attrs['aria-description'], '寫作中 · 已完成 2/4 章，正在寫第 1 章', JSON.stringify(texts(d.bar)));
  assert.equal(dom.findAll(d.bar, i => i.cls.includes('vam-book-bar-eta')).length, 0);
  assert.deepEqual(buttonsOf(d.bar).map(b => b.text), ['停止']);
  d.bar.children.length && buttonsOf(d.bar)[0].click();
  assert.deepEqual(d.log, ['stop']);
});

test('toolbar gate 2 now reads as writing: a driven run shows only stop and the AI numbers; no next-chapter link, no finish button', async () => {
  lang('zh-TW');
  const g = await gateRig({ phase: 'gate2', stages: { root: 'checked', a: 'needs-review', b: 'needs-review' } });
  for (const key of ['a', 'b']) g.view.notes.get(g.ids[key]).pipelineIssue = 'proof unmet: C1';
  g.view.map.bookPipeline.aiProof = { [g.ids.a]: aiSlot(false, 0, 1) };
  g.plugin.getBookPipelineProgress = () => progress({ phase: 'gate2', active: true, total: 3, counts: { pending: 0, planned: 0, written: 0, checked: 1, 'needs-review': 2 } });
  const bar = g.drawBar();
  assert.deepEqual(g.labels(bar), ['書本設定', '停止']);
  assert.ok(texts(bar).includes('AI 修正中 1・仍有問題 2'), JSON.stringify(texts(bar)));
  assert.equal(dom.find(bar, i => i.cls.includes('vam-book-finish') || i.cls.includes('vam-book-finish-ask')), undefined);
  g.click(bar, '停止'); await dom.tick();
  assert.equal(JSON.stringify(g.entries), JSON.stringify([['stop', MAP]]));
});

test('toolbar gate 2 nothing drives it: the run reads as stopped and can continue; no 下一章要看的 and no 驗收完成', async () => {
  lang('zh-TW');
  const g = await gateRig({ phase: 'gate2', stages: { root: 'checked', a: 'checked', b: 'checked' } });
  const bar = g.drawBar();
  const labels = g.labels(bar);
  assert.ok(labels.includes('從停處繼續'), labels.join('|'));
  assert.ok(!labels.includes('下一章要看的') && !labels.includes('驗收完成'), labels.join('|'));
  g.click(bar, '從停處繼續'); await dom.tick();
  assert.equal(JSON.stringify(g.entries), JSON.stringify([['resume', MAP, undefined]]));
});

test('toolbar writing: the AI numbers sit after the progress line and count the book-level proofread too', async () => {
  lang('zh-TW');
  const g = await gateRig({ phase: 'writing', stages: { root: 'checked', a: 'needs-review', b: 'checked' } });
  g.view.notes.get(g.ids.a).pipelineIssue = 'proof unmet: C1';
  g.view.map.bookPipeline.aiProof = { [g.ids.a]: aiSlot(false, 1, 2), [g.ids.b]: aiSlot(true, 0, 1) };
  g.view.map.bookPipeline.bookProof = { ...aiSlot(true, 1, 1) };
  g.plugin.getBookPipelineProgress = () => progress({ phase: 'writing', active: true, total: 3, counts: { pending: 0, planned: 0, written: 0, checked: 2, 'needs-review': 1 } });
  const span = dom.find(g.drawBar(), i => i.cls.includes('vam-book-ai-counts'));
  assert.ok(span, 'the AI numbers span');
  assert.equal(span.text, 'AI 修正中 1・仍有問題 3', 'one needs-review card, one open in a, one open in the book proofread');
});

test('toolbar done: the sentence has the chapters, what the AI fixed and what is still open (card, chapter and book-level proofread); the buttons are 讀這本書, 存成 HTML, 分享, 看仍有問題 and 改回一般心智圖; a map without a picture book draws nothing', async () => {
  lang('zh-TW');
  const done = await gateRig({ phase: 'done', stages: { root: 'checked', a: 'checked', b: 'checked' } });
  done.view.map.bookPipeline.aiProof = { [done.ids.a]: aiSlot(true, 1, 2), [done.ids.b]: aiSlot(true, 0, 1) };
  done.view.map.bookPipeline.bookProof = aiSlot(true, 1, 2);
  const bar = done.drawBar();
  assert.deepEqual(done.labels(bar), ['讀這本書', '存成 HTML', '分享', '看仍有問題', '再修一輪', '改回一般心智圖', '略過全部 2 項', '打開這一章', '略過', '看問題說明', '略過'], 'open AI proofread problems offer one more round, and the not-finished list offers the chapter, or the closing page for a problem of the whole book');
  assert.ok(texts(bar).includes('圖文書：還有 2 項要你看'), JSON.stringify(texts(bar)));
  for (const cls of ['vam-book-panel', 'vam-book-finish', 'vam-book-confirm', 'vam-book-gate1-ask']) assert.equal(dom.find(bar, i => i.cls.includes(cls)), undefined, cls);
  const plain = await harness({ book: false });
  const t = dom.element('div');
  plain.view.bookBar.renderBookPipelineBar(t);
  assert.equal(t.children.length, 0);
  assert.equal(dom.find(plain.paint(), i => i.cls.includes('vam-book-bar')), undefined);
});

test('toolbar done: 看仍有問題 opens the marked "仍有問題" page of the book folder in a tab; a same-named note without the marker, or none at all, gives a message and opens nothing', async () => {
  lang('zh-TW');
  const g = await gateRig({ phase: 'done', stages: { root: 'checked', a: 'checked', b: 'checked' } });
  assert.ok(!g.labels(g.drawBar()).includes('看仍有問題'), 'nothing open: no button to an empty page');
  g.view.map.bookPipeline.bookProof = aiSlot(true, 1, 2);
  const openedFiles = [];
  g.view.app.workspace = { getLeaf: kind => ({ openFile: async file => { openedFiles.push([kind, file.path]); } }) };
  const rootPath = g.view.map.nodes.find(n => !n.parentId).path;
  const folder = rootPath.slice(0, rootPath.lastIndexOf('/'));
  const vault = g.view.app.vault;
  notices.length = 0;
  g.click(g.drawBar(), '看仍有問題'); await dom.tick(); await dom.tick();
  assert.deepEqual(openedFiles, [], 'no page yet');
  assert.deepEqual(notices, [tr('ui.book_bar_open_issues_missing')]);
  await vault.create(`${folder}/仍有問題.md`, 'my own note, no marker');
  notices.length = 0;
  g.click(g.drawBar(), '看仍有問題'); await dom.tick(); await dom.tick();
  assert.deepEqual(openedFiles, [], 'a note without the marker is not the page');
  assert.deepEqual(notices, [tr('ui.book_bar_open_issues_missing')]);
  await vault.create(`${folder}/仍有問題 (2).md`, `${OPEN_ISSUES_MARKER}\n# 仍有問題\n`);
  notices.length = 0;
  g.click(g.drawBar(), '看仍有問題'); await dom.tick(); await dom.tick();
  assert.deepEqual(openedFiles, [['tab', `${folder}/仍有問題 (2).md`]], 'the marked copy opens in a tab');
  assert.deepEqual(notices, []);
});

test('toolbar words: the plan review and done sentences and buttons read in English and Simplified Chinese; zh-TW never says 地圖', () => {
  for (const [language, want] of [['en', ['To change anything, just tell the chief editor in the AI chat.', 'Direction is right, start writing', 'AI fixing 1 · still open 2', '3 chapters · AI fixed 5 places · 2 still open', 'See what is still open']], ['zh-CN', ['想改就直接在 AI 对话里跟总编辑说。', '方向对，开始写', 'AI 修正中 1・仍有问题 2', '3 章・AI 修了 5 处・仍有问题 2 项', '看仍有问题']]]) {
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
  g.view.chapterReview.foldDelayMs = 0;
  g.plugin.confirmBookSeam = async (path, id) => { calls.seam.push([path, id]); };
  g.view.bookBar.rereadBookCard = async () => {};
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
  const modified = async () => { g.view.bookBar.onBookNoteModified(node.path); await g.view.chapterReview.noteChain; };
  const folded = async () => { await new Promise(resolve => setTimeout(resolve, 5)); await g.view.chapterReview.noteChain; };
  const attention = () => Array.from(g.view.chapterReview.cards(g.view.map.bookPipeline), c => c.id).filter(id => id === g.ids.a);
  return { ...g, calls, node, fresh, writeBox, modified, folded, attention };
}
test('all chapters checked: their seams are confirmed one after another, and a failure stops there', async () => {
  const r = await boxRig(), done = [];
  let busy = false;
  r.plugin.confirmBookSeam = async (_path, id) => { assert.equal(busy, false, 'one at a time'); busy = true; await new Promise(resolve => setTimeout(resolve, 1)); busy = false; if (id === 'c') throw new Error('no'); done.push(id); };
  await r.view.cardBookFace.confirmSeams('Map.md', ['a', 'b']);
  assert.deepEqual(done, ['a', 'b']);
  await assert.rejects(r.view.cardBookFace.confirmSeams('Map.md', ['c', 'd']), /no/);
  assert.deepEqual(done, ['a', 'b']);
});
test('review box: a tick for the attention it has now resolves the chapter (the bar stops counting it at once, the box says handled and folds after the wait); unticking brings it back', async () => {
  const r = await boxRig();
  assert.deepEqual(r.attention(), [r.ids.a]);
  const e = await r.writeBox({ ticked: true });
  await r.modified();
  assert.equal(r.view.chapterReview.resolved.get(r.ids.a), e.fp);
  assert.deepEqual(r.attention(), [], 'the count drops at once');
  assert.deepEqual(r.calls.handled, [r.node.path], 'titled handled at once');
  assert.deepEqual(r.calls.collapse, [], 'not folded yet');
  await r.modified();
  assert.deepEqual(r.calls.collapse, [], 'a save during the wait does not fold it early');
  await r.folded();
  assert.deepEqual(r.calls.collapse, [r.node.path], 'folded after the wait');
  assert.deepEqual(r.calls.seam, [], 'a chapter with a real problem does not confirm a join');
  assert.ok(r.calls.renders >= 1);
  const file = r.view.app.vault.getAbstractFileByPath(r.node.path);
  await r.view.app.vault.process(file, raw => bundle.collapseReviewCallouts(raw).replace('[x]', '[ ]'));
  await r.modified();
  assert.equal(r.view.chapterReview.resolved.has(r.ids.a), false);
  assert.deepEqual(r.attention(), [r.ids.a]);
  assert.deepEqual(r.calls.reopen, [r.node.path], 'unticked: the box asks again');
});
test('review box: unticked during the wait, the fold is cancelled; a closed view folds nothing', async () => {
  const r = await boxRig();
  await r.writeBox({ ticked: true });
  await r.modified();
  const file = r.view.app.vault.getAbstractFileByPath(r.node.path);
  await r.view.app.vault.process(file, raw => bundle.markReviewHandled(raw).replace('[x]', '[ ]'));
  await r.modified();
  await r.folded();
  assert.deepEqual(r.calls.collapse, [], 'the wait was cancelled');
  assert.deepEqual(r.calls.reopen, [r.node.path]);
  const c = await boxRig();
  await c.writeBox({ ticked: true });
  await c.modified();
  await c.view.onClose();
  await c.folded();
  assert.deepEqual(c.calls.collapse, []);
});
test('card (review-a B3): after a tick resolves the chapter, its card hides the needs-review pill and the issue line', async () => {
  const r = await boxRig();
  Object.assign(r.view.notes.get(r.ids.a), { pipelineStage: 'needs-review', pipelineIssue: 'proof unmet: C1' });
  const marks = () => {
    const stage = r.paint();
    const card = dom.findAll(stage, i => i.cls.includes('vam-node') && i.text.includes('需人看')).length;
    // The needs-review mark is now the card's orange proofread light (the approved mockup's lights replace the pill).
    return { pills: dom.findAll(stage, i => (i.cls ?? '').split(/\s+/).includes('vam-book-light') && i.cls.includes('is-warn')).length, issues: dom.findAll(stage, i => i.cls.includes('vam-card-book-issue')).length, card };
  };
  const before = marks();
  assert.equal(before.pills, 1, 'the orange light shows before the tick');
  assert.equal(before.issues, 1, 'the issue line shows before the tick');
  await r.writeBox({ ticked: true });
  await r.modified();
  assert.ok(r.view.chapterReview.resolved.has(r.ids.a));
  const after = marks();
  assert.equal(after.pills, 0, 'no orange light once resolved');
  assert.ok(r.view.bookStart.bookLightsOf(r.ids.a).proof.state === 'on', 'the resolved card reads proofread on the card');
  assert.equal(after.issues, 0, 'no issue line once resolved');
});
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
test('T9 box: ticking "rewrite" calls the hand-edit controller (not a resolution, nothing collapses); ticking "keep" records the keep and resolves; a plain box records "accept as it is" as an accepted keep', async () => {
  const r = await handRig();
  await r.tickAt(1);
  await r.modified(); await dom.tick();
  assert.deepEqual(r.calls.tick, [[MAP, r.ids.a]], 'the rewrite goes to tick');
  assert.deepEqual(r.calls.keep, []);
  assert.equal(r.view.chapterReview.resolved.has(r.ids.a), false, 'a rewrite command is not a resolution');
  assert.deepEqual(r.calls.collapse, []);
  const k = await handRig();
  await k.tickAt(0);
  await k.modified(); await dom.tick();
  assert.deepEqual(k.calls.keep, [k.node.path], 'keep is written into the chapter');
  assert.deepEqual(k.calls.tick, []);
  assert.equal(k.view.chapterReview.resolved.get(k.ids.a), k.e.fp, 'keep resolves the chapter');
  const plain = await boxRig();
  await plain.writeBox({ ticked: true });
  await plain.modified();
  // Contract change (Primary decision, principle C3): "accept as it is" on a program-written chapter is recorded like a keep, once, so a
  // whole-book rerun leaves it alone; it is still no hand-edit box (no tick).
  assert.deepEqual(plain.calls.keep, [[plain.node.path, 'accept']], 'accept as it is records the program text as kept');
  assert.deepEqual(plain.calls.tick, []);
});

async function askRig({ edited = true } = {}) {
  const g = await gateRig({ phase: 'done' });
  const calls = [];
  g.plugin.rerunBookCard = async (p, id, options) => { calls.push([p, id, options]); return {}; };
  g.view.bookBar.rereadBookCard = async () => {};
  const node = g.view.map.nodes.find(n => n.id === g.ids.a);
  const text = (word = '第二段') => stampDetail('第一段。\n\n第二段。').replace('第二段', word);
  const type = async detail => { await g.plugin.repo.updateNote(node.path, { detail }); g.view.notes.set(g.ids.a, await g.plugin.repo.readNote(node.path)); };
  await type(edited ? text('第三段') : stampDetail('第一段。\n\n第二段。'));
  const file = () => g.view.app.vault.getAbstractFileByPath(node.path);
  const fpNow = async () => integrityFpRaw(await g.view.app.vault.read(file()));
  const asked = () => dom.find(g.drawBar(), i => i.cls.includes('vam-book-rerun-ask'));
  return { ...g, calls, node, type, text, fpNow, asked };
}
test('T9 G: rerunning a hand-edited chapter asks first (nothing runs); confirming runs it once with the permission bound to the asked text; a clean chapter reruns at once', async () => {
  lang('zh-TW');
  const r = await askRig();
  r.view.chapterRewrite.rerun(r.node); await dom.tick(); await dom.tick();
  assert.deepEqual(r.calls, [], 'nothing runs before the answer');
  const ask = r.asked();
  assert.ok(ask);
  assert.ok(texts(ask).includes('重跑會蓋掉你的修改和備註。舊的內容留到你關掉 Obsidian，想找回就在卡片上按右鍵，選「更多 > 打開舊版」。仍要重跑嗎？'));
  const fp = await r.fpNow();
  r.click(r.drawBar(), '仍要'); await dom.tick(); await dom.tick();
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0][1], r.ids.a);
  assert.equal(r.calls[0][2].overwrite.fingerprint, fp);
  assert.ok(r.calls[0][2].overwrite.operation, 'an operation id');
  assert.equal(r.asked(), undefined, 'the question is gone');
  const clean = await askRig({ edited: false });
  clean.view.chapterRewrite.rerun(clean.node); await dom.tick(); await dom.tick();
  assert.equal(clean.calls.length, 1);
  assert.equal(JSON.stringify(clean.calls[0][2]), '{}', 'no permission asked for or given');
  assert.equal(clean.asked(), undefined);
});
// 章節文字歸屬 (text-ownership-fixes 03): decision G asks only for a hand-edited text; a kept program text holds no edits.
test('T9 G: a kept program text ("accept as it is") reruns at once; a kept text edited since still asks', async () => {
  lang('zh-TW');
  const r = await askRig({ edited: false });
  await r.type(keepDetail(stampDetail('第一段。\n\n第二段。')));
  r.view.chapterRewrite.rerun(r.node); await dom.tick(); await dom.tick();
  assert.equal(r.asked(), undefined, 'no question');
  assert.equal(r.calls.length, 1);
  assert.equal(JSON.stringify(r.calls[0][2]), '{}', 'no permission needed');
  const s = await askRig({ edited: false });
  await s.type(keepDetail(stampDetail('第一段。\n\n第二段。')).replace('第二段', '第三段'));
  s.view.chapterRewrite.rerun(s.node); await dom.tick(); await dom.tick();
  assert.ok(s.asked(), 'edited after the keep: asked');
  assert.deepEqual(s.calls, []);
});
test('T9 G: a chapter holding the reader\'s own notes asks before the card\'s rerun drops them; with "yes" it runs, without it nothing is rewritten', async () => {
  lang('zh-TW');
  const r = await askRig({ edited: false });
  await r.type(stampDetail('第一段，==某句話==%%備註#1：留著%%。\n\n第二段。'));
  r.view.chapterRewrite.rerun(r.node); await dom.tick(); await dom.tick();
  assert.ok(r.asked(), 'the reader\'s note is an edit: asked');
  assert.deepEqual(r.calls, [], 'nothing runs before the answer');
});
test('T9 G: "rewrite chapter pages" on the book root beside a research tree: offered there, and a page holding the reader\'s note is skipped, not rewritten', async () => {
  lang('zh-TW');
  const r = await askRig({ edited: false });
  const map = r.view.map;
  const bookRoot = map.nodes.find(n => n.id === r.ids.root);
  bookRoot.treeKind = 'book';
  map.nodes.find(n => n.id === r.ids.b).parentId = r.ids.a;
  map.nodes.unshift({ ...bookRoot, id: 'research', path: 'Notes/research.md', treeKind: undefined });
  const pages = r.view.chapterRewrite;
  assert.equal(pages.pagesOf(bookRoot)?.map(page => page.id).join(), r.ids.a, 'the book root, though the research root comes first');
  assert.equal(pages.pagesOf(map.nodes[0]), undefined, 'not on the research root');
  pages.askPages(bookRoot); await dom.tick(); await dom.tick();
  assert.deepEqual([pages.pagesAsk.rewrite.length, pages.pagesAsk.skipped.length], [1, 0], 'a clean page is rewritten');
  await r.type(stampDetail('第一段，==某句話==%%備註#1：留著%%。\n\n第二段。'));
  pages.askPages(bookRoot); await dom.tick(); await dom.tick();
  assert.deepEqual([pages.pagesAsk.rewrite.length, pages.pagesAsk.skipped.length], [0, 1], 'the page with the note is skipped');
});
test('T9 G: cancel drops the question and runs nothing', async () => {
  lang('zh-TW');
  const r = await askRig();
  r.view.chapterRewrite.rerun(r.node); await dom.tick(); await dom.tick();
  assert.ok(r.asked());
  r.click(r.drawBar(), '取消'); await dom.tick();
  assert.equal(r.asked(), undefined);
  assert.equal(r.view.chapterRewrite.rerunAsk, null);
  assert.deepEqual(r.calls, []);
});
test('T9 G: the question expires when the text changes (before it is drawn again, or between the question and the "yes"); nothing is rewritten', async () => {
  lang('zh-TW');
  const r = await askRig();
  r.view.chapterRewrite.rerun(r.node); await dom.tick(); await dom.tick();
  assert.ok(r.asked());
  await r.type(r.text('第四段'));
  assert.equal(r.asked(), undefined, 'drawn again after a text change: gone');
  assert.equal(r.view.chapterRewrite.rerunAsk, null);
  // the text changes on disk while the view has not seen it yet: the confirm re-reads and expires
  const s = await askRig();
  s.view.chapterRewrite.rerun(s.node); await dom.tick(); await dom.tick();
  const bar = s.drawBar();
  await s.plugin.repo.updateNote(s.node.path, { detail: s.text('第五段') });
  s.click(bar, '仍要'); await dom.tick(); await dom.tick();
  assert.deepEqual(s.calls, [], 'no rerun on text the reader did not ask about');
  assert.equal(s.asked(), undefined);
});

test('review box: a tick written for an older fingerprint does not resolve; a ticked box that is already folded is not folded again', async () => {
  const r = await boxRig();
  await r.writeBox({ ticked: true, fp: 'stale' });
  await r.modified();
  assert.deepEqual(r.attention(), [r.ids.a]);
  assert.deepEqual(r.calls.collapse, []);
});
test('review box: the answer is recorded once (a later save of the handled box records nothing); a handled box for an attention the chapter no longer has is written again', async () => {
  const r = await boxRig();
  await r.writeBox({ ticked: true });
  await r.modified();
  assert.deepEqual(r.calls.keep, [[r.node.path, 'accept']]);
  await r.view.app.vault.process(r.view.app.vault.getAbstractFileByPath(r.node.path), raw => bundle.markReviewHandled(raw));
  await r.modified(); await r.folded();
  assert.deepEqual(r.calls.keep, [[r.node.path, 'accept']], 'the save after the box said handled does not record again (the kept record stays on the text it was given)');
  const s = await boxRig();
  await s.writeBox({ ticked: true, fp: 'answered-for-older-text' });
  await s.view.app.vault.process(s.view.app.vault.getAbstractFileByPath(s.node.path), raw => bundle.markReviewHandled(raw));
  await s.modified();
  assert.deepEqual(s.calls.reconcile, [MAP], 'the box asks again for what the chapter needs now (a kept text edited since)');
  assert.deepEqual(s.calls.keep, [], 'nothing is kept for an answer that no longer fits');
});
test('review box: a chapter whose only problem was the join confirms the join when ticked, then the boxes are reconciled', async () => {
  const r = await boxRig({ stage: 'checked', seam: 'n:1' });
  await r.view.mapWrite.hydrate();
  assert.deepEqual(r.attention(), [r.ids.a]);
  await r.writeBox({ ticked: true });
  await r.modified();
  assert.deepEqual(r.calls.seam, [], 'the join is confirmed when the box folds, like any other answer');
  await r.folded();
  assert.deepEqual(r.calls.collapse, [r.node.path]);
  assert.deepEqual(r.calls.seam, [[MAP, r.ids.a]]);
  assert.deepEqual(r.calls.reconcile, [MAP]);
  assert.deepEqual(r.calls.keep, [], 'a join to confirm is not a text to keep');
});
test('review box: only a chapter of the open book at gate 2 is looked at; after the view closes nothing runs', async () => {
  const r = await boxRig();
  await r.writeBox({ ticked: true });
  r.view.bookBar.onBookNoteModified('Some/Other.md');
  await r.view.chapterReview.noteChain;
  assert.equal(r.view.chapterReview.resolved.size, 0, 'a note outside the order is ignored');
  r.view.map.bookPipeline = bookData({ phase: 'writing', order: [r.ids.root, r.ids.a, r.ids.b] });
  await r.modified();
  assert.equal(r.view.chapterReview.resolved.size, 0, 'only at gate 2');
  r.view.map.bookPipeline = bookData({ phase: 'gate2', order: [r.ids.root, r.ids.a, r.ids.b] });
  r.view.closed = true;
  await r.modified();
  assert.equal(r.view.chapterReview.resolved.size, 0, 'a closed view does nothing');
  assert.deepEqual(r.calls.collapse, []);
});
test('review box: opening a map reconciles the notes first, then reads ticks already there (seeding the resolved chapters)', async () => {
  const r = await boxRig();
  const e = await r.writeBox({ ticked: true });
  await r.view.chapterReview.reconcile(MAP, () => true);
  assert.deepEqual(r.calls.reconcile, [MAP]);
  assert.equal(r.view.chapterReview.resolved.get(r.ids.a), e.fp);
  assert.deepEqual(r.attention(), []);
  // a map that is not current any more is not read
  r.view.chapterReview.resolved.clear();
  await r.view.chapterReview.reconcile(MAP, () => false);
  assert.equal(r.view.chapterReview.resolved.size, 0);
});
test('review box: the modify listener goes through registerEvent (released with the view), ignores other notes, and onClose forgets the resolutions', async () => {
  const r = await boxRig();
  const refs = [];
  r.view.registerEvent = ref => refs.push(ref);
  r.view.app.workspace = { on: (name, cb) => ({ name, cb }) };
  r.view.app.vault.on = (name, cb) => ({ name, cb });
  r.view.registerWorkspaceEvents();
  const modify = refs.filter(x => x.name === 'modify');
  assert.equal(modify.length, 1, 'registered once, through registerEvent');
  await r.writeBox({ ticked: true });
  modify[0].cb({ path: 'Some/Other.md' });
  await r.view.chapterReview.noteChain;
  assert.equal(r.view.chapterReview.resolved.size, 0);
  modify[0].cb({ path: r.node.path });
  await r.view.chapterReview.noteChain;
  assert.equal(r.view.chapterReview.resolved.size, 1);
  r.view.chapterReview.resolved.set('x', 'y');
  assert.match(view_ts, /async onClose\(\): Promise<void> \{[^}]*this\.chapterReview\.drop\(\);/);
});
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

test('T14 hint: the start card of a finished book with a snapshot shows the line for a deleted chapter and still starts', async () => {
  const h = await harness({ book: true, phase: 'done' });
  const root = h.view.map.nodes.find(n => !n.parentId);
  await h.plugin.repo.writeBookSettings(root.path, { angle: '想看研磨的角度' });
  h.view.map.bookPipeline.chapters = { [h.ids.a]: { title: 'a', path: 'x' }, gone: { title: '研磨', path: 'y' } };
  h.view.runAvailability.bookPipelineSeen = null;
  await h.view.startBookPipelineFromUi();
  const modal = h.view.bookStart.bookStartModal;
  const shown = dom.findAll(modal.modalEl, i => i.cls.includes('vam-book-start-hint') && !i.cls.includes('is-empty'));
  assert.deepEqual(shown.map(i => i.text), ['這裡提到已不在心智圖上的章：研磨\n要的話改掉這段文字；不改也會照目前的章來寫。']);
  dom.findAll(modal.modalEl, i => i.tag === 'button').find(b => b.text === '開始').click();
  await dom.tick();
  assert.ok(h.entries.some(e => e[0] === 'start'), 'only a hint: the run starts');
});

// ---- P4: preface / chapter / section on the cards, headings, gate words ----
// root r = preface; a, b = chapters; a1, a2 = sections of a.
const structOf = (order = ['r', 'a', 'a1', 'a2', 'b']) => {
  const parents = { a: 'r', b: 'r', a1: 'a', a2: 'a' };
  return bundle.bookStructure(order, id => parents[id], 'r');
};
const gateData = (over = {}) => bookData({ phase: 'gate1', status: 'running', order: ['r', 'a', 'a1', 'a2', 'b'], trial: ['a', 'a1', 'a2'], planReview: true, ...over });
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

test('P4 headings: a planned card with 內容標題 shows them; written/checked and cards without headings are unchanged', () => {
  lang('zh-TW');
  const prompt = '目標：x\n內容標題：市集裡的一天 · 交換為什麼卡住 · 替代品\n上一章：無';
  assert.deepEqual([...ui.bookCardView({ pipelineStage: 'planned', prompt }).points], ['市集裡的一天', '交換為什麼卡住', '替代品']);
  assert.equal(ui.bookCardView({ pipelineStage: 'written', prompt }).points, undefined);
  assert.equal(ui.bookCardView({ pipelineStage: 'checked', prompt }).points, undefined);
  assert.equal(ui.bookCardView({ pipelineStage: 'planned', prompt: '目標：x' }).points, undefined);
  assert.equal(ui.bookCardView({ pipelineStage: 'planned' }).points, undefined);
  // A single-chapter rerun passes through "planned": the card keeps the written look (summary, not plan headings).
  const rerunning = ui.bookCardView({ pipelineStage: 'planned', prompt }, false, false, false, undefined, true);
  assert.equal(rerunning.points, undefined);
  assert.equal(rerunning.summaryPrefix, ui.bookCardView({ pipelineStage: 'written', prompt }).summaryPrefix);
  assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences', 'visual-map', 'card-body.ts'), 'utf8'), /bookCard\.points && this\.runAvailability\.hasBookPipelineFor\(node\.id\)/);
  const face_ts = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences', 'visual-map', 'card-book-face.ts'), 'utf8');
  assert.match(face_ts, /bookCardView\(\s*note \?\? \{\},\s*bookDone,\s*bookStale,\s*this\.chapterReview\.isResolved\(node\.id\),\s*bookPlace,\s*bookRerunning\s*\)/);
  assert.match(face_ts, /getBookPipelineProgress\(this\.path\)\?\.rerun\?\.nodeId === node\.id/);
  assert.match(css, /\.vam-book-points \{/);
});

test('P4 gate words: the plan review counts, buttons and progress use the new strings in place; an old saved trial keeps the old wording; no trial buttons', () => {
  lang('zh-TW');
  const st = structOf();
  const a = drawStruct(gateData(), progress({ phase: 'gate1', active: false, total: 5 }), st);
  assert.ok(!a.texts.some(x => x.includes('都企劃好了')), 'the counts sentence is gone: ' + a.texts.join('|'));
  assert.deepEqual(a.buttons, ['方向對，開始寫', '停止']);
  assert.ok(a.texts.includes('想改就直接在 AI 對話裡跟總編輯說。'), a.texts.join('|'));
  assert.equal(a.hasTrack, true, 'plan review: the track shows its lit plan lights (approved mockup)');
  const noSections = structOf(['r', 'a', 'b']);
  const b = drawStruct(gateData({ order: ['r', 'a', 'b'], trial: ['a'] }), progress({ phase: 'gate1', active: false, total: 3 }), noSections);
  assert.ok(!b.texts.some(x => x.includes('都企劃好了')));
  assert.deepEqual(b.buttons, ['方向對，開始寫', '停止']);
  // Without a plan review, a gate 1 with a trial is the trial's review (decision 7): no plan sentence, no plan confirm, no old
  // trial wording; its one way on is "OK, write the rest" (back to the plan only when the view offers it).
  const c = drawStruct(gateData({ planReview: undefined }), progress({ phase: 'gate1', active: false, total: 5 }), st);
  assert.ok(!c.texts.some(x => x.includes('試跑的') || x.includes('都企劃好了')), c.texts.join('|'));
  assert.ok(!c.buttons.includes('方向對，開始寫') && !c.buttons.includes('打開前言') && !c.buttons.includes('打開第 1 章'), c.buttons.join('|'));
  assert.deepEqual(c.buttons, ['OK，寫其他張', '停止']);
  // Progress lines.
  const plan = ui.bookProgressText(ui.bookBarState(bookData({ phase: 'planning', planReview: true, order: ['r', 'a', 'a1', 'a2', 'b'], trial: ['a', 'a1', 'a2'] }), progress({ phase: 'planning', total: 5, current: [{ nodeId: 'a1', step: 'plan', startedAt: 1 }] }), noStage, undefined, st));
  assert.match(plan, /正在企劃第 3／5 張卡/);
  // A run from before 2026-12-09 saved the preface in front of the trial: it is still the structure's trial.
  assert.match(ui.bookProgressText(ui.bookBarState(bookData({ phase: 'planning', planReview: true, order: ['r', 'a', 'a1', 'a2', 'b'], trial: ['r', 'a', 'a1', 'a2'] }), progress({ phase: 'planning', total: 5, current: [{ nodeId: 'a1', step: 'plan', startedAt: 1 }] }), noStage, undefined, st)), /正在企劃第 3／5 張卡/);
  // Old saved trial (first 3 cards, not the structure's): the old wording stays.
  const old = drawStruct(gateData({ trial: ['r', 'a', 'a1'] }), progress({ phase: 'gate1', active: false, total: 5 }), st);
  assert.equal(old.state.structure, undefined);
  assert.ok(!old.texts.some(x => x.includes('都企劃好了')));
  assert.deepEqual(old.buttons, ['方向對，開始寫', '停止']);
  // No structure at all: old wording.
  assert.equal(drawStruct(gateData(), progress({ phase: 'gate1', active: false, total: 5 }), undefined).state.structure, undefined);
});

test('P4 words in en and zh-CN; the start dialog line is the time and calls only (no preface/chapter/section breakdown, 2026-11-23); card menu line', () => {
  const est = () => bundle.bookStartEstimateText(bundle.bookStartEstimate(10, 4));
  lang('zh-TW');
  assert.match(est(), /^約 \d+ 分鐘 · 約 429 萬 token（估計值，不是上限）$/);
  lang('en');
  assert.match(est(), /^About \d+ minutes · about 4\.3M tokens \(an estimate, not a limit\)$/);
  lang('zh-CN');
  assert.match(est(), /^约 \d+ 分钟 · 约 429 万 token（估算值，不是上限）$/);
  // T6: a small book shows its own estimate (retries included), never the 20 million automatic floor; an owner's limit is not the estimate (its own field shows it).
  lang('zh-TW');
  assert.doesNotMatch(bundle.bookStartEstimateText(bundle.bookStartEstimate(2, 2)), /2,000 萬/);
  assert.match(bundle.bookStartEstimateText(bundle.bookStartEstimate(2, 2)), /約 97 萬 token（估計值，不是上限）$/);
  assert.match(bundle.bookStartEstimateText(bundle.bookStartEstimate(2, 2, undefined, 5_000_000)), /約 97 萬 token（估計值，不是上限）$/);
  assert.equal(bundle.bookStartEstimate(2, 2).limit, 20_000_000, 'the floor stays as the internal limit');
  lang('en');
  assert.equal(tr('ui.book_progress_writing_cards_0_1', 3, 6), 'Writing · 3/6 cards done');
  assert.equal(tr('ui.book_stopped_done_cards_0_1', 3, 6), 'Stopped · 3/6 cards done');
  lang('zh-CN');
  assert.equal(tr('ui.book_progress_writing_cards_0_1', 3, 6), '写作中 · 已完成 3/6 张卡');
  assert.equal(tr('ui.book_stopped_done_cards_0_1', 3, 6), '已停止 · 完成 3/6 张卡');
  assert.ok(tr('ui.book_card_menu_rerun_sub').includes('衔接句'));
  lang('zh-TW');
  assert.ok(tr('ui.book_card_menu_rerun_sub').includes('只改銜接句'));
  assert.match(fs.readFileSync(path.join(root, 'experiences/visual-map/book-start.ts'), 'utf8'), /structure: \{\s*chapters: startStructure\.chapters\.length/);
});

// ---- fix again: the done bar's button, its confirmation card and the running line ----
const slot = (over = {}) => ({ key: 'k', attempts: 0, round: 2, step: 'proof', done: true, checked: 3, fixed: 1, open: [], ...over });
const item = (id, reason = 'not_fixed') => ({ id, quote: 'q' + id, problem: 'p', reason });
const againData = (aiProof, bookProof) => bookData({ phase: 'done', aiProof, ...(bookProof ? { bookProof } : {}) });
/** The bar of a finished book whose chapters still have the text their proofread read (`cards`: a chapter found otherwise). */
const doneState = (data, prog, stageOf = noStage, issueOf, cards = {}) => {
  const read = id => `text of ${id}`;
  for (const [id, own] of Object.entries(data.aiProof ?? {})) own.key = bundle.aiProofKey(0, read(id));
  if (data.bookProof) data.bookProof.key = bundle.bookProofKey(data.order.map(read));
  return ui.bookBarState(data, prog, stageOf, undefined, undefined, id => 'T' + id, issueOf, undefined, undefined, id => ({ body: read(id), locked: false, own: false, held: false, ...(stageOf(id) === 'needs-review' ? { issue: issueOf?.(id) ?? '' } : {}), ...cards[id] }));
};
const againActions = (asking = false) => { const log = []; return { log, fixAgain: { asking, ask: () => log.push('ask'), cancel: () => log.push('cancel'), confirm: () => log.push('confirm') } }; };
const drawAgain = (data, prog, a, extra = {}) => {
  const c = calls(); c.actions.fixAgain = a.fixAgain; c.actions.openIssues = () => {}; c.actions.abandon = { asking: false, ask() {}, cancel() {}, confirm() {}, ...extra };
  const parent = dom.element('div');
  // The needs-review chapter carries only a picture hint (not must-fix): a status the round does not touch.
  return ui.renderBookBar(parent, doneState(data, prog, id => (id === 'c' ? 'needs-review' : undefined), () => 'images unmet: cover:off'), c.actions);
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
  // nothing a round can do: no items, only what no edit can fix in a text that has not changed -> no button
  for (const data of [againData({}), againData({ a: slot({ open: [item('1', 'unfixable'), item('2', 'hand_edited')] }) })])
    assert.ok(!buttonsOf(drawAgain(data, doneProg(), againActions())).some(b => b.text === '再修一輪'));
  // no action provided -> no button; a book not done -> no button
  const c = calls(); c.actions.abandon = { asking: false, ask() {}, cancel() {}, confirm() {} };
  assert.ok(!buttonsOf(ui.renderBookBar(dom.element('div'), ui.bookBarState(withItems, doneProg(), noStage), c.actions)).some(b => b.text === '再修一輪'));
  const writing = drawAgain(bookData({ aiProof: { a: slot({ open: [item('1')] }) } }), progress(), againActions());
  assert.ok(!buttonsOf(writing).some(b => b.text === '再修一輪'));
  // a single-card rerun in progress at a finished book: no second job offered
  assert.ok(!buttonsOf(drawAgain(withItems, doneProg({ active: true, rerun: { nodeId: 'a', startedAt: 1 } }), againActions())).some(b => b.text === '再修一輪'));
});

test('fix again (card): it says what this round will do to which chapter and the most tokens, nothing else; cancel and Escape close, the go button confirms, and the abandon card wins when both are asked', () => {
  lang('zh-TW');
  const data = againData({ a: slot({ open: [item('1'), item('2', 'still_present')] }), b: slot({ open: [item('3', 'still_present')] }) });
  const a = againActions(true);
  const bar = drawAgain(data, doneProgStatus(), a);
  const card = classOf(bar, 'vam-book-fix-again-card');
  assert.ok(card);
  assert.equal(card.attrs.role, 'group');
  assert.equal(card.attrs['aria-label'], '讓 AI 再修一輪？');
  assert.deepEqual(texts(card), ['讓 AI 再修一輪？', '改〈Ta〉和〈Tb〉的幾句。', '最多約 20 萬 token（估計）。', '取消', '開始']);
  assert.ok(classOf(card, 'vam-book-fix-again-go').cls.includes('mod-cta'));
  const lines = (aiProof, bookProof, cards, stageOf, issueOf) => (doneState(againData(aiProof, bookProof), doneProg(), stageOf, issueOf, cards).fixAgain?.lines ?? []).join('');
  const open = reason => slot({ open: [item('9', reason)] }), incomplete = () => slot({ incomplete: true });
  // The approved example: a chapter's known problem and a whole-book check that never finished.
  assert.equal(lines({ b: open() }, incomplete()), '改〈Tb〉的幾句。重查整本，查到能改的會改幾句。最多約 36 萬 token（估計）。');
  assert.equal(lines({}, open()), '改〈Ta〉的幾句。最多約 10 萬 token（估計）。', 'a whole-book problem names the chapter it sits in');
  assert.equal(lines({ b: incomplete() }), '重查〈Tb〉，查到能改的會改幾句。最多約 26 萬 token（估計）。');
  assert.equal(lines({ b: open('unfixable') }, undefined, { b: { body: 'edited', own: true, held: true } }), '重查〈Tb〉，只查不改。你改過的章不動。最多約 5 萬 token（估計）。');
  assert.equal(lines({ a: slot(), c: slot() }, slot(), {}, id => (id === 'c' ? 'needs-review' : 'checked'), () => 'proof unmet: C1'), '重寫〈Tc〉的正文。重查整本，查到能改的會改幾句。最多約 77 萬 token（估計）。');
  assert.equal(lines(Object.fromEntries(['a', 'b', 'c', 'd'].map(id => [id, open()]))), '改〈Ta〉、〈Tb〉等 4 章的幾句。最多約 41 萬 token（估計）。');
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
    assert.ok(!/ui\.book/.test(text) && text.includes('Ta') && text.includes('Tb') && text.includes(language === 'en' ? '0.2M' : '20'), language);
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
  for (const cls of ['vam-book-track', 'vam-book-stages']) assert.ok(!classOf(bar, cls), 'a round that is fixing shows its own count only');
  const after = drawAgain(data, doneProg(), againActions());
  assert.ok(texts(after).includes('圖文書：還有 1 項要你看'), 'a must-fix problem left: not finished');
  assert.ok(buttonsOf(after).some(b => b.text === '再修一輪'));
  // a stale `again` from a progress record whose drive ended is not drawn
  assert.ok(!ui.bookBarState(data, doneProg({ active: false, again: { done: 1, total: 2 } }), noStage).again);
  for (const language of ['en', 'zh-CN']) {
    lang(language);
    assert.ok(!/ui\.book/.test(texts(ui.renderBookBar(dom.element('div'), state, c.actions)).join('|')), language);
  }
  lang('zh-TW');
});

test('fix again (view): the button opens the card and moves the keyboard to Cancel; Cancel and Escape give it back to the button; confirm calls the plugin once even when pressed twice; the two in-bar cards are never open together', async () => {
  const h = await harness({ book: true, phase: 'done' });
  const ids = [h.ids.root, h.ids.a, h.ids.b];
  h.view.map.bookPipeline = againData({ [h.ids.a]: slot({ open: [item('1')] }) });
  h.view.map.bookPipeline.order = ids;
  h.plugin.getBookPipelineProgress = () => progress({ phase: 'done', active: false });
  const draw1 = () => { const tb = dom.element('div'); h.view.bookBar.renderBookPipelineBar(tb); return tb.children[0]; };
  assert.ok(buttonsOf(draw1()).some(b => b.text === '再修一輪'));
  buttonsOf(draw1()).find(b => b.text === '再修一輪').click();
  assert.equal(h.view.bookBar.bookBarFocus, 'again-cancel');
  assert.ok(classOf(draw1(), 'vam-book-fix-again-card'));
  // opening the abandon card closes this one, and the reverse
  buttonsOf(draw1()).find(b => b.text === '改回一般心智圖').click();
  assert.equal(classOf(draw1(), 'vam-book-fix-again-card'), undefined);
  assert.ok(classOf(draw1(), 'vam-book-abandon-confirm'));
  buttonsOf(draw1()).find(b => b.text === '再修一輪').click();
  assert.equal(classOf(draw1(), 'vam-book-abandon-confirm'), undefined);
  assert.ok(classOf(draw1(), 'vam-book-fix-again-card'));
  // Cancel closes without an entry and returns the keyboard to the opener
  dom.find(draw1(), i => i.cls.includes('vam-book-fix-again-cancel')).click();
  assert.equal(classOf(draw1(), 'vam-book-fix-again-card'), undefined);
  assert.equal(h.view.bookBar.bookBarFocus, 'again-opener');
  assert.equal(h.entries.length, 0);
  // confirm twice on the same card: one call
  buttonsOf(draw1()).find(b => b.text === '再修一輪').click();
  const go = dom.find(draw1(), i => i.cls.includes('vam-book-fix-again-go'));
  go.click(); go.click();
  await dom.tick();
  assert.equal(JSON.stringify(h.entries), JSON.stringify([['again', MAP]]));
  assert.equal(classOf(draw1(), 'vam-book-fix-again-card'), undefined);
  // the keyboard targets exist in the bar
  assert.ok(/\.vam-book-fix-again-cancel/.test(view_ts) && /\.vam-book-fix-again"/.test(view_ts));
  assert.match(main_ts, /fixBookAgain\(mapPath: string\): Promise<void> \{\s*return this\.bookPipelineRuns\.fixAgain\(mapPath\);/);
});

test('book review lifecycle: departing map releases folds, resolved IDs and rerun memory', async () => {
  const r = await boxRig();
  r.view.chapterReview.foldDelayMs = 60_000;
  r.view.chapterReview.scheduleFold(r.ids.a);
  r.view.chapterReview.foldDue.add('old');
  r.view.chapterReview.resolved.set(r.ids.a, 'fp');
  const memory = r.view.chapterReview.memory;
  memory.unchanged.add(r.ids.a);
  r.view.chapterReview.drop();
  assert.equal(r.view.chapterReview.foldTimers.size, 0);
  assert.equal(r.view.chapterReview.foldDue.size, 0);
  assert.equal(r.view.chapterReview.resolved.size, 0);
  assert.notEqual(r.view.chapterReview.memory, memory);
  assert.equal(r.view.chapterReview.memory.unchanged.size, 0);
});

test('book review lifecycle: queued ID cannot resolve in a replacement map with the same card ID', async () => {
  const r = await boxRig();
  let release;
  r.view.chapterReview.noteChain = new Promise(resolve => { release = resolve; });
  const old = r.view.chapterReview.queueResolve(r.ids.a);
  const calls = [];
  r.view.chapterReview.resolve = async id => calls.push(id);
  r.view.chapterReview.drop();
  const live = r.view.chapterReview.queueResolve(r.ids.a);
  release();
  await Promise.all([old, live]);
  assert.deepEqual(calls, [r.ids.a]);
});

test('book review lifecycle: a late note read cannot overwrite the replacement session', async () => {
  const r = await boxRig();
  // boxRig stubs the reader for other tests; exercise the product implementation here.
  r.view.bookBar.rereadBookCard = bundle.BookBar.prototype.rereadBookCard;
  let resolve;
  r.plugin.repo.readNote = () => new Promise(done => { resolve = done; });
  const pending = r.view.bookBar.rereadBookCard(r.ids.a);
  const current = r.view.notes.get(r.ids.a);
  r.view.chapterReview.drop();
  resolve({ title: 'stale result' });
  await pending;
  assert.equal(r.view.notes.get(r.ids.a), current);
});

test('book review lifecycle: renaming the open map keeps its queued review work', async () => {
  const r = await boxRig();
  let release;
  r.view.chapterReview.noteChain = new Promise(resolve => { release = resolve; });
  const calls = [];
  r.view.chapterReview.resolve = async id => calls.push(id);
  const queued = r.view.chapterReview.queueResolve(r.ids.a);
  r.view.path = `${r.view.path.replace(/\.md$/, '')} renamed.md`;
  release();
  await queued;
  assert.deepEqual(calls, [r.ids.a]);
});

// ---- a book made by the retired v2 engine: the old engine never writes to it; the bar offers only "Give up" ----
const SIDECAR = 'Agent Workspace/Topics/map-bk1/Notes/book-data.json';
const v2Harness = async ({ sidecar, key }) => {
  const h = await harness({ book: false });
  if (sidecar) await h.view.app.vault.create(SIDECAR, '{}');
  if (key) { h.view.map.bookPipeline = { v: 2, phase: 'writing' }; }
  return h;
};
const v2Cases = [['sidecar only (no bookPipeline key)', { sidecar: true }], ['bookPipeline v:2 key', { key: true }]];
for (const [name, opts] of v2Cases) {
  test(`v2 book (${name}): start shows the notice and never calls plugin.startBookPipeline; the bar is the v2 bar with Give up`, async () => {
    const h = await v2Harness(opts);
    await h.view.startBookPipelineFromUi();
    assert.deepEqual(h.entries, [], 'plugin.startBookPipeline is not called');
    assert.ok(notices.includes(tr('ui.book_v2_notice')), JSON.stringify(notices));
    assert.ok(!h.view.bookStart.bookStartModal, 'no start card');
    const toolbar = dom.element('div');
    h.view.bookBar.renderBookPipelineBar(toolbar);
    const bar = dom.find(toolbar, i => i.attrs['data-mode'] === 'v2' || i.dataset?.mode === 'v2');
    assert.ok(bar, 'v2 bar drawn');
    assert.ok(texts(bar).includes(tr('ui.book_v2_notice')));
    assert.deepEqual(buttonsOf(bar).map(b => b.text), [tr('ui.book_v2_give_up')]);
  });
}
test('v2 book control: a plain map without sidecar or v2 key still starts normally', async () => {
  const h = await v2Harness({});
  await h.view.startBookPipelineFromUi();
  assert.ok(!notices.includes(tr('ui.book_v2_notice')));
  assert.ok(h.view.bookStart.bookStartModal?.isOpen || h.entries.length > 0, 'start proceeds');
});
test('v2 book: after Give up resolves the bar is gone at once (the view re-reads the saved map, no vault modify needed)', async () => {
  const h = await v2Harness({ sidecar: true, key: true });
  await h.plugin.repo.updateMap(MAP, m => { m.bookPipeline = { v: 2, phase: 'writing' }; });
  h.plugin.giveUpV2Book = path => bundle.giveUpV2Book({
    readMap: p => h.plugin.repo.readMap(p),
    updateMap: (p, change) => h.plugin.repo.updateMap(p, change),
    exists: p => !!h.view.app.vault.getAbstractFileByPath(p),
    folder: p => h.plugin.repo.folder(p),
    rename: async (from, to) => { await h.view.app.vault.rename(h.view.app.vault.getAbstractFileByPath(from), to); },
    now: () => new Date('2026-12-04T00:00:00Z')
  }, path);
  const toolbar = dom.element('div');
  h.view.bookBar.renderBookPipelineBar(toolbar);
  buttonsOf(toolbar)[0].click();
  for (let i = 0; i < 10; i++) await dom.tick();
  assert.equal(h.view.map.bookPipeline, undefined, 'stale v2 key dropped from the view map');
  const again = dom.element('div');
  h.view.bookBar.renderBookPipelineBar(again);
  assert.equal(again.children.length, 0, 'v2 bar no longer drawn');
});

// ---- cross-surface consistency: the stage row, the card lights and the track read one model (2026-12-04 progress lights) ----
const SEVEN = ['root', 'a', 'b', 'c', 'd', 'e', 'f'];
const barOf = h => { const toolbar = dom.element('div'); h.view.bookBar.renderBookPipelineBar(toolbar); return dom.find(toolbar, i => (i.cls ?? '').split(/\s+/).includes('vam-book-bar')); };
const stageCell = (bar, key) => dom.find(bar, i => (i.cls ?? '') === `vam-book-stage is-${key}`);
const cellNumbers = cell => {
  const text = dom.find(cell, i => i.cls === 'vam-book-stage-count')?.text ?? '';
  const m = /(?:(\d+) 張進行中 · )?(\d+)\/(\d+)/.exec(text);
  return m ? { running: Number(m[1] ?? 0), done: Number(m[2]), total: Number(m[3]) } : { running: 0, done: 0, total: 0 };
};
const lightsIn = (stage, key, state) => dom.findAll(stage, i => (i.cls ?? '') === `vam-book-light is-${key} is-${state}`).length;

test('consistency: 7 cards running at once: the stage-row counts equal the blinking and lit lights on the cards and the track segments', async () => {
  const stages = { root: 'checked', a: 'written', b: 'written', c: 'planned', d: 'planned', e: 'planned', f: 'checked' };
  const h = await harness({ book: true, keys: SEVEN, stages });
  const now = Date.now();
  // 7 jobs at once: 4 cards writing or finding pictures, 3 proofreading.
  const current = [['c', 'write'], ['d', 'images'], ['e', 'write'], ['f', 'write'], ['root', 'proof'], ['a', 'proof'], ['b', 'proof']]
    .map(([key, step], i) => ({ nodeId: h.ids[key], step, startedAt: now - (i + 1) * 1000 }));
  h.plugin.getBookPipelineProgress = () => progress({ total: 7, current });
  h.view.runAvailability.bookPipelineSeen = null;
  const cards = h.paint();
  const bar = barOf(h);
  assert.equal(lightsIn(cards, 'write', 'run'), 4);
  assert.equal(lightsIn(cards, 'proof', 'run'), 3);
  assert.equal(dom.findAll(cards, i => i.cls === 'vam-book-light-clock').length, 7, 'every blinking light has its clock');
  for (const key of ['write', 'proof']) {
    const n = cellNumbers(stageCell(bar, key));
    assert.equal(n.running, lightsIn(cards, key, 'run'), `${key}: running in the row = blinking on the cards`);
    assert.equal(n.done, lightsIn(cards, key, 'on'), `${key}: done in the row = lit on the cards`);
    assert.equal(n.total, 7);
    assert.equal(stageCell(bar, key).attrs['data-state'] ?? stageCell(bar, key).dataset.state, 'run', `${key} blinks in the row`);
  }
  // The track counts only lit lights: the cards' lit lights + the whole-book plan + the chief editor (book proofread not yet).
  const t = track(bar);
  const litOnCards = ['plan', 'write', 'proof'].reduce((sum, key) => sum + lightsIn(cards, key, 'on'), 0);
  assert.equal(t.attrs['aria-valuenow'], String(litOnCards + 2));
  assert.equal(t.attrs['aria-valuemax'], String(7 * 3 + 3));
  const width = key => parseFloat(dom.find(t, i => i.cls === `vam-book-seg is-${key}`)?.style.width ?? '0');
  assert.ok(Math.abs(width('write') - (lightsIn(cards, 'write', 'on') / 24) * 100) < 1e-9, 'the writing segment is the lit writing lights');
  assert.ok(Math.abs(width('plan') - ((lightsIn(cards, 'plan', 'on') + 2) / 24) * 100) < 1e-9);
  assert.equal(dom.find(t, i => i.cls === 'vam-book-seg is-proof'), undefined, 'nothing proofread is lit yet');
});

test('consistency: a whole-book job (the chief editor, the whole-book proofread) shows on the explanation line with a live clock, no card blinks', async () => {
  for (const [phase, nodeId, step, code] of [['planning', '#plan-edit', 'plan', 'chief'], ['gate2', '#book-proof', 'proof', 'book_proof']]) {
    const h = await harness({ book: true, keys: SEVEN, phase, stages: Object.fromEntries(SEVEN.map(k => [k, phase === 'planning' ? 'planned' : 'checked'])) });
    h.plugin.getBookPipelineProgress = () => progress({ phase, total: 7, current: [{ nodeId, step, startedAt: Date.now() - 70_000 }] });
    h.view.runAvailability.bookPipelineSeen = null;
    const cards = h.paint();
    const bar = barOf(h);
    const say = dom.find(bar, i => (i.cls ?? '').startsWith('vam-book-say') && i.dataset?.code);
    assert.equal(say.dataset.code, code, phase);
    const clock = dom.find(dom.find(bar, i => dom.hasCls(i, 'vam-run-row')), i => i.cls === 'vam-book-say-clock');
    assert.match(clock.text, /1:1\d/, `${code}: the clock runs from the job's start`);
    assert.ok(h.view.researchStageClock.researchElapsed.has(clock), 'the one-second tick owns it');
    assert.equal(dom.findAll(cards, i => /is-run$/.test(i.cls ?? '')).length, 0, `${code}: no card blinks for a whole-book job`);
  }
});

test('consistency: a reload at either gate (confirm the direction, review the trial) draws the same gate, never "stopped"', async () => {
  for (const planReview of [true, false]) {
    const h = await harness({ book: true, phase: 'gate1', stages: { root: planReview ? 'planned' : 'checked', a: planReview ? 'planned' : 'checked', b: 'planned' } });
    Object.assign(h.view.map.bookPipeline, { trial: [h.ids.root, h.ids.a] }, planReview ? { planReview: true } : {});
    h.plugin.getBookPipelineProgress = () => undefined; // a reload: the runner knows nothing
    h.view.runAvailability.bookPipelineSeen = null;
    h.paint();
    const bar = barOf(h);
    assert.equal(bar.dataset.mode, 'gate1', `planReview ${planReview}`);
    const labels = buttonsOf(bar).map(b => b.text);
    assert.ok(!labels.includes('從停處繼續'), labels.join('|'));
    if (planReview) {
      const cell = stageCell(bar, 'confirm');
      assert.equal(cell.dataset.state, 'wait');
      assert.equal(dom.find(bar, i => i.dataset?.code && (i.cls ?? '').startsWith('vam-book-say')).dataset.code, 'confirm');
      assert.deepEqual(labels.filter(x => !['書本設定', '停止', '放棄這本'].includes(x)), ['先試寫 2 張', '方向對，全部開始寫']);
    } else {
      // The trial's review is the one stop: its own panel says it all, with no stage row beside it.
      assert.ok(dom.find(bar, i => (i.cls ?? '') === 'vam-book-one'));
      assert.deepEqual(labels.filter(x => !['書本設定', '停止', '放棄這本'].includes(x)), ['讀第 1 章', '繼續寫', '我想改']);
    }
  }
});

test('counterexamples: an archived (removed) card has no lights and is not counted; a book without a trial shows "略過" for both trial cells', async () => {
  const h = await harness({ book: true, stages: { root: 'checked', a: 'written', b: 'checked' } });
  h.view.map.bookPipeline.removed = [h.ids.b];
  h.plugin.getBookPipelineProgress = () => progress({ total: 2, current: [{ nodeId: h.ids.b, step: 'write', startedAt: Date.now() }] });
  h.view.runAvailability.bookPipelineSeen = null;
  const cards = h.paint();
  assert.equal(cardLights(cards).length, 2, 'only the two cards still in the book have lights');
  assert.equal(dom.findAll(cards, i => /is-run$/.test(i.cls ?? '')).length, 0, 'a stale job on the archived card does not blink');
  const bar = barOf(h);
  assert.equal(track(bar).attrs['aria-valuemax'], String(2 * 3 + 3));
  for (const key of ['trial', 'review']) {
    const cell = stageCell(bar, key);
    assert.equal(cell.dataset.state, 'skip', key);
    assert.equal(dom.find(cell, i => i.cls === 'vam-book-stage-count').text, '略過', key);
  }
});

test('counterexamples: a finished book and a stopped book: nothing blinks, no time left, no explanation clock; a finished book with an orange card asks for a look', async () => {
  const done = await harness({ book: true, phase: 'done', stages: { root: 'checked', a: 'checked', b: 'needs-review' }, issue: 'proof unmet: C1' });
  done.plugin.getBookPipelineProgress = () => undefined;
  done.view.runAvailability.bookPipelineSeen = null;
  let cards = done.paint();
  let bar = barOf(done);
  assert.ok(texts(bar).includes('圖文書：還有 1 項要你看'), 'an orange card with a must-fix cause: not finished');
  assert.equal(stageCell(bar, 'proof'), undefined, 'no stage row once the run ended with something left');
  assert.equal(lightsIn(cards, 'proof', 'warn'), 1);
  assert.equal(dom.findAll(cards, i => /is-run$/.test(i.cls ?? '')).length + dom.findAll(bar, i => i.dataset?.state === 'run').length, 0);
  assert.equal(dom.find(bar, i => i.cls === 'vam-book-bar-eta'), undefined);
  const stopped = await harness({ book: true, stages: { root: 'checked', a: 'written', b: 'planned' } });
  // The runner's last record still lists a job, but nothing drives the run any more.
  stopped.plugin.getBookPipelineProgress = () => progress({ status: 'stopped', active: false, etaSeconds: 300, current: [{ nodeId: stopped.ids.b, step: 'write', startedAt: Date.now() }] });
  stopped.view.runAvailability.bookPipelineSeen = null;
  cards = stopped.paint();
  bar = barOf(stopped);
  assert.equal(bar.dataset.mode, 'stopped');
  assert.equal(dom.findAll(cards, i => /is-run$/.test(i.cls ?? '')).length, 0, 'no card blinks');
  assert.equal(dom.findAll(bar, i => i.dataset?.state === 'run').length, 0, 'no stage blinks');
  assert.equal(dom.find(bar, i => (i.cls ?? '').startsWith('vam-book-say')), undefined, 'the stopped sentence stands alone');
  assert.equal(dom.find(bar, i => i.cls === 'vam-book-bar-eta'), undefined, 'no time left without a drive');
  assert.ok(buttonsOf(bar).some(b => b.text === '從停處繼續'));
});

test('toolbar (live 12-04): the "researched x / y" meter stays hidden whenever the book bar is shown, a finished or stopped book included', async () => {
  lang('zh-TW');
  const look = async (opts, progress) => {
    const h = await harness(opts);
    if (progress) h.plugin.getBookPipelineProgress = () => progress;
    const toolbar = dom.element('div');
    h.view.bookBar.renderBookPipelineBar(toolbar);
    // The header draws the meter with nothing in it while the bar shows, also for a run that is on.
    const meter = dom.element('div');
    h.view.researchPaint.host.researchRun = () => ({ done: 1, total: 3 });
    h.view.researchPaint.renderResearchProgress(meter, null);
    return { hidesMeter: h.view.bookBar.showsBookBar() && !meter.children[0].children.length, bar: !!dom.find(toolbar, i => (i.cls ?? '').split(/\s+/).includes('vam-book-bar')) };
  };
  for (const phase of ['done', 'writing', 'gate1']) assert.deepEqual(await look({ book: true, phase }), { hidesMeter: true, bar: true }, phase);
  assert.deepEqual(await look({ book: true, phase: 'writing' }, { phase: 'done', status: 'done' }), { hidesMeter: true, bar: true }, 'the runner says done');
  assert.deepEqual(await look({ book: false }), { hidesMeter: false, bar: false }, 'a map without a book keeps the meter');
});

test('book flicker: a runner write that only changes the book bookkeeping (trace, attempts, revisions, budget while running) reads back without redrawing the map; a visible change still redraws', async () => {
  // No in-memory stage overrides: the read-back reads the notes as saved, so only the map write can make a difference.
  const h = await harness({ book: true });
  const { repo } = h.view.plugin;
  h.view.rendered = 0;
  await repo.updateMap(MAP, doc => {
    const d = doc.bookPipeline;
    d.gateTrace = [...(d.gateTrace ?? []), 'write a 1'];
    d.attempts = { ...d.attempts, [h.ids.a]: 1 };
    d.revisions = { ...d.revisions, [h.ids.a]: 2 };
    d.budget = { ...d.budget, used: d.budget.used + 3 };
  });
  await h.view.mapDiskSync.synchronize();
  assert.equal(h.view.rendered, 0, 'nothing on screen changed: no redraw');
  assert.equal(JSON.stringify(h.view.map.bookPipeline.gateTrace), '["write a 1"]', 'the view still holds the saved data');
  assert.equal(h.view.map.bookPipeline.budget.used, 15);
  await repo.updateMap(MAP, doc => { doc.bookPipeline.status = 'stopped'; doc.bookPipeline.pauseReason = 'budget'; });
  await h.view.mapDiskSync.synchronize();
  assert.equal(h.view.rendered, 1, 'a status change is drawn');
  h.view.rendered = 0;
  await repo.updateMap(MAP, doc => { doc.bookPipeline.budget = { used: 300, limit: 300 }; });
  await h.view.mapDiskSync.synchronize();
  assert.equal(h.view.rendered, 1, 'while stopped the budget is on screen ("used X of Y"): drawn');
});

test('T5 pages wiring: the menu item is on the root card only, at gate 2 or done, greyed with a reason while busy; the bar asks first and a changed page voids the question', () => {
  const rewrite_ts = flat(fs.readFileSync(path.join(root, 'experiences/visual-map/book-chapter-rewrite.ts'), 'utf8'));
  assert.match(rewrite_ts, /node\.id !== root\.id/);
  assert.match(rewrite_ts, /phase !== "gate2" && phase !== "done"/);
  assert.match(rewrite_ts, /\.setTitle\(t\("ui\.book_pages_menu"\)\)[^;]*\.setDisabled\(why !== ""\)/);
  assert.match(rewrite_ts, /ui\.book_pages_why_running/);
  assert.match(rewrite_ts, /this\.addPagesItem\(target, node, menu\)/);
  assert.match(rewrite_ts, /integrityFpRaw\(raw\) !== page\.fp\) \{\s*new Notice\(t\("ui.book_pages_changed"\)\);\s*return;/, "a changed page expires the question and says so");
  assert.match(rewrite_ts, /mayRewriteRaw\(raw, \{ rerun: true, holdNotes: true \}\)/);
  assert.match(rewrite_ts, /active: !!progress\?\.active \|\| !!this\.pagesRun/);
  assert.match(rewrite_ts, /rewriteBookChapterPages\(path, ids/);
});

test('T5 pages end: only written pages count as rewritten; a page that kept its text is named with what to press', () => {
  const { load } = require('./support.cjs');
  const { pagesEnded } = load('experiences/visual-map/book-chapter-rewrite.ts', { obsidian: require('./support.cjs').obsidian });
  const old = 'This can\'t be undone. The old pages are kept until you close Obsidian: right-click the card and choose More > "Open the earlier version".';
  assert.equal(pagesEnded(2, false, '', ''), `Chapter pages rewritten: 2. ${old}`);
  assert.equal(pagesEnded(0, false, 'chapter 1', ''), 'Not rewritten, page text unchanged: chapter 1. To try again, choose "Rewrite this part" on that card.');
  assert.match(pagesEnded(1, false, 'chapter 2', ''), /rewritten: 1\. This can't be undone.*Not rewritten, page text unchanged: chapter 2\./);
  assert.doesNotMatch(pagesEnded(0, true, '', ''), /undone/);
  assert.equal(pagesEnded(0, null, 'Chapter 1', ''), '');
});

test('T5 pages i18n: the keys exist in zh-TW, zh-CN and en with the same placeholders', () => {
  for (const lang of ['zh-TW', 'zh-CN', 'en']) {
    const src = fs.readFileSync(path.join(root, `i18n/${lang}.ts`), 'utf8');
    for (const key of ['menu', 'menu_sub', 'why_running', 'ask', 'ask_skip', 'go', 'none', 'none_ok', 'progress', 'done', 'done_skip', 'stopped', 'old', 'failed_0_1'])
      assert.match(src, new RegExp(`"ui\\.book_pages_${key}":`), `${lang} ${key}`);
  }
});

// T5 focus: the keyboard must land on the bar's button, so the menu is closed before the action runs (an open menu hands focus back to the card).
test('T5 pages and rerun menu rows: Enter closes the whole menu first, then the action runs (so the bar keeps the keyboard)', async () => {
  lang('zh-TW');
  const g = await gateRig({ phase: 'done' });
  g.view.bookBar.rereadBookCard = async () => {};
  const root = g.view.map.nodes.find(n => n.id === g.ids.root);
  const log = [];
  const fakeMenu = name => {
    const m = { name, rows: [], hide: () => { log.push(`hide:${name}`); return m; }, addSeparator: () => m };
    m.addItem = cb => {
      const row = { title: '', click: null, dom: { addClass() {}, setAttr() {} } };
      const item = { setTitle: x => { row.title = x; return item; }, setIcon: () => item, setDisabled: () => item, onClick: f => { row.click = f; return item; }, setSubmenu: () => (row.sub = fakeMenu('sub')), dom: row.dom };
      cb(item); m.rows.push(row); return m;
    };
    return m;
  };
  const menu = fakeMenu('root');
  g.view.chapterRewrite.pagesOf = () => [{ id: g.ids.a, number: 1, path: g.view.map.nodes.find(n => n.id === g.ids.a).path }];
  g.view.chapterRewrite.askPages = () => log.push('pages');
  g.view.chapterRewrite.rerun = () => log.push('rerun');
  g.view.chapterRewrite.addMenu(menu, root);
  const sub = menu.rows.find(r => r.sub).sub;
  for (const [title, action] of [['重寫各章導讀頁', 'pages'], ['重寫這一篇', 'rerun']]) {
    const row = sub.rows.find(r => r.title.includes(title));
    assert.ok(row?.click, title);
    log.length = 0;
    row.click();
    assert.deepEqual(log, ['hide:root'], `${title}: the root menu closes first, the action is not run inside the click`);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(log, ['hide:root', action], `${title}: then the action runs`);
  }
});

// T5 focus: paint hands focus back to the card that held it, after the bar took the keyboard; the bar must win.
test('T5 bar focus survives the repaint: paint drops the card focus target when a book bar just took the keyboard', async () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'experiences/visual-map/view.ts'), 'utf8');
  assert.match(src, /const bookBarHasFocus = this\.bookBar\.applyBookBarFocus\(\);/);
  assert.match(src, /if \(bookBarHasFocus\) this\.mapCanvas\.focusNodeId = null;\s*\n\s*focusAsked\(this\.mapCanvas, this\.canvasHold\);/, 'the card focus restore runs after, and skips when the bar has the keyboard');
  const h = await harness({ book: true, phase: 'done', stages: {} });
  const go = { focused: 0, focus() { this.focused++; } };
  h.view.contentEl.querySelector = () => go;
  h.view.bookBar.bookBarFocus = 'pages-go';
  assert.equal(h.view.bookBar.applyBookBarFocus(), true);
  assert.equal(go.focused, 1);
  h.view.contentEl.querySelector = () => null;
  h.view.bookBar.bookBarFocus = 'pages-go';
  assert.equal(h.view.bookBar.applyBookBarFocus(), false, 'no button, no claim on the keyboard');
});

// ---- plan gate length block: the owner's own chapter length is read once per run and round (book length first, packet 6b) ----
async function lengthRig() {
  const h = await harness({ book: true, phase: 'gate1' });
  const lengthPlan = round => ({ minutes: 60, unit: '字', total: 0, round, weights: {} });
  const setRound = round => { h.view.map.bookPipeline = bookData({ phase: 'gate1', planReview: true, order: [h.ids.root, h.ids.a, h.ids.b], leftOut: {}, lengthPlan: lengthPlan(round) }); };
  setRound(0);
  const reads = [];
  h.plugin.readBookCardForChat = path => new Promise((resolve, reject) => reads.push({ path, resolve, reject }));
  const data = () => h.view.map.bookPipeline;
  const summary = () => h.view.bookStructurePanel.bookLengthSummaryFor(data());
  const card = length => ({ settings: length ? { length } : {}, raw: '' });
  const settle = async () => { for (let i = 0; i < 10; i++) await dom.tick(); };
  return { ...h, reads, summary, card, settle, setRound };
}

test('length block owner length: not drawn until read; a render always follows the answer; one read per run and round', async () => {
  const g = await lengthRig();
  assert.equal(g.summary(), undefined, 'not read yet: no block');
  assert.equal(g.summary(), undefined);
  assert.equal(g.reads.length, 1, 'a second draw while reading does not read again');
  const before = g.view.rendered ?? 0;
  g.reads[0].resolve(g.card('100-200字'));
  await g.settle();
  assert.equal(g.view.rendered, before + 1, 'a render follows the arrival');
  assert.ok(g.summary(), 'the block is drawn now');
  assert.equal(g.summary().kept.every(k => k.minutes >= 0), true);
  assert.equal(g.reads.length, 1, 'once per run and round');
  g.setRound(1);
  assert.equal(g.summary(), undefined, 'a new round reads again');
  assert.equal(g.reads.length, 2);
});

test('length block owner length: a failed read, a read that gives nothing usable and a note without a limit still draw the block (without the limit); no read loop', async () => {
  for (const fail of [r => r.reject(new Error('gone')), r => r.resolve(null), r => r.resolve({ settings: {}, raw: '' })]) {
    const g = await lengthRig();
    assert.equal(g.summary(), undefined);
    const before = g.view.rendered ?? 0;
    fail(g.reads[0]);
    await g.settle();
    assert.equal(g.view.rendered, before + 1, 'one render, not a loop');
    assert.ok(g.summary(), 'the block is still drawn');
    assert.equal(g.view.bookStructurePanel.bookOwnerLength.value, undefined, 'without the owner limit');
    assert.equal(g.reads.length, 1);
  }
});

test('length block owner length: the owner limit caps the numbers; saving the root note reads again and keeps the old block until the new number arrives; another note changes nothing', async () => {
  const g = await lengthRig();
  g.summary();
  g.reads[0].resolve(g.card());
  await g.settle();
  const free = g.summary().kept[1].minutes;
  g.view.bookBar.onBookNoteModified(g.view.map.nodes.find(n => n.id === g.ids.a).path);
  assert.equal(g.reads.length, 1, 'a chapter note is not the root');
  g.view.bookBar.onBookNoteModified(g.view.map.nodes.find(n => !n.parentId).path);
  assert.equal(g.reads.length, 2, 'the root note was saved');
  assert.ok(g.summary(), 'the old block stays while it reads');
  assert.equal(g.reads.length, 2, 'drawing meanwhile does not read a third time');
  g.reads[1].resolve(g.card('10-20字'));
  await g.settle();
  assert.ok(g.summary().kept[1].minutes < free, 'the new limit shows');
});

test('length block owner length: a late answer of a replaced read or a dropped cache is ignored; the map being closed or changed drops the cache', async () => {
  const g = await lengthRig();
  g.summary();
  g.setRound(1);
  g.summary();
  assert.equal(g.reads.length, 2);
  g.reads[0].resolve(g.card('10-20字'));
  await g.settle();
  assert.equal(g.view.bookStructurePanel.bookOwnerLength, null, 'the older answer is not kept');
  g.reads[1].resolve(g.card());
  await g.settle();
  assert.equal(g.view.bookStructurePanel.bookOwnerLength.key.endsWith('|1'), true);
  g.view.bookStructurePanel.dropBookOwnerLength();
  assert.equal(g.view.bookStructurePanel.bookOwnerLength, null);
  g.summary();
  assert.equal(g.reads.length, 3, 'read again after the drop');
  g.view.mapSync.deleted({ path: g.view.path });
  g.reads[2].resolve(g.card());
  await g.settle();
  assert.equal(g.view.bookStructurePanel.bookOwnerLength, null, 'a map that was closed while reading keeps nothing');
  assert.match(view_ts, /if \(!movedPaths\.same\(this\.path, path\)\) \{[^}]*this\.bookStructurePanel\.dropBookOwnerLength\(\)/, 'opening another map drops it');
  assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences', 'visual-map', 'map-sync.ts'), 'utf8'), /this\.session\.close\(\);[^}]*this\.bookStructurePanel\.dropBookOwnerLength\(\)/, 'a deleted map drops it');
});


// ---- Book kinds, packet 5a: the kind on the start card, saved to the root before the run reads it ----
const kindRadios = modal => dom.findAll(modal.modalEl, i => i.tag === 'input' && i.attrs.type === 'radio' && i.attrs.name === 'vam-book-kind');
const pickKindAt = (modal, at) => { const r = kindRadios(modal); r.forEach((x, i) => { x.checked = i === at; }); r[at].fire('change'); };
const checkedKind = modal => kindRadios(modal).findIndex(r => r.checked);

test('book kinds: Start writes the chosen kind to the root BEFORE the run starts (the runner copies it from there); a saved kind is preselected next time; 插圖書 removes the key; nothing else changes', async () => {
  const h = await harness({ book: false });
  const seen = [];
  h.plugin.startBookPipeline = async () => { seen.push((await h.plugin.repo.readNote(rootPath(h))).bookKind); h.entries.push(['start', MAP]); };
  let modal = await openCard(h);
  assert.equal(checkedKind(modal), 0, '插圖書 by default');
  pickKindAt(modal, 2);
  cardButton(modal, '開始').click();
  await dom.tick(); await dom.tick();
  assert.deepEqual(seen, ['atlas'], 'the root already held the kind when the run started');
  assert.match(await h.view.app.vault.read(h.view.app.vault.getAbstractFileByPath(rootPath(h))), /^book-kind: "?atlas"?$/m);
  modal = await openCard(h);
  assert.equal(checkedKind(modal), 2, 'the saved kind is selected when the card opens again');
  pickKindAt(modal, 0);
  cardButton(modal, '開始').click();
  await dom.tick(); await dom.tick();
  assert.deepEqual(seen, ['atlas', undefined]);
  assert.doesNotMatch(await h.view.app.vault.read(h.view.app.vault.getAbstractFileByPath(rootPath(h))), /book-kind/, '插圖書 removes the key');
});

test('book kinds: Cancel writes nothing (not the kind, not the models); the same kind as saved is not rewritten; a root without the key (old books) opens on 插圖書', async () => {
  const h = await harness({ book: false });
  const before = await h.view.app.vault.read(h.view.app.vault.getAbstractFileByPath(rootPath(h)));
  const writes = [];
  const original = h.plugin.repo.writeBookKind.bind(h.plugin.repo);
  h.plugin.repo.writeBookKind = (path, kind) => { writes.push(kind); return original(path, kind); };
  let modal = await openCard(h);
  assert.equal(checkedKind(modal), 0);
  pickKindAt(modal, 1);
  cardButton(modal, '取消').click();
  await dom.tick();
  assert.equal(writes.length, 0);
  assert.equal(await h.view.app.vault.read(h.view.app.vault.getAbstractFileByPath(rootPath(h))), before, 'the note is byte-identical');
  assert.equal(h.entries.length, 0);
  modal = await openCard(h);
  cardButton(modal, '開始').click();
  await dom.tick(); await dom.tick();
  assert.equal(writes.length, 0, 'illustrated over no key: nothing to write');
  await h.plugin.repo.writeBookKind(rootPath(h), 'figures');
  writes.length = 0;
  modal = await openCard(h);
  assert.equal(checkedKind(modal), 1);
  cardButton(modal, '開始').click();
  await dom.tick(); await dom.tick();
  assert.equal(writes.length, 0, 'the same kind as saved is not rewritten');
});

test('book kinds: when saving the kind fails the run does not start (no other kind is used) and the owner gets a notice', async () => {
  const h = await harness({ book: false });
  h.plugin.repo.writeBookKind = async () => { throw new Error('disk full'); };
  const modal = await openCard(h);
  pickKindAt(modal, 1);
  cardButton(modal, '開始').click();
  await dom.tick(); await dom.tick();
  assert.equal(h.entries.length, 0, 'startBookPipeline was never called');
  assert.ok(h.notices.length >= 1);
});

test('book kinds: every entry that opens the card (toolbar, command, the map chat\'s start with its prefill, a restart) goes through startBookPipelineFromUi and so shows and saves the kind; the chat entry shows reader and time as one line', async () => {
  const view_ts = ['view.ts', 'book-start.ts'].map(name => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map', name), 'utf8')).join('\n');
  assert.equal((view_ts.match(/new BookStartModal\(/g) ?? []).length, 1, 'one place builds the card');
  assert.match(view_ts, /startBook: prefill => void this\.startBookPipelineFromUi\(prefill \? \{ prefill \} : \{\}\)/);
  const h = await harness({ book: false });
  await h.plugin.repo.writeBookKind(rootPath(h), 'figures');
  await h.view.startBookPipelineFromUi({ prefill: { reader: '大學生', minutes: 30 } });
  const modal = h.view.bookStart.bookStartModal;
  assert.equal(checkedKind(modal), 1, 'the chat entry with a prefill keeps the saved kind');
  assert.equal(dom.focusedNow().text, '開始');
  assert.equal(dom.findAll(modal.modalEl, i => i.attrs.id === 'vam-book-chat-input').length, 0, 'no "say it in a sentence" box');
  assert.equal(dom.find(modal.modalEl, i => (i.cls ?? '').includes('vam-book-start-asked-text')).text, '給：大學生');
});

/** The view's own BookStart over a plain fake view (the fake is its own session). */
const startOf = view => Reflect.get(bundle.VisualAgentMapView.prototype, 'bookStart', Object.assign(view, { session: view }));

test('book kinds: the book settings view shows the run\'s own kind (an older run reads as 插圖書); a map without a run shows no kind row', async () => {
  const proto = bundle.VisualAgentMapView.prototype;
  const opened = [];
  const view = bookPipeline => ({ map: { nodes: [{ id: 'r', path: 'r.md' }], ...(bookPipeline ? { bookPipeline } : {}) }, app: {}, plugin: { readBookCardForChat: async () => ({ settings: {}, raw: '' }) }, openMapModal: m => m });
  for (const [run, want] of [[bookData({ kind: 'atlas' }), 'atlas'], [bookData({ kind: 'figures' }), 'figures'], [bookData(), 'illustrated'], [bookData({ kind: 'bogus' }), 'illustrated'], [undefined, undefined]]) {
    const v = view(run);
    v.uiParts = { openMapModal: m => { opened.push(m); return m; } };
    await startOf(v).showBookSettings();
    assert.equal(opened.at(-1).kind, want, JSON.stringify(run?.kind));
  }
});

// ---- owner 2026-12-09: the bar names the chapter in work; the map marks the card in work and the cards out of the book ----
test('work line: while writing, the bar says which chapter of how many is in work (section and preface too) and how many chapters wait for the user; no other count', () => {
  lang('zh-TW');
  const st = structOf();
  const titles = { r: '前言卡', a: '第一章卡', a1: '小節一', a2: '小節二', b: '第二章卡' };
  const stages = { r: 'checked', a: 'checked', a1: 'checked', a2: 'written', b: 'planned' };
  const data = bookData({ phase: 'writing', order: ['r', 'a', 'a1', 'a2', 'b'], trial: ['a', 'a1', 'a2'] });
  const at = (nodeId, step) => ui.bookBarState(data, progress({ phase: 'writing', total: 5, current: [{ nodeId, step, startedAt: 1 }] }), id => stages[id], undefined, st, id => titles[id]);
  assert.deepEqual(JSON.parse(JSON.stringify(at('b', 'write').workLine)), { at: '正在寫第 2 章（共 2 章）：〈第二章卡〉', done: '' });
  assert.equal(at('a2', 'proof').workLine.at, '正在校對第 1 章（共 2 章）的小節〈小節二〉');
  stages.r = 'written';
  assert.equal(at('r', 'proof').workLine.at, '正在校對前言（全書共 2 章）');
  assert.equal(at('b', 'plan').workLine, undefined, 'planning keeps its own sentence');
  // A card in its automatic fix round is still named, as being revised (live check 2026-12-09: the line fell back to the old sentence).
  const fixing = ui.bookBarState({ ...data, autoFixes: { b: 1 } }, progress({ phase: 'writing', total: 5, current: [{ nodeId: 'b', step: 'write', startedAt: 1 }] }), id => stages[id], undefined, st, id => titles[id]);
  assert.equal(fixing.workLine.at, '正在修改第 2 章（共 2 章）：〈第二章卡〉');
  assert.equal(ui.bookBarState(data, progress({ phase: 'writing', total: 5, current: [{ nodeId: 'b', step: 'write', startedAt: 1 }] }), id => stages[id]).workLine, undefined, 'no structure: the old line');
  // A chapter with a section that still needs the owner is written, but not "proofread": it is named apart, never counted as passed.
  stages.a2 = 'needs-review';
  assert.equal(at('b', 'write').workLine.done, '1 章要你看');
  stages.a2 = 'checked';
  assert.equal(at('b', 'write').workLine.done, '');
  stages.a2 = 'written';
  const parent = dom.element('div');
  const bar = ui.renderBookBar(parent, at('b', 'write'), { stop() {} });
  const all = texts(bar);
  assert.ok(all.includes('正在寫第 2 章（共 2 章）：〈第二章卡〉') && !all.some(x => x.includes('寫完 1 章')), all.join('|'));
  assert.equal(dom.find(bar, i => i.cls.includes('vam-book-say-sub')), undefined, 'no empty line under it');
  assert.ok(!all.some(x => x.includes('盞燈')), 'the light count is gone');
});

test('gate 2 is never shown as waiting: a failure there reads as writing, never 完成待驗收', () => {
  lang('zh-TW');
  const state = ui.bookBarState(bookData({ phase: 'gate2', status: 'stopped', pauseReason: 'failed', failureCode: 'invalid_reply' }), undefined, noStage);
  const bar = ui.renderBookBar(dom.element('div'), state, { resume() {} });
  assert.ok(!texts(bar).some(x => x.includes('待驗收')), texts(bar).join('|'));
});

test('view: the card in work is marked on the map; a card no longer in the book is faded', async () => {
  const h = await harness({ book: true, phase: 'writing', keys: ['root', 'a', 'b', 'c'] });
  const marked = cls => dom.findAll(h.paint(), i => i.classes?.includes(cls));
  assert.equal(marked('vam-book-working').length, 0, 'nothing runs: nothing marked');
  h.plugin.getBookPipelineProgress = () => progress({ phase: 'writing', active: true, current: [{ nodeId: h.ids.a, step: 'write', startedAt: 5 }] });
  h.view.runAvailability.bookPipelineSeen = null;
  const working = marked('vam-book-working');
  assert.equal(working.length, 1);
  assert.ok(working[0].classes.includes('vam-node'), 'the card itself');
  h.view.map.bookPipeline = { ...h.view.map.bookPipeline, leftOut: { [h.ids.b]: {} } };
  assert.equal(marked('vam-book-out').length, 1);
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'styles.css'), 'utf8');
  assert.match(css, /\.vam-view \.vam-node\.vam-book-working \{/);
  assert.match(css, /\.vam-view \.vam-node\.vam-book-out \{/);
});

test('done bar: 存成 HTML calls its own action, apart from 分享', () => {
  lang('zh-TW');
  const calls = [];
  const state = ui.bookBarState(bookData({ phase: 'done', status: 'done' }), undefined, () => 'checked');
  const bar = ui.renderBookBar(dom.element('div'), state, { read() {}, share: () => calls.push('share'), saveHtml: () => calls.push('save') });
  const button = dom.find(bar, i => i.tag === 'button' && i.text === '存成 HTML');
  assert.ok(button, 'the button is there');
  button.listeners.click[0]({ stopPropagation() {} });
  assert.deepEqual(calls, ['save']);
});

// ---- completion status: a book with must-fix problems is never "finished" ----
test('completion status: 0 must-fix = finished; 1 or more = "not finished: N need your look" with a list, the fix-again button and no finished wording', () => {
  lang('zh-TW');
  const stage = id => (id === 'c' ? 'needs-review' : 'checked');
  const draw = (data, prog, stageFn = stage) => {
    const c = calls(); c.actions.fixAgain = againActions().fixAgain; c.actions.openIssues = () => {}; c.actions.openChapter = id => c.opened.push(id); c.opened = [];
    const state = doneState(data, prog, stageFn);
    return { state, bar: ui.renderBookBar(dom.element('div'), state, c.actions), c };
  };
  // 0 must-fix (only a notice): finished
  const hintsOnly = draw(againData({ a: slot({ open: [item('1', 'source_unreachable')] }) }), doneProg(), () => 'checked');
  assert.equal(hintsOnly.state.ai.open, 0);
  assert.equal(ui.bookTitleText(hintsOnly.state), '圖文書：已完成');
  assert.ok(!classOf(hintsOnly.bar, 'vam-book-unfinished'));
  assert.equal(hintsOnly.state.model.say.code, 'done');
  assert.ok(!classOf(hintsOnly.bar, 'vam-book-track'), 'the run ended: no percentage');
  assert.equal(ui.bookFootText({ ...hintsOnly.state.model, lit: 299, denominator: 300 }), '流程完成 99%', 'a running book is never rounded up to 100');
  // 1 and several must-fix
  for (const n of [1, 3]) {
    const items = Array.from({ length: n }, (_, i) => item(String(i)));
    const r = draw(againData({ a: slot({ open: items }) }), doneProg(), () => 'checked');
    assert.equal(r.state.ai.open, n);
    assert.equal(r.state.mustItems.length, n);
    assert.equal(ui.bookTitleText(r.state), `圖文書：還有 ${n} 項要你看`);
    assert.equal(r.state.model.say.code, 'unfinished');
    assert.equal(ui.bookSayText(r.state.model).main, `還有 ${n} 項要你看。`);
    const all = texts(r.bar).join('|');
    assert.ok(!/已完成|Finished/.test(all), 'no finished wording');
    assert.equal(all.split(`還有 ${n} 項要你看`).length, 2, 'said once');
    // Owner 2026-12-22: a full count or 100% means nothing is left, so a run that ended with something left shows neither.
    assert.ok(!/%|\d\/\d/.test(all), all);
    for (const cls of ['vam-book-track', 'vam-book-stages', 'vam-book-say']) assert.ok(!classOf(r.bar, cls), cls);
    assert.equal(ui.bookProgressAnswerText(r.state.model), [`還有 ${n} 項要你看。`, ui.bookSayText(r.state.model).sub].join('\n'), 'the chat gives no percentage either');
    assert.equal(dom.findAll(r.bar, i => i.cls.includes('vam-book-unfinished-item')).length, n);
    const fix = buttonsOf(r.bar).find(b => b.text === '再修一輪');
    assert.ok(fix && fix.cls.includes('mod-cta'), 'fix again is the main button');
  }
  // a needs-review chapter with a must cause is listed with its chapter and an open-chapter button; the count equals the page's
  const status = draw(againData({}), doneProgStatus());
  assert.ok(status.state.mustItems.length >= 0);
  assert.equal(status.state.mustItems.length, status.state.ai.open);
});

// Owner 2026-12-22: "done" must mean nothing is left, so a finished book at work again never says it.
test('a finished book at work again: a chapter written again (and its proofread) or a fix round never reads finished, on the bar or in the chat', () => {
  lang('zh-TW');
  const open = againData({ b: slot({ open: [item('1')] }) });
  for (const [data, prog] of [
    [againData({}), doneProg({ active: true, rerun: { nodeId: 'a', startedAt: 1 }, current: [{ nodeId: 'a', step: 'write', startedAt: 1 }] })],
    [againData({}), doneProg({ active: true, current: [{ nodeId: 'a', step: 'proof', startedAt: 1 }] })],
    [open, doneProg({ active: true, current: [{ nodeId: 'a', step: 'proof', startedAt: 1 }] })]
  ]) {
    const state = ui.bookBarState(data, prog, () => 'checked', undefined, undefined, id => 'T' + id);
    const c = calls(); c.actions.openIssues = () => {};
    const bar = ui.renderBookBar(dom.element('div'), state, c.actions), all = texts(bar).join('|');
    assert.equal(ui.bookTitleText(state), '圖文書：正在更新〈Ta〉');
    assert.ok(!/已完成|完成：|%/.test(all), all);
    assert.match(all, /1 張進行中/, 'what runs is still shown');
    assert.ok(buttonsOf(bar).some(b => b.text === '停止'));
    assert.equal(classOf(bar, 'vam-book-unfinished') !== undefined, data === open, 'an open problem elsewhere stays listed');
    assert.equal(ui.bookProgressAnswerText(state.model).split('\n')[0], '還沒完成，書正在更新。');
  }
  const round = ui.bookBarState(open, doneProg({ active: true, again: { done: 1, total: 2 } }), () => 'checked');
  assert.equal(ui.bookProgressAnswerText(round.model), 'AI 修正中 1 / 2・仍有問題 1\n做完會自動更新這裡，你不用做事。', 'never "press fix again" during the round');
});

test('the proofread cell says the whole-book check is left, never a full count, until that check is done; the last gate at work is not finished', () => {
  lang('zh-TW');
  const cards = Object.fromEntries(bookData({}).order.map(id => [id, slot()]));
  const at = (phase, bookProof, current = []) => {
    const data = bookData({ phase, aiProof: cards, ...(bookProof ? { bookProof } : {}) });
    const state = ui.bookBarState(data, doneProg({ phase, active: true, current }), () => 'checked');
    return { state, stages: texts(ui.renderBookBar(dom.element('div'), state, calls().actions)).join('|') };
  };
  const n = bookData({}).order.length, full = new RegExp(`校對\\|${n}/${n}`);
  for (const bar of [at('writing'), at('writing', undefined, [{ nodeId: '#book-proof', step: 'proof', startedAt: 1 }])]) {
    assert.match(bar.stages, /校對\|還有整本校對/);
    assert.ok(!full.test(bar.stages), bar.stages);
  }
  assert.match(at('writing', slot()).stages, full);
  // Stopped before the whole-book check: every card is done, the book is not.
  const stopped = bookData({ phase: 'writing', status: 'stopped', aiProof: cards });
  const said = texts(ui.renderBookBar(dom.element('div'), ui.bookBarState(stopped, undefined, () => 'checked'), calls().actions)).join('|');
  assert.ok(said.includes('還有整本校對') && !said.includes(`完成 ${n}/${n}`), said);
  // The same with chapters still to be proofread by the AI, or one that needs a look.
  const [first, ...rest] = bookData({}).order;
  for (const [aiProof, stage] of [
    [Object.fromEntries(rest.map(id => [id, slot()])), () => 'checked'],
    [{}, () => 'checked'],
    [cards, id => (id === first ? 'needs-review' : 'checked')]
  ]) {
    const bar = texts(ui.renderBookBar(dom.element('div'), ui.bookBarState({ ...stopped, aiProof }, undefined, stage), calls().actions)).join('|');
    assert.ok(bar.includes('已停止|還有校對沒做完') && !bar.includes(`完成 ${n}/${n}`), bar);
  }
  // The chief editor reads every plan once the cards are planned: the same rule.
  const plan = current => texts(ui.renderBookBar(dom.element('div'), ui.bookBarState(bookData({ phase: 'planning', globalPlanned: true }), doneProg({ phase: 'planning', active: true, current }), () => 'planned'), calls().actions)).join('|');
  for (const current of [[], [{ nodeId: '#plan-edit', step: 'plan', startedAt: 1 }]]) assert.match(plan(current), /企劃\|還有總編輯通讀/);
  assert.equal(ui.bookProgressAnswerText(at('gate2', slot()).state.model).split('\n')[0], '還沒完成，書正在更新。');
});

test('the line under the left-over list: only what no button settles, one line at most; none, and no fix button or skip, while the book is at work', () => {
  lang('zh-TW');
  const hint = (data, prog = {}, cards = {}) => {
    const state = doneState(data, doneProg(prog), () => 'checked', undefined, cards);
    const c = calls(); c.actions.openIssues = () => {}; c.actions.skipItem = { set() {}, recent: () => false };
    const bar = ui.renderBookBar(dom.element('div'), state, c.actions);
    const drawn = dom.findAll(bar, i => i.cls?.includes('vam-book-left-hint')).map(i => i.text);
    assert.deepEqual(drawn, state.mustHint ? [state.mustHint] : []);
    return { state, text: state.mustHint ?? '', skips: buttonsOf(bar).filter(b => b.text === '略過').length };
  };
  const chapter = { b: slot({ open: [item('1')] }) }, fixable = slot({ open: [item('1')] });
  assert.equal(hint(againData(chapter, fixable)).text, '', 'the button and the skip say it all');
  assert.equal(hint(againData(chapter, fixable)).skips, 2);
  const self = '自己改完後，「再修一輪」會讓 AI 重查。', locked = '鎖定的章節解鎖後，「再修一輪」才會處理。';
  const stuck = hint(againData({}, slot({ open: [item('1', 'unfixable')] })));
  assert.equal(stuck.text, self);
  assert.equal(stuck.state.fixAgain, undefined, 'the same text would read the same');
  const edited = hint(againData({ b: slot({ open: [item('1', 'unfixable')] }) }), {}, { b: { body: 'edited', own: true } });
  assert.equal(edited.text, ''); assert.ok(edited.state.fixAgain, 'the text changed: the button is there');
  assert.equal(hint(againData({}, slot({ incomplete: true }))).text, '');
  assert.equal(hint(againData(chapter, slot({ open: [item('1', 'unfixable')] })), {}, { b: { locked: true } }).text, '鎖定的章節解鎖，或自己改完後，「再修一輪」才會處理。', 'both kinds in one line');
  assert.equal(hint(againData(chapter, slot({ open: [] })), {}, { b: { locked: true } }).text, locked);
  const busy = hint(againData(chapter, fixable), { active: true, current: [{ nodeId: 'a', step: 'proof', startedAt: 1 }] });
  assert.deepEqual([busy.text, busy.state.fixAgain, busy.skips], ['', undefined, 0]);
  // The closing moments of an update: no card is in work, so no row of full cells.
  const closing = ui.bookBarState(againData({}), doneProg({ active: true }), () => 'checked');
  assert.equal(classOf(ui.renderBookBar(dom.element('div'), closing, calls().actions), 'vam-book-stages'), undefined);
});

test('a long list shows three of what is left and unfolds the rest; a skipped row makes room for the next, and the choice stays while the map is open', async () => {
  const h = await harness({ book: true, phase: 'done', stages: { root: 'checked', a: 'checked' } }), view = h.view;
  const bar = () => { const tb = dom.element('div'); view.bookBar.renderBookPipelineBar(tb); return tb.children[0]; };
  const fill = n => { view.map.bookPipeline = { ...againData({ [h.ids.a]: slot({ open: Array.from({ length: n }, (_, i) => item(String(i))) }) }), order: [h.ids.root, h.ids.a] }; };
  h.plugin.getBookPipelineProgress = () => doneProg();
  h.plugin.bookPipelineRuns = { skipBookItem: async (_p, ref, on) => { const at = view.map.bookPipeline.aiProof[h.ids.a].open.find(one => one.id === ref.id); if (on) at.skipped = true; else delete at.skipped; } };
  view.bookBar.rereadBookRun = async () => {};
  const rows = el => dom.findAll(el, i => i.cls?.includes('vam-book-unfinished-item')).filter(row => !row.hidden).length;
  const more = el => classOf(el, 'vam-book-unfinished-more');
  for (const [n, seen] of [[1, 1], [3, 3], [4, 4], [5, 3], [100, 3]]) { fill(n); const el = bar(); assert.equal(rows(el), seen, `${n} left`); assert.equal(more(el)?.text, n > 4 ? `展開其餘 ${n - 3} 項` : undefined); }
  fill(17);
  buttonsOf(bar()).find(b => b.text === '略過').click(); await dom.tick(); await dom.tick();
  let el = bar();
  assert.equal(rows(el), 4, 'the skipped one with its way back, and three left');
  assert.equal(more(el).text, '展開其餘 13 項');
  assert.equal(more(el).attrs['aria-expanded'], 'false');
  more(el).click();
  assert.equal(rows(el), 17); assert.equal(more(el).text, '收合'); assert.equal(more(el).attrs['aria-expanded'], 'true');
  el = bar();
  assert.equal(rows(el), 17, 'still unfolded when the bar is drawn again');
  more(el).click();
  assert.equal(rows(el), 4); assert.equal(rows(bar()), 4);
  // One was skipped by itself before: "skip all" still leaves no count of hints to close.
  buttonsOf(bar()).find(b => b.text === '略過全部 16 項').click(); await dom.tick(); await dom.tick();
  for (const one of view.map.bookPipeline.aiProof[h.ids.a].open) one.skipped = true;
  assert.ok(!texts(bar()).some(text => /項提示/.test(text)), texts(bar()).join('|'));
});

test('skip: the row says 已略過 with 還原 while it is recent, the count drops at once; with only an unfinished check skipped the book is never called finished and the button reads 繼續校對', async () => {
  const h = await harness({ book: true, phase: 'done', stages: { root: 'checked', a: 'checked', b: 'checked' } });
  const view = h.view, bar = () => { const tb = dom.element('div'); view.bookBar.renderBookPipelineBar(tb); return tb.children[0]; };
  view.map.bookPipeline = { ...againData({ [h.ids.a]: slot({ open: [item('1', 'unfixable')] }) }, slot({ incomplete: true })), order: [h.ids.root, h.ids.a, h.ids.b] };
  h.plugin.getBookPipelineProgress = () => doneProg();
  const saved = () => view.map.bookPipeline;
  for (const id of [h.ids.root, h.ids.a, h.ids.b]) view.notes.get(id).detail = `Chapter text ${id}`;
  h.plugin.bookPipelineRuns = { skipBookItem: async (p, ref, on) => { h.entries.push([p, ref.kind, on]); const at = ref.kind === 'check' ? saved().bookProof : saved().aiProof[h.ids.a].open[0]; if (on) at.skipped = true; else delete at.skipped; } };
  view.bookBar.rereadBookRun = async () => {};
  const press = async (text, n = 0) => { buttonsOf(bar()).filter(b => b.text === text)[n].click(); await dom.tick(); await dom.tick(); };
  assert.ok(texts(bar()).includes('圖文書：還有 2 項要你看'));
  await press('略過');
  assert.ok(texts(bar()).includes('圖文書：還有 1 項要你看'));
  assert.ok(texts(bar()).includes('已略過'));
  await press('還原');
  assert.ok(texts(bar()).includes('圖文書：還有 2 項要你看') && !texts(bar()).includes('已略過'));
  await press('略過', 1); await press('略過');
  const all = texts(bar());
  assert.ok(all.includes('圖文書：已寫完・有內容沒查完') && !all.some(text => /完成/.test(text)), all.join('|'));
  assert.equal(all.filter(text => text === '還原').length, 2);
  assert.equal(classOf(bar(), 'vam-book-stages'), undefined, 'no row of full cells');
  const go = buttonsOf(bar()).find(b => b.text === '繼續校對'); assert.ok(go.cls.includes('mod-cta'));
  assert.ok(buttonsOf(bar()).some(b => b.text === '看提示'));
  assert.equal(ui.bookProgressAnswerText(ui.bookBarState(saved(), undefined, () => 'checked').model), '書寫完了，但有內容沒查完。\n想補查，就按進度列的「繼續校對」。');
  // A round begins: the rows go; the skips stay in the book.
  go.click(); assert.ok(texts(bar()).includes('繼續校對？'));
  classOf(bar(), 'vam-book-fix-again-go').click(); await dom.tick();
  assert.ok(!texts(bar()).includes('已略過') && saved().bookProof.skipped);
  // Everything else skipped and the check done: finished, the skipped one is among the notices.
  delete saved().bookProof.skipped; delete saved().bookProof.incomplete;
  assert.ok(texts(bar()).includes('圖文書：已完成') && texts(bar()).some(text => /分享前可看 1 項提示/.test(text)), texts(bar()).join('|'));
  assert.ok(!texts(bar()).some(text => /校對完了/.test(text)) && classOf(bar(), 'vam-book-stages') === undefined, 'nothing says every card passed');
  // A chapter that failed its check and is skipped: its own light does not turn into a pass.
  const left = { ...againData({}), order: ['x', 'y'], skippedStatus: { x: 'proof unmet: C1' } };
  const model = ui.bookProgressOf(left, doneProg(), id => (id === 'x' ? 'needs-review' : 'checked'), id => (id === 'x' ? 'proof unmet: C1' : undefined));
  assert.deepEqual([model.say.code, model.cards.find(card => card.nodeId === 'x').proof.state], ['done', 'warn']);
  for (const language of ['en', 'zh-CN']) { lang(language); saved().bookProof.stale = true; const words = texts(bar()).join('|'); assert.ok(!/ui\.book/.test(words), words); }
  lang('zh-TW');
});

test('completion status: the baseline book (3 cards not passed) reads "not finished: 3 need your look"', () => {
  lang('zh-TW');
  const data = againData({});
  const issue = id => 'proof unmet: x';
  const stage = id => (['x', 'y', 'z'].includes(id) ? 'needs-review' : 'checked');
  const three = { ...data, order: ['x', 'y', 'z'], accepted: [] };
  const state = ui.bookBarState(three, doneProg({ counts: { pending: 0, planned: 0, written: 0, checked: 0, 'needs-review': 3 } }), stage, undefined, undefined, id => 'T' + id, issue);
  assert.equal(state.ai.open, 3);
  assert.equal(state.mustItems.length, 3);
  assert.equal(state.mustItems.map(i => i.chapter).join(','), 'Tx,Ty,Tz');
  // The bar speaks the interface language, whatever language the book is written in.
  const said = ui.bookBarState({ ...three, language: 'en' }, doneProg({ counts: { pending: 0, planned: 0, written: 0, checked: 0, 'needs-review': 3 } }), stage, undefined, undefined, id => 'T' + id, () => 'write failed: hand_edited').mustItems.map(i => i.text);
  assert.ok(said.length === 3 && said.every(text => /手改/.test(text)), said.join('|'));
  assert.equal(ui.bookSayText(state.model).main, '還有 3 項要你看。');
});

test('estimate accuracy: the coffee benchmark book (30 min, illustrated, 14 cards, all Sonnet) is estimated within 30% of what it used; the reading time recalculates it', () => {
  // Measured run: 116 calls, 3,059,232 input + 169,387 output tokens of the main model; the searches were not counted then.
  const { ALL_MODELS_FACTOR } = support.load('core/ai-usage-measurement.ts');
  const actual = { calls: 116, input: 3_059_232 * ALL_MODELS_FACTOR, output: 169_387 * ALL_MODELS_FACTOR };
  const sonnet = { plan: 'claude:sonnet', write: 'claude:sonnet', images: 'claude:sonnet', proof: 'claude:sonnet' };
  const at = (minutes, cards = 14, models = sonnet) => bundleStart.bookStartEstimate(cards, 3, models, undefined, { minutes, unit: '字' }, 'illustrated');
  const base = at(30);
  const within = (estimate, real) => assert.ok(estimate / real >= 0.7 && estimate / real <= 1.3, `${estimate} vs ${real}: ratio ${(estimate / real).toFixed(2)}`);
  within(base.tokens, actual.input + actual.output);
  within(base.tokens, actual.input);
  // The old estimate (the upper bound, about 3.5 times what was used) is no longer the shown number.
  assert.ok(base.tokens < base.calls * 65_000 / 2, 'the shown tokens are the expected run, not the bound');
  // A longer reading time makes every card longer: the estimate changes and stays in line with the cards (calls do not change).
  const hour = at(60);
  assert.ok(hour.tokens > base.tokens && hour.seconds > base.seconds, 'one hour costs more than half an hour');
  assert.equal(hour.calls, base.calls, 'every card stays: the reading time does not change the card count');
  assert.ok(hour.tokens < base.tokens * 2, 'half of a call is not the chapter text: twice the time is less than twice the tokens');
  // The bound stays the token limit: the 20 million floor is not the estimate.
  assert.equal(base.limit, Math.max(20_000_000, base.calls * 65_000));
});

test('estimate accuracy, time: the two measured runs of 2026-12-20 (Sophia trials) are estimated within 0.7x to 2x of what they took (the old worst case showed 4.4x and 7.4x)', () => {
  const runs = bundleStart.BOOK_TIME_RUNS;
  assert.equal(runs.length, 2);
  for (const run of runs) {
    const estimate = bundleStart.bookStartEstimate(run.cards, 2, run.models, undefined, { minutes: run.readingMinutes, unit: '字' }, run.kind);
    const ratio = estimate.seconds / run.seconds;
    assert.ok(ratio >= 0.7 && ratio <= 2, `${run.kind} ${run.cards} cards: ${(estimate.seconds / 60).toFixed(1)} min vs ${(run.seconds / 60).toFixed(1)} measured (${ratio.toFixed(2)}x)`);
    assert.ok(estimate.seconds / 60 < run.shownMinutes / 2, 'well under what the old worst case showed');
    assert.ok(run.date && run.models.write && run.seconds > 0, 'each point keeps its date, models and time');
  }
  // The calls the second run recorded (59) match the expected calls the cost rests on: time and cost share one base.
  const second = runs[1];
  const expectedCalls = Math.round(bundleStart.bookStartEstimate(second.cards, 2, second.models, undefined, undefined, second.kind).calls * 0.41);
  assert.ok(Math.abs(expectedCalls - second.calls) / second.calls < 0.2, `${expectedCalls} expected calls vs ${second.calls} recorded`);
  // Still an estimate that grows with the work: more cards, a longer reading time, a slower model take longer.
  const base = bundleStart.bookStartEstimate(14, 3, runs[0].models, undefined, { minutes: 30, unit: '字' });
  assert.ok(bundleStart.bookStartEstimate(33, 3, runs[0].models, undefined, { minutes: 30, unit: '字' }).seconds > base.seconds);
  assert.ok(bundleStart.bookStartEstimate(14, 3, runs[0].models, undefined, { minutes: 180, unit: '字' }).seconds > base.seconds);
  assert.ok(bundleStart.bookStartEstimate(14, 3, { ...runs[0].models, write: 'claude:opus' }, undefined, { minutes: 30, unit: '字' }).seconds > base.seconds);
  assert.equal(bundleStart.BOOK_TIME_CALIBRATION, 0.5);
});

test('fix again (failed chapters): 3 chapters failed their check and the AI proofread has 0 open items -> not Finished, the button shows, the card asks first with the calls, cancel runs nothing, confirm runs the round', () => {
  lang('zh-TW');
  const three = { ...againData({}), order: ['x', 'y', 'z'], accepted: [] };
  const stage = () => 'needs-review';
  const prog = doneProg({ counts: { pending: 0, planned: 0, written: 0, checked: 0, 'needs-review': 3 } });
  const stateOf = () => doneState(three, prog, stage, () => 'proof unmet: x');
  const state = stateOf();
  assert.equal(state.ai.open, 3);
  assert.notEqual(state.model.say.code, 'done');
  const draw1 = asking => { const a = againActions(asking); const c = calls(); c.actions.fixAgain = a.fixAgain; c.actions.openIssues = () => {}; return { a, bar: ui.renderBookBar(dom.element('div'), stateOf(), c.actions) }; };
  const closed = draw1(false);
  assert.ok(buttonsOf(closed.bar).some(b => b.text === '再修一輪'), 'the button is there');
  assert.ok(!buttonsOf(closed.bar).some(b => b.text === '完成'));
  buttonsOf(closed.bar).find(b => b.text === '再修一輪').click();
  assert.deepEqual(closed.a.log, ['ask'], 'pressing only asks, nothing runs');
  const open = draw1(true);
  const card = classOf(open.bar, 'vam-book-fix-again-card');
  assert.deepEqual(texts(card).slice(1, 3), ['重寫〈Tx〉、〈Ty〉和〈Tz〉的正文。', '最多約 153 萬 token（估計）。']);
  // A chapter whose planning failed is planned first: the card counts it apart.
  const replanState = doneState(three, prog, stage, id => (id === 'y' ? 'plan failed: invalid_reply' : 'proof unmet: x'));
  const ra = againActions(true); const rc = calls(); rc.actions.fixAgain = ra.fixAgain; rc.actions.openIssues = () => {};
  const replanCard = classOf(ui.renderBookBar(dom.element('div'), replanState, rc.actions), 'vam-book-fix-again-card');
  assert.ok(texts(replanCard).includes('其中 1 章還沒有可用的企劃，會先重做企劃再寫。'), texts(replanCard).join('|'));
  for (const language of ['en', 'zh-CN']) {
    lang(language);
    const text = texts(classOf(ui.renderBookBar(dom.element('div'), replanState, rc.actions), 'vam-book-fix-again-card')).join('|');
    assert.ok(!/ui\.book/.test(text) && /1/.test(text), language);
  }
  lang('zh-TW');
  dom.find(card, i => i.cls.includes('vam-book-fix-again-cancel')).click();
  assert.deepEqual(open.a.log, ['cancel'], 'cancel runs nothing');
  dom.find(card, i => i.cls.includes('vam-book-fix-again-go')).click();
  assert.deepEqual(open.a.log, ['cancel', 'confirm']);
  // a needs-review chapter with only picture hints is not must-fix: no button
  const hints = doneState(three, prog, stage, () => 'images unmet: cover:off');
  assert.equal(hints.fixAgain, undefined);
  for (const language of ['en', 'zh-CN']) { lang(language); const l = classOf(draw1(true).bar, 'vam-book-fix-again-card'); assert.ok(!/ui\.book/.test(texts(l).join('|')), language); }
  lang('zh-TW');
});

test('start without a book tree: opening and cancelling the card writes nothing; Start makes the book tree first and the research cards are not written', async () => {
  const h = await harness({ book: false, realTree: true });
  const snap = async () => Promise.all([h.ids.root, h.ids.a, h.ids.b].map(async id => JSON.stringify(await h.plugin.repo.readNote(h.view.map.nodes.find(n => n.id === id).path))));
  const before = await snap();
  const mapBefore = JSON.stringify(h.view.map.nodes);
  await h.view.startBookPipelineFromUi();
  const modal = h.view.bookStart.bookStartModal;
  assert.ok(modal?.isOpen, 'the start card opens');
  assert.equal(JSON.stringify(h.view.map.nodes), mapBefore, 'no book tree on the map while the card is open');
  dom.findAll(modal.modalEl, i => i.tag === 'button').find(b => b.text === '取消').click();
  await dom.tick();
  assert.equal(JSON.stringify(h.view.map.nodes), mapBefore, 'Cancel leaves the map as it was');
  await h.view.startBookPipelineFromUi();
  const card = h.view.bookStart.bookStartModal;
  dom.findAll(card.modalEl, i => i.tag === 'button').find(b => b.text === '開始').click();
  await dom.tick(); await dom.tick();
  const roots = h.view.map.nodes.filter(n => !n.parentId);
  assert.equal(roots.length, 2, 'the book is a second tree beside the research');
  const book = roots.find(n => n.treeKind === 'book');
  assert.ok(book, 'the new root is marked as a book tree');
  assert.equal(h.view.map.nodes.filter(n => n.parentId === book.id).length, 2, 'one chapter for each branch of the research');
  assert.equal(h.entries.filter(e => e[0] === 'start').length, 1, 'the run starts once');
  assert.deepEqual(await snap(), before, 'research notes unchanged');
  assert.equal(JSON.stringify(h.view.map.nodes.filter(n => !(n.id === book.id || n.parentId === book.id))), mapBefore, 'research cards stay where they were');
});

/** Two trees: root > c and a > b. */
async function twoTrees() {
  const h = await harness({ book: false, realTree: true, keys: ['root', 'a', 'b', 'c'] });
  const at = key => h.view.map.nodes.find(n => n.id === h.ids[key]);
  at('a').parentId = null;
  at('b').parentId = h.ids.a;
  await h.repo.updateMap(MAP, map => { map.nodes = structuredClone(h.view.map.nodes); });
  h.view.selection.selected = null;
  h.opened = [];
  const open = h.view.bookStart.host.openMapModal;
  h.view.bookStart.host.openMapModal = modal => { h.opened.push(modal); return open(modal); };
  h.bookFrom = () => {
    const book = h.view.map.nodes.find(n => n.treeKind === 'book');
    return h.view.map.nodes.filter(n => n.parentId === book?.id).map(n => h.view.notes.get(n.id)?.title);
  };
  return h;
}
const pressStart = async h => {
  cardButton(h.view.bookStart.bookStartModal, '開始').click();
  for (let i = 0; i < 6; i++) await dom.tick();
};

test('two trees on the map: the book is made from the tree of the selected card, without a question', async () => {
  const h = await twoTrees();
  h.view.selection.selected = h.ids.b;
  await h.view.startBookPipelineFromUi();
  assert.equal(h.opened.length, 1, 'only the start card opens');
  assert.equal(h.opened[0].titleEl.text ?? h.opened[0].titleEl.textContent, '把〈a〉變成一本有圖的書', 'the title names the tree');
  await pressStart(h);
  assert.equal(h.bookFrom().join(), 'b');
  assert.equal(h.entries.length, 1, 'the run starts once');
});

test('two trees and nothing selected: asks once which one, then opens the start card for it; Cancel leaves everything as it was', async () => {
  const h = await twoTrees();
  const before = JSON.stringify(h.view.map.nodes);
  await h.view.startBookPipelineFromUi();
  assert.equal(h.view.bookStart.bookStartModal, null, 'no start card before the answer');
  const rows = modal => dom.findAll(modal.contentEl, i => i.classes?.includes('vam-share-tree-option'));
  assert.equal(rows(h.opened[0]).length, 2, 'one row for each tree');
  assert.match(rows(h.opened[0])[1].text, /a/);
  h.opened[0].close();
  await dom.tick();
  assert.equal(h.view.bookStart.bookStartModal, null);
  assert.equal(JSON.stringify(h.view.map.nodes), before);
  await h.view.startBookPipelineFromUi();
  rows(h.opened[1])[1].click();
  await dom.tick(); await dom.tick();
  assert.equal(h.opened.length, 3, 'asked once, then the start card');
  await pressStart(h);
  assert.equal(h.bookFrom().join(), 'b');
});

/** Two book trees: root > c and a > b. `open`: the record the map holds; the harness plugin opens a book as the runner does. */
async function twoBookTrees(bookPipeline) {
  const h = await twoTrees();
  const { openBook } = support.load('core/book-pipeline/books.ts');
  for (const key of ['root', 'a']) h.view.map.nodes.find(n => n.id === h.ids[key]).treeKind = 'book';
  if (bookPipeline) h.view.map.bookPipeline = bookPipeline(h.ids);
  await h.repo.updateMap(MAP, map => { Object.assign(map, structuredClone(h.view.map)); });
  h.plugin.bookPipelineRuns = { openBook: async (path, tree) => { h.entries.push(['open', tree]); await h.repo.updateMap(path, map => openBook(map, tree)); } };
  h.rows = modal => dom.findAll(modal.contentEl, i => i.classes?.includes('vam-share-tree-option'));
  return h;
}

test('two book trees: a start asks which one, the start card is about that tree only, Cancel writes nothing, Start names the tree', async () => {
  const h = await twoBookTrees();
  const before = JSON.stringify(await h.repo.readMap(MAP));
  await h.view.startBookPipelineFromUi();
  assert.equal(h.opened.length, 1);
  assert.equal(h.rows(h.opened[0]).length, 2);
  h.rows(h.opened[0])[1].click();
  await dom.tick(); await dom.tick();
  assert.equal(h.opened.length, 2, 'asked once, then the start card');
  assert.equal(h.view.bookStart.bookStartModal.input.cards, 2, 'the two cards of the picked tree, not the four of the map');
  assert.equal(h.view.bookStart.bookStartModal.input.treeTitle, 'a', 'the card names the tree');
  cardButton(h.view.bookStart.bookStartModal, '取消').click();
  await dom.tick();
  assert.equal(JSON.stringify(await h.repo.readMap(MAP)), before);
  assert.equal(h.view.map.activeBookId, undefined);
  h.view.selection.selected = h.ids.b;
  await h.view.startBookPipelineFromUi();
  assert.equal(h.opened.length, 3, 'a selected card says which one');
  await pressStart(h);
  assert.deepEqual(support.plain(h.entries), [['start', MAP, { tree: h.ids.a }]]);
  assert.equal(h.view.map.nodes.length, 4, 'no tree was made or merged');
});

test('two book trees, one with a finished book: the other can start; a book put aside is opened again as it was left', async () => {
  const h = await twoBookTrees(ids => bookData({ phase: 'done', order: [ids.root, ids.c] }));
  h.view.selection.selected = h.ids.b;
  await h.view.startBookPipelineFromUi();
  await pressStart(h);
  assert.deepEqual(support.plain(h.entries), [['start', MAP, { tree: h.ids.a }]]);
  const { openBook } = support.load('core/book-pipeline/books.ts');
  openBook(h.view.map, h.ids.a);
  h.view.map.bookPipeline = bookData({ status: 'stopped', runId: 'second', order: [h.ids.a, h.ids.b] });
  await h.repo.updateMap(MAP, map => { Object.assign(map, structuredClone(h.view.map)); });
  h.view.selection.selected = h.ids.c;
  h.entries.length = 0; h.opened.length = 0;
  await h.view.startBookPipelineFromUi();
  assert.deepEqual(support.plain(h.entries), [['open', h.ids.root]], 'its own book, no new start');
  for (let i = 0; i < 6; i++) await dom.tick();
  assert.equal(h.opened.length, 0);
  const saved = await h.repo.readMap(MAP);
  assert.equal(saved.bookPipeline.phase, 'done');
  assert.equal(Object.values(saved.bookPipelines)[0].runId, 'second', 'the other keeps its record');
});

test('two book trees: the bar and the question to give up name the book; the open question does not move to the other book', async () => {
  const h = await twoBookTrees(ids => bookData({ status: 'stopped', runId: 'one', order: [ids.root, ids.c] }));
  const drawn = () => { const bar = dom.element('div'); h.view.bookBar.renderBookPipelineBar(bar); return bar; };
  const title = h.view.notes.get(h.ids.root).title;
  assert.match(texts(dom.find(drawn(), i => dom.hasCls(i, 'vam-book-bar-title'))).join(''), new RegExp(`^圖文書〈${title}〉：`));
  dom.findAll(drawn(), i => i.tag === 'button' && i.text === '放棄這本')[0].click();
  assert.ok(texts(drawn()).includes(`放棄圖文書〈${title}〉？`), texts(drawn()).join('|'));
  h.view.map.activeBookId = h.ids.a;
  h.view.map.bookPipeline = bookData({ status: 'stopped', runId: 'two', order: [h.ids.a, h.ids.b] });
  assert.equal(dom.findAll(drawn(), i => (i.cls ?? '').includes('vam-book-abandon-card')).length, 0);
  h.view.map.activeBookId = h.ids.root;
  h.view.map.bookPipeline = bookData({ status: 'stopped', runId: 'one', order: [h.ids.root, h.ids.c] });
  assert.equal(dom.findAll(drawn(), i => (i.cls ?? '').includes('vam-book-abandon-card')).length, 0, 'nor is it waiting there on the way back');
});

test('two book trees while a book is at work: nothing is asked and nothing is switched', async () => {
  const h = await twoBookTrees(ids => bookData({ phase: 'writing', order: [ids.root, ids.c] }));
  h.view.selection.selected = h.ids.b;
  await h.view.startBookPipelineFromUi();
  assert.equal(h.opened.length, 0);
  assert.equal(h.view.map.activeBookId, undefined);
});

test('two cards selected, even in two trees, are the book: no question, one chapter for each; "use the whole tree" asks which tree', async () => {
  const h = await twoTrees();
  h.view.selection.multi = new Set([h.ids.b, h.ids.c]);
  await h.view.startBookPipelineFromUi();
  assert.equal(h.opened.length, 1);
  const line = dom.findAll(h.opened[0].contentEl, i => (i.cls ?? '').includes('vam-book-start-from'))[0];
  assert.ok(texts(line).includes('用你選的 2 張，AI 會補成完整一本'), texts(line).join('|'));
  await pressStart(h);
  assert.equal(h.bookFrom().sort().join(), 'b,c');
  const again = await twoTrees();
  again.view.selection.multi = new Set([again.ids.b, again.ids.c]);
  await again.view.startBookPipelineFromUi();
  dom.findAll(again.opened[0].contentEl, i => i.tag === 'button' && i.text === '整棵都用')[0].click();
  await dom.tick();
  assert.equal(again.opened[0].isOpen, false);
  assert.equal(again.opened.length, 2);
  assert.equal(dom.findAll(again.opened[1].contentEl, i => i.classes?.includes('vam-share-tree-option')).length, 2);
});

test('a lone card beside one tree is no choice: the tree is used without a question', async () => {
  const h = await twoTrees();
  h.view.map.nodes.find(n => n.id === h.ids.b).parentId = h.ids.root;
  await h.view.startBookPipelineFromUi();
  assert.equal(h.opened.length, 1);
  assert.ok(h.view.bookStart.bookStartModal?.isOpen);
});

test('start with a book run already on the map (an older book) makes no book tree and goes on as before', async () => {
  const h = await harness({ book: false, realTree: true });
  h.view.map.bookPipeline = bookData({ phase: 'done', order: [h.ids.root, h.ids.a, h.ids.b] });
  await h.view.startBookPipelineFromUi();
  assert.equal(h.view.map.nodes.filter(n => !n.parentId).length, 1, 'no second tree');
  assert.ok(h.view.bookStart.bookStartModal?.isOpen);
});

// The whole path from the header entry: Start, then the real runner writes a chapter. Fake AI: a plan, an author and a proofreader that
// answer by step type. Every research note (one made by VAM, one written by hand) must come out of the run exactly as it went in.
test('header start to a written chapter: research notes (VAM-made and hand-made) keep their text, properties and card positions', async () => {
  const { BookPipelineRuns } = support.load('experiences/visual-map/book-pipeline-run.ts');
  const { bookScopeNodes } = support.load('core/book-tree.ts');
  const h = await harness({ book: false, realTree: true, keys: ['root', 'a', 'b', 'c'] });
  const { repo, app } = h;
  const research = h.view.map.nodes.map(n => ({ id: n.id, path: n.path }));
  // Card c is hand-made: plain frontmatter and text, none of the scaffolding VAM writes.
  const handPath = h.view.map.nodes.find(n => n.id === h.ids.c).path;
  await app.vault.adapter.write(handPath, `---\nnode-id: ${h.ids.c}\n---\n# c\nhand written text\n`);
  await h.view.mapWrite.hydrate();
  // The only change allowed is the "derived by" back-link VAM itself keeps in a note's link list when a book card points at it (the same one the book-tree command makes).
  const withoutBackLinks = text => text.split('\n').filter(line => !/^\s*-\s*推導出：\[\[/.test(line)).join('\n');
  const read = async () => Object.fromEntries(await Promise.all(research.map(async n => [n.id, withoutBackLinks(await app.vault.adapter.read(n.path))])));
  const place = () => JSON.stringify(research.map(n => { const m = h.view.map.nodes.find(x => x.id === n.id); return [m.id, m.parentId, m.x, m.y, m.collapsed]; }));
  const before = await read();
  const placed = place();
  let queue = Promise.resolve();
  let n = 0;
  const bookIds = async () => bookScopeNodes(await repo.readMap(MAP)).map(x => x.id);
  const ports = {
    mutate: work => { const next = queue.then(work); queue = next.catch(() => undefined); return next; },
    readMap: path => repo.readMap(path),
    updateMap: (path, change) => repo.updateMap(path, d => { change(d); }),
    readCard: async path => { const note = await repo.readNote(path); return { path, title: note.title, summary: note.summary, prompt: note.prompt, detail: note.detail, raw: await app.vault.adapter.read(path), settings: note.bookSettings ?? {}, fields: { ...(note.pipelineStage ? { pipelineStage: note.pipelineStage } : {}), ...(note.bookRole ? { bookRole: note.bookRole } : {}) } }; },
    writePipelineFields: (path, patch) => repo.writePipelineFields(path, patch),
    updateNoteGuarded: (path, patch, options) => repo.updateNoteGuarded(path, patch, options),
    updateNoteRawGuarded: (path, transform, options) => repo.updateNoteRawGuarded(path, transform, options),
    runPlan: async (step, request, run) => {
      await run.admission.reserve();
      if (step.id === 'book-pipeline.global-plan') { const order = await bookIds(); return { thread: 'one thread', cards: order.map((id, i) => ({ id, role: i ? 'body' : 'intro' })), materials: [{ name: 'm', use: 'u' }], decisions: { reader: 'kids' } }; }
      return { covers: 'covers', entry: 'entry', handoff: 'handoff', previous: 'p', next: 'n', checklist: [{ id: 'C1', type: 'structure', text: 'has a beginning' }] };
    },
    runProofread: async (request, run) => { await run.admission.reserve(); return { items: request.checklist.map(c => ({ id: c.id, type: c.type, status: 'met', note: 'fine', sources: [] })), aggregate: 'checked' }; },
    author: async input => { await input.admission.reserve(); const out = await repo.updateNoteGuarded(input.path, { detail: `written chapter ${++n}` }, { authorize: input.authorize, finalize: input.finalize }); return out === 'written' ? { outcome: 'written' } : { outcome: 'discarded' }; },
    probeImage: async () => ({ ok: true }),
    backupNote: async path => ({ ok: true, path: `${path}.bak` }),
    blocked: () => false,
    config: () => ({ planModel: 'm1', authorModel: 'm2', imageModel: 'm4', proofModel: 'm3', reasoning: 'low', language: 'zh-TW' }),
    now: () => '2026-11-17T00:00:00.000Z',
    newId: () => `run-${++n}`,
    log: () => {}
  };
  const runs = new BookPipelineRuns(ports);
  // The header's Start hands the run to the runner (here the real one over the same repository).
  h.plugin.startBookPipeline = async (path, options) => { await runs.start(path, options); };
  await h.view.startBookPipelineFromUi();
  dom.findAll(h.view.bookStart.bookStartModal.modalEl, i => i.tag === 'button').find(b => b.text === '開始').click();
  for (let i = 0; i < 60; i++) await dom.tick();
  await runs.confirmGate1(MAP);
  while (runs.isRunning(MAP)) await new Promise(resolve => setImmediate(resolve));
  const written = [];
  for (const id of await bookIds()) { const m = h.view.map.nodes.find(x => x.id === id) ?? (await repo.readMap(MAP)).nodes.find(x => x.id === id); if (m && /written chapter/.test(await app.vault.adapter.read(m.path))) written.push(id); }
  assert.ok(written.length >= 1, 'at least one chapter was written (on the book tree)');
  assert.deepEqual(await read(), before, 'every research note is byte-for-byte what it was');
  assert.equal(place(), placed, 'research cards keep their positions');
});

test('a book given up on a map that stays open: the map is an ordinary one again at once (全部校對 and its like come back)', async () => {
  const h = await harness({ book: true, phase: 'planning', stages: { root: 'planned', a: 'planned', b: 'planned' } });
  assert.equal(h.view.runAvailability.hasBookPipeline(), true);
  assert.equal(h.view.researchAll.zonesAllowed(), false);
  delete h.view.map.bookPipeline;
  assert.equal(h.view.runAvailability.hasBookPipeline(), false);
  assert.equal(h.view.researchAll.zonesAllowed(), true);
});

test('giving up offers the text from before the book only when earlier versions still have it, and the choice reaches the confirm', () => {
  lang('zh-TW');
  for (const [data, label] of [[bookData({ status: 'stopped', phase: 'writing' }), '放棄，並放回寫書前的文字'], [bookData({ phase: 'done' }), '改回，並放回寫書前的文字']])
    for (const textBack of [undefined, 2]) {
      const said = [], c = calls();
      c.actions.abandon = { asking: true, textBack, ask() {}, cancel() {}, confirm: back => said.push(back) };
      const bar = ui.renderBookBar(dom.element('div'), ui.bookBarState(data, progress({ phase: data.phase, status: data.status, active: false }), noStage), c.actions);
      const card = dom.find(bar, i => i.cls.includes('vam-book-abandon-card'));
      const back = dom.find(card, i => i.cls.includes('vam-book-abandon-back'));
      assert.equal(texts(card).some(x => x.includes('其中 2 張還留著寫書前的文字')), !!textBack);
      dom.find(card, i => i.cls.includes('vam-book-abandon-confirm')).click();
      assert.equal(back?.text, textBack && label);
      back?.click();
      assert.deepEqual(said, textBack ? [undefined, true] : [undefined]);
    }
});
