'use strict';
// One entry for picture books: a sent message that names a book sets the book intent (typing alone does not); under it the chat
// builds the outline only and runs no research; a map that cannot become a book gets one line with the reason and the fix.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support.cjs');
const { load } = require('./support-replay.cjs');

const { buildMapChatContext } = load('core/map-chat-context.ts');
const { MapChatPanel } = S.load('experiences/visual-map/map-chat.ts', { obsidian: { ...S.obsidian, Keymap: {}, setIcon() {} } });
const { t } = load('i18n.ts');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

const outline = [{ id: 'r', title: 'Root', summary: '', parentId: null, depth: 0 }];
const input = (extra = {}) => ({ mapTitle: 'M', outline, selected: [], references: [], snippets: [], files: [], activeFile: null, history: [], ...extra });

function panel(ready) {
  const p = Object.create(MapChatPanel.prototype);
  Object.assign(p, { messages: [], chips: [], host: { startBook() {}, bookReady: () => (ready === 'ok' ? { ok: true } : { ok: false, reason: ready }) } });
  return p;
}
const reply = text => ({ role: 'assistant', text, lines: [{ status: 'done' }] });

test('typed intent: a sent message naming a book sets the intent and the offer appears', () => {
  for (const text of ['幫我做一本圖文書', '做繪本', '写一本书', '我要一本书', '做图文书', '做绘本', 'Make a Picture Book about tea', '我想做一本關於咖啡的圖文書',
    '我要一本圖文書', '給我一本繪本', '把這張圖整理成一本書', '轉成繪本', '出一本圖文書', 'Turn this map into a picture book']) {
    const p = panel('ok');
    p.noteSent(text);
    assert.equal(p.bookFlow.bookIntent, true, text);
    const answer = reply('done');
    p.offerBook(answer);
    assert.equal(answer.bookOffer, true, text);
  }
});

test('typed intent: research about books or picture books is research, not a book to make (live 2026-12-20: 研究台灣繪本產業)', () => {
  for (const text of ['研究台灣繪本產業', '研究圖文書市場', '推薦一本書', '圖文書是什麼？', 'Research the picture book market',
    '幫我做台灣繪本產業的研究', '研究繪本產業並寫一份報告', '繪本編輯這個職業', 'Research the picture book market and write a summary']) {
    const p = panel('ok');
    p.noteSent(text);
    assert.equal(p.bookFlow.bookIntent, false, text);
    assert.equal(p.bookOutline, false, `${text}: research is not skipped`);
  }
});

test('typed intent: the book example the chat offers, as sent in every language, still asks for a book', () => {
  for (const lang of ['zh-TW', 'zh-CN', 'en']) {
    const text = read(`i18n/${lang}.ts`).match(/"ui\.map_chat_example_book_prompt":\s*"([^"]+)"/)[1];
    const p = panel('ok');
    p.noteSent(text);
    assert.equal(p.bookFlow.bookIntent, true, `${lang}: ${text}`);
    p.noteSent(text.replace(/主題|主题|topic/, '台灣咖啡的歷史與產地'));
    assert.equal(p.bookFlow.bookIntent, true, `${lang}: a long topic`);
  }
});

test('typed intent: other text, or no send at all, leaves the intent off', () => {
  const p = panel('ok');
  p.noteSent('幫我整理這張圖');
  assert.equal(p.bookFlow.bookIntent, false);
  const answer = reply('done');
  p.offerBook(answer);
  assert.equal(answer.bookOffer, undefined);
  assert.equal(panel('ok').bookFlow.bookIntent, false, 'typing alone sets nothing');
});

test('typed intent: begin() of a user turn notes the text; an automatic round does not', () => {
  const src = read('experiences/visual-map/map-chat.ts');
  assert.match(src, /if \(!auto\) \{\s*this\.noteSent\(userText\);/);
});

test('bookOutline: the flag reaches the context json, absent otherwise', () => {
  assert.equal(JSON.parse(buildMapChatContext(input({ bookOutline: true })).json).bookOutline, true);
  assert.equal('bookOutline' in JSON.parse(buildMapChatContext(input()).json), false);
});

test('bookOutline: the outline-only research rule is in the prompt only under book intent', () => {
  const { mapChatStep } = load('core/steps/map-chat/step.ts');
  for (const [language, re] of [['zh-TW', /bookOutline[^\n]*(不要|絕不)[^\n]*research_standard/], ['en', /bookOutline[^\n]*never[^\n]*research_standard/i]]) {
    const render = extra => mapChatStep.render({ message: 'x', language, context: buildMapChatContext(input(extra)) });
    assert.match(render({ bookOutline: true }), re, language);
    assert.doesNotMatch(render(), /bookOutline/, language);
    assert.doesNotMatch(render({ bookOutline: false }), /bookOutline/, language);
  }
});

test('bookOutline: the view skips research_standard under it with a reason line, and sends the flag', () => {
  const view = `${read('experiences/visual-map/view.ts')}\n${read('experiences/visual-map/chat-request.ts')}\n${read('experiences/visual-map/chat-action-start.ts')}`;
  assert.match(view, /case "research_standard": \{\s*(\/\/[^\n]*\s*)?if \(this\.chat\?\.bookOutline\) return skipped\("ui\.map_chat_skip_book_outline"\);/);
  assert.match(view, /chat\.bookOutline \? \{ bookOutline: true \}/);
  for (const lang of ['zh-TW', 'zh-CN', 'en']) assert.match(read(`i18n/${lang}.ts`), /"ui\.map_chat_skip_book_outline":/);
});

test('refusal reason: not ready adds one line with the reason and the fix, per code', () => {
  const cases = { root: 'ui.book_refused_root', empty: 'ui.book_refused_empty', exists: 'ui.book_refused_exists' };
  for (const [code, key] of Object.entries(cases)) {
    const p = panel(code);
    p.bookFlow.bookIntent = true;
    const answer = reply('已建立大綱');
    p.offerBook(answer);
    assert.equal(answer.bookOffer, undefined, code);
    assert.ok(answer.text.startsWith('已建立大綱'), code);
    assert.ok(answer.text.endsWith(t(key)), code);
    assert.equal(p.bookFlow.bookIntent, false, code);
  }
});

test('refusal reason: the three texts say how to fix it in every language', () => {
  for (const lang of ['zh-TW', 'zh-CN', 'en']) {
    const src = read(`i18n/${lang}.ts`);
    const text = key => src.match(new RegExp(`"${key}":\\s*"([^"]+)"`))[1];
    assert.match(text('ui.book_refused_root'), /同一個最上層卡片|同一个最上层卡片|under one top-level card/, lang);
    assert.match(text('ui.book_refused_empty'), /章|chapter/i, lang);
    assert.match(text('ui.book_refused_exists'), /進度條|进度条|bar at the top/, lang);
  }
});

test('refusal reason: the host returns a reason code', () => {
  // The host's bookReady (in the view) answers with bookReadiness, which lives in book-start.ts.
  assert.match(read('experiences/visual-map/view.ts'), /bookReady: \(\) => bookReadiness\(this\.map\)/);
  const start = read('experiences/visual-map/book-start.ts');
  const at = start.indexOf('export function bookReadiness(');
  const body = start.slice(at, at + 900);
  for (const code of ['reason: "root"', 'reason: "empty"', 'reason: "exists"', 'ok: true']) assert.ok(body.includes(code), code);
});

test('refusal reason: several trees are no obstacle, a map without branches says "empty", a map with a book says "exists"', () => {
  const { bookReadiness } = S.load('experiences/visual-map/book-start.ts', { obsidian: { ...S.obsidian, Keymap: {}, setIcon() {} } });
  const at = (id, parentId, extra = {}) => ({ id, path: `${id}.md`, parentId, x: 0, y: 0, collapsed: false, ...extra });
  const two = [at('r', null), at('r1', 'r'), at('s', null), at('s1', 's')];
  const ready = (nodes, extra = {}) => { const r = bookReadiness(nodes && { nodes, ...extra }); return r.ok ? 'ok' : r.reason; };
  assert.equal(ready(two), 'ok');
  assert.equal(ready([at('r', null), at('s', null)]), 'empty');
  assert.equal(ready([]), 'empty');
  assert.equal(ready(null), 'empty');
  assert.equal(ready(two.slice(0, 2), { bookPipeline: { v: 99 } }), 'exists');
});

test('typed intent: the next manual send re-decides it from its own text', () => {
  const p = panel('ok');
  p.noteSent('做一本書');
  assert.equal(p.bookOutline, true);
  p.noteSent('幫我研究 X');
  assert.equal(p.bookOutline, false, 'research is no longer blocked');
  p.bookFlow.bookIntent = true; // an example click sets it; the send then re-decides from the text it carries
  p.noteSent('幫我研究 Y');
  assert.equal(p.bookOutline, false);
});
