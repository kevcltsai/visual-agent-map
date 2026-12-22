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

// Two opening screens (panes) on one plugin; `field` is only what the tip asks of the panel, and `typed` is what the panel calls on input and on both ends of a composition.
const panes = () => {
  const mod = S.load('tests/fixtures/entries/example-entry.ts', { obsidian: { ...S.obsidian, Modal: dom.makeModal(), setIcon() {} } }, { createSvg: dom.createSvg, setTimeout: () => 1, clearTimeout() {} });
  const quits = new Set(); const h = { disk: '', quit: async () => { const tasks = []; for (const fn of [...quits]) fn({ add: work => tasks.push(work) }); for (const work of tasks) await work(); } };
  const plugin = { modelDiscoveryState: () => ({ status: 'idle' }), app: { workspace: { on: (_name, fn) => { quits.add(fn); return fn; }, offref: fn => quits.delete(fn) } }, settings: { language: 'en', beginnerGuide: undefined }, saveSettings: async () => { h.disk = guide.normalizeBeginnerGuide(plugin.settings.beginnerGuide).pendingQuestion; } };
  h.pane = () => {
    const root = dom.element('div'); const input = root.createEl('textarea'); const panel = { isHero: true, isComposing: false, get draft() { return input.value; } };
    const tip = new mod.OpeningTip(panel, mod.openingScreenHost(plugin, () => null, { startBlankMap() {} }), () => input); tip.build(root); tip.fill();
    const type = text => { input.value = text; tip.typed(); };
    return { panel, tip, input, type, held: text => { type(text); tip.blocked(text); }, compose: (...texts) => { panel.isComposing = true; texts.forEach(type); }, composed: () => { panel.isComposing = false; tip.typed(); } };
  };
  return h;
};

test('typing with an input method: replacing the whole question does not count as emptying it, and the finished word is what is kept', async () => {
  const h = panes(); const a = h.pane(); a.held('題目甲');
  a.compose('', 'ㄕ', '手沖'); assert.equal(h.disk, '題目甲', 'an empty moment inside a composition drops nothing'); a.composed(); await h.quit(); assert.equal(h.disk, '手沖');
  a.compose(''); a.composed(); assert.equal(h.disk, '', 'really emptied');
});

test('a question that grows over the limit takes the old one away, and is kept again once it fits', async () => {
  const h = panes(); const a = h.pane(); const long = 'x'.repeat(guide.PENDING_QUESTION_MAX); a.held('old');
  a.type(`${long}y`); await h.quit(); assert.equal(h.disk, ''); assert.equal(h.pane().input.value, '', 'the old one does not come back'); a.type(long); await h.quit(); assert.equal(h.disk, long);
});

test('two panes: a pane that never had the kept question neither writes nor empties it; the last change wins; emptying or sending an older copy leaves the newer one', async () => {
  const h = panes(); const other = h.pane(); other.type('its own draft'); const a = h.pane(); a.held('A'); const b = h.pane(); assert.equal(b.input.value, 'A');
  other.type('its own draft, longer'); other.type(''); await h.quit(); assert.equal(h.disk, 'A'); other.tip.fill(); assert.equal(other.input.value, '', 'an emptied field stays empty');
  a.type('B'); await h.quit(); assert.equal(h.disk, 'B'); b.tip.wentOut(); assert.equal(h.disk, 'B');
  const c = h.pane(); a.type('B2'); c.type(''); await h.quit(); assert.equal(h.disk, 'B2'); c.type('C'); await h.quit(); assert.equal(h.disk, 'C');
});

test('a draft typed about a map is never kept on the way back to the opening screen', async () => {
  const h = panes(); const a = h.pane(); a.held('A'); a.panel.isHero = false; a.type('about this map'); a.panel.isHero = true; a.type('about this map, more'); a.tip.dispose(); await h.quit(); assert.equal(h.disk, 'A');
});

test('no sending from here: these files have no send, no conversation, no key event and no submit', () => {
  for (const file of ['experiences/visual-map/map-chat-opening-tip.ts', 'experiences/visual-map/opening-screen-port.ts', 'core/beginner-guide.ts', 'experiences/visual-map/map-chat-example-tiles.ts', 'experiences/visual-map/example-reader.ts'])
    assert.doesNotMatch(code(file), /\bsend|sendMapChat|Conversation|dispatchEvent|\.click\(\)|requestSubmit|prewarm|vault/i, file);
});
