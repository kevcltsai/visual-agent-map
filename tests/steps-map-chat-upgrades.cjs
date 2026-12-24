'use strict';
// Upgrade offers (map-chat v40): after a tree is built, the reply may carry 1-3 `upgrades` ({label, message}). The parser keeps at
// most three that have both fields, and none while the reply still leaves work in "remaining". Nothing is applied: the panel shows
// them as buttons and a click sends the message (tests/suites/map-chat.cjs).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, plain } = require('./support.cjs');

const { parseMapChat, MAP_CHAT_SCHEMA, MAP_CHAT_UPGRADE_LIMIT } = load('core/steps/map-chat/step.ts');
const ctx = { nodeIds: ['r'], refIds: [], parents: {} };
const parse = (upgrades, remaining = '') => plain(parseMapChat(JSON.stringify({ reply: 'ok', actions: [], remaining, upgrades }), ctx));
const offer = (label, message) => ({ label, message });

test('upgrades: valid offers are kept in order as a top-level field, at most three', () => {
  assert.equal(MAP_CHAT_UPGRADE_LIMIT, 3);
  const result = parse([offer('補章節銜接（推薦）', '幫每章結尾補一段引到下一章'), offer('b', 'B'), offer('c', 'C'), offer('d', 'D')]);
  assert.deepEqual(result.upgrades, [offer('補章節銜接（推薦）', '幫每章結尾補一段引到下一章'), offer('b', 'B'), offer('c', 'C')]);
  assert.deepEqual(result.actions, []);
});

test('upgrades: an offer without a label or a message, or not an object, is dropped; text is squeezed to one line and cut', () => {
  const result = parse([offer('', 'x'), offer('y', '  '), 'z', null, offer(' a\n b ', 'm\n\nn'), offer('長'.repeat(60), 'x'.repeat(600))]);
  assert.deepEqual(result.upgrades.map(u => u.label), ['a b', '長'.repeat(40)]);
  assert.deepEqual(result.upgrades.map(u => u.message.length), [3, 500]);
  assert.equal(result.upgrades[0].message, 'm n');
});

test('upgrades: none while work is left in "remaining", and absent when none is usable or the field is missing', () => {
  assert.equal(parse([offer('a', 'A')], '依研究補子議題').upgrades, undefined);
  assert.equal(parse([offer('', '')]).upgrades, undefined);
  assert.equal(parse('not a list').upgrades, undefined);
  assert.equal(plain(parseMapChat(JSON.stringify({ reply: 'ok', actions: [], remaining: '' }), ctx)).upgrades, undefined);
});

test('upgrades: the schema allows the field, and both prompts describe it', () => {
  assert.deepEqual(plain(MAP_CHAT_SCHEMA.properties.upgrades.items.required), ['label', 'message']);
  for (const file of ['prompt.zh.md', 'prompt.en.md']) {
    const text = fs.readFileSync(path.join(__dirname, '..', 'core/steps/map-chat', file), 'utf8');
    assert.match(text, /"upgrades"/, file);
  }
});

// The recommendation sentence is the program's, not the model's: a reply with upgrades and no recommendation gets one from upgrades[0].
const { mapChatStep } = load('core/steps/map-chat/step.ts');
const parseIn = (language, reply, upgrades) =>
  plain(mapChatStep.parse(JSON.stringify({ reply, actions: [], remaining: '', ...(upgrades === undefined ? {} : { upgrades }) }), { language, context: ctx }));
const two = [offer('補章節銜接', '幫每章結尾補一段'), offer('加反方證據', '補反方')];

test('upgrades: a reply without a recommendation gets one sentence naming upgrades[0]', () => {
  assert.equal(parseIn('zh-TW', '已建好。', two).reply, '已建好。建議先做「補章節銜接」。');
  assert.equal(parseIn('zh-CN', '已建好。', two).reply, '已建好。建议先做“補章節銜接”。');
  assert.equal(parseIn('en', 'Built.', [offer('Link chapters', 'x')]).reply, 'Built. I suggest starting with "Link chapters".');
});

test('upgrades: a reply that already recommends is left alone', () => {
  assert.equal(parseIn('zh-TW', '已建好，推薦先補章節銜接。', two).reply, '已建好，推薦先補章節銜接。');
  assert.equal(parseIn('en', 'Built. I recommend linking chapters first.', [offer('Link chapters', 'x')]).reply, 'Built. I recommend linking chapters first.');
});

test('upgrades: no upgrades, an empty list, or work left in "remaining" leaves the reply unchanged', () => {
  assert.equal(parseIn('zh-TW', '已建好。').reply, '已建好。');
  assert.equal(parseIn('zh-TW', '已建好。', []).reply, '已建好。');
  assert.equal(plain(mapChatStep.parse(JSON.stringify({ reply: '先做這些。', actions: [], remaining: '再補', upgrades: two }), { language: 'zh-TW', context: ctx })).reply, '先做這些。');
});

test('upgrades: topic words and other phrasings do not decide it; unsupported languages and a missing full stop are handled', () => {
  assert.equal(parseIn('zh-TW', '已建好推薦系統的樹。', two).reply, '已建好推薦系統的樹。建議先做「補章節銜接」。');
  assert.equal(parseIn('en', 'I built the suggestions list.', [offer('Link chapters', 'x')]).reply, 'I built the suggestions list. I suggest starting with "Link chapters".');
  assert.equal(parseIn('zh-TW', '已建好', two).reply, '已建好。建議先做「補章節銜接」。');
  assert.equal(parseIn('zh-TW', '建議你先補章節銜接。', two).reply, '建議你先補章節銜接。');
  assert.equal(parseIn('zh-TW', '先補章節銜接最有用。', two).reply, '先補章節銜接最有用。');
  assert.equal(parseIn('zh-CN', '已建好。', [offer('补章节衔接', 'x')]).reply, '已建好。建议先做“补章节衔接”。');
  assert.equal(parseIn('same-as-input', '已建好。', two).reply, '已建好。');
  assert.equal(parseIn('ja', '作成しました。', two).reply, '作成しました。');
});

// Default upgrades: a finished new tree (no `remaining`, changes requested, a new root and at least five add_child) whose reply carries no
// usable `upgrades` gets two offers from a fixed list chosen by the tree's kind, then the usual recommendation sentence.
const tree = (n = 6) => [
  { kind: 'add_child', parentId: '', ref: 'a', title: '根', summary: 's' },
  ...Array.from({ length: n - 1 }, (_, i) => ({ kind: 'add_child', parentId: 'new:a', ref: `n${i}`, title: `子${i}`, summary: 's' }))
];
const built = (message, extra = {}, language = 'zh-TW') =>
  plain(mapChatStep.parse(JSON.stringify({ reply: '將建一棵樹。', actions: tree(), remaining: '', changeRequested: true, ...extra }), { language, message, context: ctx }));

test('default upgrades: missing, null or empty upgrades on a finished tree get two offers and the recommendation', () => {
  for (const extra of [{}, { upgrades: null }, { upgrades: [] }, { upgrades: [offer('', '')] }]) {
    const result = built('我在考慮要不要從工程師轉職當產品經理，幫我建一棵分析樹來判斷', extra);
    assert.deepEqual(result.upgrades.map(u => u.label), ['上網研究反方證據', '標明把握度'], JSON.stringify(extra));
    assert.ok(result.upgrades.every(u => u.message.length > 0 && u.message.length <= 500));
    assert.equal(result.reply, '將建一棵樹。建議先做「上網研究反方證據」。');
  }
});

test('web research off: the prompt gets one section and nothing else changes, both chats set it, and no offer goes online', () => {
  const read = name => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', name), 'utf8');
  for (const [language, tag] of [['zh-TW', 'zh'], ['en', 'en'], ['zh-CN', 'zh']]) {
    const request = { language, message: '研究這張卡', context: { ...ctx, json: '{}' }, model: 'm', reasoning: 'low', today: '2026-01-15' };
    const section = `${read(`core/steps/map-chat/web-off.${tag}.md`).trim()}\n\n`;
    const off = mapChatStep.render({ ...request, context: { ...request.context, webOff: true } });
    assert.ok(off.includes(section));
    assert.equal(off.replace(section, ''), mapChatStep.render(request));
  }
  for (const name of ['chat-request', 'topic-chat-request'])
    assert.match(read(`experiences/visual-map/${name}.ts`), /if \(settings\.webResearch === false\) context\.webOff = true;/);
  const raw = JSON.stringify({ reply: '將建一棵樹。', actions: tree(), remaining: '', changeRequested: true });
  const offers = mapChatStep.parse(raw, { language: 'zh-TW', message: '要不要換工作？幫我建分析樹', context: { ...ctx, webOff: true } }).upgrades;
  assert.deepEqual(plain(offers).map(offer => offer.label), ['標明把握度']);
});

test('default upgrades: the kind follows the request (book, atomic ideas, decision, otherwise a knowledge tree) and the language', () => {
  assert.equal(built('我想做一本關於「哲學」的圖文書，先幫我建大綱').upgrades[0].label, '補章節銜接');
  assert.equal(built('把「光合作用」拆成心智圖，直到每個末端都是一個原子概念').upgrades[0].label, '把名詞改成主張');
  assert.equal(built('幫我建一棵「咖啡」的知識心智圖').upgrades[0].label, '補例子與誤解');
  assert.equal(built('hello', {}, 'en').upgrades[0].label, 'Add examples and misconceptions');
  assert.equal(built('should I switch jobs? build an analysis tree', {}, 'en').upgrades[0].label, 'Research counter-evidence');
  assert.equal(built('幫我建咖啡的樹', {}, 'zh-CN').upgrades[0].label, '补例子与误解');
});

test('default upgrades: everyday words do not pick the kind', () => {
  const label = (message, language = 'zh-TW') => built(message, {}, language).upgrades[0].label;
  assert.equal(label('Should I book a flight to Tokyo? Build an analysis tree', 'en'), 'Research counter-evidence');
  assert.equal(label('Build a tree about the address book', 'en'), 'Add examples and misconceptions');
  assert.equal(label('原子能發電要不要繼續？幫我建分析樹'), '上網研究反方證據');
  assert.equal(label('建一棵原子筆的知識樹'), '補例子與誤解');
  assert.equal(label('建一棵關於「判斷力」的知識心智圖'), '補例子與誤解');
  assert.equal(label('我想做一本圖文書，要拆到原子概念'), '補章節銜接');
});

test('default upgrades: left alone when not a finished tree, when the model sent offers, or in an unsupported language', () => {
  const run = (over, language = 'zh-TW', message = '幫我建咖啡的樹') =>
    plain(mapChatStep.parse(JSON.stringify({ reply: '好。', actions: tree(), remaining: '', changeRequested: true, ...over }), { language, message, context: ctx }));
  assert.equal(run({ remaining: '還有分支' }).upgrades, undefined);
  assert.equal(run({ changeRequested: false }).upgrades, undefined);
  assert.equal(run({ actions: tree(4) }).upgrades, undefined);
  assert.equal(run({ actions: [] }).upgrades, undefined);
  assert.equal(run({ actions: tree().map(a => ({ ...a, parentId: 'r' })) }).upgrades, undefined);
  assert.deepEqual(run({ upgrades: two }).upgrades, two);
  assert.equal(run({}, 'same-as-input').upgrades, undefined);
  assert.equal(run({}, 'ja').upgrades, undefined);
  assert.equal(run({}, 'same-as-input').reply, '好。');
});

// The from-memory sentence is gone (owner 2026-12-24): the model names at most one new card, and only for a claim it thinks is wrong.
const doubt = (unsure, extra = {}) =>
  plain(parseMapChat(JSON.stringify({ reply: '已建好。', actions: tree(2), remaining: '', ...extra, unsure }), ctx)).unsure;

test('unsure: kept only for a card the same reply creates, with a reason in one line without its full stop', () => {
  assert.deepEqual(doubt({ title: ' 子0 ', reason: '年份可能\n記錯。' }), { title: '子0', reason: '年份可能 記錯' });
  assert.equal(doubt({ title: '子0', reason: 'x'.repeat(400) }).reason.length, 120);
  assert.deepEqual(doubt({ title: '子0', reason: 'y' }, { remaining: '再補' }), { title: '子0', reason: 'y' }, 'a round with work left hands it on');
  for (const bad of [undefined, null, 'x', [], {}, { title: '子0' }, { title: '子0', reason: ' 。' }, { title: '沒有的卡', reason: 'y' }, { title: 3, reason: 'y' }])
    assert.equal(doubt(bad), undefined, JSON.stringify(bad));
});

test('unsure: the prompts no longer ask for the from-memory sentence', () => {
  assert.deepEqual(plain(MAP_CHAT_SCHEMA.properties.unsure.required), ['title', 'reason']);
  assert.equal(MAP_CHAT_SCHEMA.required.includes('unsure'), false);
  for (const file of ['prompt.zh.md', 'prompt.en.md', 'web-off.zh.md', 'web-off.en.md']) {
    const text = fs.readFileSync(path.join(__dirname, '..', 'core/steps/map-chat', file), 'utf8');
    assert.doesNotMatch(text, /最沒把握的一兩張|一句話說明內容是憑|least sure of|from-memory note|says that researching that card/, file);
    if (file.startsWith('prompt')) assert.match(text, /"unsure"：?:? ?\{"title":"","reason":""\}/, file);
  }
});
