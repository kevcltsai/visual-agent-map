// Beginner tips, step 2: the question the opening screen could not send because no AI tool was found. The rules, the saved field, the
// port between them, and what the code may not do. The whole way through the real view is in suites/map-chat.cjs ("beginner tips 2").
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

test('rules: the latest question is kept trimmed; an empty one, tips off and a user who has sent before keep nothing', () => {
  assert.equal(guide.holdQuestion(state(), '  a  ').pendingQuestion, 'a'); assert.equal(guide.holdQuestion(state({ pendingQuestion: 'a' }), 'b').pendingQuestion, 'b');
  for (const text of ['', ' \n ']) assert.equal(guide.holdQuestion(state({ pendingQuestion: 'a' }), text).pendingQuestion, 'a');
  for (const none of [state({ off: true }), state({ seen: { ready: true } })]) assert.equal(guide.holdQuestion(none, 'a'), none);
});

test('rules: a question over the limit is not kept at all, and does not leave an older one behind; one at the limit survives a restart whole', () => {
  const long = 'x'.repeat(guide.PENDING_QUESTION_MAX);
  assert.equal(guide.holdQuestion(state({ pendingQuestion: 'a' }), `${long}y`).pendingQuestion, '');
  assert.equal(state(guide.holdQuestion(state(), long)).pendingQuestion, long);
});

test('rules: a message that went out and the switch forget the question; a repeated change is the same state (nothing to save)', () => {
  const kept = state({ pendingQuestion: 'a', seen: { example: true } });
  const out = guide.questionWentOut(kept); assert.equal(out.pendingQuestion, ''); assert.equal(out.seen.ready, true); assert.equal(out.seen.example, true); assert.equal(guide.questionWentOut(out), out);
  const off = guide.switchTips(kept, false); assert.equal(off.off, true); assert.equal(off.pendingQuestion, ''); const on = guide.switchTips(off, true); assert.equal(on.off, false); assert.equal(guide.heldQuestion(on), '');
  const none = state(); assert.equal(guide.dropQuestion(none), none);
  assert.equal(guide.heldQuestion(state({ off: true, pendingQuestion: 'a' })), ''); assert.equal(guide.heldQuestion(state({ seen: { ready: true }, pendingQuestion: 'a' })), '');
});

test('one tip at a time: over every saved state the example line and the kept question never both show', () => {
  for (const off of [true, false]) for (const example of [true, false]) for (const ready of [true, false]) for (const pendingQuestion of ['', '  ', 'q']) {
    const s = state({ off, seen: { example, ready }, pendingQuestion });
    assert.ok(!(guide.heldQuestion(s) && guide.showExampleEntry(s, { hero: true, hasExample: true })), JSON.stringify(s));
  }
});

const fixture = saved => {
  const mod = S.load('tests/fixtures/entries/example-entry.ts', { obsidian: { ...S.obsidian, Modal: dom.makeModal(), setIcon() {} } }, { createSvg: dom.createSvg });
  const saves = []; const tools = { codex: false, claude: false };
  const plugin = { app: {}, settings: { language: 'zh-TW', beginnerGuide: saved }, saveSettings: async () => { saves.push(1); }, codexDiagnostic: () => ({ installed: tools.codex }), claudeDiagnostic: () => ({ installed: tools.claude }) };
  const host = mod.openingScreenHost(plugin, () => ({ isHero: true }), { startBlankMap() {} });
  return { mod, plugin, saves, tools, saved: host.savedQuestion, host };
};

test('port: either tool counts as found; each real change is saved once and takes the tips of every pane off the screen', () => {
  const f = fixture(); assert.equal(f.saved.aiFound(), false); f.tools.claude = true; assert.equal(f.saved.aiFound(), true); f.tools.claude = false; f.tools.codex = true; assert.equal(f.saved.aiFound(), true);
  const other = dom.element('div'); f.mod.renderExampleEntryLine(other, f.host.exampleEntry); assert.equal(other.hidden, false);
  f.saved.hold('q'); f.saved.hold('q'); assert.equal(f.saves.length, 1); assert.equal(f.plugin.settings.beginnerGuide.pendingQuestion, 'q'); assert.equal(other.hidden, true, 'the example line of another pane goes');
  assert.equal(f.host.exampleEntry.visible(), false); f.saved.wentOut(); f.saved.wentOut(); assert.equal(f.saves.length, 2); f.saved.drop(); assert.equal(f.saves.length, 2); assert.equal(f.saved.text(), '');
});

test('line: one sentence with its next step and one close key, in each state', () => {
  const f = fixture({ pendingQuestion: 'q' }); const draw = () => { const el = dom.element('div'); f.mod.renderSavedQuestionLine(el, f.saved); return el; };
  const waiting = draw(); assert.match(dom.texts(waiting).join(), /press send to start|按送出就開始/); assert.equal(dom.findAll(waiting, i => i.tag === 'button').length, 1);
  f.tools.codex = true; const ready = draw(); assert.notEqual(dom.texts(ready)[0], dom.texts(waiting)[0]); assert.match(dom.texts(ready)[0], /Press send to start|按送出就開始/);
  dom.findAll(ready, i => i.tag === 'button')[0].click(); assert.equal(f.saved.text(), ''); assert.equal(waiting.hidden, true); assert.equal(ready.hidden, true); assert.equal(f.mod.tipsOnScreen.size, 0);
});

test('no sending from this step: its files have no send, no conversation, no key event and no submit; the settings switch uses the rule that forgets the question', () => {
  for (const file of ['experiences/visual-map/map-chat-opening-tip.ts', 'experiences/visual-map/saved-question-port.ts', 'core/beginner-guide.ts', 'experiences/visual-map/map-chat-example-entry.ts'])
    assert.doesNotMatch(code(file).replaceAll('ui.guide_ready_to_send', ''), /\bsend|sendMapChat|Conversation|dispatchEvent|\.click\(\)|requestSubmit|prewarm|vault/i, file);
  assert.match(read('ui/settings-tab.ts'), /beginnerGuide = switchTips\(guide, value\);\s*if \(!value\) closeTipsOnScreen\(\);/);
});
