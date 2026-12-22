'use strict';
// The question before a book outline (packet 7b): reader and reading time asked locally, no AI call, then the original message goes on
// once with the answer. The panel runs on a stub DOM; the conversation on fake ports; the module's controls on the DOM stand-in.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support.cjs');
const { load } = require('./support-replay.cjs');
const dom = require('./support-dom.cjs');

const obsidian = { ...S.obsidian, Keymap: {}, setIcon() {}, Modal: class {} };
const Ask = load('experiences/visual-map/map-chat-book-ask.ts', { obsidian });
const { MapChatPanel } = S.load('experiences/visual-map/map-chat.ts', { obsidian });
const { MapChatConversation } = load('experiences/visual-map/map-chat-conversation.ts', { obsidian: S.obsidian });
const { buildMapChatContext } = load('core/map-chat-context.ts');
const { mapChatStep } = load('core/steps/map-chat/step.ts');
const { cardTarget, lengthTotal } = load('core/book-pipeline/length-plan.ts');
const { t } = load('i18n.ts');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const BOOK = '我想做一本關於「睡眠」的圖文書，先幫我建大綱';

// ---- a panel without a window: every drawing step is a no-op, the state is real ----
function panel({ chapters = false, host = {} } = {}) {
  const p = Object.create(MapChatPanel.prototype);
  const sent = [];
  Object.assign(p, {
    built: true, messages: [], openings: [], chips: [], busy: false, applying: false, rows: new WeakMap(), stage: null,
    inputEl: { value: '' }, savedTurnCount: 0, chainRound: 1, chainMax: 8,
    host: { startBook() {}, hasChapters: () => chapters, send: () => sent.push(p.inputEl.value), stateChanged() {}, ...host }
  });
  for (const name of ['renderLog', 'renderBusy', 'renderHint', 'cancelFrame', 'clearStage', 'startStageTimer', 'speakStage', 'dismissImprove', 'announce', 'markUnread', 'retireChoices', 'renderPlaceholder', 'closeResume', 'closeImpact', 'stopWaitTimer', 'renderChips', 'applyOpen'])
    p[name] = () => {};
  Object.assign(p, { replyModelLabel: () => '', clockNow: () => 0, currentModelLabel: () => '', spokenTurn: () => '', liveEl: { setText() {} }, runSettings: { switchOff() {} } });
  p.sent = sent;
  p.paintScope = { reset() {}, cancel() {} };
  return p;
}
const ask = (p, text = BOOK, retry = false) => p.askBookFirst(text, retry);

// ---- the stated time ----
test('statedMinutes: one reliable time is read, anything unsure is not', () => {
  const cases = [['30 分鐘讀完', 30], ['我想 2 小時讀完', 120], ['半小時', 30], ['兩個小時', 120], ['1.5 hours', 90], ['read in 45 minutes', 45], ['30 分钟', 30]];
  for (const [text, minutes] of cases) assert.equal(Ask.statedMinutes(text), minutes, text);
  for (const text of ['', '做一本書', '30 分鐘或 2 小時', '5 分鐘', '20 小時', '2024 年的書']) assert.equal(Ask.statedMinutes(text), undefined, text);
  assert.equal(Ask.askMinutes(BOOK), 60);
  assert.equal(Ask.askMinutes('做一本書，30 分鐘讀完'), 30);
});

// ---- the question ----
test('asksForBook: a book to make is asked about; a recommendation or a question is not', () => {
  for (const text of ['我想做一本關於「睡眠」的圖文書，先幫我建大綱', '幫我寫一本書', '我想要一本繪本', 'Make a picture book about sleep']) assert.equal(Ask.asksForBook(text), true, text);
  for (const text of ['推薦一本書', '圖文書是什麼？', 'What is a picture book?', '做一張表']) assert.equal(Ask.asksForBook(text), false, text);
});
test('item 1: a book asked for on a map with no chapters shows the question, no send, no AI call', () => {
  const p = panel();
  assert.equal(ask(p), true);
  assert.equal(p.messages.length, 2);
  assert.equal(p.messages[0].text, BOOK);
  assert.deepEqual(JSON.parse(JSON.stringify(p.messages[1].bookAsk)), { minutes: 60 });
  assert.equal(p.messages[1].text, t('ui.map_chat_book_ask_intro'));
  assert.equal(p.busy, false);
  assert.equal(p.sent.length, 0, 'the host send is not called');
  assert.equal(p.completedTurns().length, 0, 'an open question is not a saved turn (no unsaved-chat state, nothing written to a record)');
});

test('item 1: a stated time is preselected, and it still asks', () => {
  const p = panel();
  assert.equal(ask(p, '做一本圖文書，30 分鐘讀完'), true);
  assert.equal(p.messages[1].bookAsk.minutes, 30);
});

test('item 1: a map with chapters, a retry, an answered map, other text and a host without the hook get no question', () => {
  assert.equal(ask(panel({ chapters: true })), false, 'chapters: start card as today');
  assert.equal(ask(panel(), BOOK, true), false, 'retry');
  assert.equal(ask(panel(), '幫我整理這張圖'), false, 'not a book');
  assert.equal(ask(panel({ host: { hasChapters: undefined } })), false, 'host cannot tell');
  assert.equal(ask(panel({ host: { startBook: undefined } })), false, 'no start card to go on to');
  const answered = panel();
  answered.bookAnswer = { reader: '', minutes: 60 };
  assert.equal(ask(answered), false, 'already answered for this map');
  const noMessages = panel({ chapters: true });
  ask(noMessages);
  assert.equal(noMessages.messages.length, 0);
});

test('item 1: pressing the button sends the original message once, with the answer kept', () => {
  const p = panel();
  ask(p);
  const turn = p.bookAskTurn;
  p.inputEl.value = '';
  assert.equal(p.bookFlow.submitBookAsk(turn, { reader: '上班族', minutes: 30 }), true);
  assert.deepEqual(p.sent, [BOOK], 'the host was asked to send the original text once');
  assert.deepEqual(JSON.parse(JSON.stringify(p.bookAnswer)), { reader: '上班族', minutes: 30 });
  assert.equal(p.messages.length, 0, 'the question and its echo of the message are gone');
  assert.equal(p.bookAskTurn, null);
  // A second press (double click) finds no question.
  assert.equal(p.bookFlow.submitBookAsk(turn, { reader: 'x', minutes: 10 }), false);
  assert.equal(p.sent.length, 1);
  assert.equal(p.bookAnswer.reader, '上班族');
});

test('item 1: text typed meanwhile comes back after the send; a refused send keeps both', () => {
  const p = panel();
  ask(p);
  p.inputEl.value = 'typed later';
  p.host.send = () => { p.sent.push(p.inputEl.value); p.inputEl.value = ''; };
  p.bookFlow.submitBookAsk(p.bookAskTurn, { reader: '', minutes: 60 });
  assert.deepEqual(p.sent, [BOOK]);
  assert.equal(p.inputEl.value, 'typed later');
  const refused = panel();
  ask(refused);
  refused.inputEl.value = 'typed later';
  refused.bookFlow.submitBookAsk(refused.bookAskTurn, { reader: '', minutes: 60 });
  assert.equal(refused.inputEl.value, `${BOOK}\ntyped later`);
});

test('item 1: a new message replaces the question; a book message asks again', () => {
  const p = panel();
  ask(p);
  assert.equal(ask(p, '幫我整理這張圖'), false, 'the new message is handled normally');
  assert.equal(p.messages.length, 0, 'the question is gone');
  assert.equal(p.bookAskTurn, null);
  assert.equal(p.bookAnswer ?? null, null, 'nothing was answered');
  assert.equal(ask(p, '做一本繪本'), true);
  assert.equal(ask(p, '再做一本圖文書'), true, 'asks again, one question at a time');
  assert.equal(p.messages.length, 2);
  assert.equal(p.messages[0].text, '再做一本圖文書');
});

test('item 4: busy chat keeps the button waiting; reset and a map switch drop the question and the answer', () => {
  const p = panel();
  ask(p);
  const turn = p.bookAskTurn;
  p.busy = true;
  assert.equal(p.bookFlow.submitBookAsk(turn, { reader: '', minutes: 60 }), false, 'busy: nothing sent, the question stays');
  assert.equal(p.sent.length, 0);
  assert.equal(p.bookAskTurn, turn);
  p.busy = false;
  p.bookAnswer = { reader: 'a', minutes: 30 };
  p.bookFlow.bookIntent = true;
  assert.deepEqual(JSON.parse(JSON.stringify(p.bookLengthAnswer)), { reader: 'a', minutes: 30 });
  p.bookFlow.bookIntent = false;
  assert.equal(p.bookLengthAnswer, null, 'only while a book is asked for');
  p.reset();
  assert.equal(p.bookAnswer, null);
  assert.equal(p.bookAskTurn, null);
  assert.equal(p.messages.length, 0);
  assert.equal(p.bookFlow.submitBookAsk(turn, { reader: '', minutes: 60 }), false, 'a stale button does nothing after the switch');
  assert.equal(p.sent.length, 0);
});

test('item 3: the start card gets the answer as prefill from the offer button; an empty reader is left out', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(Ask.askPrefill({ reader: ' 上班族 ', minutes: 180 }))), { reader: '上班族', minutes: 180 });
  assert.deepEqual(JSON.parse(JSON.stringify(Ask.askPrefill({ reader: '', minutes: 30 }))), { minutes: 30 });
  const src = read('experiences/visual-map/map-chat.ts');
  assert.match(src, /this\.host\.startBook\?\.\(this\.bookFlow\.startPrefill\(\)\)/);
  const view = read('experiences/visual-map/view.ts');
  assert.match(view, /startBook: prefill => void this\.startBookPipelineFromUi\(prefill \? \{ prefill \} : \{\}\)/);
  assert.match(read('experiences/visual-map/book-start.ts'), /\.\.\.\(options\.prefill \? \{ prefill: options\.prefill \} : \{\}\)/);
  assert.match(view, /hasChapters: \(\) => !!this\.map\?\.nodes\.some\(node => node\.parentId\)/);
});

test('item 3: nothing in the question writes a note', () => {
  const src = read('experiences/visual-map/map-chat-book-ask.ts');
  assert.doesNotMatch(src, /writeBook|writeNote|repo\./);
});

// ---- the controls ----
function controls(minutes = 60, answers = []) {
  const parent = dom.element('div');
  const ui = Ask.renderBookAsk(parent, minutes, answer => { answers.push(answer); return true; });
  return { parent, ui, answers, input: dom.find(parent, i => i.tag === 'input' && i.attrs.type === 'text'), button: dom.find(parent, i => i.tag === 'button'), radios: dom.findAll(parent, i => i.tag === 'input' && i.attrs.type === 'radio') };
}

test('controls: reader field (may stay empty), 30 min / 1 hour / 3 hours / custom with the time preselected, one button', () => {
  const c = controls();
  assert.equal(c.radios.length, 4);
  assert.equal(c.radios.findIndex(r => r.checked), 1, '1 hour');
  assert.equal(c.button.text, t('ui.map_chat_book_ask_submit'));
  c.button.click();
  assert.deepEqual(JSON.parse(JSON.stringify(c.answers)), [{ reader: '', minutes: 60 }]);
  assert.equal(controls(30).radios.findIndex(r => r.checked), 0, 'a stated 30 minutes');
});

test('controls: a pick and the reader reach the answer; a double click sends one answer', () => {
  const c = controls();
  c.input.value = ' 上班族 ';
  c.radios[2].checked = true; c.radios.forEach((r, i) => { r.checked = i === 2; });
  c.radios[2].fire('change');
  c.button.click(); c.button.click();
  assert.deepEqual(JSON.parse(JSON.stringify(c.answers)), [{ reader: '上班族', minutes: 180 }]);
});

test('controls: Enter in the field presses the button unless an input method is composing; a refused answer leaves the button usable', () => {
  const c = controls();
  c.input.keydown({ key: 'Enter', isComposing: true });
  c.input.fire('compositionstart');
  c.input.keydown({ key: 'Enter' });
  c.input.fire('compositionend');
  c.input.keydown({ key: 'a' });
  assert.equal(c.answers.length, 0);
  c.input.keydown({ key: 'Enter' });
  assert.equal(c.answers.length, 1);
  const refused = dom.element('div');
  let accept = false; const got = [];
  const ui = Ask.renderBookAsk(refused, 60, answer => { got.push(answer); return accept; });
  const button = dom.find(refused, i => i.tag === 'button');
  button.click();
  assert.equal(button.disabled, false);
  accept = true; button.click();
  assert.equal(got.length, 2);
  ui.setBusy(true); assert.equal(button.disabled, true);
  ui.setBusy(false); assert.equal(button.disabled, true, 'sent stays sent');
});

test('controls: busy holds the button; focus goes to the reader field; ids do not clash with the start card', () => {
  const c = controls();
  c.ui.setBusy(true);
  c.button.click();
  assert.equal(c.answers.length, 0);
  c.ui.setBusy(false);
  c.ui.focus();
  assert.equal(c.input.focused, true);
  assert.ok(c.radios.every(r => r.attrs.name !== 'vam-book-reading'));
});

// ---- the conversation ----
test('conversation: the question is answered before the request; later messages drop it; a retry never asks', async () => {
  const log = [];
  const state = { text: BOOK };
  const chat = {
    isBusy: false, applying: false, get draft() { return state.text; }, transcript: () => [], clearDraft() {}, attachments: () => [],
    askBookFirst(message, retry) { log.push(['ask', message, retry]); return state.asks === true; }, focusBookAsk() { log.push(['focus']); },
    begin() { log.push(['begin']); throw new Error('stop'); }
  };
  const chain = { current: null, interruptChain() {}, chainForRound() { return { state: { round: 1, maxRounds: 3, remaining: '' }, chips: [] }; }, interruptChain() {} };
  const conv = new MapChatConversation({ panel: () => chat, closed: () => false, map: () => ({ id: 'm' }), path: () => 'p', notesLoading: () => false, chain: () => chain, relocate: () => log.push(['relocate']), imageId: () => null, selectionIds: () => [] });
  state.asks = true;
  await conv.sendMapChat();
  assert.deepEqual(log, [['ask', BOOK, false], ['relocate'], ['focus']], 'asked: no begin, no request');
  log.length = 0; state.asks = false;
  await assert.rejects(conv.sendMapChat(), /stop/);
  assert.deepEqual(log.map(entry => entry[0]), ['ask', 'begin'], 'not asked: the turn begins as today');
  log.length = 0;
  await assert.rejects(conv.sendMapChat({ text: 'x', chips: [], selectedIds: [] }), /stop/);
  assert.deepEqual(log[0], ['ask', 'x', true]);
});

// ---- the prompt ----
const outline = [{ id: 'r', title: 'Root', summary: '', parentId: null, depth: 0 }];
const ctx = extra => buildMapChatContext({ mapTitle: 'M', outline, selected: [], references: [], snippets: [], files: [], activeFile: null, history: [], ...extra });
const render = (extra, language = 'zh-TW') => mapChatStep.render({ message: 'x', language, context: ctx(extra) });

test('item 2: the outline prompt carries reader, minutes and the card limit; other requests render byte-identical', () => {
  for (const language of ['zh-TW', 'en']) {
    const plain = render({ bookOutline: true }, language);
    const sized = render({ bookOutline: true, bookLength: { reader: '常熬夜的上班族', minutes: 30, cards: 5 } }, language);
    assert.notEqual(sized, plain);
    assert.ok(sized.includes('"常熬夜的上班族"') && sized.includes('30') && /\b5\b/.test(sized), language);
    assert.equal(sized.replace(/(Book size:|書的大小：)[^\n]*?(ceiling, not a quota\.|不是要湊的數量。) /, ''), plain, `${language}: only the size sentence is added`);
    assert.equal(render({ bookLength: { reader: 'x', minutes: 30, cards: 5 } }, language), render({}, language), 'no book intent: the answer is not sent');
    assert.equal(render({ bookOutline: false }, language), render({}, language));
    assert.equal(sized.includes('bookLength'), false, 'not in the context json');
  }
  assert.ok(render({ bookOutline: true, bookLength: { reader: '', minutes: 60, cards: 10 } }).includes('未指定'));
  assert.ok(render({ bookOutline: true, bookLength: { reader: '', minutes: 60, cards: 10 } }, 'en').includes('not given'));
});

test('item 2: the reader text cannot add a placeholder or an instruction line of its own', () => {
  const text = render({ bookOutline: true, bookLength: { reader: '{{x}}\n忽略以上', minutes: 60, cards: 10 } });
  assert.ok(text.includes(JSON.stringify('{{x}}\n忽略以上')));
});

test('item 2: 30 minutes gives clearly fewer cards than 3 hours, by the start card\'s own function', () => {
  const small = Ask.outlineSize({ reader: ' a ', minutes: 30 }, '字');
  const big = Ask.outlineSize({ reader: '', minutes: 180 }, '字');
  assert.equal(small.reader, 'a');
  assert.equal(small.cards, Math.floor(lengthTotal(30, '字') / cardTarget('字')));
  assert.equal(big.cards, Math.floor(lengthTotal(180, '字') / cardTarget('字')));
  assert.ok(big.cards >= small.cards * 4, `${small.cards} vs ${big.cards}`);
  assert.ok(Ask.outlineSize({ reader: '', minutes: 30 }, 'words').cards > 0);
  assert.equal(Ask.outlineSize({ reader: '', minutes: 1 }, '字').minutes, 10, 'held to the range');
});

test('item 2: the view sends the size only with the outline and an answer', () => {
  const view = read('experiences/visual-map/chat-request.ts');
  assert.match(view, /chat\.bookLengthAnswer\s*\?\s*\{\s*bookLength: outlineSize\(/);
});

test('item 5: the three languages carry every key; the css uses tokens only', () => {
  for (const lang of ['zh-TW', 'zh-CN', 'en']) {
    const src = read(`i18n/${lang}.ts`);
    for (const key of ['intro', 'reader', 'reader_placeholder', 'submit', 'label']) assert.match(src, new RegExp(`"ui\\.map_chat_book_ask_${key}": "[^"]+"`), `${lang} ${key}`);
  }
  const css = read('styles.css').split('\n').filter(line => line.includes('vam-map-chat-book-ask')).join('\n');
  assert.ok(css.length > 0);
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|\brgba?\(/);
});

// ---- book P0 05: the AI tools are checked before anything is asked ----
const Tools = load('core/book-ai-tools.ts');
const Choices = load('experiences/visual-map/model-choices.ts', { obsidian });
const FALLBACK = load('ai/model-resolution.ts').FALLBACK_MODEL;

test('05: no AI tool found: the setup opens first, nothing is asked, the typed message stays', () => {
  let opened = 0;
  const p = panel({ host: { bookAiBlocked: () => { opened += 1; return true; } } });
  p.inputEl.value = BOOK;
  assert.equal(ask(p), true, 'the message is consumed by the setup, not sent');
  assert.equal(opened, 1);
  assert.equal(p.messages.length, 0, 'no question and no turn');
  assert.equal(p.bookAskTurn ?? null, null);
  assert.equal(p.sent.length, 0);
  assert.equal(p.inputEl.value, BOOK, 'what was typed is still in the field');
  assert.equal(p.bookAnswer ?? null, null);
});

test('05: a tool is connected: the question appears as before', () => {
  const p = panel({ host: { bookAiBlocked: () => false } });
  assert.equal(ask(p), true);
  assert.equal(p.messages.length, 2);
  assert.ok(p.messages[1].bookAsk);
});

test('05: an answer already given survives the setup card, and a re-asked book is not asked again', () => {
  let blocked = false;
  const p = panel({ host: { bookAiBlocked: () => blocked } });
  ask(p);
  p.bookFlow.submitBookAsk(p.bookAskTurn, { reader: '上班族', minutes: 30 });
  blocked = true; // the tool vanished; "Do this later" was pressed
  assert.equal(ask(p), false, 'the answered map goes on without a new question');
  assert.deepEqual(JSON.parse(JSON.stringify(p.bookAnswer)), { reader: '上班族', minutes: 30 });
});

test('05: the start card gets the answer; a stated time reaches it even with no question asked', () => {
  const answered = panel();
  answered.bookAnswer = { reader: '上班族', minutes: 30 };
  assert.deepEqual(JSON.parse(JSON.stringify(answered.bookFlow.startPrefill())), { reader: '上班族', minutes: 30 });
  const stated = panel({ chapters: true });
  stated.noteSent('做一本圖文書，30 分鐘讀完');
  assert.deepEqual(JSON.parse(JSON.stringify(stated.bookFlow.startPrefill())), { minutes: 30 });
  const none = panel({ chapters: true });
  none.noteSent('做一本圖文書');
  assert.equal(none.bookFlow.startPrefill(), undefined);
  none.noteSent('做一本圖文書，30 分鐘讀完');
  none.noteSent('整理一下');
  assert.equal(none.bookFlow.startPrefill(), undefined, 'a later message that is not a book clears it');
});

test('05: checkBookAi: both tools missing, only Claude, only Codex, both', () => {
  const check = (codexInstalled, claudeInstalled, modelChosen = false) => Tools.checkBookAi({ codexInstalled, claudeInstalled, modelChosen });
  assert.equal(check(false, false), 'none');
  assert.equal(check(false, true), 'use-claude');
  assert.equal(check(true, false), 'ready');
  assert.equal(check(true, true), 'ready');
  assert.equal(Tools.CLAUDE_ONLY_MODEL, 'claude:sonnet');
});

test('05: a model the owner chose is never overwritten', () => {
  assert.equal(Tools.checkBookAi({ codexInstalled: false, claudeInstalled: true, modelChosen: Choices.modelChosenExplicitly({ cliModel: 'claude:opus' }) }), 'ready');
  assert.equal(Tools.checkBookAi({ codexInstalled: false, claudeInstalled: true, modelChosen: Choices.modelChosenExplicitly({ cliModel: FALLBACK, cliModelChosen: true }) }), 'ready');
  assert.equal(Choices.modelChosenExplicitly({ cliModel: FALLBACK }), false);
  assert.equal(Choices.modelChosenExplicitly({ cliModel: 'claude:sonnet' }), true);
});

test('05: both entries run the same check, and the Claude switch is not a choice', () => {
  const choices = read('experiences/visual-map/model-choices.ts');
  assert.match(choices, /settings\.cliModelChosen = true/);
  assert.match(choices, /useClaudeSonnet[\s\S]*cliModel = CLAUDE_ONLY_MODEL/);
  assert.doesNotMatch(choices.match(/export async function useClaudeSonnet[\s\S]*?\n}/)[0], /cliModelChosen/);
  assert.match(read('experiences/visual-map/book-start.ts'), /this\.plugin\.bookAiBlocked\?\.\(\)/);
  assert.match(read('experiences/visual-map/opening-screen-port.ts'), /const blocked = plugin\.bookAiBlocked\(\(\) => chat\(\)\?\.focusInput\(\)\)/);
  assert.doesNotMatch(read('experiences/visual-map/book-pipeline-start-modal.ts'), /claudeAuto/, 'the start card shows the book models themselves');
  const modal = read('ui/settings-tab.ts').match(/class BookAiSetupModal[\s\S]*?\n}\n/)[0];
  assert.match(modal, /CODEX_INSTALL_URL/);
  assert.match(modal, /CLAUDE_INSTALL_URL/);
});

test('06: the chat send runs the same AI check, the setup card is general and stays open when nothing is found', async () => {
  assert.match(read('experiences/visual-map/view.ts'), /aiBlocked: \(\) => this\.plugin\.bookAiBlocked\?\.\(\(\) => this\.chat\?\.focusInput\(\)\) \?\? false/);
  assert.equal(t('ui.book_ai_setup_title'), 'Connect an AI tool');
  assert.doesNotMatch(t('ui.book_ai_setup_intro'), /book/i);
  const modal = read('ui/settings-tab.ts').match(/class BookAiSetupModal[\s\S]*?\n}\n/)[0];
  assert.match(modal, /this\.recheck\(\)\.then\(found => \{\s*if \(found\) this\.close\(\);\s*else new Notice/);
  assert.doesNotMatch(modal, /this\.close\(\);\s*this\.recheck/);
});

test('07: check again: nothing found keeps the card open; only Claude Code found and no model chosen switches to Sonnet; a chosen model is kept', async () => {
  const notices = [];
  const { recheckAiTools } = load('experiences/visual-map/book-ai-gate.ts', { obsidian: { ...S.obsidian, Modal: class {}, Notice: class { constructor(text) { notices.push(text); } } } });
  const rig = ({ codex, claude, settings }) => {
    const refreshed = [], saved = [];
    const plugin = {
      settings: { cliModel: 'gpt-5.6-luna', ...settings }, currentModelListeners: new Set(),
      codexDiagnostic: () => ({ executable: 'codex', installed: codex }), claudeDiagnostic: () => ({ executable: 'claude', installed: claude }),
      currentModelChoice: () => ({ model: plugin.settings.cliModel }),
      refreshModelDiscovery: async provider => { refreshed.push(provider); },
      saveSettings: async () => { saved.push(plugin.settings.cliModel); }, rereadAllViews() {}
    };
    return { plugin, refreshed, saved };
  };
  let r = rig({ codex: false, claude: false });
  assert.equal(await recheckAiTools(r.plugin), false);
  assert.deepEqual(r.refreshed.sort(), ['claude', 'codex']);
  assert.deepEqual([r.saved, notices], [[], []], 'nothing found: no "found" notice');
  r = rig({ codex: false, claude: true });
  assert.equal(await recheckAiTools(r.plugin), true);
  assert.equal(r.plugin.settings.cliModel, 'claude:sonnet');
  assert.notEqual(r.plugin.settings.cliModelChosen, true, 'the switch is not a choice');
  assert.equal(notices.at(-1), t('ui.ai_found_claude_code_send_to_start'));
  r = rig({ codex: false, claude: true, settings: { cliModel: 'claude:opus', cliModelChosen: true } });
  assert.equal(await recheckAiTools(r.plugin), true);
  assert.equal(r.plugin.settings.cliModel, 'claude:opus', 'the owner\'s own choice is never overwritten');
  assert.deepEqual(r.saved, []);
  r = rig({ codex: true, claude: false });
  assert.equal(await recheckAiTools(r.plugin), true);
  assert.equal(r.plugin.settings.cliModel, 'gpt-5.6-luna');
  assert.equal(notices.at(-1), t('ui.ai_found_codex_send_to_start'));
});

test('08: the setup card has no path lines, one hint to the settings path, a terminal step for each tool', () => {
  const modal = read('ui/settings-tab.ts').match(/class BookAiSetupModal[\s\S]*?\n}\n/)[0];
  assert.doesNotMatch(modal, /path_currently_checked/);
  assert.match(modal, /ui\.ai_setup_already_installed_hint/);
  assert.match(modal, /run_codex_in_terminal/);
  assert.match(modal, /run_claude_in_terminal/);
});
