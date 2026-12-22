// The finished example and the line that opens it. Pure rules, the saved state, the example data, and the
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
const plain = value => JSON.parse(JSON.stringify(value));

test('saved state: a missing, old or damaged value becomes a complete state with the line open and no question', () => {
  const { settingsFromSaved } = S.load('settings-from-saved.ts'); const { DEFAULT_SETTINGS } = S.load('core/repository-settings.ts');
  const empty = { exampleClosed: false, pendingQuestion: '' }; assert.deepEqual(plain(DEFAULT_SETTINGS.beginnerGuide), empty); assert.deepEqual(plain(settingsFromSaved(null).beginnerGuide), empty);
  for (const saved of [undefined, null, {}, 'x', 5, [], { exampleClosed: 1, pendingQuestion: 7 }, { off: true, seen: { example: true } }]) assert.deepEqual(plain(settingsFromSaved({ beginnerGuide: saved }).beginnerGuide), empty, JSON.stringify(saved));
  const kept = { exampleClosed: true, pendingQuestion: 'q' }; assert.deepEqual(plain(settingsFromSaved({ beginnerGuide: kept }).beginnerGuide), kept);
  assert.equal(guide.normalizeBeginnerGuide({ pendingQuestion: 'x'.repeat(5000) }).pendingQuestion.length, guide.PENDING_QUESTION_MAX); assert.notEqual(fresh(), fresh(), 'no shared object between callers');
});

test('example line rule: every one of its five conditions is needed', () => {
  const all = { hero: true, hasExample: true, usageAgreed: false, aiMissing: true };
  assert.equal(guide.showExampleEntry(fresh(), all), true); assert.equal(guide.showExampleEntry({ ...fresh(), pendingQuestion: 'q' }, all), true, 'a held question does not matter');
  for (const key of Object.keys(all)) assert.equal(guide.showExampleEntry(fresh(), { ...all, [key]: !all[key] }), false, key);
  assert.equal(guide.showExampleEntry({ ...fresh(), exampleClosed: true }, all), false, 'closed');
});

test('example data: zh-TW only, marked as test data, one root, every parent exists, cards have notes, and only the cards the first sentence makes', () => {
  assert.ok(data.exampleForLanguage('zh-TW')); for (const language of ['en', 'zh-CN', 'ja', '', undefined]) assert.equal(data.exampleForLanguage(language), undefined, String(language));
  for (const example of data.ONBOARDING_EXAMPLES) {
    assert.equal(example.testData, true, 'hand-made until a recorded run replaces it');
    const ids = new Set(example.cards.map(card => card.id)); assert.equal(ids.size, example.cards.length, 'unique ids');
    assert.equal(example.cards.filter(card => card.parentId === null).length, 1, 'one root'); assert.equal(example.cards[0].parentId, null, 'the root is first: its title names the window');
    for (const card of example.cards) { assert.ok(card.parentId === null || ids.has(card.parentId), card.id); assert.ok(card.title && card.summary && card.note, card.id); }
    assert.ok(example.firstSentence.includes(example.slot), 'the blank is in the first sentence'); assert.equal('turns' in example, false);
  }
  assert.doesNotMatch(JSON.stringify(data.ONBOARDING_EXAMPLES), /研磨太粗|水溫太低/, 'a later message made these');
});

test('the example shows tokens and time at most, never a money amount', () => {
  const text = JSON.stringify(data.ONBOARDING_EXAMPLES) + read('experiences/visual-map/example-reader.ts');
  assert.doesNotMatch(text + read('experiences/visual-map/example-map.ts'), /US\$|USD|美元|美金/);
  assert.doesNotMatch(text, /US\$|USD|美元|美金|\$\s?\d/);
});

const openReader = (callbacks = {}) => {
  const Modal = dom.makeModal();
  const obsidian = { ...S.obsidian, Modal };
  const mod = S.load('experiences/visual-map/example-reader.ts', { obsidian: { ...obsidian, setIcon() {} } }, { createSvg: dom.createSvg });
  // An app that fails on any use: the reader must not touch the vault, workspace or anything else.
  const app = new Proxy({}, { get(_, key) { throw new Error(`the reader used app.${String(key)}`); } });
  const log = []; const example = data.exampleForLanguage('zh-TW');
  const modal = new mod.ExampleReaderModal(app, example, () => log.push('useMine'));
  modal.open();
  return { modal, log, example, button: text => dom.find(modal.contentEl, i => i.tag === 'button' && i.text === text) };
};

test('reader: the sentence that was typed, the test label and the cards; a title for screen readers; no conversation, no app, vault or AI', () => {
  const r = openReader(); const all = dom.texts(r.modal.contentEl);
  assert.deepEqual(all.slice(0, 3), ['You say', r.example.firstSentence, 'Test example, not made by AI']); assert.equal(all.filter(text => text === r.example.firstSentence).length, 1);
  for (const card of r.example.cards) { assert.ok(all.includes(card.title), card.title); assert.equal(all.includes(card.note), false, 'a note waits for its card'); }
  assert.equal(r.modal.titleEl.text, r.example.cards[0].title); assert.ok(r.modal.titleEl.hasClass('vam-sr-only'));
});

test('reader: besides the cards one icon key and one button, "use my topic", which hands back, closes and sends nothing; no field to type in', () => {
  const r = openReader(); assert.equal(dom.findAll(r.modal.contentEl, i => ['textarea', 'input'].includes(i.tag)).length, 0, 'nothing to type or edit');
  const [fit, use, ...more] = dom.findAll(r.modal.contentEl, i => i.tag === 'button' && !i.hasClass('vam-example-card')); assert.equal(more.length, 0);
  assert.equal(fit.text, ''); assert.equal(fit.attrs['aria-label'], 'Whole map'); assert.equal(use.text, 'Use my topic'); use.click(); assert.equal(r.modal.closeCount, 1); assert.deepEqual(r.log, ['useMine']);
  const left = openReader(); left.modal.close(); assert.deepEqual(left.log, [], 'closing the window hands nothing back');
});

test('reader styles: the window has a set height and only the map gives way, so the button is in view with no scrolling', () => {
  const css = read('styles.css'); assert.match(css, /\.modal\.vam-example-reader \{[^}]*height: 85vh;/);
  for (const part of ['head', 'bar']) assert.match(css, new RegExp(`\\.vam-example-reader \\.vam-example-${part} \\{ flex: none;`)); assert.match(css, /\.vam-example-viewport \{[^}]*flex: 1 1 0; min-height: 0;/);
});

// Pure functions of the real map (layout, line curve, zoom math): numbers in, numbers out.
const PURE = ['../../map-graph', '../../map-layout', './relation-geometry', '../mermaid-zoom/zoom-math'];
const parts = r => ({ stage: dom.find(r.modal.contentEl, i => i.hasClass?.('vam-example-stage')), viewport: dom.find(r.modal.contentEl, i => i.hasClass?.('vam-example-viewport')), note: dom.find(r.modal.contentEl, i => i.hasClass?.('vam-example-card-note')),
  cards: dom.findAll(r.modal.contentEl, i => i.hasClass?.('vam-example-card')), whole: dom.find(r.modal.contentEl, i => i.hasClass?.('vam-example-fit')) });

test('reader map: every card has its own place in the column of its level, one line per child, and the whole map fits the window it opens in', () => {
  const r = openReader(); const { stage, cards } = parts(r); const list = r.example.cards;
  const place = cards.map(card => ({ x: parseFloat(card.style.left), y: parseFloat(card.style.top) }));
  assert.equal(new Set(place.map(p => `${p.x},${p.y}`)).size, list.length, 'no two cards at one place');
  list.forEach((card, i) => { const parent = list.findIndex(c => c.id === card.parentId); if (parent >= 0) assert.ok(place[i].x >= place[parent].x + 280, `${card.id} stands right of its parent`); });
  const lines = stage.children.find(c => c.tag === 'svg').children; assert.equal(lines.length, list.filter(c => c.parentId).length);
  for (const line of lines) assert.match(line.attrs.d, /^M [\d.-]+ [\d.-]+ C /);
  const [, x, y, scale] = /translate\((.+)px, (.+)px\) scale\((.+)\)/.exec(stage.style.transform).map(Number);
  // The stand-in has no size of its own, so the map takes its 800 by 480 default; unmeasured cards count as 180 high.
  for (const p of place) { assert.ok(p.x * scale + x >= 0 && (p.x + 280) * scale + x <= 800); assert.ok(p.y * scale + y >= 0 && (p.y + 180) * scale + y <= 480); }
});

test('reader map: a press on a card shows its note and marks it; a drag that starts on a card moves the map and opens nothing', () => {
  const r = openReader(); const { stage, viewport, cards, note } = parts(r); const before = stage.style.transform;
  viewport.getBoundingClientRect = () => ({ left: 0, top: 0 }); const captured = []; viewport.setPointerCapture = id => captured.push(id);
  const press = (x, y) => viewport.fire('pointerdown', { button: 0, pointerId: 1, clientX: x, clientY: y });
  press(10, 10); viewport.fire('pointermove', { pointerId: 1, clientX: 12, clientY: 11 }); assert.deepEqual(captured, [], 'a shaky click is not a drag'); viewport.fire('pointerup', { pointerId: 1 }); cards[4].click();
  assert.ok(dom.texts(note).includes(r.example.cards[4].note)); assert.deepEqual(cards.map(c => c.attrs['aria-pressed']), cards.map((_, i) => String(i === 4))); assert.equal(stage.style.transform, before);
  press(10, 10); viewport.fire('pointermove', { pointerId: 1, clientX: 60, clientY: 40 }); viewport.fire('pointerup', { pointerId: 1 }); cards[0].click();
  assert.notEqual(stage.style.transform, before); assert.deepEqual(captured, [1]); assert.ok(dom.texts(note).includes(r.example.cards[4].note), 'the drag opened nothing');
});

test('reader map: keys and the wheel move and zoom it, one press shows the whole map again', () => {
  const r = openReader(); const { stage, viewport, whole } = parts(r); const map = viewport.parent; const home = stage.style.transform; const at = () => stage.style.transform;
  for (const key of ['+', '-', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) { map.fire('keydown', { key }); assert.notEqual(at(), home, key); map.fire('keydown', { key: '0' }); assert.equal(at(), home, `0 after ${key}`); }
  map.fire('keydown', { key: '+', metaKey: true }); assert.equal(at(), home, "the app's own shortcuts are left alone");
  viewport.getBoundingClientRect = () => ({ left: 0, top: 0 }); viewport.fire('wheel', { deltaY: -200, deltaMode: 0, clientX: 5, clientY: 5 }); assert.notEqual(at(), home); whole.click(); assert.equal(at(), home); assert.equal(viewport.attrs.tabindex, '0');
});

test('reader source: builds from data only (no repository, session, AI, vault write or send call)', () => {
  for (const file of ['experiences/visual-map/example-reader.ts', 'experiences/visual-map/example-map.ts', 'experiences/visual-map/onboarding-example.ts', 'core/beginner-guide.ts']) {
    const source = read(file);
    const imports = [...source.matchAll(/from\s+"([^"]+)"/g)].map(m => m[1]);
    for (const spec of imports) assert.ok(['obsidian', '../../i18n', './onboarding-example', './onboarding-example.zh-TW.json', './example-map', ...PURE].includes(spec), `${file} imports ${spec}`);
    assert.doesNotMatch(source.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\bpointers\.delete\(/g, ''), /\.(create|modify|process|write|append|trash|delete)\(|send\(|prompt|callAi/i, file);
  }
});

// The real port with a panel that records what is asked of it. (The line itself, in the real view: suites/map-chat.cjs.)
const portFixture = (draft = '') => {
  const Modal = dom.makeModal(); const opened = []; class Shown extends Modal { open() { opened.push(this); super.open(); } }
  const mod = S.load('tests/fixtures/entries/example-entry.ts', { obsidian: { ...S.obsidian, Modal: Shown, setIcon() {} } }, { createSvg: dom.createSvg });
  const saves = []; const log = []; const plugin = { app: {}, settings: { language: 'zh-TW', beginnerGuide: undefined }, saveSettings: async () => { saves.push(1); } };
  const chat = { isHero: true, draft, fillDraft: (text, slot) => log.push(['fill', text, slot]), focusInput: () => log.push(['focus']) };
  return { plugin, entry: mod.openingScreenHost(plugin, () => chat, { startBlankMap() {} }).exampleEntry, opened, saves, log };
};

test('"use my topic": an empty field gets the sentence; words already typed stay, and the cursor goes back to them; opening saves nothing, closing the line is saved once', () => {
  const press = f => { f.entry.open(); dom.button(f.opened[0].contentEl, 'Use my topic').click(); assert.equal(f.saves.length, 0); };
  const empty = portFixture('  \n'); press(empty); const example = data.exampleForLanguage('zh-TW'); assert.deepEqual(empty.log, [['fill', example.firstSentence, example.slot]]);
  const typed = portFixture('我想問別的'); press(typed); assert.deepEqual(typed.log, [['focus']], 'nothing is written over it');
  typed.entry.dismiss(); assert.equal(typed.plugin.settings.beginnerGuide.exampleClosed, true); assert.equal(typed.saves.length, 1);
});
