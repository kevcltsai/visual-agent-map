// Beginner tips, step 1b: the finished example and the line that opens it. Pure rules, the saved state, the example data, and the
// reader (which has no way to write or ask an AI: it is built from data and a modal, nothing else).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support.cjs');
const dom = require('./support-dom.cjs');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const guide = S.load('core/beginner-guide.ts');
const data = S.load('experiences/visual-map/onboarding-example.ts');
const fresh = () => guide.normalizeBeginnerGuide(undefined);

test('beginner state: a missing, old or damaged value becomes a complete state with nothing seen and tips on', () => {
  for (const saved of [undefined, null, {}, 'x', 5, [], { seen: 'no' }, { off: 'true', seen: { example: 1 } }]) {
    assert.deepEqual(JSON.parse(JSON.stringify(guide.normalizeBeginnerGuide(saved))), { off: false, seen: { example: false, ring: false, ready: false }, pendingQuestion: '' }, JSON.stringify(saved));
  }
  const kept = guide.normalizeBeginnerGuide({ off: true, seen: { example: true, ring: false, ready: true }, pendingQuestion: 'q' });
  assert.equal(kept.off, true); assert.equal(kept.seen.example, true); assert.equal(kept.seen.ring, false); assert.equal(kept.seen.ready, true); assert.equal(kept.pendingQuestion, 'q');
  assert.equal(guide.normalizeBeginnerGuide({ pendingQuestion: 'x'.repeat(5000) }).pendingQuestion.length, guide.PENDING_QUESTION_MAX);
  assert.notEqual(fresh(), fresh(), 'no shared object between callers');
});

test('settings: the saved beginner state loads, an old file gets the defaults', () => {
  const { settingsFromSaved } = S.load('settings-from-saved.ts');
  const { DEFAULT_SETTINGS } = S.load('core/repository-settings.ts');
  assert.equal(DEFAULT_SETTINGS.beginnerGuide.off, false); assert.equal(DEFAULT_SETTINGS.beginnerGuide.seen.example, false);
  assert.equal(settingsFromSaved(null).beginnerGuide.seen.example, false);
  assert.equal(settingsFromSaved({ canvasHintSeen: true }).beginnerGuide.off, false, 'an old file has no beginnerGuide');
  assert.equal(settingsFromSaved({ beginnerGuide: { off: true } }).beginnerGuide.off, true);
  assert.equal(settingsFromSaved({ beginnerGuide: { seen: { example: true } } }).beginnerGuide.seen.example, true);
  assert.equal(settingsFromSaved({ beginnerGuide: 7 }).beginnerGuide.off, false);
});

test('example line rule: only on the opening screen, only with an example for the language, never when seen or switched off', () => {
  const shows = (state, input) => guide.showExampleEntry(state, input);
  assert.equal(shows(fresh(), { hero: true, hasExample: true }), true);
  assert.equal(shows(fresh(), { hero: false, hasExample: true }), false, 'not in the side window');
  assert.equal(shows(fresh(), { hero: true, hasExample: false }), false, 'no example in this language');
  assert.equal(shows({ ...fresh(), off: true }, { hero: true, hasExample: true }), false, 'the switch is off');
  const seen = fresh(); seen.seen.example = true; assert.equal(shows(seen, { hero: true, hasExample: true }), false, 'seen or closed once');
});

test('example data: zh-TW only (en and zh-CN show no line), marked as test data, one root, every parent exists, cards have notes', () => {
  assert.ok(data.exampleForLanguage('zh-TW')); for (const language of ['en', 'zh-CN', 'ja', '', undefined]) assert.equal(data.exampleForLanguage(language), undefined, String(language));
  for (const example of data.ONBOARDING_EXAMPLES) {
    assert.equal(example.testData, true, 'hand-made until a recorded run replaces it');
    const ids = new Set(example.cards.map(card => card.id)); assert.equal(ids.size, example.cards.length, 'unique ids');
    assert.equal(example.cards.filter(card => card.parentId === null).length, 1, 'one root');
    for (const card of example.cards) { assert.ok(card.parentId === null || ids.has(card.parentId), card.id); assert.ok(card.title && card.summary && card.note, card.id); }
    assert.ok(example.firstSentence.includes(example.slot), 'the blank is in the first sentence');
    assert.equal(example.turns[0].user, example.firstSentence, 'the conversation starts with the sentence the user can reuse');
    assert.equal(data.exampleChildren(example, null).length, 1);
  }
});

test('the example shows tokens and time at most, never a money amount', () => {
  const text = JSON.stringify(data.ONBOARDING_EXAMPLES) + read('experiences/visual-map/example-reader.ts');
  assert.doesNotMatch(text, /US\$|USD|美元|美金|\$\s?\d/);
});

const openReader = (callbacks = {}) => {
  const Modal = dom.makeModal();
  const obsidian = { ...S.obsidian, Modal };
  const mod = S.load('experiences/visual-map/example-reader.ts', { obsidian });
  // An app that fails on any use: the reader must not touch the vault, workspace or anything else.
  const app = new Proxy({}, { get(_, key) { throw new Error(`the reader used app.${String(key)}`); } });
  const log = []; const example = data.exampleForLanguage('zh-TW');
  const modal = new mod.ExampleReaderModal(app, example, () => log.push('useMine'));
  modal.open();
  return { modal, log, example, button: text => dom.find(modal.contentEl, i => i.tag === 'button' && i.text === text) };
};

test('reader: shows the test-example label, the conversation and the cards, and uses no app, vault or AI', () => {
  const r = openReader(); const all = dom.texts(r.modal.contentEl).join('\n');
  assert.match(all, /測試用範例|Test example/); assert.match(all, /這是範例|This is an example/);
  for (const turn of r.example.turns) { assert.ok(all.includes(turn.user)); assert.ok(all.includes(turn.assistant)); }
  for (const card of r.example.cards) { assert.ok(all.includes(card.title), card.title); assert.ok(all.includes(card.note), card.title); }
  assert.equal(r.modal.titleEl.text, r.example.cards[0].title);
});

test('reader: only two ways out, "do this with my topic" (hands back, closes, sends nothing) and "leave" (just closes); no field to type in', () => {
  const r = openReader();
  assert.equal(dom.findAll(r.modal.contentEl, i => ['textarea', 'input'].includes(i.tag)).length, 0, 'nothing to type or edit');
  assert.equal(dom.findAll(r.modal.contentEl, i => i.tag === 'button').length, 2);
  const mine = dom.find(r.modal.contentEl, i => i.tag === 'button' && /用我的主題照做|Do this with my topic/.test(i.text));
  const leave = dom.find(r.modal.contentEl, i => i.tag === 'button' && /離開範例|Leave the example/.test(i.text));
  assert.ok(mine && leave); leave.click(); assert.equal(r.modal.closeCount, 1); assert.deepEqual(r.log, [], 'leaving hands nothing back');
  const r2 = openReader(); dom.find(r2.modal.contentEl, i => i.tag === 'button' && /用我的主題照做|Do this with my topic/.test(i.text)).click();
  assert.equal(r2.modal.closeCount, 1); assert.deepEqual(r2.log, ['useMine']);
});

test('reader source: builds from data only (no repository, session, AI, vault write or send call)', () => {
  for (const file of ['experiences/visual-map/example-reader.ts', 'experiences/visual-map/onboarding-example.ts', 'core/beginner-guide.ts']) {
    const source = read(file);
    const imports = [...source.matchAll(/from\s+"([^"]+)"/g)].map(m => m[1]);
    for (const spec of imports) assert.ok(['obsidian', '../../i18n', './onboarding-example', './onboarding-example.zh-TW.json'].includes(spec), `${file} imports ${spec}`);
    assert.doesNotMatch(source.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, ''), /\.(create|modify|process|write|append|trash|delete)\(|send\(|prompt|callAi/i, file);
  }
});

test('host wiring: the example line comes from one host port that saves only the seen flag, and "do this with my topic" only fills the field', () => {
  const port = read('experiences/visual-map/example-entry-port.ts');
  assert.match(port, /fillDraft\(shown\.firstSentence, shown\.slot\)/);
  assert.doesNotMatch(port.replace(/\/\*[\s\S]*?\*\//g, ''), /send|Conversation|\.repo\b|vault/i);
  assert.match(read('experiences/visual-map/view.ts'), /\.\.\.openingScreenHost\(this\.plugin, \(\) => this\.chat, this\.mapFiles\)/);
  assert.match(read('experiences/visual-map/map-chat.ts'), /fillDraft\(text: string, slot: string, book = false\): void/);
});
