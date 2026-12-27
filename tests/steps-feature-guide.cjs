// The yellow dots on new features and the first tasks (experiences/visual-map/guide/). Each test says the clause of the spec it is for:
// vam-ai-team research/2026-12-27-new-feature-dot/spec.md, part 3. No AI call.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { load, obsidian } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { page } = require('./support-live-dom.cjs');

const tips = [], timers = [];
const G = load('tests/fixtures/feature-guide.ts', { obsidian: { ...obsidian, displayTooltip: (_el, text) => tips.push(text), setIcon() {} } }, { setTimeout: run => timers.push(run) });
G.setUiLanguage('en');
const settle = async () => { await new Promise(done => setImmediate(done)); while (timers.length) timers.shift()(); await new Promise(done => setImmediate(done)); };
const TASKS = ['task-map', 'task-read', 'task-ask', 'task-research', 'task-book', 'task-basics'];
/** New features of an update, made up: one on each kind of place. */
const share = { id: 'new-share', name: 'ui.share', place: { kind: 'window', button: '.b-share', window: '.w-share' }, tip: 'ui.guide_read_tip', text: 'ui.guide_read_text', help: 'read' };
const tidy = { id: 'new-tidy', name: 'ui.undo', place: { kind: 'press', button: '.b-tidy' }, tip: 'ui.guide_read_tip', text: 'ui.guide_read_text', help: 'back' };
const inMenu = (id, menu) => ({ id, name: menu, place: { kind: 'menu' }, menu, tip: 'ui.guide_read_tip', text: 'ui.guide_read_text', help: 'one' });
const one = inMenu('new-one', 'ui.redo'), two = inMenu('new-two', 'ui.search_topics');

const settingsOf = (first = 'off', seen = []) => ({ firstTasks: first, guideSeen: [...seen] });
/** A map view with the buttons the features stand on. `did`: what the product's own buttons did. */
function mapView({ settings = settingsOf(), features = [], cards = 3, plugin } = {}) {
  const doc = page(), root = doc.body.createDiv('view'), did = [];
  plugin ??= { settings, saves: 0, async saveSettings() { this.saves += 1; } };
  const world = { building: false, blocked: new Set(), readable: true, chatOpen: true, helpPage: null, closed: false, hints: 0 };
  const header = root.createDiv('vam-toolbar');
  const button = (cls, text, run) => { const el = header.createEl('button', { cls, text }); el.addEventListener('click', () => { did.push(cls.split(' ')[0]); run?.(el); }); return el; };
  const windowOf = (cls, title, inside) => {
    const modal = { contentEl: doc.body.createDiv('content'), modalEl: null, onClose() { did.push(`closed ${cls}`); }, close() { this.contentEl.parent.remove(); this.onClose(); } };
    const shell = doc.body.createDiv(`modal ${cls}`); shell.appendChild(modal.contentEl); modal.contentEl.createDiv(inside).setText(title);
    world.modal = modal; guide.windowOpened(modal); return modal;
  };
  const menuOf = under => {
    const entries = ['ui.redo', 'ui.search_topics', 'ui.research_all', 'ui.book_button', 'ui.close'].map(key => G.translate('en', key));
    const box = doc.body.createDiv('menu');
    const items = entries.map(title => { const el = box.createDiv('menu-item'); el.createDiv({ cls: 'menu-item-title', text: title }); el.addEventListener('click', () => did.push(`menu ${title}`)); return { dom: el }; });
    const menu = { dom: box, items, setUseNativeMenu() {}, hide() { box.remove(); } };
    guide.menuOpens(menu, under); world.menu = menu;
  };
  const book = button('vam-book-button', 'Picture book', () => { if (!world.blocked.has('task-book')) windowOf('book', 'Book', 'vam-book-start-top'); });
  const research = button('vam-research-all', 'Research all', () => { if (!world.blocked.has('task-research') && !research.hasClass('is-running')) windowOf('vam-research-pick', 'Research'); });
  button('b-share', 'Share', () => windowOf('w-share', 'Share'));
  const tidyButton = button('b-tidy', 'Tidy');
  const more = button('vam-map-actions-button', 'More', menuOf);
  const form = root.createDiv('vam-map-chat').createDiv('vam-map-chat-body').createDiv('vam-map-chat-form'), composer = form.createDiv('vam-map-chat-composer'), field = composer.createEl('textarea');
  const send = composer.createEl('button', { cls: 'vam-map-chat-send' });
  const chatKey = root.createEl('button', { cls: 'vam-map-chat-toggle' });
  chatKey.hidden = true;
  chatKey.addEventListener('click', () => chat.toggleFromCommand(true));
  const controls = root.createDiv('vam-canvas-controls'); controls.box = { left: 0, top: 0, width: 1000, height: 700 };
  const { child } = controls;
  // The line stands where the style sheet puts it.
  controls.child = function (...args) { const made = child.apply(this, args); if (made.hasClass('vam-guide-line')) made.getBoundingClientRect = () => { const bottom = 700 - parseFloat(made.style['--vam-guide-lift']); return { left: 12, right: 384, top: bottom - 40, bottom, width: 372, height: 40 }; }; return made; };
  const legendBox = controls.createDiv('vam-map-legend'); legendBox.dataset.corner = 'bottom-left'; legendBox.box = { left: 12, top: 650, width: 120, height: 34 };
  const helpButton = legendBox.createEl('button', { cls: 'vam-legend-help', text: 'Help' });
  const legend = {
    get helpShown() { return !!world.helpPage; },
    openHelp() { did.push('help'); helpButton.hidden = true; world.helpPage = root.createDiv('help-page'); const basics = guide.helpOpens(); world.basics = basics; guide.helpDrawn(world.helpPage, basics); },
    closeHelp() { world.helpPage?.remove(); world.helpPage = null; helpButton.hidden = false; guide.helpCloses(); },
    say(text) { chat.draft = chat.draft ? `${chat.draft}\n${text}` : text; }
  };
  helpButton.addEventListener('click', () => legend.openHelp());
  const chat = { draft: '', toggleFromCommand(open) { world.chatOpen = open; form.hidden = !open; chatKey.hidden = open; field.focus(); } };
  const flow = root.createDiv('vam-read-flow');
  const read = id => { world.reading = id; guide.reading(true); };
  const nodes = Array.from({ length: cards }, (_, i) => ({ id: `c${i}`, parentId: i ? 'c0' : null }));
  const guide = new G.FeatureGuide({
    plugin: () => plugin, closed: () => world.closed, contentEl: () => root, map: () => ({ nodes }), chat: () => chat, building: () => world.building, legend: () => legend,
    levels: () => ({ readingId: world.reading ?? null, back() { world.reading = null; did.push('whole map'); guide.reading(false); return true; } }),
    titleOf: id => `Card ${id}`, readTop: () => { if (world.readable) read('c0'); return world.readable; }, showTop: async () => { did.push('select top'); return tidyButton; },
    bookOpens: () => !world.blocked.has('task-book'), researchOpens: () => !world.blocked.has('task-research'), hideHint: () => { world.hints += 1; }, features
  });
  guide.refresh();
  const all = selector => doc.body.querySelectorAll(selector);
  const said = el => dom.findAll(el, item => item.text).map(item => item.text).join(' ');
  return {
    doc, root, plugin, world, did, guide, nodes, chat, field, composer, chatKey, flow, legendBox, controls, legend, read, send, form,
    book, research, tidyButton, more, helpButton, shareButton: all('.b-share')[0],
    all,
    /** The buttons with a dot. */
    dots: () => all('.is-on-button').filter(el => el.getClientRects().length).map(el => el.parent.classes[0]).sort(),
    note: () => { const [el, ...rest] = all('.vam-guide-note'); assert.equal(rest.length, 0, 'one explanation at a time'); return el ? { el, text: said(el), at: el.parent.classes[0] ?? el.parent.tag } : null; },
    line: () => { const [el] = all('.vam-guide-line'); return el ? said(el.querySelector('.vam-guide-now')) : null; },
    async press(target) { (typeof target === 'string' ? all(target)[0] ?? assert.fail(`no ${target}`) : target).click(); await settle(); },
    async key(key, el = doc.activeElement ?? doc.body) { const event = el.fire('keydown', { key }); await settle(); return event; },
    seen: () => [...plugin.settings.guideSeen]
  };
}
const beginner = (options = {}) => mapView({ settings: settingsOf('on'), ...options });
const button = (view, text) => dom.findAll(view.note().el, item => item.tag === 'button' && item.text === text)[0];

// ---- 1. The lists ----

test('1: every entry of both lists has its place, one sentence, an explanation of at most three sentences and a page in 說明, in every language', () => {
  const pages = new Set(G.HELP_PAGES.map(item => item.id));
  const lists = [...G.NEW_FEATURES, ...G.FIRST_TASKS];
  const check = item => {
    assert.ok(item.id && item.place?.kind && item.name && item.tip && item.text && pages.has(item.help), `${item.id}: something is missing`);
    if (['window', 'press'].includes(item.place.kind)) assert.ok(item.place.button, `${item.id}: no button`);
    if (item.place.kind === 'menu') assert.ok(item.menu, `${item.id}: no entry of the menu`);
    for (const { id } of G.SUPPORTED_LANGUAGES) {
      const say = key => G.translate(id, key);
      for (const key of [item.name, item.tip, item.text]) assert.ok(say(key) && say(key) !== key, `${id} ${key}`);
      assert.ok(say(item.text).split(/[。！？]|[.!?](?:\s|$)/).filter(part => part.trim()).length <= 3, `${id} ${item.text}: more than three sentences`);
      assert.equal(say(item.tip).split(/[。！？]|[.!?](?:\s|$)/).filter(part => part.trim()).length, 1, `${id} ${item.tip}: one sentence`);
    }
  };
  lists.forEach(check);
  assert.equal(new Set([...lists.map(item => item.id), G.FIRST_MAP.id]).size, lists.length + 1, 'each id once');
  assert.throws(() => check({ ...share, text: undefined }), /missing/);
  assert.throws(() => check({ ...share, help: 'nowhere' }), /missing/);
  assert.throws(() => check({ ...share, place: { kind: 'press' } }), /no button/);
  for (const task of G.FIRST_TASKS) for (const { id } of G.SUPPORTED_LANGUAGES) assert.doesNotMatch(G.translate(id, task.tip), /新功能|new feature/i, 'it says what the feature does');
  const css = readFileSync(path.join(__dirname, '../styles.css'), 'utf8');
  assert.match(css, /--vam-guide-yellow/);
});
test('1: the six tasks, in this order', () => {
  assert.deepEqual([...G.TASK_IDS], TASKS);
  assert.deepEqual(Array.from(G.FIRST_TASKS, task => task.help), ['read', 'talk', 'one', 'book', 'talk']);
});

// ---- 2 to 7. The dots ----

test('2: as many dots as there are unseen features, and seeing one leaves the others', async () => {
  const view = mapView({ features: [share, tidy, one] });
  assert.deepEqual(view.dots(), ['b-share', 'b-tidy', 'vam-map-actions-button']);
  await view.press(view.shareButton);
  assert.deepEqual(view.dots(), ['b-tidy', 'vam-map-actions-button']);
  assert.deepEqual(view.seen(), ['new-share']);
});
test('3: the button opens its window as always, the explanation is the first thing in it, and the dot is gone without another press', async () => {
  const view = mapView({ features: [share] });
  await view.press(view.shareButton);
  assert.deepEqual(view.did, ['b-share']);
  assert.equal(view.world.modal.contentEl.children[0], view.note().el);
  assert.deepEqual(view.dots(), []);
  view.world.modal.close();
  assert.equal(view.note(), null);
  await view.press(view.shareButton);
  assert.equal(view.note(), null, 'said once');
});
test('4: in a menu each entry has its dot, the first explanation is open, another one opens when its entry is reached, and only what opened counts', async () => {
  const watchers = [];
  const view = mapView({ features: [one, two] });
  view.doc.defaultView.MutationObserver = class { constructor(run) { this.run = run; } observe(el) { watchers.push({ el, run: this.run }); } };
  await view.press(view.more);
  const [redo, search] = view.world.menu.items.map(item => item.dom);
  assert.equal(redo.parent.children[1], view.note().el, 'right under its entry');
  assert.match(view.note().text, /^Redo/);
  assert.equal(search.querySelectorAll('.vam-guide-dot').length, 1);
  assert.deepEqual(view.seen(), ['new-one']);
  assert.deepEqual(view.dots(), ['vam-map-actions-button'], 'one is left, so its button stays lit');
  search.addClass('selected');
  watchers.find(item => item.el === search).run();
  await settle();
  assert.ok(view.note().text.startsWith(G.translate('en', 'ui.search_topics')));
  assert.equal(search.parent.children[2], view.note().el);
  assert.deepEqual(view.seen(), ['new-one', 'new-two']);
  assert.deepEqual(view.dots(), []);
  view.note().el.click();
  assert.deepEqual(view.did, ['vam-map-actions-button'], 'a press on the explanation chooses nothing');
});
test('5: a button that acts at once only explains on the first press; 「開始」 or a second press does it', async () => {
  const view = mapView({ features: [tidy] });
  await view.press(view.tidyButton);
  assert.deepEqual(view.did, [], 'nothing ran');
  assert.deepEqual([view.dots(), view.seen()], [[], ['new-tidy']]);
  assert.equal(view.doc.activeElement.text, 'Start');
  await view.press(button(view, 'Start'));
  assert.deepEqual([view.did, view.note()], [['b-tidy'], null]);
  const again = mapView({ features: [tidy] });
  await again.press(again.tidyButton);
  await again.press(again.tidyButton);
  assert.deepEqual([again.did, again.note()], [['b-tidy'], null]);
});
test('5: Esc or a press beside it closes the explanation, and that counts as seen', async () => {
  for (const close of [view => view.key('Escape'), view => view.press(view.flow)]) {
    const view = mapView({ features: [tidy] });
    await view.press(view.tidyButton);
    await close(view);
    assert.deepEqual([view.note(), view.did, view.seen(), view.dots()], [null, [], ['new-tidy'], []]);
  }
});
test('5: an Enter that is still held does not start it', async () => {
  const view = mapView({ features: [tidy] });
  await view.press(view.tidyButton);
  const start = button(view, 'Start');
  start.fire('keydown', { key: 'Enter', repeat: true });
  start.fire('click');
  assert.deepEqual(view.did, []);
});
test('5: as 「停止」 the button always stops, with no explanation and no dot', async () => {
  const view = beginner();
  view.research.addClass('is-running');
  view.guide.refresh();
  assert.ok(!view.dots().includes('vam-research-all'));
  await view.press(view.research);
  assert.deepEqual([view.did, view.note()], [['vam-research-all'], null]);
});
test('6: one press clears all the others; with none left it is not offered', async () => {
  for (const n of [1, 16, 100]) {
    const many = Array.from({ length: n }, (_, i) => ({ ...tidy, id: `many-${i}`, place: { kind: 'press', button: `.m-${i}` } }));
    const view = mapView({ features: many });
    for (let i = 0; i < n; i++) view.root.createEl('button', { cls: `m-${i}` });
    view.guide.refresh();
    assert.equal(view.dots().length, n);
    await view.press('.m-0');
    if (n === 1) { assert.equal(view.all('.vam-guide-clear').length, 0); continue; }
    assert.match(view.note().text, new RegExp(`Clear the other dots too \\(${n - 1}\\)`));
    await view.press('.vam-guide-clear');
    assert.deepEqual([view.dots(), view.seen().length, view.all('.vam-guide-clear').length], [[], n, 0]);
    assert.equal(view.doc.activeElement.text, 'Start', 'the keyboard stays in the explanation');
  }
});
test('7: seen or cleared, it stays away in another map, after a restart, in another language and with other words; the rest stays lit', async () => {
  const view = mapView({ features: [share, tidy] });
  await view.press(view.shareButton);
  assert.ok(view.plugin.saves);
  const saved = JSON.parse(JSON.stringify(view.plugin.settings));
  for (const language of ['zh-TW', 'zh-CN', 'en']) {
    G.setUiLanguage(language);
    const later = mapView({ settings: { ...settingsOf(), ...G.readGuide(saved) }, features: [{ ...share, text: 'ui.guide_ask_text', name: 'ui.redo' }, tidy] });
    assert.deepEqual(later.dots(), ['b-tidy'], language);
  }
  const store = { settings: settingsOf(), async saveSettings() {} };
  G.markGuideSeen(store, Array.from({ length: 6000 }, (_, i) => `x${i}`));
  G.markGuideSeen(store, ['last']);
  assert.ok(G.guideSaw(store, 'x0'), 'nothing is pushed out of the list');
});
test('7: two maps open side by side: seen in one is seen in both', async () => {
  const view = mapView({ features: [share, tidy] }), other = mapView({ plugin: view.plugin, features: [share, tidy] });
  await view.press(view.shareButton);
  assert.deepEqual(other.dots(), ['b-tidy']);
});
test('settings that are damaged or from an older version give no dots of the tasks', () => {
  for (const saved of [null, {}, { guideSeen: 'x', firstTasks: 1 }, { guideSeen: [1, 'a', null] }]) assert.equal(G.readGuide(saved).firstTasks, 'off');
  assert.deepEqual([...G.readGuide({ guideSeen: [1, 'a', null] }).guideSeen], ['a']);
});

// ---- 8. The first tasks ----

test('8: only somebody who installs VAM for the first time has them; what is new to others is not new to them', async () => {
  const updated = mapView({ features: [share] });
  assert.equal(updated.line(), null);
  assert.deepEqual(updated.dots(), ['b-share']);
  const settings = settingsOf();
  G.startFirstTasks(settings, [share]); assert.equal(settings.workspaceInitialized, true);
  const first = mapView({ settings, features: [share] });
  assert.match(first.line(), /^First steps 1\/6 Read a card$/);
  assert.ok(!first.dots().includes('b-share'));
});
test('8: they start with the first card, at 1/6, and not while the AI is still building', async () => {
  const empty = beginner({ cards: 0 });
  assert.deepEqual([empty.line(), empty.dots()], [null, []]);
  empty.world.building = true;
  empty.nodes.push({ id: 'c0', parentId: null });
  empty.guide.refresh();
  assert.deepEqual([empty.line(), empty.dots()], [null, []]);
  empty.world.building = false;
  empty.guide.refresh();
  assert.match(empty.line(), /1\/6 Read a card/);
  assert.ok(empty.world.hints, 'the first gesture hint steps aside');
});
test('8: the dots are on the chat field, 全部研究, 圖文書 and 說明, none on a card; with the chat closed, on what opens it', async () => {
  const view = beginner();
  assert.deepEqual(view.dots(), ['vam-book-button', 'vam-legend-help', 'vam-map-chat-composer', 'vam-research-all']);
  view.chat.toggleFromCommand(false);
  view.guide.refresh();
  assert.ok(view.dots().includes('vam-map-chat-toggle') && !view.dots().includes('vam-map-chat-composer'));
  await view.press(view.chatKey);
  assert.deepEqual([view.note().at, view.seen().includes('task-ask')], ['vam-map-chat-form', true]);
});
test('8: from one to the next by 「下一個」, each explanation where the feature is, the last one says it was all', async () => {
  const view = beginner();
  await view.press('button.vam-guide-to');
  assert.equal(view.note().at, 'vam-read-flow');
  assert.match(view.line(), /2\/6 Read a card$/, 'the line names the one that is open');
  assert.equal(view.all('button.vam-guide-to').length, 0, 'and does not offer the next one a second time');
  await view.press('.vam-guide-next');
  assert.deepEqual([view.note().at, view.world.reading], ['vam-map-chat-form', null]);
  await view.press('.vam-guide-next');
  assert.equal(view.note().el.closest('.modal').classes[1], 'vam-research-pick');
  await view.press('.vam-guide-next');
  assert.ok(view.did.includes('closed vam-research-pick'), 'the one before is closed');
  assert.ok(view.note().el.closest('.book'));
  await view.press('.vam-guide-next');
  assert.deepEqual([view.note().at, view.world.basics], ['help-page', true]);
  assert.match(view.note().text, /everything that matters/);
  assert.equal(view.all('.vam-guide-next').length, 0);
  assert.equal(view.line(), null, 'the whole of 說明 stands there now');
  assert.deepEqual(view.seen(), TASKS);
  view.legend.closeHelp();
  await settle();
  assert.match(view.line(), /6\/6 You have seen everything that matters/);
  assert.deepEqual(view.dots(), []);
  const later = mapView({ settings: { ...settingsOf(), ...G.readGuide(JSON.parse(JSON.stringify(view.plugin.settings))) } });
  assert.equal(later.line(), null, 'gone when Obsidian is opened again');
});
test('8: found by oneself, in any order, it is ticked too; the list shows six and leads to each', async () => {
  const view = beginner();
  await view.press(view.helpButton);
  assert.equal(view.world.basics, true);
  view.legend.closeHelp();
  await view.press(view.book);
  view.world.modal.close();
  await settle();
  assert.match(view.line(), /3\/6 Read a card/);
  await view.press('.vam-guide-more');
  assert.equal(view.all('.vam-guide-row').length, 6);
  assert.deepEqual(view.all('.vam-guide-row').map(row => row.hasClass('is-done')), [true, false, false, false, true, true]);
  await view.press(view.all('.vam-guide-row')[4]);
  assert.match(view.note().text, /^Make a picture book/, 'one that was done can be read again');
  assert.equal(view.all('.vam-guide-row').length, 0, 'the list folds: it would cover what is shown');
});
test('8: any card opened for reading ticks it; another card takes the explanation away', async () => {
  const view = beginner();
  view.read('c2');
  await settle();
  assert.deepEqual([view.note().at, view.seen().includes('task-read')], ['vam-read-flow', true]);
  view.flow.empty();
  view.guide.reading(true);
  assert.equal(view.note().at, 'vam-read-flow', 'drawn anew, it is still there');
  view.read('c1');
  await settle();
  assert.equal(view.note(), null);
});
test('8: the map is drawn again while a button of the line is pressed: the press is not lost', async () => {
  const view = beginner(), [to] = view.all('button.vam-guide-to');
  to.fire('pointerdown');
  view.guide.refresh();
  assert.ok(to.isConnected);
  to.fire('click');
  await settle();
  assert.equal(view.note().at, 'vam-read-flow');
});
test('8: a map that is not read level by level shows its first card instead', async () => {
  const view = beginner();
  view.world.readable = false;
  await view.press('button.vam-guide-to');
  assert.deepEqual(view.did, ['select top']);
  assert.match(view.note().text, /^Read a card/);
});
test('8: two sentences with names of this map go into the message field, are not sent, and leave a draft alone', async () => {
  const view = beginner();
  view.chat.draft = 'My own words';
  await view.press(view.field);
  assert.match(view.note().text, /Shorten “Card c1” to one sentence .*for “Card c2”/);
  await view.press('.vam-guide-try');
  assert.equal(view.chat.draft, 'My own words\nShorten “Card c1” to one sentence');
  assert.deepEqual(view.did, []);
  await view.press(view.send);
  assert.equal(view.note(), null, 'sent: the explanation goes');
});
test('8: what would be refused or asked first explains beside the button, and 「開始」 goes the way of the product', async () => {
  for (const [id, cls] of [['task-book', 'vam-book-button'], ['task-research', 'vam-research-all']]) {
    const view = beginner();
    view.world.blocked.add(id);
    await view.press(`.${cls}`);
    assert.deepEqual([view.did, view.note().at, view.seen()], [[], 'view', ['task-map', id]]);
    await view.press(button(view, 'Start'));
    assert.deepEqual([view.did, view.note()], [[cls], null]);
  }
});
test('8: ✕ takes the tasks and every dot away for good', async () => {
  const view = beginner({ features: [share] });
  await view.press('.vam-guide-end');
  assert.deepEqual([view.line(), view.dots(), view.note()], [null, [], null]);
  assert.equal(view.doc.activeElement, view.helpButton, 'the keyboard is not lost');
  const later = mapView({ settings: { ...settingsOf(), ...G.readGuide(JSON.parse(JSON.stringify(view.plugin.settings))) }, features: [share] });
  assert.deepEqual([later.line(), later.dots()], [null, []]);
});
test('8: a new feature that comes meanwhile is lit beside them and is not one of the six', () => {
  const view = beginner({ features: [share] });
  assert.ok(view.dots().includes('b-share'));
  assert.match(view.line(), /1\/6/);
});
test('8: above the legend, never over it; no room, no line', () => {
  const view = beginner();
  view.legendBox.box = { left: 12, top: 500, width: 320, height: 180 };
  view.guide.refresh();
  assert.equal(view.all('.vam-guide-line')[0].style['--vam-guide-lift'], '208px');
  assert.equal(view.all('.vam-guide-line')[0].hasClass('has-no-room'), false);
  view.legendBox.box = { left: 0, top: -5, width: 320, height: 690 };
  view.guide.refresh();
  assert.equal(view.all('.vam-guide-line')[0].hasClass('has-no-room'), true);
});

// ---- 9 to 12 ----

test('9: the dots wait while a card is read and are back with the whole map', async () => {
  const css = readFileSync(path.join(__dirname, '../styles.css'), 'utf8');
  assert.match(css, /\.is-guide-away \.vam-guide-dot\.is-on-button[^{]*\{ display: none; \}/);
  const view = beginner();
  view.read('c1');
  await settle();
  assert.ok(view.root.hasClass('is-guide-away'));
  view.guide.reading(false);
  assert.equal(view.root.hasClass('is-guide-away'), false);
});
test('11: the sentence is in the name of the button while the dot is there, and shown for the keyboard', async () => {
  const view = mapView({ features: [share] }), { shareButton } = view;
  assert.equal(shareButton.attrs['aria-label'], 'Share: Every card opens for reading');
  await view.key('Tab');
  tips.length = 0;
  shareButton.focus();
  assert.deepEqual(tips, ['Share: Every card opens for reading']);
  await view.press(shareButton);
  assert.equal(shareButton.attrs['aria-label'], undefined);
});
test('12: folded into ⋮, the dot is on ⋮ and the explanations are at the entries', async () => {
  const view = beginner();
  view.book.hidden = view.research.hidden = true;
  view.guide.refresh();
  assert.deepEqual(view.dots(), ['vam-legend-help', 'vam-map-actions-button', 'vam-map-chat-composer']);
  await view.press(view.more);
  assert.match(view.note().text, /^Let AI do the research/);
  assert.ok(view.dots().includes('vam-map-actions-button'));
  await view.press('.vam-guide-next');
  assert.equal(view.world.menu.dom.isConnected, false, 'the menu closes behind it');
  assert.equal(view.world.reading, 'c0');
});
test('closed, it leaves nothing listening', async () => {
  const view = mapView({ features: [tidy] });
  await view.press(view.tidyButton);
  view.world.closed = true;
  view.guide.refresh();
  assert.equal(view.note(), null);
  assert.deepEqual(Object.values(view.doc.early).flat(), []);
});
