// V3.3 P5.1a (G02): the start card asks for the book in plain words on top and folds the models and six settings into a closed
// "Advanced settings". Unit level on a stand-in DOM; the real look (open, fold, focus, themes, languages, narrow window) is UI evidence.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const support = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { loadSource } = require('./support-replay.cjs');

class OptionStub { constructor(text, value) { const o = dom.element('option', { text }); o.optionValue = value; o.value = value; o.disabled = false; return o; } }
const bundle = loadSource(`
export { BookStartModal, BookSettingsViewModal, bookSettingsPatch, bookStartEstimate, bookStartEstimateText, bookStartFit } from "./experiences/visual-map/book-pipeline-start-modal";
export { bookEstimatedTokens } from "./core/book-pipeline/estimate";
export { bookKindProfile } from "./core/book-pipeline/book-kind";
export { bookTokensNumber } from "./experiences/visual-map/book-tokens-text";
export { setUiLanguage, t } from "./i18n";
`, { obsidian: { ...support.obsidian, Modal: dom.makeModal(), Notice: dom.makeNotice([]), Component: class {}, MarkdownRenderChild: class {} } }, { createFragment: dom.createFragment, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, Option: OptionStub, window: { setTimeout, clearTimeout, setInterval, clearInterval } });
bundle.setUiLanguage('zh-TW');

const SUGGEST = { reader: '建議讀者', goal: '建議目標', angle: '建議角度', tone: '建議語氣', length: '建議篇幅', style: '建議風格' };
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
const card = ({ edit, settings = {}, sourceCheck, tokenLimit, onStart = () => {}, cards = 3, extra = {} } = {}) => {
  const modal = new bundle.BookStartModal({}, {
    cards, trialCards: 2,
    models: { plan: 'a', write: 'b', images: 'c', proof: 'd' },
    modelChoice: { options: () => ['a', 'b', 'c', 'd', 'e'], label: x => x, onChange() {} },
    settings,
    ...(sourceCheck ? { sourceCheck } : {}),
    ...(tokenLimit !== undefined ? { tokenLimit } : {}),
    ...(edit ? { editSettings: edit } : {}),
    ...extra,
    onStart
  });
  modal.open();
  return modal;
};

test('start nl: with the chief editor the request box is on top, then the new intro and the estimate; the four models and six settings sit in a closed "Advanced settings" and show when it is opened', () => {
  const modal = card({ edit: async () => ({ reply: 'ok', changes: {} }) });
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
  assert.equal(details[0].children[0].text, '進階設定（模型、語氣、每章最多字數…）');
  const areas = dom.findAll(modal.modalEl, i => i.tag === 'textarea');
  const selects = dom.findAll(modal.modalEl, i => i.tag === 'select');
  assert.equal(areas.length, 6); assert.equal(selects.length, 4);
  const reader = areas.find(a => a.attrs['aria-label'] === '讀者');
  assert.ok(shown(reader), 'the reader sits on top, outside the fold');
  for (const el of [...areas.filter(a => a !== reader), ...selects]) assert.ok(!shown(el), 'hidden while folded');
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
    { reply: '好', changes: { reader: 'AI 讀者', goal: 'AI 目標', tone: 'AI 語氣', length: 'AI 篇幅' } },
    { reply: '再改', changes: { goal: 'AI 目標二', length: 'AI 篇幅二' } }
  ];
  const sent = [];
  const modal = card({ settings: { reader: '原本的讀者' }, edit: async request => { sent.push(request); return answers[sent.length - 1]; } });
  modal.setSuggestions(SUGGEST);
  type(modal, '語氣', '我手打的語氣');
  await say(modal, '給國中生看的、輕鬆的');
  assert.equal(field(modal, '讀者').value, '原本的讀者', 'prefilled value kept');
  assert.equal(field(modal, '語氣').value, '我手打的語氣', 'hand-typed value kept');
  assert.equal(field(modal, '學習目標').value, 'AI 目標', 'an empty field (grey suggestion) is filled');
  assert.equal(field(modal, '每章最多字數').value, 'AI 篇幅');
  assert.equal(byCls(modal, 'vam-book-chat-kept')[0].text, '你已填的沒有改：讀者、語氣。要改請打開「進階設定」');
  assert.equal(byCls(modal, 'vam-book-start-edited').length, 2, 'only the filled fields are marked');
  // The editor's own values are not the owner's: the next turn may change them, but a hand edit since is kept.
  type(modal, '每章最多字數', '我改的篇幅');
  await say(modal, '目標再具體一點');
  assert.equal(sent[1].turns[0].editor, '好 （使用者已填，未改：讀者、語氣）', 'the next turn\'s history tells the editor which fields stayed');
  assert.equal(field(modal, '學習目標').value, 'AI 目標二');
  assert.equal(field(modal, '每章最多字數').value, '我改的篇幅');
  assert.equal(byCls(modal, 'vam-book-chat-kept')[1].text, '你已填的沒有改：每章最多字數。要改請打開「進階設定」');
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
  const folded = run(async () => ({ reply: 'ok', changes: {} }));
  const plain = run(undefined);
  assert.equal(folded.length, 1);
  assert.deepEqual(folded, plain);
  const expected = bundle.bookSettingsPatch({ reader: '原本的讀者', style: '原本的風格' }, { reader: '原本的讀者', goal: '', angle: '', tone: '手打語氣', length: '', style: '' }, SUGGEST);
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
  const en = card({ settings: { reader: 'Mine', tone: 'Mine too' }, edit: async () => ({ reply: 'ok', changes: { reader: 'x', tone: 'y' } }) });
  en.setSuggestions({});
  await say(en, 'kids');
  assert.equal(byCls(en, 'vam-book-chat-kept')[0].text, 'Kept what you filled in: Reader, Tone. To change them, open Advanced settings');
  en.close();
  bundle.setUiLanguage('zh-TW');
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'styles.css'), 'utf8');
  assert.match(css, /\.vam-book-start-advanced > summary:focus-visible \{[^}]*outline/);
  assert.match(css, /\.vam-book-start-ask \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
});

test('start nl: while the suggestions load, the line under the request box says Send waits; the card without the box keeps the old line', () => {
  const ask = card({ edit: async () => ({ reply: 'ok', changes: {} }) });
  const box = dom.find(ask.modalEl, i => i.cls.includes('vam-book-start-ask'));
  assert.ok(dom.texts(box).includes('AI 正在想建議，好了就能送出'));
  ask.close();
  const plain = card();
  assert.ok(dom.texts(plain.modalEl).includes('AI 正在依主題想建議，好了會自動填進下面的框'));
  plain.close();
});

test('start nl: undo of a later turn puts back the earlier turn\'s editor value as the editor\'s, so a third turn may still change it (no kept line)', async () => {
  const answers = [{ reply: 'a', changes: { goal: 'A' } }, { reply: 'b', changes: { goal: 'B' } }, { reply: 'c', changes: { goal: 'C' } }];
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

test('start nl: the source check radio group sits in Advanced settings after the models (summary by default, hints, keyboard-reachable radios); a hand pick and Start hand it to onStart', () => {
  const got = [];
  const modal = card({ edit: async () => ({ reply: 'ok', changes: {} }), onStart: (patch, models, sourceCheck) => got.push(sourceCheck) });
  const group = dom.find(modal.modalEl, i => i.attrs.role === 'radiogroup' && i.attrs['aria-labelledby'] === 'vam-book-source-check-label');
  assert.ok(group, 'a radiogroup');
  assert.equal(group.attrs['aria-labelledby'], 'vam-book-source-check-label');
  assert.ok(!shown(group), 'folded with the other advanced settings');
  const order = dom.findAll(modal.modalEl, () => true);
  assert.ok(order.indexOf(dom.find(modal.modalEl, i => i.tag === 'select')) < order.indexOf(group) && order.indexOf(group) < order.indexOf(field(modal, '學習目標')), 'after the models, before the other settings (the reader sits on top)');
  const radios = dom.findAll(modal.modalEl, i => i.tag === 'input' && i.attrs.type === 'radio' && i.attrs.name === 'vam-book-source-check');
  assert.deepEqual(radios.map(r => r.attrs.value), ['summary', 'open']);
  assert.deepEqual(radios.map(r => !!r.checked), [true, false], 'summary by default');
  assert.ok(dom.texts(modal.modalEl).includes('較快。用搜尋結果的摘要寫，搜尋看過的網址不另外標記。'));
  assert.ok(dom.texts(modal.modalEl).includes('較慢。引用的來源都先打開讀過，結論依原文寫。'));
  radios[1].checked = true; radios[1].fire('change');
  assert.equal(byCls(modal, 'vam-book-start-edited').length, 0, 'a hand pick is not "chief editor changed this"');
  dom.findAll(modal.modalEl, i => i.tag === 'button').find(b => b.text === '開始').click();
  assert.deepEqual(got, ['open']);
});

test('start nl: a stored "open" shows checked; the chief editor sets the radio, marks it and joins the same undo; undo and a hand change after it behave', async () => {
  let ask;
  const edit = async request => { ask = request; return ask.message === 'back' ? { reply: 'back', changes: {}, sourceCheck: 'summary' } : { reply: 'ok', changes: { tone: '輕鬆' }, sourceCheck: 'open' }; };
  const got = [];
  const modal = card({ edit, onStart: (patch, models, sourceCheck) => got.push(sourceCheck) });
  const radios = () => dom.findAll(modal.modalEl, i => i.tag === 'input' && i.attrs.type === 'radio' && i.attrs.name === 'vam-book-source-check');
  modal.setSuggestions({});
  await say(modal, '這本用原文核對');
  assert.equal(ask.sourceCheck, 'summary', 'the editor is told the current value');
  assert.deepEqual(radios().map(r => !!r.checked), [false, true]);
  assert.equal(byCls(modal, 'vam-book-start-edited').length, 2, 'tone and the source check are marked');
  assert.equal(byCls(modal, 'vam-book-chat-undo').length, 1, 'one undo for the turn');
  byCls(modal, 'vam-book-chat-undo')[0].click();
  assert.deepEqual(radios().map(r => !!r.checked), [true, false]);
  assert.equal(byCls(modal, 'vam-book-start-edited').length, 0);
  // A source-check-only turn still gets an undo; a hand pick after it is kept by undo.
  await say(modal, '這本用原文核對');
  radios()[1].checked = false; radios()[0].checked = true; radios()[0].fire('change');
  byCls(modal, 'vam-book-chat-undo')[0].click();
  assert.deepEqual(radios().map(r => !!r.checked), [true, false], 'the hand pick stays');
  await say(modal, 'back');
  assert.equal(ask.sourceCheck, 'summary');
  dom.findAll(modal.modalEl, i => i.tag === 'button').find(b => b.text === '開始').click();
  assert.deepEqual(got, ['summary']);
  const stored = card({ sourceCheck: 'open', onStart: (patch, models, sourceCheck) => got.push(sourceCheck) });
  assert.deepEqual(dom.findAll(stored.modalEl, i => i.tag === 'input' && i.attrs.type === 'radio' && i.attrs.name === 'vam-book-source-check').map(r => !!r.checked), [false, true], 'a stored open shows checked');
  dom.findAll(stored.modalEl, i => i.tag === 'button').find(b => b.text === '開始').click();
  assert.deepEqual(got, ['summary', 'open']);
});

const limitBox = modal => dom.find(modal.modalEl, i => i.tag === 'input' && i.attrs.type === 'number' && i.attrs['aria-label'] === 'token 上限');
const estimateText = modal => byCls(modal, 'vam-book-start-estimate')[0].text;
const warnText = modal => byCls(modal, 'vam-book-start-limit-over')[0].text;
const startBtn = modal => dom.findAll(modal.modalEl, i => i.tag === 'button').find(b => b.text === '開始');

test('start nl: the token limit field sits in Advanced settings (8th item), empty with the automatic limit as its placeholder; the cost line shows tokens and limit in 10-thousands, no call count; no warning while empty', () => {
  const modal = card({ edit: async () => ({ reply: 'ok', changes: {} }) });
  const box = limitBox(modal);
  assert.ok(box); assert.equal(box.value, ''); assert.equal(box.attrs.placeholder, '1,000', 'the automatic limit in 萬'); assert.equal(box.attrs.step, '100');
  assert.ok(!shown(box), 'folded with the other advanced settings');
  assert.equal(dom.findAll(modal.modalEl, i => i.tag === 'summary')[0].text, '進階設定（模型、語氣、每章最多字數…）');
  assert.match(estimateText(modal), /約 263 萬 token（已含重試）$/, 'automatic: the book own estimate with retries (75 x 35k), not the 10M floor; 75 = ceil(1.2 x 62), 62 = 8 whole-book calls + 18 x 3 chapters');
  assert.ok(!/次/.test(estimateText(modal)), 'no call count');
  assert.equal(warnText(modal), '');
  assert.ok(dom.texts(modal.modalEl).includes('萬 token'));
  assert.ok(dom.texts(modal.modalEl).includes('空白＝跟著預估（預估已含重試，至少 1,000 萬）。填數字就用你的（100–50,000 萬）；用完會先停下來問你。'));
  modal.close();
});

test('start nl: typing a limit updates the cost line at once; the warning shows only when the typed limit is below the estimate; empty again is automatic; Start hands tokens (typed 10-thousands, held to 1M..500M) or undefined', () => {
  const got = [];
  const modal = card({ onStart: (patch, models, sourceCheck, tokenLimit) => got.push(tokenLimit) });
  const box = limitBox(modal);
  const set = text => { box.value = text; box.fire('input'); };
  set('500'); assert.match(estimateText(modal), /約 500 萬 token（已含重試）$/); assert.equal(warnText(modal), '');
  set('200'); assert.match(estimateText(modal), /約 200 萬 token（已含重試）$/); assert.equal(warnText(modal), '可能超過上限：到時會先停下來，你可以再加。');
  set('262'); assert.equal(warnText(modal), '可能超過上限：到時會先停下來，你可以再加。', '2,620,000 is below the estimate 2,625,000 (75 calls with retries)');
  set('263'); assert.equal(warnText(modal), '', '2,630,000 is not below the estimate: no warning');
  set('5'); assert.match(estimateText(modal), /約 100 萬 token（已含重試）$/, 'held to the minimum 1M'); assert.equal(warnText(modal), '可能超過上限：到時會先停下來，你可以再加。');
  set('99999999'); assert.match(estimateText(modal), /約 50,000 萬 token（已含重試）$/);
  set('abc'); assert.match(estimateText(modal), /約 263 萬 token（已含重試）$/, 'not a number reads as automatic');
  set(''); assert.match(estimateText(modal), /約 263 萬 token（已含重試）$/); assert.equal(warnText(modal), '');
  set('3000'); startBtn(modal).click();
  assert.deepEqual(got, [30_000_000]);
  const bare = card({ onStart: (patch, models, sourceCheck, tokenLimit) => got.push(tokenLimit) });
  startBtn(bare).click();
  assert.deepEqual(got, [30_000_000, undefined], 'empty field: automatic, no number');
  const stored = card({ tokenLimit: 80_000_000, onStart: (patch, models, sourceCheck, tokenLimit) => got.push(tokenLimit) });
  assert.equal(limitBox(stored).value, '8000', 'a stored limit fills the field in 10-thousands');
  startBtn(stored).click();
  assert.equal(got[2], 80_000_000);
});

test('start nl: the chief editor sets the limit ("這本上限改 3000 萬") and back to automatic; both are marked and undone; undo keeps a later hand edit; the editor is told the current tokens', async () => {
  const asks = [];
  const edit = async request => { asks.push(request.tokenLimit); return request.message === 'auto' ? { reply: 'auto', changes: {}, tokenLimit: 'auto' } : { reply: 'ok', changes: {}, tokenLimit: 30_000_000 }; };
  const got = [];
  const modal = card({ edit, onStart: (patch, models, sourceCheck, tokenLimit) => got.push(tokenLimit) });
  modal.setSuggestions({});
  await say(modal, '這本上限改 3000 萬');
  assert.equal(asks[0], undefined, 'automatic: no number sent');
  assert.equal(limitBox(modal).value, '3000'); assert.match(estimateText(modal), /約 3,000 萬 token（已含重試）$/);
  assert.equal(byCls(modal, 'vam-book-start-edited').length, 1, 'the chip');
  assert.equal(byCls(modal, 'vam-book-chat-undo').length, 1);
  byCls(modal, 'vam-book-chat-undo')[0].click();
  assert.equal(limitBox(modal).value, ''); assert.equal(byCls(modal, 'vam-book-start-edited').length, 0);
  await say(modal, '這本上限改 3000 萬');
  limitBox(modal).value = '700'; limitBox(modal).fire('input');
  assert.equal(byCls(modal, 'vam-book-start-edited').length, 0, 'a hand edit takes the chip away');
  byCls(modal, 'vam-book-chat-undo')[0].click();
  assert.equal(limitBox(modal).value, '700', 'undo keeps the hand edit');
  await say(modal, 'auto');
  assert.equal(asks[asks.length - 1], 7_000_000, 'the editor is told the current tokens');
  assert.equal(limitBox(modal).value, ''); assert.equal(byCls(modal, 'vam-book-start-edited').length, 1);
  startBtn(modal).click();
  assert.deepEqual(got, [undefined]);
});

// ---- Book length first, packet 6a: reader and reading time on top ----
const reading = modal => dom.findAll(modal.modalEl, i => i.tag === 'input' && i.attrs.type === 'radio' && i.attrs.name === 'vam-book-reading');
const readingNow = modal => reading(modal).findIndex(r => r.checked);
const customBox = modal => dom.find(modal.modalEl, i => i.tag === 'input' && i.attrs.id === 'vam-book-reading-custom');
const fitText = modal => byCls(modal, 'vam-book-start-fit')[0].text;
const pick = (modal, at) => { const r = reading(modal); r.forEach((x, i) => { x.checked = i === at; }); r[at].fire('change'); };
const startWith = (modal) => startBtn(modal).click();

test('length first: the reader and the reading time sit above the request box; 1 hour is preselected; four labelled radios in one group', () => {
  const modal = card({ cards: 24, edit: async () => ({ reply: 'ok', changes: {} }) });
  const order = dom.findAll(modal.modalEl, () => true);
  const at = pred => order.findIndex(pred);
  const iReader = at(i => i.tag === 'textarea' && i.attrs['aria-label'] === '讀者'), iGroup = at(i => i.attrs.role === 'radiogroup' && i.attrs['aria-labelledby'] === 'vam-book-reading-label');
  const iAsk = at(i => i.cls.includes('vam-book-start-ask')), iEst = at(i => i.cls.includes('vam-book-start-estimate'));
  assert.ok(iReader >= 0 && iReader < iGroup && iGroup < iAsk && iAsk < iEst, [iReader, iGroup, iAsk, iEst].join(','));
  assert.deepEqual(reading(modal).map(r => r.attrs.value), ['30', '60', '180', 'custom']);
  assert.equal(readingNow(modal), 1, '1 hour by default');
  assert.deepEqual(byCls(modal, 'vam-book-start-reading-option').map(l => l.children.at(-1).text), ['30 分鐘', '1 小時', '3 小時', '自訂'], 'each radio sits inside its own label');
  assert.ok(shown(reading(modal)[0]) && shown(customBox(modal)), 'on screen, outside the fold');
  assert.equal(customBox(modal).disabled, true, 'the number field waits until Custom is chosen');
  modal.close();
});

test('length first: a saved reading time is preselected (ready choice or custom with its number); the chat prefill wins; Start hands the minutes to onStart', () => {
  const got = [];
  const saved = card({ extra: { readingMinutes: 180 }, onStart: (p, m, s, l, minutes) => got.push(minutes) });
  assert.equal(readingNow(saved), 2); startWith(saved);
  const odd = card({ extra: { readingMinutes: 95 }, onStart: (p, m, s, l, minutes) => got.push(minutes) });
  assert.equal(readingNow(odd), 3, 'custom'); assert.equal(customBox(odd).value, '95'); assert.equal(customBox(odd).disabled, false); startWith(odd);
  const pre = card({ extra: { readingMinutes: 180, prefill: { reader: '常熬夜的上班族', minutes: 30 } }, settings: { reader: '舊讀者' }, onStart: (p, m, s, l, minutes) => got.push([minutes, p.reader]) });
  assert.equal(readingNow(pre), 0, 'the chat answer beats the saved time'); assert.equal(field(pre, '讀者').value, '常熬夜的上班族'); startWith(pre);
  const plain = card({ onStart: (p, m, s, l, minutes) => got.push(minutes) }); startWith(plain);
  assert.deepEqual(got, [180, 95, [30, '常熬夜的上班族'], 60]);
});

test('length first: a custom time outside 10-600 is held to the range visibly (the field shows the clamped number); an empty or unreadable field keeps the last good time', () => {
  const got = [];
  const modal = card({ onStart: (p, m, s, l, minutes) => got.push(minutes) });
  pick(modal, 3);
  const box = customBox(modal);
  assert.equal(box.disabled, false);
  const type1 = text => { box.value = text; box.fire('input'); box.fire('change'); };
  assert.equal(byCls(modal, 'vam-book-start-reading-hint')[0].text, '自訂可填 10 到 600 分鐘；超出會改成最接近的數。');
  type1('5'); assert.equal(box.value, '10');
  type1('9999'); assert.equal(box.value, '600'); assert.match(fitText(modal), /^全書最多約 150,000 字/);
  type1('120.6'); assert.equal(box.value, '121');
  type1(''); assert.equal(box.value, '121', 'empty goes back to the last good time');
  type1('abc'); assert.equal(box.value, '121');
  startWith(modal);
  assert.deepEqual(got, [121]);
});

test('length first: "about N cards fit" uses the usual card size (1500 字), says what the editor does and that left-out cards stay on the map; all fit = the short line', () => {
  const modal = card({ cards: 24 });
  pick(modal, 0);
  assert.equal(fitText(modal), '全書最多約 7,500 字。24 張卡大約放得下 5 張，企劃好會讓你看取捨（編輯會保留、合併或不放進）；沒放進的卡留在圖上。');
  pick(modal, 1); assert.match(fitText(modal), /^全書最多約 15,000 字。24 張卡大約放得下 10 張/);
  pick(modal, 2); assert.equal(fitText(modal), '全書最多約 45,000 字。24 張卡都放得下。');
  const fit = (...a) => JSON.parse(JSON.stringify(bundle.bookStartFit(...a)));
  assert.deepEqual(fit(30, 24, '字'), { total: 7500, fit: 5 });
  assert.deepEqual(fit(10, 24, 'words'), { total: 2300, fit: 2 });
  assert.deepEqual(fit(30, 2, '字'), { total: 7500, fit: 2 }, 'never more than the map has');
  bundle.setUiLanguage('en');
  const en = card({ cards: 24, extra: { unit: 'words' } });
  assert.match(fitText(en), /^The book has at most about 13,800 words\. About 15 of the 24 cards fit/);
  assert.match(fitText(en), /Cards left out stay on the map\.$/);
  bundle.setUiLanguage('zh-TW');
  modal.close();
});

test('length first: the cost line counts the cards the time holds, but calls and tokens follow the planned count (the most the floor allows); it changes with the time', () => {
  const modal = card({ cards: 24 });
  pick(modal, 0);
  const planned30 = Math.floor(7500 / 700) + 1;
  assert.match(estimateText(modal), /^約 5 張卡 · 製作約 \d+ 分鐘/, 'the shown count is the "about N fit" one');
  assert.ok(estimateText(modal).endsWith(`約 ${bundle.bookEstimatedTokens(planned30) / 10_000 | 0} 萬 token（已含重試）`.replace(/(\d)(?=(\d{3})+ )/g, '$1,')), estimateText(modal));
  const small = estimateText(modal);
  pick(modal, 2);
  assert.match(estimateText(modal), /^24 張卡 · 約 \d+ 分鐘/, 'all cards fit: the exact count, no "about"');
  assert.notEqual(estimateText(modal), small);
  const minutes = text => Number(/(?:製作約|約) (\d+) 分鐘/.exec(text)[1]);
  assert.ok(minutes(estimateText(modal)) > minutes(small));
  const at = box => limitBox(box).attrs.placeholder;
  pick(modal, 0); const placeholder30 = at(modal); pick(modal, 2);
  assert.notEqual(at(modal), placeholder30, 'the automatic limit follows the time');
  modal.close();
});

test('length first: the "smaller wins" line shows only while the per-chapter ceiling holds a number', () => {
  const modal = card({ settings: {} });
  const line = () => byCls(modal, 'vam-book-start-length-smaller')[0];
  assert.equal(line().text, '');
  type(modal, '每章最多字數', '不超過 1200 字'); assert.equal(line().text, '進階設定裡的每章最多字數也有填時，兩個限制取比較小的。');
  type(modal, '每章最多字數', ''); assert.equal(line().text, '');
  modal.close();
});

test('length first: the chief editor can set the time ("改成三小時"): it is told the current minutes, the radio moves, the chip shows, undo hands the old time back and keeps a later hand pick', async () => {
  const asks = [];
  const edit = async request => { asks.push(request.readingMinutes); return { reply: '好', changes: {}, readingMinutes: 180 }; };
  const got = [];
  const modal = card({ edit, onStart: (p, m, s, l, minutes) => got.push(minutes) });
  modal.setSuggestions({});
  await say(modal, '改成三小時');
  assert.deepEqual(asks, [60]);
  assert.equal(readingNow(modal), 2); assert.equal(byCls(modal, 'vam-book-start-edited').length, 1);
  byCls(modal, 'vam-book-chat-undo')[0].click();
  assert.equal(readingNow(modal), 1); assert.equal(byCls(modal, 'vam-book-start-edited').length, 0);
  await say(modal, '改成三小時');
  pick(modal, 0);
  assert.equal(byCls(modal, 'vam-book-start-edited').length, 0, 'a hand pick takes the chip away');
  byCls(modal, 'vam-book-chat-undo')[0].click();
  assert.equal(readingNow(modal), 0, 'undo keeps the later hand pick');
  startWith(modal);
  assert.deepEqual(got, [30]);
});

test('length first: the book settings view shows the run\'s reading time and points to stop and a new start for another length; a run without one keeps the old view', () => {
  const rows = modal => { modal.open(); return dom.texts(modal.modalEl); };
  const withTime = rows(new bundle.BookSettingsViewModal({}, { reader: 'r' }, 'summary', null, 90));
  assert.ok(withTime.includes('讀完時間') && withTime.includes('最多約 90 分鐘'));
  assert.ok(withTime.includes('要改，先按「停止」，再跟總編輯說。要改長度，先按「停止」，再按「重新設定再開始」並選時間。'));
  const old = rows(new bundle.BookSettingsViewModal({}, { reader: 'r' }, 'summary', null));
  assert.ok(!old.includes('讀完時間'));
  assert.ok(old.includes('要改，先按「停止」，再跟總編輯說。'));
});

test('length first: three languages carry the reading-time lines; the radio option has a focus ring and the on state in VAM-scoped CSS', () => {
  const keys = ['ui.book_reading_label', 'ui.book_reading_30', 'ui.book_reading_60', 'ui.book_reading_180', 'ui.book_reading_custom', 'ui.book_reading_custom_aria', 'ui.book_reading_range_hint', 'ui.book_start_length_smaller', 'ui.book_settings_view_reading', 'ui.book_settings_view_hint_length'];
  for (const lang of ['en', 'zh-CN', 'zh-TW']) { bundle.setUiLanguage(lang); for (const key of keys) assert.ok(bundle.t(key) && bundle.t(key) !== key, `${lang} ${key}`); }
  bundle.setUiLanguage('zh-TW');
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'styles.css'), 'utf8');
  assert.match(css, /\.vam-book-start-reading-option:focus-within \{ outline:/);
  assert.match(css, /\.vam-book-start-reading-option\.is-on \{/);
});

// ---- Book kinds, packet 5a: "which kind of book?" on the start card ----
const kinds = modal => dom.findAll(modal.modalEl, i => i.tag === 'input' && i.attrs.type === 'radio' && i.attrs.name === 'vam-book-kind');
const kindNow = modal => kinds(modal).findIndex(r => r.checked);
const pickKind = (modal, at) => { const r = kinds(modal); r.forEach((x, i) => { x.checked = i === at; }); r[at].fire('change'); };
const byId = (modal, id) => dom.find(modal.modalEl, i => i.attrs.id === id);

test('book kinds: a radio group "想做哪一種書？" sits above the reader and the reading time, outside the fold; 插圖書 is selected by default and the fit line is the old one', () => {
  const modal = card({ cards: 10, edit: async () => ({ reply: 'ok', changes: {} }) });
  const order = dom.findAll(modal.modalEl, () => true);
  const at = pred => order.findIndex(pred);
  const iKind = at(i => i.attrs.role === 'radiogroup' && i.attrs['aria-labelledby'] === 'vam-book-kind-label');
  const iReader = at(i => i.tag === 'textarea' && i.attrs['aria-label'] === '讀者'), iTime = at(i => i.attrs['aria-labelledby'] === 'vam-book-reading-label');
  assert.ok(iKind >= 0 && iKind < iReader && iReader < iTime, [iKind, iReader, iTime].join(','));
  assert.equal(byId(modal, 'vam-book-kind-label').text, '想做哪一種書？');
  assert.deepEqual(kinds(modal).map(r => r.attrs.value), ['illustrated', 'figures', 'atlas']);
  assert.equal(kindNow(modal), 0, '插圖書 by default');
  assert.ok(shown(kinds(modal)[0]));
  assert.deepEqual(byCls(modal, 'vam-book-kind-option').map(l => l.cls.includes('is-on')), [true, false, false]);
  assert.equal(fitText(modal), '全書最多約 15,000 字。10 張卡都放得下。', 'the old line, as in the mockup');
  modal.close();
});

test('book kinds: each radio is named by its kind and described by its line (aria-labelledby / aria-describedby point at real elements); the drawing is hidden from assistive technology; the radios are native, so the arrow keys move the choice', () => {
  const modal = card();
  const expected = [['插圖書', '文字說明，圖片幫忙。跟現在一樣。'], ['圖解書', '圖表和短文一起講，少了一邊就看不懂。'], ['圖集', '一張圖帶出一個想法，最後留一個問題給你。']];
  kinds(modal).forEach((radio, i) => {
    assert.equal(byId(modal, radio.attrs['aria-labelledby']).text, expected[i][0]);
    assert.equal(byId(modal, radio.attrs['aria-describedby']).text, expected[i][1]);
  });
  const ids = dom.findAll(modal.modalEl, i => i.attrs.id).map(i => i.attrs.id);
  assert.equal(new Set(ids).size, ids.length, 'every id on the card is unique');
  assert.equal(byCls(modal, 'vam-book-kind-pic').length, 3);
  for (const pic of byCls(modal, 'vam-book-kind-pic')) assert.equal(pic.attrs['aria-hidden'], 'true');
  assert.equal(new Set(kinds(modal).map(r => r.attrs.name)).size, 1, 'one native radio group');
  assert.ok(kinds(modal).every(r => r.parent.tag === 'label'), 'each radio sits inside its own label: a click on the words or the drawing picks it');
  assert.equal(dom.focusedNow().text, '取消', 'the keyboard still starts on Cancel');
  modal.close();
});

test('book kinds: a saved kind is selected when the card opens; an unknown value reads as 插圖書; Start hands the chosen kind as the last argument', () => {
  const got = [];
  const onStart = (...args) => got.push(args.at(-1));
  const saved = card({ extra: { kind: 'atlas' }, onStart });
  assert.equal(kindNow(saved), 2); startWith(saved);
  const odd = card({ extra: { kind: 'bogus' }, onStart });
  assert.equal(kindNow(odd), 0); startWith(odd);
  const changed = card({ extra: { kind: 'atlas' }, onStart });
  pickKind(changed, 1);
  assert.deepEqual(byCls(changed, 'vam-book-kind-option').map(l => l.cls.includes('is-on')), [false, true, false]);
  startWith(changed);
  const plain = card({ onStart }); startWith(plain);
  assert.deepEqual(got, ['atlas', 'illustrated', 'figures', 'illustrated']);
});

test('book kinds: the line under the reading time follows the kind: text share from the profile, "all fit" and "some fit", characters and words', () => {
  const share = kind => bundle.bookKindProfile(kind).textShare;
  const total = 15000;
  const num = kind => Math.floor(total * share(kind)).toLocaleString('en-US');
  const all = card({ cards: 10 });
  assert.equal(fitText(all), '全書最多約 15,000 字。10 張卡都放得下。');
  pickKind(all, 1);
  assert.equal(fitText(all), `全書文字最多約 ${num('figures')} 字，其餘時間看圖。10 張卡都放得下。`);
  assert.equal(fitText(all), '全書文字最多約 7,500 字，其餘時間看圖。10 張卡都放得下。', 'as in the mockup');
  pickKind(all, 2);
  assert.equal(fitText(all), '全書文字最多約 4,500 字，其餘時間看圖。10 張卡都放得下。', 'as in the mockup');
  pickKind(all, 0);
  assert.equal(fitText(all), '全書最多約 15,000 字。10 張卡都放得下。', 'back to the old line');
  all.close();
  const some = card({ cards: 24, extra: { kind: 'atlas', readingMinutes: 30 } });
  assert.equal(fitText(some), '全書文字最多約 2,250 字，其餘時間看圖。24 張卡大約放得下 5 張，企劃好會讓你看取捨（編輯會保留、合併或不放進）；沒放進的卡留在圖上。');
  some.close();
  const words = card({ cards: 24, extra: { kind: 'figures', unit: 'words', readingMinutes: 10 } });
  assert.match(fitText(words), /^全書文字最多約 [\d,]+ 個英文字，其餘時間看圖。24 張卡大約放得下 \d+ 張/);
  words.close();
  const wordsAll = card({ cards: 2, extra: { kind: 'atlas', unit: 'words' } });
  assert.match(fitText(wordsAll), /^全書文字最多約 [\d,]+ 個英文字，其餘時間看圖。2 張卡都放得下。$/);
  wordsAll.close();
  const mixed = card({ cards: 12 });
  pickKind(mixed, 1); pick(mixed, 0);
  assert.match(fitText(mixed), /^全書文字最多約 3,750 字/, 'a new reading time keeps the kind');
  mixed.close();
});

test('book kinds: the cost line and the automatic limit use the chosen kind (more calls for 圖解書 and 圖集); 插圖書 keeps today\'s numbers', () => {
  const modal = card({ cards: 10 });
  const tokensOf = text => Number(/約 ([\d,.]+) 萬 token/.exec(text)[1].replace(/,/g, ''));
  const planned = 10;
  const shownTokens = kind => tokensOf(`約 ${bundle.bookTokensNumber(bundle.bookEstimatedTokens(planned, kind))} 萬 token`);
  const plain = estimateText(modal), plainLimit = limitBox(modal).attrs.placeholder;
  assert.equal(tokensOf(plain), shownTokens(undefined));
  pickKind(modal, 1);
  assert.equal(tokensOf(estimateText(modal)), shownTokens('figures'));
  const figures = tokensOf(estimateText(modal));
  pickKind(modal, 2);
  assert.equal(tokensOf(estimateText(modal)), shownTokens('atlas'));
  const atlas = tokensOf(estimateText(modal));
  assert.ok(figures > atlas && atlas > tokensOf(plain), 'a 圖解書 chapter adds 4 calls (compose, re-ask and a check after each), a 圖集 chapter 3');
  pickKind(modal, 0);
  assert.equal(estimateText(modal), plain, 'back to the same line');
  assert.equal(limitBox(modal).attrs.placeholder, plainLimit);
  const est = kind => bundle.bookStartEstimate(10, 2, { plan: 'a', write: 'b', images: 'c', proof: 'd' }, undefined, undefined, kind);
  assert.deepEqual(JSON.parse(JSON.stringify(est(undefined))), JSON.parse(JSON.stringify(est('illustrated'))));
  assert.ok(est('figures').calls > est('atlas').calls && est('atlas').calls > est('illustrated').calls);
  assert.ok(est('atlas').seconds > est('illustrated').seconds && est('figures').seconds > est('illustrated').seconds);
  modal.close();
});

test('book kinds: the chief editor is told the kind the card holds now (read-only context), and the card does not change its kind from the editor\'s answer', async () => {
  const sent = [];
  const modal = card({ edit: async request => { sent.push(request.kind); return { reply: 'ok', changes: {}, kind: 'atlas' }; } });
  modal.setSuggestions(SUGGEST);
  await say(modal, '好');
  pickKind(modal, 1);
  await say(modal, '再');
  assert.deepEqual(sent, ['illustrated', 'figures']);
  assert.equal(kindNow(modal), 1, 'the editor cannot move the choice');
  modal.close();
});

test('book kinds: the settings view shows the run\'s kind (a run without one reads as 插圖書); no run, nothing is shown', () => {
  const rows = kind => { const m = new bundle.BookSettingsViewModal({}, { reader: 'r' }, 'summary', null, 90, kind); m.open(); return dom.texts(m.modalEl); };
  const atlas = rows('atlas');
  assert.ok(atlas.includes('書的種類') && atlas.includes('圖集'));
  assert.ok(rows('figures').includes('圖解書'));
  assert.ok(rows('illustrated').includes('插圖書'));
  assert.ok(!rows(undefined).includes('書的種類'));
});

test('book kinds: three languages carry the new lines; the choice has a focus ring, an on state and a narrow-window rule in VAM-scoped CSS made of plugin variables', () => {
  const keys = ['ui.book_kind_label', 'ui.book_kind_illustrated', 'ui.book_kind_illustrated_desc', 'ui.book_kind_figures', 'ui.book_kind_figures_desc', 'ui.book_kind_atlas', 'ui.book_kind_atlas_desc', 'ui.book_start_fit_all_looking_chars_0_1', 'ui.book_start_fit_all_looking_words_0_1', 'ui.book_start_fit_looking_chars_0_1_2', 'ui.book_start_fit_looking_words_0_1_2', 'ui.book_settings_view_kind'];
  for (const lang of ['en', 'zh-CN', 'zh-TW']) { bundle.setUiLanguage(lang); for (const key of keys) assert.ok(bundle.t(key) && bundle.t(key) !== key, `${lang} ${key}`); }
  bundle.setUiLanguage('en');
  assert.equal(bundle.t('ui.book_kind_label'), 'Which kind of book?');
  bundle.setUiLanguage('zh-TW');
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'styles.css'), 'utf8');
  assert.match(css, /\.vam-book-kind-option:focus-within \{ outline:/);
  assert.match(css, /\.vam-book-kind-option\.is-on \{/);
  const block = css.split('\n').filter(l => l.startsWith('.vam-book-kind')).join('\n');
  assert.doesNotMatch(block, /#[0-9a-f]{3,8}\b/i, 'no fixed colours: light and dark follow the theme');
  assert.match(block, /minmax\(0, 1fr\)/, 'the words column can shrink on a narrow window');
});
