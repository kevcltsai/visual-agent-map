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

test('reader: shows the test-example label, the conversation and the cards, and uses no app, vault or AI', () => {
  const r = openReader(); const all = dom.texts(r.modal.contentEl).join('\n');
  assert.match(all, /測試用範例|Test example/); assert.match(all, /這是範例|This is an example/);
  for (const turn of r.example.turns) { assert.ok(all.includes(turn.user)); assert.ok(all.includes(turn.assistant)); }
  for (const card of r.example.cards) { assert.ok(all.includes(card.title), card.title); assert.equal(all.includes(card.note), false, 'a note waits for its card'); }
  assert.equal(r.modal.titleEl.text, r.example.cards[0].title);
});

test('reader: only two ways out, "do this with my topic" (hands back, closes, sends nothing) and "leave" (just closes); no field to type in', () => {
  const r = openReader();
  assert.equal(dom.findAll(r.modal.contentEl, i => ['textarea', 'input'].includes(i.tag)).length, 0, 'nothing to type or edit');
  const outside = dom.findAll(r.modal.contentEl, i => i.tag === 'button' && !['vam-example-card', 'vam-example-tool'].some(cls => i.hasClass(cls)));
  assert.equal(outside.length, 2, 'besides the cards and the zoom keys');
  const mine = dom.find(r.modal.contentEl, i => i.tag === 'button' && /用我的主題照做|Do this with my topic/.test(i.text));
  const leave = dom.find(r.modal.contentEl, i => i.tag === 'button' && /離開範例|Leave the example/.test(i.text));
  assert.ok(mine && leave); leave.click(); assert.equal(r.modal.closeCount, 1); assert.deepEqual(r.log, [], 'leaving hands nothing back');
  const r2 = openReader(); dom.find(r2.modal.contentEl, i => i.tag === 'button' && /用我的主題照做|Do this with my topic/.test(i.text)).click();
  assert.equal(r2.modal.closeCount, 1); assert.deepEqual(r2.log, ['useMine']);
});

// Pure functions of the real map (layout, line curve, zoom math): numbers in, numbers out.
const PURE = ['../../map-graph', '../../map-layout', './relation-geometry', '../mermaid-zoom/zoom-math'];
const parts = r => ({ stage: dom.find(r.modal.contentEl, i => i.hasClass?.('vam-example-stage')), viewport: dom.find(r.modal.contentEl, i => i.hasClass?.('vam-example-viewport')), note: dom.find(r.modal.contentEl, i => i.hasClass?.('vam-example-card-note')),
  cards: dom.findAll(r.modal.contentEl, i => i.hasClass?.('vam-example-card')), tools: dom.findAll(r.modal.contentEl, i => i.hasClass?.('vam-example-tool')) });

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

test('reader map: keys and buttons move and zoom it, one press shows the whole map again', () => {
  const r = openReader(); const { stage, viewport, tools } = parts(r); const map = viewport.parent; const home = stage.style.transform; const at = () => stage.style.transform;
  for (const key of ['+', '-', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) { map.fire('keydown', { key }); assert.notEqual(at(), home, key); map.fire('keydown', { key: '0' }); assert.equal(at(), home, `0 after ${key}`); }
  map.fire('keydown', { key: '+', metaKey: true }); assert.equal(at(), home, "the app's own shortcuts are left alone");
  assert.equal(tools.length, 3); tools[1].click(); assert.notEqual(at(), home); tools[2].click(); assert.equal(at(), home);
  for (const button of tools) assert.ok(button.attrs['aria-label']); assert.equal(viewport.attrs.tabindex, '0');
});

test('reader source: builds from data only (no repository, session, AI, vault write or send call)', () => {
  for (const file of ['experiences/visual-map/example-reader.ts', 'experiences/visual-map/example-map.ts', 'experiences/visual-map/onboarding-example.ts', 'core/beginner-guide.ts']) {
    const source = read(file);
    const imports = [...source.matchAll(/from\s+"([^"]+)"/g)].map(m => m[1]);
    for (const spec of imports) assert.ok(['obsidian', '../../i18n', './onboarding-example', './onboarding-example.zh-TW.json', './example-map', ...PURE].includes(spec), `${file} imports ${spec}`);
    assert.doesNotMatch(source.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\bpointers\.delete\(/g, ''), /\.(create|modify|process|write|append|trash|delete)\(|send\(|prompt|callAi/i, file);
  }
});

// The real port and the real line, in one bundle so they share the tips on screen, with a panel that records what is asked of it.
const portFixture = (draft = '') => {
  const Modal = dom.makeModal(); const opened = []; class Shown extends Modal { open() { opened.push(this); super.open(); } }
  const mod = S.load('tests/fixtures/entries/example-entry.ts', { obsidian: { ...S.obsidian, Modal: Shown, setIcon() {} } }, { createSvg: dom.createSvg });
  const saves = []; const log = []; const plugin = { app: {}, settings: { language: 'zh-TW', beginnerGuide: undefined }, saveSettings: async () => { saves.push(1); } };
  const chat = { isHero: true, draft, fillDraft: (text, slot) => log.push(['fill', text, slot]), focusInput: () => log.push(['focus']) };
  const entry = mod.openingScreenHost(plugin, () => chat, { startBlankMap() {} }).exampleEntry;
  const line = () => { const el = dom.element('div'); mod.renderExampleEntryLine(el, entry); return el; };
  return { mod, plugin, chat, entry, line, opened, saves, log };
};
const buttonsOf = el => dom.findAll(el, i => i.tag === 'button');

test('entry line: opening the example keeps the line and saves nothing; the close key or the first message sent takes it away in every pane', () => {
  const f = portFixture(); const el = f.line(); const other = f.line(); buttonsOf(el)[0].click();
  assert.equal(f.opened.length, 1); assert.equal(f.saves.length, 0); assert.equal(f.entry.visible(), true); assert.equal(buttonsOf(el).length, 2, 'still there, to open it again');
  buttonsOf(el)[1].click(); assert.equal(f.plugin.settings.beginnerGuide.seen.example, true); assert.equal(f.entry.visible(), false);
  assert.equal(buttonsOf(el).length, 0); assert.equal(buttonsOf(other).length, 0, 'the other pane too'); assert.equal(f.line().hidden, true);
  const g = portFixture(); const sent = g.line(); g.entry.seen(); g.entry.seen(); assert.equal(sent.hidden, true); assert.equal(g.saves.length, 1, 'saved once');
});

test('entry line and first-card tip: never two tips on screen (the first-card tip follows a sent message, which takes the line away); the switch takes the line away at once', () => {
  const f = portFixture(); const el = f.line(); f.entry.seen(); assert.equal(f.mod.tipsOnScreen.size, 0); assert.equal(el.hidden, true);
  const off = portFixture(); const shown = off.line(); off.line(); assert.equal(off.mod.tipsOnScreen.size, 2); off.mod.renderExampleEntryLine(shown, off.entry); assert.equal(off.mod.tipsOnScreen.size, 2, 'a redraw replaces its own entry');
  off.mod.closeTipsOnScreen(); assert.equal(shown.hidden, true); assert.equal(off.mod.tipsOnScreen.size, 0);
  // The two share a corner of the map with the gesture hint and the trust legend: both wait while the tip shows.
  assert.match(read('styles.css'), /has-first-card-tip :is\(\.vam-canvas-hint, \.vam-trust-legend\)[^{]*\{ display: none; \}/);
});

test('"do this with my topic": an empty field gets the sentence; words already typed stay, and the cursor goes back to them', () => {
  const press = f => { f.entry.open(); buttonsOf(f.opened[0].contentEl).find(b => /用我的主題照做|Do this with my topic/.test(b.text)).click(); };
  const empty = portFixture('  \n'); press(empty); const example = data.exampleForLanguage('zh-TW'); assert.deepEqual(empty.log, [['fill', example.firstSentence, example.slot]]);
  const typed = portFixture('我想問別的'); press(typed); assert.deepEqual(typed.log, [['focus']], 'nothing is written over it');
});

test('host wiring: the example line comes from one host port that saves only the seen flag, and it never sends', () => {
  const port = read('experiences/visual-map/example-entry-port.ts');
  assert.match(port, /fillDraft\(shown\.firstSentence, shown\.slot\)/);
  assert.doesNotMatch(port.replace(/\/\*[\s\S]*?\*\//g, ''), /send|Conversation|\.repo\b|vault/i);
  assert.match(read('experiences/visual-map/view.ts'), /\.\.\.openingScreenHost\(this\.plugin, \(\) => this\.chat, this\.mapFiles\)/);
  assert.match(read('experiences/visual-map/map-chat.ts'), /fillDraft\(text: string, slot: string, book = false\): void/);
});
