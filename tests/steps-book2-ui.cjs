// V3.3 P5.1a (G02): the start card asks for the book in plain words on top and folds the models and seven settings into a closed
// "Advanced settings". Unit level on a stand-in DOM; the real look (open, fold, focus, themes, languages, narrow window) is UI evidence.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const support = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { loadSource } = require('./support-replay.cjs');

class OptionStub { constructor(text, value) { const o = dom.element('option', { text }); o.optionValue = value; o.value = value; o.disabled = false; return o; } }
const bundle = loadSource(`
export { BookStartModal, BookSettingsViewModal, bookSettingsPatch, renderBookSettingsFields } from "./experiences/visual-map/book-ui-start";
export { bookBarState, renderBookBar, bookTitleText, bookProgressText, bookFailureText, bookOutcomeText, runBookEntry, bookCardView, renderBookCardLabels, bookIssueText, bookRerunMenuReason, isBookGateWaiting } from "./experiences/visual-map/book-ui";
export { setUiLanguage, t } from "./i18n";
export { bookChapterOrder } from "./experiences/visual-map/presentation-order";
export { mentionedDeletedChapters, deletedChapterTitles } from "./experiences/visual-map/book-ui-start";
`, { obsidian: { ...support.obsidian, Modal: dom.makeModal(), Notice: dom.makeNotice([]), Component: class {}, MarkdownRenderChild: class {} } }, { createFragment: dom.createFragment, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, Option: OptionStub, window: { setTimeout, clearTimeout, setInterval, clearInterval } });
bundle.setUiLanguage('zh-TW');

const all = (el, cls) => dom.findAll(el, i => (i.cls ?? '').split(/\s+/).includes(cls));
const texts = el => dom.findAll(el, i => i.text).map(i => i.text);
const SUGGEST = { reader: '建議讀者', goal: '建議目標', angle: '建議角度', tone: '建議語氣', length: '建議篇幅', style: '建議風格', structure: '建議架構' };
const chg = o => Object.entries(o).map(([field, value]) => ({ field, value }));
const shown = el => { for (let n = el; n; n = n.parent) if (n.hidden || (n.tag === 'details' && !n.open)) return false; return true; };
const field = (modal, label) => dom.findAll(modal.modalEl, i => i.tag === 'textarea').find(f => f.attrs['aria-label'] === label);
const byCls = (modal, cls) => dom.findAll(modal.modalEl, i => (i.cls ?? '').split(/\s+/).includes(cls));
const chatInput = modal => dom.findAll(modal.modalEl, i => i.tag === 'input' && i.attrs.id === 'vam-book-chat-input')[0];
const say = async (modal, text) => {
  chatInput(modal).value = text; chatInput(modal).fire('input');
  byCls(modal, 'vam-book-chat-send')[0].click();
  await dom.tick(); await dom.tick();
};
const type = (modal, label, text) => { const f = field(modal, label); f.value = text; f.fire('input'); };
const card = ({ edit, settings = {}, onStart = () => {}, requestSuggestions } = {}) => {
  const modal = new bundle.BookStartModal({}, {
    cards: 3,
    models: { plan: 'a', write: 'b', images: 'c', proof: 'd' },
    modelChoice: { options: () => ['a', 'b', 'c', 'd', 'e'], label: x => x, onChange() {} },
    settings,
    ...(edit ? { editSettings: edit } : {}),
    ...(requestSuggestions ? { requestSuggestions } : {}),
    onStart
  });
  modal.open();
  return modal;
};

test('start nl: with the chief editor the request box is on top, then the new intro and the estimate; the four models and seven settings sit in a closed "Advanced settings" and show when it is opened', () => {
  const modal = card({ edit: async () => ({ reply: 'ok', changes: [] }) });
  const order = dom.findAll(modal.modalEl, () => true);
  const at = pred => order.findIndex(pred);
  const iAsk = at(i => i.cls.includes('vam-book-start-ask')), iIntro = at(i => i.cls.includes('vam-modal-intro'));
  const iEst = at(i => i.cls.includes('vam-book-start-estimate')), iAdv = at(i => i.tag === 'details');
  assert.ok(iAsk >= 0 && iAsk < iIntro && iIntro < iEst && iEst < iAdv, [iAsk, iIntro, iEst, iAdv].join(','));
  assert.ok(dom.texts(modal.modalEl).includes('想要什麼樣的書？用一兩句話說'));
  assert.ok(dom.texts(modal.modalEl).includes('AI 會照這段話填好全書設定；企劃好後停下來讓你看方向。'));
  assert.ok(shown(chatInput(modal)), 'the request box is on screen');
  const details = dom.findAll(modal.modalEl, i => i.tag === 'details');
  assert.equal(details.length, 1);
  assert.equal(details[0].open, false, 'closed by default');
  assert.equal(details[0].children[0].tag, 'summary');
  assert.equal(details[0].children[0].text, '進階設定（模型、讀者、語氣…七項）');
  const areas = dom.findAll(modal.modalEl, i => i.tag === 'textarea');
  const selects = dom.findAll(modal.modalEl, i => i.tag === 'select');
  assert.equal(areas.length, 7); assert.equal(selects.length, 4);
  for (const el of [...areas, ...selects]) assert.ok(!shown(el), 'hidden while folded');
  assert.ok(shown(dom.find(modal.modalEl, i => i.cls.includes('vam-book-start-estimate'))), 'the estimate stays outside the fold');
  details[0].open = true;
  for (const el of [...areas, ...selects]) assert.ok(shown(el), 'shown once opened');
  assert.equal(dom.focusedNow().text, '取消', 'the keyboard still starts on Cancel');
  modal.close();
});

test('start nl: without editSettings there is no request box and no fold: the card is as before (old intro, everything open)', () => {
  const modal = card();
  assert.equal(chatInput(modal), undefined);
  assert.equal(byCls(modal, 'vam-book-start-ask').length, 0);
  assert.equal(dom.find(modal.modalEl, i => i.tag === 'details'), undefined);
  assert.ok(dom.texts(modal.modalEl).includes('AI 會企劃、寫作、找圖、校對每一章；企劃好後停下來讓你看方向。'));
  for (const el of dom.findAll(modal.modalEl, i => i.tag === 'textarea' || i.tag === 'select')) assert.ok(shown(el));
  modal.close();
});

test('start nl: a sentence fills only the fields the owner left empty: prefilled and hand-typed text stays, the reply says which were kept, the editor may rewrite its own values', async () => {
  const answers = [
    { reply: '好', changes: chg({ reader: 'AI 讀者', goal: 'AI 目標', tone: 'AI 語氣', length: 'AI 篇幅' }) },
    { reply: '再改', changes: chg({ goal: 'AI 目標二', length: 'AI 篇幅二' }) }
  ];
  const sent = [];
  const modal = card({ settings: { reader: '原本的讀者' }, edit: async request => { sent.push(request); return answers[sent.length - 1]; } });
  modal.setSuggestions(SUGGEST);
  type(modal, '語氣', '我手打的語氣');
  await say(modal, '給國中生看的、輕鬆的');
  assert.equal(field(modal, '讀者').value, '原本的讀者', 'prefilled value kept');
  assert.equal(field(modal, '語氣').value, '我手打的語氣', 'hand-typed value kept');
  assert.equal(field(modal, '學習目標').value, 'AI 目標', 'an empty field (grey suggestion) is filled');
  assert.equal(field(modal, '每章字數').value, 'AI 篇幅');
  assert.equal(byCls(modal, 'vam-book-chat-kept')[0].text, '你已填的沒有改：讀者、語氣。要改請打開「進階設定」');
  assert.equal(byCls(modal, 'vam-book-start-edited').length, 2, 'only the filled fields are marked');
  // The editor's own values are not the owner's: the next turn may change them, but a hand edit since is kept.
  type(modal, '每章字數', '我改的篇幅');
  await say(modal, '目標再具體一點');
  assert.equal(sent[1].turns[0].editor, '好 （使用者已填，未改：讀者、語氣）', 'the next turn\'s history tells the editor which fields stayed');
  assert.equal(field(modal, '學習目標').value, 'AI 目標二');
  assert.equal(field(modal, '每章字數').value, '我改的篇幅');
  assert.equal(byCls(modal, 'vam-book-chat-kept')[1].text, '你已填的沒有改：每章字數。要改請打開「進階設定」');
  // Undo of the first turn puts back only what it wrote and is still there (goal now holds the second turn's text).
  byCls(modal, 'vam-book-chat-undo')[0].click();
  assert.equal(field(modal, '學習目標').value, 'AI 目標二');
  assert.equal(field(modal, '語氣').value, '我手打的語氣');
  modal.close();
});

test('start nl: Start sends the same patch and models as the card without the request box, for the same hand edits, cleared field, suggestions and model pick', () => {
  const run = edit => {
    const got = [];
    const modal = card({ edit, settings: { reader: '原本的讀者', style: '原本的風格' }, onStart: (patch, models) => got.push({ patch, models }) });
    modal.setSuggestions(SUGGEST);
    for (const d of dom.findAll(modal.modalEl, i => i.tag === 'details')) d.open = true;
    type(modal, '語氣', '手打語氣');
    type(modal, '寫作風格', '');
    const select = dom.findAll(modal.modalEl, i => i.tag === 'select')[1];
    select.value = 'e'; select.fire('change');
    dom.findAll(modal.modalEl, i => i.tag === 'button').find(b => b.text === '開始').click();
    return got;
  };
  const folded = run(async () => ({ reply: 'ok', changes: [] }));
  const plain = run(undefined);
  assert.equal(folded.length, 1);
  assert.deepEqual(folded, plain);
  const expected = bundle.bookSettingsPatch({ reader: '原本的讀者', style: '原本的風格' }, { reader: '原本的讀者', goal: '', angle: '', tone: '手打語氣', length: '', style: '', structure: '' }, SUGGEST);
  assert.deepEqual(folded[0].patch, expected);
  assert.equal(folded[0].patch.style, null, 'a cleared field is removed');
  assert.equal(folded[0].patch.goal, SUGGEST.goal, 'an empty field takes its suggestion');
  assert.equal(folded[0].models.write, 'e');
});

test('start nl: three languages carry the new lines (the kept list uses each language\'s separator); the fold and the request box have VAM-scoped CSS (focus ring on the summary)', async () => {
  for (const [lang, adv] of [['en', /^Advanced settings/], ['zh-CN', /^高级设置/], ['zh-TW', /^進階設定/]]) {
    bundle.setUiLanguage(lang);
    assert.match(bundle.t('ui.book_start_advanced'), adv);
    assert.ok(bundle.t('ui.book_start_intro_ask'));
    assert.match(bundle.t('ui.book_chat_kept_0', 'X'), /X/);
    assert.match(bundle.t('ui.book_chat_kept_turn_0', 'X'), /X/);
    assert.notEqual(bundle.t('ui.book_start_suggesting_ask'), bundle.t('ui.book_start_suggesting'));
  }
  bundle.setUiLanguage('en');
  const en = card({ settings: { reader: 'Mine', tone: 'Mine too' }, edit: async () => ({ reply: 'ok', changes: chg({ reader: 'x', tone: 'y' }) }) });
  en.setSuggestions({});
  await say(en, 'kids');
  assert.equal(byCls(en, 'vam-book-chat-kept')[0].text, 'Kept what you filled in: Reader, Tone. To change them, open Advanced settings');
  en.close();
  bundle.setUiLanguage('zh-TW');
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'styles.css'), 'utf8');
  assert.match(css, /\.vam-book-start-advanced > summary:focus-visible \{[^}]*outline/);
  assert.match(css, /\.vam-book-start-ask \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
});

test('start nl: while the suggestions load, the line under the request box says Send waits; the card without the box keeps the old line (B5: asked when Advanced settings opens, not on open)', () => {
  let asked = 0;
  const ask = card({ edit: async () => ({ reply: 'ok', changes: [] }), requestSuggestions: () => { asked++; } });
  const box = dom.find(ask.modalEl, i => i.cls.includes('vam-book-start-ask'));
  assert.equal(asked, 0, 'nothing is asked when the card opens');
  assert.ok(!dom.texts(box).includes('AI 正在想建議，好了就能送出'), 'no loading line before it is asked');
  const details = dom.findAll(ask.modalEl, i => i.tag === 'details')[0];
  details.open = true; details.fire('toggle');
  assert.equal(asked, 1, 'opening Advanced settings asks once');
  assert.ok(dom.texts(box).includes('AI 正在想建議，好了就能送出'));
  details.open = false; details.fire('toggle'); details.open = true; details.fire('toggle');
  assert.equal(asked, 1, 'folding and opening again asks nothing more');
  ask.close();
  const plain = card({ requestSuggestions: () => { asked++; } });
  assert.equal(asked, 2, 'without the fold the fields show at once, so it asks at once');
  assert.ok(dom.texts(plain.modalEl).includes('AI 正在依主題想建議，好了會自動填進下面的框'));
  plain.close();
});

test('start nl: undo of a later turn puts back the earlier turn\'s editor value as the editor\'s, so a third turn may still change it (no kept line)', async () => {
  const answers = [{ reply: 'a', changes: chg({ goal: 'A' }) }, { reply: 'b', changes: chg({ goal: 'B' }) }, { reply: 'c', changes: chg({ goal: 'C' }) }];
  let n = 0;
  const modal = card({ edit: async () => answers[n++] });
  modal.setSuggestions(SUGGEST);
  await say(modal, 'one'); await say(modal, 'two');
  byCls(modal, 'vam-book-chat-undo')[1].click();
  assert.equal(field(modal, '學習目標').value, 'A');
  assert.equal(byCls(modal, 'vam-book-start-edited').length, 1, 'the field is still marked as the editor\'s');
  await say(modal, 'three');
  assert.equal(field(modal, '學習目標').value, 'C');
  assert.equal(byCls(modal, 'vam-book-chat-kept').length, 0);
  modal.close();
});


test('start card: seven fields with the structure field and its muted note; no trial-cards input; the estimate has no trial line', () => {
  const modal = card({ edit: async () => ({ reply: 'ok', changes: [] }) });
  const labels = dom.findAll(modal.modalEl, i => i.tag === 'textarea').map(f => f.attrs['aria-label']);
  assert.equal(labels.length, 7);
  assert.ok(field(modal, '書的架構'), 'the structure field is there');
  const notes = byCls(modal, 'vam-book-start-field-note');
  assert.equal(notes.length, 1);
  assert.ok(notes[0].text);
  assert.equal(field(modal, '書的架構').attrs['aria-describedby'], notes[0].attrs.id);
  assert.equal(dom.findAll(modal.modalEl, i => i.tag === 'input' && i.attrs.id !== 'vam-book-chat-input').length, 0, 'no other inputs (no trial-cards count)');
  modal.close();
});

test('start card: a suggestion for structure fills its field and goes into the patch; a chat change to structure lands in the field', async () => {
  const got = [];
  const modal = card({ edit: async () => ({ reply: 'ok', changes: [{ field: 'structure', value: '由淺入深' }] }), onStart: p => got.push(p) });
  modal.setSuggestions({ structure: '建議架構' });
  assert.equal(field(modal, '書的架構').attrs.placeholder, '建議架構');
  await say(modal, '照時間順序');
  assert.equal(field(modal, '書的架構').value, '由淺入深');
  dom.findAll(modal.modalEl, i => i.tag === 'button').find(b => b.text === '開始').click();
  assert.equal(got[0].structure, '由淺入深');
  assert.equal(bundle.bookSettingsPatch({}, { structure: '' }, { structure: 'S' }).structure, 'S');
  assert.equal(bundle.bookSettingsPatch({ structure: 'S' }, { structure: '  ' }).structure, null);
});

test('settings view modal: seven dt rows, an empty field shows the empty line', () => {
  const modal = new bundle.BookSettingsViewModal({}, { reader: '讀者甲', structure: '架構乙' });
  modal.open();
  const dts = dom.findAll(modal.modalEl, i => i.tag === 'dt');
  const dds = dom.findAll(modal.modalEl, i => i.tag === 'dd');
  assert.equal(dts.length, 7);
  assert.equal(dds.length, 7);
  assert.ok(dts.some(d => d.text === '書的架構'));
  assert.equal(dds[0].text, '讀者甲');
  assert.ok(dds.slice(1, 6).every(d => (d.cls ?? '').includes('is-empty')));
  assert.equal(dds[6].text, '架構乙');
  modal.close();
});

test('deleted chapter helpers: a mention of a deleted title (not inside a title still on the map) is found; the snapshot diff skips present ids and titles', () => {
  assert.deepEqual([...bundle.mentionedDeletedChapters('先講研磨再講沖煮', ['研磨', '沖'], [])], ['研磨']);
  assert.equal(bundle.mentionedDeletedChapters('研磨與萃取', ['研磨'], ['研磨與萃取']).length, 0);
  const cur = new Map([['a', 'Keep']]);
  assert.equal([...bundle.deletedChapterTitles({ a: { title: 'Keep' }, b: { title: 'Gone' }, c: { title: 'keep' } }, cur)].join(), 'Gone');
  assert.equal(bundle.deletedChapterTitles(undefined, cur).length, 0);
});

// ---- bar by mode ----
const DAT = (over = {}) => ({ v: 2, runId: 'r', phase: 'drafting', status: 'running', stopEpoch: 0, revision: 1, budget: { used: 5, limit: 300 }, order: ['a', 'b', 'c'], chapters: { a: { state: 'proofed' }, b: { state: 'drafted' }, c: { state: 'planned' } }, bibleRev: 0, factsKey: '', ...over });
const VIEW = (data, over = {}) => ({ kind: data ? 'run' : 'legacy', ...(data ? { data } : {}), running: false, busy: false, working: {}, timing: {}, ...over });
const ACT = () => ({ stop() {}, resume() {}, addBudget() {}, confirmGate1() {}, showSettings() {}, restart() {}, mapChanged: { replan() {}, keep() {} }, abandon: { asking: false, ask() {}, cancel() {}, confirm() {} } });
const draw = (view, mapIds, actions = ACT()) => {
  bundle.setUiLanguage('zh-TW');
  const state = bundle.bookBarState(view, mapIds);
  const bar = dom.element('div');
  bundle.renderBookBar(bar, state, actions);
  return { state, bar };
};
const buttonsOf = bar => dom.findAll(bar, i => i.tag === 'button').map(b => b.text);
const hasCls = (bar, cls) => all(bar, cls).length > 0;

test('bar modes: each state shows its own buttons and the existing CSS classes', () => {
  const ids = ['a', 'b', 'c'];
  const planning = draw(VIEW(DAT({ phase: 'planning', chapters: {}, order: [] }), { running: true }), ids);
  assert.equal(planning.state.mode, 'planning');
  assert.deepEqual(buttonsOf(planning.bar), ['書本設定', '停止']);
  assert.ok(hasCls(planning.bar, 'vam-book-stop') && !hasCls(planning.bar, 'vam-book-resume'));
  assert.equal(planning.bar.children[0].dataset.mode, 'planning');

  const gate = draw(VIEW(DAT({ phase: 'gate' })), ids);
  assert.equal(gate.state.mode, 'gate');
  assert.ok(hasCls(gate.bar, 'vam-book-confirm') && hasCls(gate.bar, 'vam-book-stop') && hasCls(gate.bar, 'vam-book-plan-hint'));
  assert.ok(!hasCls(gate.bar, 'vam-book-track'), 'no progress track at the gate');

  const writing = draw(VIEW(DAT(), { running: true, working: { b: { step: 'write', startedAt: 1 } } }), ids);
  assert.equal(writing.state.mode, 'writing');
  assert.ok(hasCls(writing.bar, 'vam-book-stop') && hasCls(writing.bar, 'vam-book-now') && hasCls(writing.bar, 'vam-book-track'));
  assert.ok(!hasCls(writing.bar, 'vam-book-confirm') && !hasCls(writing.bar, 'vam-book-abandon'));

  const done = draw(VIEW(DAT({ phase: 'done', chapters: { a: { state: 'proofed' }, b: { state: 'proofed' }, c: { state: 'proofed' } } })), ids);
  assert.equal(done.state.mode, 'done');
  assert.ok(hasCls(done.bar, 'vam-book-abandon') && !hasCls(done.bar, 'vam-book-stop') && !hasCls(done.bar, 'vam-book-resume'));
  assert.equal(all(done.bar, 'vam-book-abandon')[0].text, '改回一般心智圖');

  const budget = draw(VIEW(DAT({ status: 'stopped', pauseReason: 'budget' })), ids);
  assert.equal(budget.state.mode, 'budget');
  assert.ok(hasCls(budget.bar, 'vam-book-add-budget') && hasCls(budget.bar, 'vam-book-stop') && hasCls(budget.bar, 'vam-book-abandon'));
  assert.ok(texts(budget.bar).includes('已用 5/300 次 AI 呼叫，已暫停') || texts(budget.bar).some(x => x.includes('300')));

  const changed = draw(VIEW(DAT({ status: 'stopped', pauseReason: 'map' })), ['a', 'b', 'x', 'y']);
  assert.equal(changed.state.mode, 'changed');
  assert.equal(JSON.stringify(changed.state.mapChange), '{"added":2,"missing":1}');
  assert.ok(hasCls(changed.bar, 'vam-book-map-replan') && hasCls(changed.bar, 'vam-book-map-keep') && hasCls(changed.bar, 'vam-book-stop') && hasCls(changed.bar, 'vam-book-map-changed'));

  const failed = draw(VIEW(DAT({ status: 'stopped', pauseReason: 'failed', failureCode: 'draft_bad_json' })), ids);
  assert.equal(failed.state.mode, 'stopped');
  assert.equal(failed.state.failure, 'draft_bad_json');
  assert.equal(all(failed.bar, 'vam-book-resume')[0].text, '重試');
  assert.ok(hasCls(failed.bar, 'vam-book-restart') && hasCls(failed.bar, 'vam-book-abandon'));
  assert.equal(bundle.bookFailureText('draft_bad_json'), bundle.bookFailureText('invalid_reply'));
  assert.equal(bundle.bookFailureText('weird_code'), bundle.bookFailureText('other'));
  const noBody = bundle.bookFailureText('no_body');
  assert.notEqual(noBody, bundle.bookFailureText('other'), 'a chapter note without a body section has its own reason');
  assert.match(noBody, /正文區/);
  assert.doesNotMatch(noBody, /重試/, 'the same text shows on a rerun refusal, where no Retry button is on screen');
  assert.equal(bundle.bookOutcomeText('no_body'), noBody, 'the rerun refusal reads the same reason');
  assert.notEqual(bundle.bookFailureText('nothing_written'), bundle.bookFailureText('other'), 'a book where every chapter failed says so, not an unexpected error');
  assert.match(bundle.bookFailureText('nothing_written'), /重試/);
  assert.match(bundle.bookIssueText('write_no_body'), /正文區/);
});

test('bar legacy: an unfinished v1 book shows only the notice and "give up"', () => {
  const r = draw({ kind: 'legacy', running: false, busy: false, working: {}, timing: {} });
  assert.equal(r.state.mode, 'legacy');
  assert.equal(all(r.bar, 'vam-book-bar-counts')[0].text, bundle.bookOutcomeText('legacy'));
  assert.deepEqual(buttonsOf(r.bar), ['放棄這本']);
  assert.ok(!hasCls(r.bar, 'vam-book-track') && !hasCls(r.bar, 'vam-book-resume') && !hasCls(r.bar, 'vam-book-stop'));
  assert.equal(bundle.bookBarState({ kind: 'none', running: false, busy: false, working: {}, timing: {} }), undefined, 'no book: nothing to draw');
});

test('bar stopped: a run interrupted in planning or in writing (status running, nothing driving) reads stopped with resume; a driving run does not', () => {
  const ids = ['a', 'b', 'c'];
  for (const phase of ['planning', 'drafting', 'revising', 'editing', 'proofing']) {
    const r = draw(VIEW(DAT({ phase, status: 'running' }), { running: false }), ids);
    assert.equal(r.state.mode, 'stopped', phase);
    assert.ok(hasCls(r.bar, 'vam-book-resume') && hasCls(r.bar, 'vam-book-abandon') && !hasCls(r.bar, 'vam-book-stop'), phase);
    assert.equal(all(r.bar, 'vam-book-resume')[0].text, '從停處繼續', phase);
    assert.equal(bundle.bookTitleText(r.state), '圖文書：已停止', phase);
    const live = bundle.bookBarState(VIEW(DAT({ phase, status: 'running' }), { running: true }), ids);
    assert.equal(live.mode, phase === 'planning' ? 'planning' : 'writing', phase);
  }
  // Stopped by the owner while the drive is still winding down: data says stopped, view.running true: still stopped.
  const winding = bundle.bookBarState(VIEW(DAT({ status: 'stopped' }), { running: true }), ids);
  assert.equal(winding.mode, 'stopped');
  // Waiting at the gate with nothing driving is the gate, not stopped; a gate stopped by the owner is stopped.
  assert.equal(bundle.bookBarState(VIEW(DAT({ phase: 'gate' })), ids).mode, 'gate');
  assert.equal(bundle.bookBarState(VIEW(DAT({ phase: 'gate', status: 'stopped' })), ids).mode, 'stopped');
  assert.equal(bundle.isBookGateWaiting(VIEW(DAT({ phase: 'gate' }))), true);
  assert.equal(bundle.isBookGateWaiting(VIEW(DAT({ phase: 'gate', status: 'stopped' }))), false);
  assert.equal(bundle.isBookGateWaiting(VIEW(DAT({ phase: 'gate' }), { busy: true })), false);
});

test('bar: settings button sits before the first stop; none without the action; done has fix-again only with open problems', () => {
  const ids = ['a', 'b', 'c'];
  const gate = draw(VIEW(DAT({ phase: 'gate' })), ids);
  const names = buttonsOf(gate.bar);
  assert.ok(names.indexOf('書本設定') >= 0 && names.indexOf('書本設定') < names.indexOf('停止'));
  const bare = draw(VIEW(DAT({ phase: 'gate' })), ids, { stop() {}, resume() {}, addBudget() {}, confirmGate1() {} });
  assert.ok(!buttonsOf(bare.bar).includes('書本設定'));
  const doneData = DAT({ phase: 'done', chapters: { a: { state: 'proofed' }, b: { state: 'needs-review' }, c: { state: 'proofed' } } });
  const open = bundle.bookBarState(VIEW(doneData), ids);
  assert.ok(open.fixAgain && open.fixAgain.items === 1);
  assert.equal(bundle.bookBarState(VIEW(doneData, { busy: true }), ids).fixAgain, undefined);
});

test('entry, card labels and rerun menu: refusals read in words, never a raw code; labels follow the view', async () => {
  setUiLanguage_zh();
  const said = [];
  assert.equal(await bundle.runBookEntry(async () => ({ ok: true }), m => said.push(m)), true);
  assert.equal(await bundle.runBookEntry(async () => ({ ok: false, code: 'busy' }), m => said.push(m)), false);
  assert.equal(await bundle.runBookEntry(async () => ({ ok: false, code: 'zzz' }), m => said.push(m)), false);
  assert.equal(await bundle.runBookEntry(async () => { throw new Error('secret internal'); }, m => said.push(m)), false);
  assert.equal(said.length, 3);
  assert.equal(said[0], bundle.bookOutcomeText('busy'));
  assert.ok(said.every(m => !m.includes('zzz') && !m.includes('secret')));
  const header = dom.element('div');
  bundle.renderBookCardLabels(header, bundle.bookCardView({ pipelineStage: 'needs-review', bookRole: 'intro', pipelineIssue: 'draft_bad_json' }, { place: { kind: 'chapter', chapter: 2 }, edited: true }));
  assert.ok(all(header, 'is-needs-review').length && all(header, 'is-edited').length && all(header, 'vam-book-role')[0].text === '第 2 章');
  const hidden = bundle.bookCardView({ pipelineStage: 'needs-review', pipelineIssue: 'x' }, { accepted: true });
  assert.equal(hidden.hideStage, true); assert.equal(hidden.issueText, undefined);
  assert.ok(bundle.bookCardView({ pipelineStage: 'needs-review', pipelineIssue: 'proof_empty' }).issueText);
  assert.equal(bundle.bookIssueText('  plain problem '), 'plain problem');
  assert.ok(!bundle.bookIssueText('draft_bad_json').includes('draft_bad_json'));
  const w = (id, rerun) => ({ [id]: { step: 'write', startedAt: 1, ...(rerun ? { rerun: true } : {}) } });
  const R = bundle.bookRerunMenuReason;
  assert.equal(R({ running: false, busy: false, working: {} }, 'a', false), 'ok');
  assert.equal(R({ running: false, busy: false, working: {} }, 'a', true), 'blocked');
  assert.equal(R({ running: true, busy: true, working: {} }, 'a', false), 'running');
  assert.equal(R({ running: false, busy: true, working: w('a', true) }, 'a', false), 'this');
  assert.equal(R({ running: false, busy: true, working: w('b', true) }, 'a', false), 'other');
  assert.equal(R({ running: false, busy: true, working: {} }, 'a', false), 'other');
  assert.equal(R({ running: false, busy: true, working: w('a') }, 'a', false), 'this');
});
function setUiLanguage_zh() { bundle.setUiLanguage('zh-TW'); }

test('bar done: a finished book (engine commits status stopped, phase done) reads done, not stopped; a budget or map stop still wins', () => {
  const ids = ['a', 'b', 'c'];
  const done = bundle.bookBarState(VIEW(DAT({ phase: 'done', status: 'stopped' })), ids);
  assert.equal(done.mode, 'done');
  assert.equal(bundle.bookBarState(VIEW(DAT({ phase: 'done', status: 'stopped' }), { running: false }), ids).mode, 'done');
  assert.equal(bundle.bookBarState(VIEW(DAT({ phase: 'drafting', status: 'stopped' })), ids).mode, 'stopped', 'a stop before the end is still stopped');
});

test('bar done: the map line counts chapters the way the engine does (root children only); the root and sections are not "1 more chapter" (B5 tester)', () => {
  const node = (id, parentId, y) => ({ id, path: `${id}.md`, parentId, x: parentId ? 300 : 0, y, collapsed: false });
  const map = { version: 1, id: 'm', title: 'M', nodes: [node('r', null, 0), node('a', 'r', 0), node('b', 'r', 100), node('a1', 'a', 0)], viewport: { x: 0, y: 0, zoom: 1 } };
  const ids = bundle.bookChapterOrder(map);
  assert.deepEqual([...ids], ['a', 'b']);
  const data = DAT({ phase: 'done', status: 'stopped', order: ['a', 'b'], chapters: { a: { state: 'proofed' }, b: { state: 'proofed' } } });
  const { state, bar } = draw(VIEW(data), ids);
  assert.equal(state.mode, 'done');
  assert.ok(!texts(bar).some(x => x.includes('心智圖變了')), texts(bar).join(' | '));
  assert.equal(bundle.bookChapterOrder({ ...map, nodes: [] }).length, 0, 'no root: no chapters');
});
