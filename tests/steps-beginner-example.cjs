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
  const cards = data.exampleForLanguage('zh-TW').cards; assert.ok(cards.length >= 8 && cards.length <= 10, `${cards.length} cards`);
  const under = cards.find(card => card.title.startsWith('萃取不足')); assert.deepEqual(plain(cards.filter(card => card.parentId === under.id).map(card => card.title)), ['研磨太粗', '水溫太低'], 'why it is sour');
  const fix = cards.find(card => card.title === '怎麼調整'); assert.ok(cards.some(card => card.parentId === fix.id), 'what to change');
  assert.doesNotMatch(JSON.stringify(cards.map(card => [card.title, card.summary, card.note])), /[0-9０-９]/, 'no figure without a source');
});

test('example data: one card carries a finished note with headings, numbered steps, a table and a link that cannot pass for a source', () => {
  const full = data.exampleForLanguage('zh-TW').cards.filter(card => card.fullNote); assert.equal(full.length, 1); assert.notEqual(full[0].parentId, null); assert.equal(full[0].trust, 2, 'framed as a quick research is on the real map');
  const text = full[0].fullNote; assert.match(text, /^### /m); assert.match(text, /^1\. .+\n2\. /m); assert.match(text, /^\|[- |]+\|$/m);
  const urls = [...text.matchAll(/https?:\/\/[^)\s]+/g)].map(match => match[0]); assert.deepEqual(urls, ['https://example.com/'], 'a reserved address, called a sample'); assert.match(text, /測試筆記/);
  assert.doesNotMatch(text.replace(/https?:\/\/[^)\s]+|^\d+\. |\[\^\d+\]/gm, ''), /[0-9０-９]/, 'no figure without a source');
});

test('the example shows tokens and time at most, never a money amount', () => {
  const text = JSON.stringify(data.ONBOARDING_EXAMPLES) + read('experiences/visual-map/example-reader.ts');
  assert.doesNotMatch(text + read('experiences/visual-map/example-map.ts'), /US\$|USD|美元|美金/);
  assert.doesNotMatch(text, /US\$|USD|美元|美金|\$\s?\d/);
});

// Stands in for Obsidian's renderer: records what it was given and whose life it is tied to, and draws the text as one paragraph.
const renderer = () => { const calls = []; const lives = []; class Component { constructor() { this.on = false; lives.push(this); } load() { this.on = true; } unload() { this.on = false; } }
  return { calls, lives, Component, MarkdownRenderer: { render: async (app, markdown, el, path, owner) => { calls.push({ markdown, path, owner }); await dom.tick(); el.createEl('p', { text: markdown }); } } }; };
const openReader = (render = renderer()) => {
  const Modal = dom.makeModal();
  const obsidian = { ...S.obsidian, Modal, Component: render.Component, MarkdownRenderer: render.MarkdownRenderer }; const createDiv = options => dom.element('div', options);
  const mod = S.load('experiences/visual-map/example-reader.ts', { obsidian: { ...obsidian, setIcon() {} } }, { createSvg: dom.createSvg, createDiv });
  // An app that fails on any use: the reader must not touch the vault, workspace or anything else.
  const app = new Proxy({}, { get(_, key) { throw new Error(`the reader used app.${String(key)}`); } });
  const log = []; const example = data.exampleForLanguage('zh-TW');
  const modal = new mod.ExampleReaderModal(app, example, () => log.push('useMine'));
  modal.open();
  return { modal, log, example, button: text => dom.find(modal.contentEl, i => i.tag === 'button' && i.text === text) };
};

test('reader: the sentence that was typed, the test label and the cards; a title for screen readers; no conversation, no app, vault or AI', () => {
  const r = openReader(); const all = dom.texts(r.modal.contentEl);
  assert.deepEqual(all.slice(0, 3), ['Test example, not made by AI', 'You say', r.example.firstSentence]); assert.equal(all.filter(text => text === r.example.firstSentence).length, 1);
  for (const card of r.example.cards) { assert.ok(all.includes(card.title), card.title); assert.ok(all.includes(card.summary), card.id); assert.equal(all.includes(card.note), card === r.example.cards[0], 'the main card is open, the other notes wait for theirs'); }
  assert.equal(r.modal.titleEl.text, r.example.cards[0].title); assert.ok(r.modal.titleEl.hasClass('vam-sr-only'));
});

test('reader: besides the cards one icon key and one button, "use my topic", which hands back, closes and sends nothing; no field to type in', () => {
  const r = openReader(); assert.equal(dom.findAll(r.modal.contentEl, i => ['textarea', 'input'].includes(i.tag)).length, 0, 'nothing to type or edit');
  const [fit, use, ...more] = dom.findAll(r.modal.contentEl, i => i.tag === 'button'); assert.equal(more.length, 0);
  assert.equal(fit.text, ''); assert.equal(fit.attrs['aria-label'], 'Whole map'); assert.equal(use.text, 'Use my topic'); use.click(); assert.equal(r.modal.closeCount, 1); assert.deepEqual(r.log, ['useMine']);
  const left = openReader(); left.modal.close(); assert.deepEqual(left.log, [], 'closing the window hands nothing back');
});

test('reader styles: the map asks for the height its tree needs and is the only part that gives way, so the button is in view with no scrolling', () => {
  const css = read('styles.css'); assert.match(css, /\.modal\.vam-example-reader \{[^}]*height: auto; max-height: /);
  assert.match(css, /\.vam-example-reader\.is-reading :is\([^)]*\.vam-example-said, \.vam-example-viewport\)[^{]*\{ display: none; \}/, 'one thing at a time'); assert.match(css, /\.vam-example-full-body \{[^}]*min-height: 0;[^}]*overflow: auto;/);
  for (const part of ['badge', 'said', 'bar']) assert.match(css, new RegExp(`\\.vam-example-reader \\.vam-example-${part} \\{ flex: none;`)); assert.match(css, /\.vam-example-viewport \{ flex: 0 1 var\(--vam-example-height, 480px\); min-height: 0;/);
});

test('reader map: drawn with the real map\'s own classes, one card selected as it opens, the tree\'s area behind all cards; no tools, progress or trust legend', () => {
  const r = openReader(); const { stage, viewport, cards } = parts(r); const [zone, edges] = stage.children.filter(c => c.tag === 'svg');
  assert.ok(viewport.hasClass('vam-viewport')); assert.ok(stage.hasClass('vam-stage')); assert.deepEqual(cards.map(c => c.hasClass('is-selected')), cards.map((_, i) => i === 0));
  for (const card of cards) { assert.ok(card.hasClass('vam-node')); assert.ok(card.attrs['data-node-id']); assert.ok(card.children[0].hasClass('vam-card-title')); assert.ok(card.children[1].hasClass('vam-card-summary')); }
  for (const line of edges.children) { assert.equal(line.attrs.class, 'vam-edge'); assert.equal(line.attrs['data-parent-line'], ''); }
  const [rect, name] = zone.children[0].children; assert.equal(name.textContent, 'Knowledge tree');
  for (const card of cards) { const x = parseFloat(card.style.left), y = parseFloat(card.style.top); assert.ok(x >= 16 && x + 280 + 16 <= Number(rect.attrs.width)); assert.ok(y >= 48 && y + 180 + 16 <= Number(rect.attrs.height)); }
  assert.equal(dom.findAll(r.modal.contentEl, i => /vam-(node-tools|trust|canvas-controls|progress)/.test(String(i.attrs?.class ?? ''))).length, 0);
});

// Pure functions of the real map (layout, line curve, zoom math): numbers in, numbers out.
const PURE = ['../../map-graph', '../../map-layout', './relation-geometry', '../mermaid-zoom/zoom-math', './tree-zones'];
const parts = r => ({ stage: dom.find(r.modal.contentEl, i => i.hasClass?.('vam-example-stage')), viewport: dom.find(r.modal.contentEl, i => i.hasClass?.('vam-example-viewport')), note: dom.find(r.modal.contentEl, i => i.hasClass?.('vam-example-card-note')),
  cards: dom.findAll(r.modal.contentEl, i => i.hasClass?.('vam-example-card')), whole: dom.find(r.modal.contentEl, i => i.hasClass?.('vam-example-fit')) });

test('reader map: every card has its own place in the column of its level, one line per child, and the whole map fits the window it opens in', () => {
  const r = openReader(); const { stage, cards } = parts(r); const list = r.example.cards;
  const place = cards.map(card => ({ x: parseFloat(card.style.left), y: parseFloat(card.style.top) }));
  assert.equal(new Set(place.map(p => `${p.x},${p.y}`)).size, list.length, 'no two cards at one place');
  list.forEach((card, i) => { const parent = list.findIndex(c => c.id === card.parentId); if (parent >= 0) assert.ok(place[i].x >= place[parent].x + 280, `${card.id} stands right of its parent`); });
  const lines = stage.children.filter(c => c.tag === 'svg')[1].children; assert.equal(lines.length, list.filter(c => c.parentId).length);
  for (const line of lines) assert.match(line.attrs.d, /^M [\d.-]+ [\d.-]+ C /);
  const [, x, y, scale] = /translate\((.+)px, (.+)px\) scale\((.+)\)/.exec(stage.style.transform).map(Number);
  // The stand-in has no size of its own, so the map takes its 800 by 480 default; unmeasured cards count as 180 high.
  for (const p of place) { assert.ok(p.x * scale + x >= 0 && (p.x + 280) * scale + x <= 800); assert.ok(p.y * scale + y >= 0 && (p.y + 180) * scale + y <= 480); }
});

test('reader map: a window so low that the summaries would be too small to read shows titles only', () => {
  const r = openReader(); const { stage, viewport, cards, whole } = parts(r);
  Object.assign(viewport, { clientWidth: 1048, clientHeight: 380 });
  // As in the browser: the smaller the map, the larger its words are drawn, so the taller its cards; titles alone need less.
  for (const card of cards) Object.defineProperty(card, 'offsetHeight', { get: () => (stage.hasClass('is-compact') ? 80 : 50 + 40 / Number(stage.style['--vam-zoom'])) });
  whole.click();
  const scale = Number(/scale\((.+)\)/.exec(stage.style.transform)[1]);
  assert.ok(stage.hasClass('is-compact') || scale >= 0.5, `summaries shown at ${scale}`);
});

test('reader map: a press on a card shows its note and marks it; a drag that starts on a card moves the map and opens nothing', () => {
  const r = openReader(); const { stage, viewport, cards, note } = parts(r); const before = stage.style.transform;
  viewport.getBoundingClientRect = () => ({ left: 0, top: 0 }); const captured = []; viewport.setPointerCapture = id => captured.push(id);
  const press = (x, y) => viewport.fire('pointerdown', { button: 0, pointerId: 1, clientX: x, clientY: y });
  press(10, 10); viewport.fire('pointermove', { pointerId: 1, clientX: 12, clientY: 11 }); assert.deepEqual(captured, [], 'a shaky click is not a drag'); viewport.fire('pointerup', { pointerId: 1 }); cards[4].click();
  assert.ok(dom.texts(note).includes(r.example.cards[4].note)); assert.deepEqual(cards.map(c => c.attrs['aria-pressed']), cards.map((_, i) => String(i === 4))); assert.equal(stage.style.transform, before);
  press(10, 10); viewport.fire('pointermove', { pointerId: 1, clientX: 60, clientY: 40 }); viewport.fire('pointerup', { pointerId: 1 }); cards[0].click();
  assert.notEqual(stage.style.transform, before); assert.deepEqual(captured, [1]); assert.ok(dom.texts(note).includes(r.example.cards[4].note), 'the drag opened nothing');
  for (const [i, key] of [[2, 'Enter'], [3, ' ']]) { cards[i].fire('keydown', { key }); assert.ok(dom.texts(note).includes(r.example.cards[i].note), `key ${key}`); }
});

// The finished note of a card, in the place of the map.
const fullCard = r => r.example.cards.findIndex(card => card.fullNote); const more = r => r.button('Read the full note'); const area = r => dom.find(r.modal.contentEl, i => i.hasClass?.('vam-example-full'));
const openNote = async (r = openReader()) => { parts(r).cards[fullCard(r)].click(); more(r).click(); await dom.tick(); await dom.tick(); return r; };

test('full note: only the card that has one offers it, and only that card is framed as researched', () => {
  const r = openReader(); const { cards } = parts(r);
  r.example.cards.forEach((card, i) => { cards[i].click(); assert.equal(!!more(r), !!card.fullNote, card.id); assert.equal(cards[i].dataset.trust, card.trust ? String(card.trust) : undefined, card.id); });
  assert.equal(area(r), undefined); assert.equal(dom.findAll(parts(r).note, i => i.tag === 'button').length, 0, 'the button is not read out with the note');
});

test('full note: takes the place of the map with a named region that holds the keyboard, and going back leaves the map and the focus as they were', async () => {
  const render = renderer(); const r = openReader(render); const { stage, viewport, cards } = parts(r); viewport.getBoundingClientRect = () => ({ left: 0, top: 0 });
  cards[fullCard(r)].click(); viewport.fire('wheel', { deltaY: -200, deltaMode: 0, clientX: 5, clientY: 5 }); const at = stage.style.transform;
  for (const leave of [() => { const back = dom.find(area(r), i => i.hasClass?.('vam-example-back')); assert.ok(dom.texts(back).includes('Back to the map')); back.click(); }, () => r.modal.scope.press('Escape')]) {
    more(r).click(); await dom.tick(); await dom.tick(); const card = r.example.cards[fullCard(r)];
    assert.ok(r.modal.modalEl.hasClass('is-reading')); const body = dom.find(area(r), i => i.attrs.role === 'region'); assert.equal(body.attrs['aria-label'], card.title); assert.equal(body.attrs.tabindex, '0'); assert.equal(dom.focusedNow(), body);
    assert.ok(dom.texts(body).join().includes('### ')); assert.equal(render.calls.at(-1).path, ''); assert.equal(render.lives.at(-1).on, true); assert.equal(render.calls.at(-1).owner, render.lives.at(-1));
    r.modal.contentEl.fire('keydown', { key: 'ArrowDown' }); r.modal.contentEl.fire('keydown', { key: '0' }); assert.equal(stage.style.transform, at, 'the keys belong to the note');
    leave(); assert.equal(r.modal.closeCount, 0, 'the window stays'); assert.equal(area(r), undefined); assert.equal(r.modal.modalEl.hasClass('is-reading'), false); assert.equal(render.lives.at(-1).on, false, 'released');
    assert.equal(stage.style.transform, at); assert.equal(cards[fullCard(r)].attrs['aria-pressed'], 'true'); assert.equal(dom.focusedNow(), more(r));
  }
  r.modal.scope.press('Escape'); assert.equal(r.modal.closeCount, 1, 'on the map Escape closes the window');
});

test('full note: closing the window releases it, also while it is still being drawn; "use my topic" is still there', async () => {
  const render = renderer(); const r = await openNote(openReader(render)); r.button('Use my topic').click(); assert.deepEqual(r.log, ['useMine']); assert.equal(render.lives.at(-1).on, false);
  const slow = openReader(render); parts(slow).cards[fullCard(slow)].click(); more(slow).click(); const body = dom.find(area(slow), i => i.attrs.role === 'region'); slow.modal.close(); await dom.tick(); await dom.tick(); assert.equal(body.children.length, 0, 'nothing is drawn into a closed window');
  const broken = renderer(); broken.MarkdownRenderer.render = async () => { throw new Error('x'); }; const b = await openNote(openReader(broken)); assert.ok(dom.texts(area(b)).includes(b.example.cards[fullCard(b)].note), 'the short note stands in');
});

test('full note text: no frontmatter or repeated title; note links become words, pictures and embedded notes go, code stays', () => {
  const { exampleNoteText } = S.load('experiences/visual-map/example-note.ts', { obsidian: S.obsidian });
  assert.equal(exampleNoteText('---\nstatus: completed\n---\n# T\n\nA [[Folder/Note#Part|words]], [[Folder/Note]] and [[B#C]].', 'T'), 'A words, Note and B.');
  assert.equal(exampleNoteText('# Other\n\nx', 'T'), '# Other\n\nx');
  assert.equal(exampleNoteText('a ![[pic.png]]b ![alt](x.png)c ![](https://example.com/a_(1).png)d ![alt][ref]e', 'T'), 'a b c d e');
  assert.equal(exampleNoteText('| [[A\\|a]] | `[[x]]` |\n```\n![[y]]\n```', 'T'), '| a | `[[x]]` |\n```\n![[y]]\n```');
  assert.equal(exampleNoteText('[site](https://example.com/) [^1]\n\n[^1]: [s](https://example.com/)', 'T'), '[site](https://example.com/) [^1]\n\n[^1]: [s](https://example.com/)');
});

test('reader map: keys and the wheel move and zoom it, one press shows the whole map again', () => {
  const r = openReader(); const { stage, viewport, whole } = parts(r); const map = viewport.parent; const home = stage.style.transform; const at = () => stage.style.transform;
  for (const key of ['+', '-', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) { map.fire('keydown', { key }); assert.notEqual(at(), home, key); map.fire('keydown', { key: '0' }); assert.equal(at(), home, `0 after ${key}`); }
  map.fire('keydown', { key: '+', metaKey: true }); assert.equal(at(), home, "the app's own shortcuts are left alone");
  viewport.getBoundingClientRect = () => ({ left: 0, top: 0 }); viewport.fire('wheel', { deltaY: -200, deltaMode: 0, clientX: 5, clientY: 5 }); assert.notEqual(at(), home); whole.click(); assert.equal(at(), home); assert.equal(viewport.attrs.tabindex, '0');
});

test('reader source: builds from data only (no repository, session, AI, vault write or send call)', () => {
  for (const file of ['experiences/visual-map/example-reader.ts', 'experiences/visual-map/example-map.ts', 'experiences/visual-map/example-note.ts', 'experiences/visual-map/onboarding-example.ts', 'core/beginner-guide.ts']) {
    const source = read(file);
    const imports = [...source.matchAll(/from\s+"([^"]+)"/g)].map(m => m[1]);
    for (const spec of imports) assert.ok(['obsidian', '../../i18n', './onboarding-example', './onboarding-example.zh-TW.json', './example-map', './example-note', '../../core/link-rewrite', ...PURE].includes(spec), `${file} imports ${spec}`);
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
