// The start card (owner 2026-12-09: the "say it in a sentence or two" box is gone, the settings are always open, an empty field stays
// empty for the global plan, and reader and time asked in the map chat show as one summary line). Unit level on a stand-in DOM; the
// real look (open, focus, themes, languages, narrow window) is UI evidence.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const support = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { loadSource } = require('./support-replay.cjs');

class OptionStub { constructor(text, value) { const o = dom.element('option', { text }); o.optionValue = value; o.value = value; o.disabled = false; return o; } }
const bundle = loadSource(`
export { BookStartModal, BookSettingsViewModal, bookSettingsPatch, bookStartEstimate, bookStartEstimateText, bookStartFit, bookStartLonger } from "./experiences/visual-map/book-pipeline-start-modal";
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
const type = (modal, label, text) => { const f = field(modal, label); f.value = text; f.fire('input'); };
// Everything but the kind sits under "More settings" (owner 2026-12-22); the tests of those fields open it as the owner would.
const moreOf = modal => dom.find(modal.modalEl, i => i.tag === 'details');
const openMore = modal => { moreOf(modal).open = true; moreOf(modal).fire('toggle'); };
const card = ({ settings = {}, sourceCheck, tokenLimit, onStart = () => {}, cards = 3, extra = {}, folded = false } = {}) => {
  const modal = new bundle.BookStartModal({}, {
    cards, trialCards: 2,
    models: { plan: 'a', write: 'b', images: 'c', proof: 'd' },
    modelChoice: { options: () => ['a', 'b', 'c', 'd', 'e-opus'], label: x => `M-${x}` },
    settings,
    ...(sourceCheck ? { sourceCheck } : {}),
    ...(tokenLimit !== undefined ? { tokenLimit } : {}),
    ...extra,
    onStart
  });
  modal.open();
  if (!folded) openMore(modal);
  return modal;
};

test('start nl (owner 2026-12-22): the first screen asks for the kind of book only; reader, time, language and the whole-book settings fold into "More settings"; the four models too', () => {
  let opened = 0;
  const modal = card({ folded: true, extra: { onMoreOpen: () => opened++ } });
  assert.equal(dom.findAll(modal.modalEl, i => i.tag === 'details').length, 1);
  assert.equal(!!moreOf(modal).open, false);
  assert.ok(dom.texts(modal.modalEl).includes('更多設定（已預先選好，不用動也能開始）'));
  assert.ok(dom.texts(modal.modalEl).includes('AI 會企劃、寫作、找圖、校對每一章；第 1 章寫好後停下來給你看。'));
  assert.ok(byCls(modal, 'vam-book-kind').every(shown), 'the kind is on screen');
  assert.ok(shown(byCls(modal, 'vam-book-start-estimate')[0]), 'time and tokens too');
  const folded = dom.findAll(modal.modalEl, i => i.tag === 'textarea' || i.tag === 'select');
  assert.equal(folded.length, 10, 'the six fields and the four models');
  for (const el of folded) assert.ok(!shown(el));
  assert.equal(opened, 0, 'the grey suggestions cost a call: not before the fields are on screen');
  assert.equal(dom.focusedNow().text, '開始', 'the keyboard starts on Start');
  openMore(modal); openMore(modal);
  assert.equal(opened, 1);
  for (const el of folded) assert.ok(shown(el));
  modal.close();
});

test('start nl: the language and the reading time, fixed once the book starts, show beside Start; a press opens the field, and a change shows at once', () => {
  const got = [];
  const modal = card({ folded: true, extra: { language: 'zh-TW' }, onStart: (p, s, l, minutes, kind, language) => got.push([minutes, language]) });
  const values = () => byCls(modal, 'vam-book-start-value');
  assert.deepEqual(values().map(b => b.text), ['書的語言：繁體中文', '想讀：1 小時']);
  assert.ok(values().every(shown), 'on the first screen');
  const select = dom.find(modal.modalEl, i => i.tag === 'select' && i.attrs.id === 'vam-book-start-language');
  values()[0].click();
  assert.equal(moreOf(modal).open, true);
  assert.equal(dom.focusedNow(), select);
  select.value = 'en'; select.fire('change');
  assert.equal(values()[0].text, '書的語言：English');
  moreOf(modal).open = false;
  values()[1].click();
  assert.equal(moreOf(modal).open, true);
  assert.equal(dom.focusedNow(), reading(modal).find(r => r.checked));
  const half = reading(modal).find(r => r.attrs.value === '30');
  half.checked = true; half.fire('change');
  assert.equal(values()[1].text, '想讀：30 分鐘');
  startBtn(modal).click();
  assert.deepEqual(got, [[30, 'en']]);
});

test('start nl: "More settings" shows the model each step uses; a change on the spot keeps what is typed, moves the estimate and reaches Start only', () => {
  const got = [], models = { plan: 'a', write: 'b', images: 'c', proof: 'd' };
  const modal = card({ extra: { models }, onStart: (...args) => got.push([args[0].tone, args[6]]) });
  const list = step => dom.find(modal.modalEl, i => i.tag === 'select' && i.attrs.id === `vam-book-start-model-${step}`);
  assert.deepEqual(['plan', 'write', 'images', 'proof'].map(step => list(step).value), ['a', 'b', 'c', 'd']);
  for (const text of ['企劃', '寫作', '找圖', '校對']) assert.ok(dom.texts(byCls(modal, 'vam-book-start-models')[0]).includes(text), text);
  const tips = byCls(modal, 'vam-book-start-info');
  assert.deepEqual(tips.map(i => i.attrs['aria-label']), ['決定全書結構和每章講什麼，建議用最強的模型。', '寫每一章的正文，建議用強的模型。', '替每章找圖、挑圖，用快又省的模型就夠。', '檢查事實、來源和前後一致，用和寫作不同的模型比較抓得到錯。'], 'each step says what it does and how strong a model it needs');
  assert.ok(tips.every(i => i.attrs.tabindex === '0'), 'and the keyboard reaches it');
  const removed = [];
  tips[0].ownerDocument = { querySelectorAll: selector => [{ remove: () => removed.push(selector) }] };
  tips[0].fire('blur');
  assert.deepEqual(removed, ['.vam-book-start-tip'], 'the tip goes when the keyboard moves on, so it never covers the next lists');
  type(modal, '語氣', '手打語氣');
  const before = estimateText(modal), same = byCls(modal, 'vam-book-start-models-same')[0];
  assert.equal(same.text, '');
  const scrolls = [];
  same.scrollIntoView = options => scrolls.push(options.block);
  for (const step of ['write', 'proof']) { list(step).value = 'e-opus'; list(step).fire('change'); }
  assert.notEqual(estimateText(modal), before, 'a slower model takes longer');
  assert.equal(same.text, '校對和寫作用了同一個模型，換一個比較抓得到錯。');
  assert.deepEqual(scrolls, ['nearest'], 'the line is brought into sight when it appears, not before');
  assert.equal(field(modal, '語氣').value, '手打語氣');
  assert.equal(models.write, 'b', 'the caller\'s models are not touched: Cancel changes nothing');
  startBtn(modal).click();
  assert.deepEqual(JSON.parse(JSON.stringify(got)), [['手打語氣', { plan: 'a', write: 'e-opus', images: 'c', proof: 'e-opus' }]]);
});

test('start nl: "More settings" opens by itself when the book already holds a value of the owner\'s, so nothing is applied unseen', () => {
  for (const [name, input] of [['a setting', { settings: { tone: '輕鬆' } }], ['open sources', { sourceCheck: 'open' }], ['a token limit', { tokenLimit: 80_000_000 }], ['another reading time', { extra: { readingMinutes: 180 } }]]) {
    const modal = card({ ...input, folded: true });
    assert.equal(moreOf(modal).open, true, name);
    modal.close();
  }
  const usual = card({ extra: { readingMinutes: 60 }, folded: true });
  assert.equal(!!moreOf(usual).open, false, 'a saved hour is the ready value');
  usual.close();
});

test('start nl: blank means the chief editor decides: Start never writes a grey suggestion; hand edits and a cleared field are written, untouched fields are not', () => {
  const got = [];
  const modal = card({ settings: { reader: '原本的讀者', style: '原本的風格' }, onStart: patch => got.push({ patch }) });
  modal.setSuggestions(SUGGEST);
  assert.equal(field(modal, '學習目標').value, '', 'the suggestion is only a placeholder');
  assert.equal(field(modal, '學習目標').attrs.placeholder, SUGGEST.goal);
  type(modal, '語氣', '手打語氣');
  type(modal, '寫作風格', '');
  startBtn(modal).click();
  assert.equal(got.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(got[0].patch)), { tone: '手打語氣', style: null });
  assert.deepEqual(JSON.parse(JSON.stringify(bundle.bookSettingsPatch({}, { reader: '', goal: '', angle: '', tone: '', length: '', style: '' }))), {}, 'all blank: nothing is written');
});

test('start nl: while the suggestions load, the line says they become grey hints (not that they fill the fields)', () => {
  const modal = card();
  assert.ok(dom.texts(modal.modalEl).includes('AI 正在依主題想建議，好了會以灰字提示在空白的框裡'));
  modal.setSuggestions(null);
  assert.ok(!dom.texts(modal.modalEl).includes('AI 正在依主題想建議，好了會以灰字提示在空白的框裡'));
  modal.close();
});

test('start nl: reader and time answered in the map chat show as one summary line; 改 opens the two fields; the toolbar card keeps the fields', () => {
  const got = [];
  const asked = card({ folded: true, extra: { prefill: { reader: '進階的AI使用者', minutes: 15 } }, onStart: (p, s, l, minutes) => got.push([p.reader, minutes]) });
  const line = byCls(asked, 'vam-book-start-asked')[0];
  assert.equal(byCls(asked, 'vam-book-start-asked-text')[0].text, '給：進階的AI使用者');
  assert.deepEqual(byCls(asked, 'vam-book-start-value').map(b => b.text), ['想讀：15 分鐘'], 'the answered time shows beside Start, once');
  assert.ok(!shown(field(asked, '讀者')), 'the reader field is not asked again');
  assert.ok(!shown(reading(asked)[0]), 'nor the reading time');
  const change = dom.findAll(line, i => i.tag === 'button')[0];
  assert.equal(change.text, '改');
  change.click();
  assert.equal(byCls(asked, 'vam-book-start-asked').length, 0);
  assert.ok(shown(field(asked, '讀者')) && shown(reading(asked)[0]));
  assert.equal(field(asked, '讀者').value, '進階的AI使用者');
  startWith(asked);
  const byValue = card({ folded: true, extra: { prefill: { reader: '進階的AI使用者', minutes: 15 } } });
  byCls(byValue, 'vam-book-start-value')[0].click();
  assert.equal(byCls(byValue, 'vam-book-start-asked').length, 0, 'the reader field is open now: one reader on screen, not two');
  byValue.close();
  const blank = card({ extra: { prefill: { minutes: 30 } } });
  assert.equal(byCls(blank, 'vam-book-start-asked-text')[0].text, '給：由總編輯決定');
  blank.close();
  const toolbar = card();
  assert.equal(byCls(toolbar, 'vam-book-start-asked').length, 0);
  assert.ok(shown(field(toolbar, '讀者')) && shown(reading(toolbar)[0]));
  toolbar.close();
  assert.deepEqual(got, [['進階的AI使用者', 15]]);
  for (const lang of ['en', 'zh-CN']) { bundle.setUiLanguage(lang); for (const key of ['ui.book_start_asked_0', 'ui.book_start_asked_reader_blank', 'ui.book_start_asked_change']) assert.ok(bundle.t(key) && bundle.t(key) !== key, `${lang} ${key}`); }
  bundle.setUiLanguage('zh-TW');
});
test('start nl: the source check radio group sits after the whole-book settings (summary by default, hints, keyboard-reachable radios); a hand pick and Start hand it to onStart', () => {
  const got = [];
  const modal = card({ onStart: (patch, sourceCheck) => got.push(sourceCheck) });
  const group = dom.find(modal.modalEl, i => i.attrs.role === 'radiogroup' && i.attrs['aria-labelledby'] === 'vam-book-source-check-label');
  assert.ok(group, 'a radiogroup');
  assert.equal(group.attrs['aria-labelledby'], 'vam-book-source-check-label');
  assert.ok(shown(group));
  const order = dom.findAll(modal.modalEl, () => true);
  assert.ok(order.indexOf(field(modal, '學習目標')) < order.indexOf(group), 'after the whole-book settings');
  const radios = dom.findAll(modal.modalEl, i => i.tag === 'input' && i.attrs.type === 'radio' && i.attrs.name === 'vam-book-source-check');
  assert.deepEqual(radios.map(r => r.attrs.value), ['summary', 'open']);
  assert.deepEqual(radios.map(r => !!r.checked), [true, false], 'summary by default');
  assert.ok(dom.texts(modal.modalEl).includes('較快。用搜尋結果的摘要寫，搜尋看過的網址不另外標記。'));
  assert.ok(dom.texts(modal.modalEl).includes('較慢。引用的來源都先打開讀過，結論依原文寫。'));
  radios[1].checked = true; radios[1].fire('change');
  dom.findAll(modal.modalEl, i => i.tag === 'button').find(b => b.text === '開始').click();
  assert.deepEqual(got, ['open']);
});

test('start nl: a stored "open" shows checked and Start hands it on', () => {
  const got = [];
  const stored = card({ sourceCheck: 'open', onStart: (patch, sourceCheck) => got.push(sourceCheck) });
  assert.deepEqual(dom.findAll(stored.modalEl, i => i.tag === 'input' && i.attrs.type === 'radio' && i.attrs.name === 'vam-book-source-check').map(r => !!r.checked), [false, true], 'a stored open shows checked');
  dom.findAll(stored.modalEl, i => i.tag === 'button').find(b => b.text === '開始').click();
  assert.deepEqual(got, ['open']);
});

const limitBox = modal => dom.find(modal.modalEl, i => i.tag === 'input' && i.attrs.type === 'number' && i.attrs['aria-label'] === 'token 上限');
const estimateText = modal => byCls(modal, 'vam-book-start-estimate')[0].text;
const warnText = modal => byCls(modal, 'vam-book-start-limit-over')[0].text;
const startBtn = modal => dom.findAll(modal.modalEl, i => i.tag === 'button').find(b => b.text === '開始');

test('start nl: the token limit field, empty with the automatic limit as its placeholder; the cost line shows tokens and limit in 10-thousands, no call count; no warning while empty', () => {
  const modal = card();
  const box = limitBox(modal);
  assert.ok(box); assert.equal(box.value, ''); assert.equal(box.attrs.placeholder, '2,000', 'the automatic limit in 萬'); assert.equal(box.attrs.step, '100');
  dom.find(modal.modalEl, i => i.tag === 'details').open = true;
  assert.ok(shown(box));
  assert.match(estimateText(modal), /約 358 萬 token（估計值，不是上限）$/, 'automatic: the expected run (28 of the 68 bound calls, 51,100 tokens each, one hour for 3 cards), not the 20M floor');
  assert.ok(!/次/.test(estimateText(modal)), 'no call count');
  assert.equal(warnText(modal), '');
  assert.ok(dom.texts(modal.modalEl).includes('萬 token'));
  assert.ok(dom.texts(modal.modalEl).includes('空白＝跟著預估（預估已含重試，至少 2,000 萬）。填數字就用你的（100–50,000 萬）；用完會先停下來問你。'));
  modal.close();
});

test('start nl: typing a limit updates the cost line at once; the warning shows only when the typed limit is below the estimate; empty again is automatic; Start hands tokens (typed 10-thousands, held to 1M..500M) or undefined', () => {
  const got = [];
  const modal = card({ onStart: (patch, sourceCheck, tokenLimit) => got.push(tokenLimit) });
  const box = limitBox(modal);
  const set = text => { box.value = text; box.fire('input'); };
  const line = estimateText(modal);
  set('500'); assert.equal(estimateText(modal), line, 'the estimate does not follow the typed limit'); assert.equal(warnText(modal), '');
  set('200'); assert.equal(warnText(modal), '可能超過上限：到時會先停下來，你可以再加。');
  set('441'); assert.equal(warnText(modal), '可能超過上限：到時會先停下來，你可以再加。', '4,410,000 is below the estimate 4,420,000 (68 calls with retries)');
  set('442'); assert.equal(warnText(modal), '', '4,420,000 is not below the estimate: no warning');
  set('5'); assert.equal(warnText(modal), '可能超過上限：到時會先停下來，你可以再加。');
  set('99999999'); assert.equal(estimateText(modal), line);
  set('abc'); assert.equal(estimateText(modal), line, 'not a number reads as automatic');
  set(''); assert.equal(estimateText(modal), line); assert.equal(warnText(modal), '');
  set('3000'); startBtn(modal).click();
  assert.deepEqual(got, [30_000_000]);
  const bare = card({ onStart: (patch, sourceCheck, tokenLimit) => got.push(tokenLimit) });
  startBtn(bare).click();
  assert.deepEqual(got, [30_000_000, undefined], 'empty field: automatic, no number');
  const stored = card({ tokenLimit: 80_000_000, onStart: (patch, sourceCheck, tokenLimit) => got.push(tokenLimit) });
  assert.equal(limitBox(stored).value, '8000', 'a stored limit fills the field in 10-thousands');
  startBtn(stored).click();
  assert.equal(got[2], 80_000_000);
});

// ---- Book length first, packet 6a: reader and reading time on top ----
const reading = modal => dom.findAll(modal.modalEl, i => i.tag === 'input' && i.attrs.type === 'radio' && i.attrs.name === 'vam-book-reading');
const readingNow = modal => reading(modal).findIndex(r => r.checked);
const customBox = modal => dom.find(modal.modalEl, i => i.tag === 'input' && i.attrs.id === 'vam-book-reading-custom');
const fitText = modal => byCls(modal, 'vam-book-start-fit')[0].text;
const pick = (modal, at) => { const r = reading(modal); r.forEach((x, i) => { x.checked = i === at; }); r[at].fire('change'); };
const startWith = (modal) => startBtn(modal).click();

test('length first: the reader sits above the reading time under "More settings"; the estimate is in the action bar beside Start; 1 hour is preselected; four labelled radios in one group', () => {
  const modal = card({ cards: 24 });
  const order = dom.findAll(modal.modalEl, () => true);
  const at = pred => order.findIndex(pred);
  const iReader = at(i => i.tag === 'textarea' && i.attrs['aria-label'] === '讀者'), iGroup = at(i => i.attrs.role === 'radiogroup' && i.attrs['aria-labelledby'] === 'vam-book-reading-label');
  const iEst = at(i => i.cls.includes('vam-book-start-estimate'));
  assert.ok(iReader >= 0 && iReader < iGroup && iGroup < iEst, [iReader, iGroup, iEst].join(','));
  assert.ok(dom.find(modal.modalEl, i => i.cls.includes('vam-next-actions')).children.some(c => c.cls.includes('vam-book-start-estimate')), 'time and tokens stay on screen beside Start, whatever the scroll');
  assert.deepEqual(reading(modal).map(r => r.attrs.value), ['30', '60', '180', 'custom']);
  assert.equal(readingNow(modal), 1, '1 hour by default');
  assert.deepEqual(byCls(modal, 'vam-book-start-reading-option').map(l => l.children.at(-1).text), ['30 分鐘', '1 小時', '3 小時', '自訂'], 'each radio sits inside its own label');
  assert.ok(shown(reading(modal)[0]), 'on screen');
  assert.ok(customBox(modal).disabled && !shown(customBox(modal)), 'the number field shows only once Custom is chosen');
  modal.close();
});

test('length first: a saved reading time is preselected (ready choice or custom with its number); the chat prefill wins; Start hands the minutes to onStart', () => {
  const got = [];
  const saved = card({ extra: { readingMinutes: 180 }, onStart: (p, s, l, minutes) => got.push(minutes) });
  assert.equal(readingNow(saved), 2); startWith(saved);
  const odd = card({ extra: { readingMinutes: 95 }, onStart: (p, s, l, minutes) => got.push(minutes) });
  assert.equal(readingNow(odd), 3, 'custom'); assert.equal(customBox(odd).value, '95'); assert.ok(!customBox(odd).disabled && shown(customBox(odd))); startWith(odd);
  const pre = card({ extra: { readingMinutes: 180, prefill: { reader: '常熬夜的上班族', minutes: 30 } }, settings: { reader: '舊讀者' }, onStart: (p, s, l, minutes) => got.push([minutes, p.reader]) });
  assert.equal(readingNow(pre), 0, 'the chat answer beats the saved time'); assert.equal(field(pre, '讀者').value, '常熬夜的上班族'); startWith(pre);
  const plain = card({ onStart: (p, s, l, minutes) => got.push(minutes) }); startWith(plain);
  assert.deepEqual(got, [180, 95, [30, '常熬夜的上班族'], 60]);
});

test('length first: a custom time outside 10-600 is held to the range visibly (the field shows the clamped number); an empty or unreadable field keeps the last good time', () => {
  const got = [];
  const modal = card({ onStart: (p, s, l, minutes) => got.push(minutes) });
  pick(modal, 3);
  const box = customBox(modal);
  assert.equal(box.disabled, false);
  const type1 = text => { box.value = text; box.fire('input'); box.fire('change'); };
  assert.equal(byCls(modal, 'vam-book-start-reading-hint')[0].text, '自訂可填 10 到 600 分鐘；超出會改成最接近的數。');
  type1('5'); assert.equal(box.value, '10');
  type1('9999'); assert.equal(box.value, '600'); assert.equal(fitText(modal), '', 'it fits: nothing to say');
  type1('120.6'); assert.equal(box.value, '121');
  type1(''); assert.equal(box.value, '121', 'empty goes back to the last good time');
  type1('abc'); assert.equal(box.value, '121');
  startWith(modal);
  assert.deepEqual(got, [121]);
});

test('length first (owner 2026-12-09): every card stays; when the floor per card is more than the time holds, the line says how long the book will take; all fit = no line (owner 2026-12-23)', () => {
  const modal = card({ cards: 24 });
  pick(modal, 0);
  // 24 cards x 700 字 = 16,800 字 > 7,500: 30 x 16,800 / 7,500 = 67.2 -> 68 minutes.
  assert.equal(fitText(modal), '24 張卡全部放進書裡，每張寫短一點。但每張至少要有基本篇幅，全書會超過 7,500 字，大約要讀 68 分鐘。');
  assert.doesNotMatch(fitText(modal), /放得下 \d+ 張|不放進/);
  pick(modal, 2); assert.equal(fitText(modal), '');
  assert.equal(bundle.bookStartLonger(30, 24, '字', 7500), 68);
  assert.equal(bundle.bookStartLonger(180, 24, '字', 45000), undefined, 'the time holds every card');
  assert.equal(bundle.bookStartLonger(15, 34, '字', 3750), Math.ceil(15 * 34 * 700 / 3750), '34 cards at 15 minutes');
  bundle.setUiLanguage('en');
  const en = card({ cards: 24, extra: { unit: 'words' } });
  pick(en, 0);
  assert.match(fitText(en), /^All 24 cards stay in the book; each is kept shorter\. .* about \d+ minutes to read\.$/);
  bundle.setUiLanguage('zh-TW');
  modal.close();
});

test('length first: the card count stays whatever the time; cost, making time and tokens follow the reading time (revised 2026-12-09 rule, per BookMaster 2026-12-18)', () => {
  const modal = card({ cards: 24 });
  pick(modal, 0);
  const small = estimateText(modal);
  assert.match(small, /^約 \d+ 分鐘/, 'the time and tokens; the line above says how many cards');
  assert.match(small, /萬 token（估計值，不是上限）$/, small);
  const parts = text => { const m = /^約 (\d+) 分鐘 · 約 ([\d,]+) 萬 token/.exec(text); assert.ok(m, text); return { minutes: Number(m[1]), tokens: Number(m[2].replace(/,/g, '')) }; };
  const at = box => limitBox(box).attrs.placeholder;
  const placeholder30 = at(modal);
  pick(modal, 2);
  const long = estimateText(modal);
  assert.doesNotMatch(long, /張卡/, 'the line above the kinds says how many cards');
  const a = parts(small), b = parts(long);
  assert.ok(b.tokens > a.tokens && b.minutes > a.minutes, `3 hours costs more than 30 minutes: ${small} -> ${long}`);
  assert.ok(b.tokens / a.tokens <= 4.01, 'the length factor is capped at 4x');
  assert.equal(at(modal), placeholder30, 'the automatic limit is the upper bound: it counts every card, whatever the time');
  modal.close();
});

test('length first: the "smaller wins" line shows only while the per-chapter ceiling holds a number', () => {
  const modal = card({ settings: {} });
  const line = () => byCls(modal, 'vam-book-start-length-smaller')[0];
  assert.equal(line().text, '');
  type(modal, '每章最多字數', '不超過 1200 字'); assert.equal(line().text, '全書設定裡的「每章最多字數」也有填時，兩個限制取比較小的。');
  type(modal, '每章最多字數', ''); assert.equal(line().text, '');
  modal.close();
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

test('book kinds: a radio group "想做哪一種書？" sits above the reader and the reading time; 插圖書 is selected by default and the fit line is the old one', () => {
  const modal = card({ cards: 10 });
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
  assert.equal(fitText(modal), '', 'every card fits: no line');
  modal.close();
});

test('book kinds: each radio is named by its kind and described by its line (aria-labelledby / aria-describedby point at real elements); the drawing is hidden from assistive technology; the radios are native, so the arrow keys move the choice', () => {
  const modal = card();
  const expected = [['插圖書', '文字為主，圖片輔助說明。'], ['圖解書', '圖表和短文一起講，少了一邊就看不懂。'], ['圖集', '一張圖帶出一個想法，最後留一個問題給你。']];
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
  assert.equal(dom.focusedNow().text, '開始', 'the keyboard starts on Start');
  modal.close();
});

test('book kinds: a saved kind is selected when the card opens; an unknown value reads as 插圖書; Start hands the chosen kind as the last argument', () => {
  const got = [];
  const onStart = (...args) => got.push(args[4]);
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

test('book kinds: the line under the reading time follows the kind: text share from the profile, characters and words; no line when every card fits', () => {
  const all = card({ cards: 10 });
  for (const kind of [0, 1, 2]) {
    pickKind(all, kind);
    assert.equal(fitText(all), '', 'every card fits: no line, whatever the kind');
  }
  all.close();
  const some = card({ cards: 24, extra: { kind: 'atlas', readingMinutes: 30 } });
  // 24 x 700 字 = 16,800 > 7,500 (the floor holds each card's whole share, text and pictures): 30 x 16,800 / 7,500 = 68 minutes.
  assert.equal(fitText(some), '24 張卡全部放進書裡，每張寫短一點。但每張至少要有基本篇幅，文字會超過 2,250 字，全書大約要讀 68 分鐘。');
  some.close();
  const words = card({ cards: 24, extra: { kind: 'figures', unit: 'words', readingMinutes: 10 } });
  assert.match(fitText(words), /^24 張卡全部放進書裡，每張寫短一點。但每張至少要有基本篇幅，文字會超過 [\d,]+ 個英文字，全書大約要讀 \d+ 分鐘。$/);
  words.close();
  const wordsAll = card({ cards: 2, extra: { kind: 'atlas', unit: 'words' } });
  assert.equal(fitText(wordsAll), '');
  wordsAll.close();
  const mixed = card({ cards: 12 });
  pickKind(mixed, 1); pick(mixed, 0);
  assert.match(fitText(mixed), /文字會超過 3,750 字/, 'a new reading time keeps the kind (12 cards at 30 minutes: every card stays, the book is longer)');
  mixed.close();
});

test('book kinds: the cost line and the automatic limit use the chosen kind (more calls for 圖解書 and 圖集); 插圖書 keeps today\'s numbers', () => {
  const modal = card({ cards: 10 });
  const tokensOf = text => Number(/約 ([\d,.]+) 萬 token/.exec(text)[1].replace(/,/g, ''));
  const planned = 10;
  // The card shows the expected tokens (the bound's calls x 0.41 x 51,100), at the card's reading time (one hour, 10 cards).
  const shownTokens = kind => tokensOf(`約 ${bundle.bookTokensNumber(bundle.bookStartEstimate(planned, 2, undefined, undefined, { minutes: 60, unit: '字' }, kind).tokens)} 萬 token`);
  const plain = estimateText(modal), plainLimit = limitBox(modal).attrs.placeholder;
  assert.equal(tokensOf(plain), shownTokens(undefined));
  pickKind(modal, 1);
  assert.equal(tokensOf(estimateText(modal)), shownTokens('figures'));
  const figures = tokensOf(estimateText(modal));
  pickKind(modal, 2);
  assert.equal(tokensOf(estimateText(modal)), shownTokens('atlas'));
  const atlas = tokensOf(estimateText(modal));
  assert.ok(figures > atlas && atlas > tokensOf(plain), 'a 圖解書 chapter adds 5 calls (compose, re-ask, a check after each and of the drawn charts), a 圖集 chapter 3');
  pickKind(modal, 0);
  assert.equal(estimateText(modal), plain, 'back to the same line');
  assert.equal(limitBox(modal).attrs.placeholder, plainLimit);
  const est = kind => bundle.bookStartEstimate(10, 2, { plan: 'a', write: 'b', images: 'c', proof: 'd' }, undefined, undefined, kind);
  assert.deepEqual(JSON.parse(JSON.stringify(est(undefined))), JSON.parse(JSON.stringify(est('illustrated'))));
  assert.ok(est('figures').calls > est('atlas').calls && est('atlas').calls > est('illustrated').calls);
  assert.ok(est('atlas').seconds > est('illustrated').seconds && est('figures').seconds > est('illustrated').seconds);
  modal.close();
});

test('book kinds: the settings view shows the run\'s kind (a run without one reads as 插圖書); no run, nothing is shown', () => {
  const rows = kind => { const m = new bundle.BookSettingsViewModal({}, { reader: 'r' }, 'summary', null, 90, kind); m.open(); return dom.texts(m.modalEl); };
  const atlas = rows('atlas');
  assert.ok(atlas.includes('書的種類') && atlas.includes('圖集'));
  assert.ok(rows('figures').includes('圖解書'));
  assert.ok(rows('illustrated').includes('插圖書'));
  assert.ok(!rows(undefined).includes('書的種類'));
  const bad = rows('unreadable');
  assert.ok(bad.includes('書的種類') && bad.some(x => x.includes('讀不到')), 'a kind that cannot be read is said');
  assert.ok(!bad.includes('插圖書'), 'and never shown as 插圖書');
});

test('book kinds: three languages carry the new lines; the choice has a focus ring, an on state and a narrow-window rule in VAM-scoped CSS made of plugin variables', () => {
  const keys = ['ui.book_kind_label', 'ui.book_kind_illustrated', 'ui.book_kind_illustrated_desc', 'ui.book_kind_figures', 'ui.book_kind_figures_desc', 'ui.book_kind_atlas', 'ui.book_kind_atlas_desc', 'ui.book_start_fit_looking_chars_0_1_2', 'ui.book_start_fit_looking_words_0_1_2', 'ui.book_settings_view_kind'];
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

test('start: Enter starts the book, but not the Enter that opened the window (held or pressed twice); the mouse is never held back', async () => {
  let starts = 0;
  const modal = card({ folded: true, onStart: () => starts++ });
  const go = byCls(modal, 'vam-book-start-go')[0];
  let stopped = 0;
  go.fire('keydown', { repeat: true, preventDefault: () => stopped++ });
  go.fire('keydown', { repeat: false, preventDefault: () => stopped++ });
  assert.equal(stopped, 1, 'a held key never presses the button');
  go.fire('click', { detail: 0 });
  assert.equal(starts, 0);
  await new Promise(resolve => setTimeout(resolve, 510)); go.fire('click', { detail: 0 });
  assert.equal(starts, 1);
  const second = card({ folded: true, onStart: () => starts++ });
  byCls(second, 'vam-book-start-go')[0].fire('click', { detail: 1 });
  assert.equal(starts, 2, 'a mouse click right away counts');
});
