// The question the opening screen could not send because no AI tool was found. The rules, the saved field, the
// port between them, and what the code may not do. The whole way through the real view is in suites/map-chat.cjs ("held question").
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support.cjs');
const dom = require('./support-dom.cjs');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const code = file => read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
const guide = S.load('core/beginner-guide.ts');
const state = (over = {}) => guide.normalizeBeginnerGuide(over);

test('rules: the latest question is kept trimmed; an empty one changes nothing; the closed line is left alone', () => {
  const kept = guide.holdQuestion(state({ exampleClosed: true, pendingQuestion: 'a' }), '  b  '); assert.equal(kept.pendingQuestion, 'b'); assert.equal(kept.exampleClosed, true);
  for (const text of ['', ' \n ']) assert.equal(guide.holdQuestion(kept, text), kept);
  const dropped = guide.dropQuestion(kept); assert.equal(dropped.pendingQuestion, ''); assert.equal(dropped.exampleClosed, true); assert.equal(guide.dropQuestion(dropped), dropped, 'nothing to save');
});

test('rules: a question over the limit is not kept at all, and does not leave an older one behind; one at the limit survives a restart whole', () => {
  const long = 'x'.repeat(guide.PENDING_QUESTION_MAX);
  assert.equal(guide.holdQuestion(state({ pendingQuestion: 'a' }), `${long}y`).pendingQuestion, '');
  assert.equal(state(guide.holdQuestion(state(), long)).pendingQuestion, long);
});

test('port: each real change is saved once', () => {
  const mod = S.load('tests/fixtures/entries/example-entry.ts', { obsidian: { ...S.obsidian, Modal: dom.makeModal(), setIcon() {} } }, { createSvg: dom.createSvg });
  let saves = 0; const plugin = { app: {}, settings: { language: 'zh-TW', beginnerGuide: undefined }, saveSettings: async () => { saves++; } };
  const saved = mod.openingScreenHost(plugin, () => null, { startBlankMap() {} }).savedQuestion;
  saved.hold('q'); saved.hold('q'); assert.equal(saves, 1); assert.equal(saved.text(), 'q'); assert.equal(plugin.settings.beginnerGuide.pendingQuestion, 'q'); saved.drop(); saved.drop(); assert.equal(saves, 2); assert.equal(saved.text(), '');
});

test('no sending from here: these files have no send, no conversation, no key event and no submit', () => {
  for (const file of ['experiences/visual-map/map-chat-opening-tip.ts', 'experiences/visual-map/opening-screen-port.ts', 'core/beginner-guide.ts', 'experiences/visual-map/map-chat-example-tiles.ts', 'experiences/visual-map/example-reader.ts'])
    assert.doesNotMatch(code(file), /\bsend|sendMapChat|Conversation|dispatchEvent|\.click\(\)|requestSubmit|prewarm|vault/i, file);
});
