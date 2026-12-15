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
