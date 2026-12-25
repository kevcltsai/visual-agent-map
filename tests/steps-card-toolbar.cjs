// V3.3 B08: the card toolbar from the action list (card-actions.ts CARD_TOOLBAR), the Style button wired to style-popover.ts
// and its write gates, and the entries that left the toolbar (Add subcard, Add summary) kept in the card ⋯ and right-click.
// Real view + repository.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { core, fixture, DEFAULT_SETTINGS, obsidian, withExpansionCoordinator, attachTopicRuns, until } = S;
const { element, findAll } = dom;
const MAP = 'Agent Workspace/Topics/map-a/Map.md';

async function harness(spec) {
  const { repo, app, contents } = fixture('en');
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(mapDoc));
  const byKey = new Map();
  for (const [key, parent, opt = {}] of spec) {
    const created = await repo.createNote(key, 'gpt-6-luna', mapDoc, MAP, 'workspace');
    if (parent) created.parentId = byKey.get(parent).id;
    Object.assign(created, { x: byKey.size * 400, y: 0 });
    mapDoc.nodes.push(created);
    byKey.set(key, created);
    const prompt = opt.prompt === undefined ? `Prompt ${key}` : opt.prompt;
    await repo.updateNote(created.path, { prompt });
    if (!opt.noAi) contents.set(created.path, contents.get(created.path).replace(/^---\r?\n/, '---\nai-card: true\n')); // a legacy AI card
    if (opt.locked) await repo.writeAiLocked(created.path, true);
  }
  await repo.saveMap(MAP, mapDoc);
  const notices = [], menus = [];
  const host = withExpansionCoordinator({
    repo, settings: { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna', cliReasoning: 'low' }, running: new Set(), logs: { appendLog() {} },
    rebuildDerivedData: async () => {}, expansionBatches: new Map(),
    recordFailure: (_l, e) => String(e?.message ?? e), views: () => [], mutate: async work => work(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    openDetails: async () => {},
    askModel: async () => { throw new Error('no model call in these tests'); }
  });
  repo.settings = host.settings;
  class Menu {
    constructor() { this.items = []; menus.push(this); }
    addItem(cb) { const item = { title: '', checked: undefined, click: null }; cb({ setTitle(v) { item.title = v; return this; }, setIcon() { return this; }, setChecked(v) { item.checked = v; return this; }, onClick(fn) { item.click = fn; return this; }, setWarning() { return this; } }); this.items.push(item); return this; }
    addSeparator() { this.items.push({ separator: true }); return this; } showAtMouseEvent() { return this; } showAtPosition() { return this; }
  }
  const Modal = dom.makeModal();
  const { VisualAgentMapView } = S.load('main.ts', { obsidian: { ...obsidian, Notice: dom.makeNotice(notices), Modal, Menu } }, { createFragment: dom.createFragment, CSS: { escape: v => v }, createSvg: dom.createSvg, createEl: (tag, value) => element(tag, value), createSpan: value => element('span', typeof value === 'string' ? { cls: value } : value), requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
  const view = new VisualAgentMapView({ app }, attachTopicRuns(host));
  view.chatHighlight.armHighlightFade = () => {};
  const hydrate = async () => { view.notes = new Map(await Promise.all(mapDoc.nodes.map(async n => [n.id, await repo.readNote(n.path, mapDoc)]))); };
  Object.assign(view, { path: MAP, map: mapDoc, contentEl: element('div'), render() {}, ancestorContext: async () => '', focusNode() {}, openDetails() {} }); Object.assign(view.mapWrite ??= {}, { hydrate });
  Object.assign(view.mapCanvas ??= {}, { stageEl: element('div') });
  view.plugin.topicRuns.charts.ask = () => {};
  view.mapCanvas.viewportEl = element('div');
  view.mapCanvas.viewportEl.getBoundingClientRect = () => ({ left: 10, top: 5, right: 810, bottom: 605, width: 800, height: 600 });
  view.mapCanvas.viewportEl.clientWidth = 800; view.mapCanvas.viewportEl.clientHeight = 600;
  await hydrate();
  const raw = key => contents.get(byKey.get(key).path);
  const node = key => byKey.get(key);
  return { repo, contents, view, menus, raw, node };
}

const buttons = tools => findAll(tools, i => i.tag === 'button');
const has = (i, cls) => !!i.cls?.split(' ').includes(cls);
// The tool classes in order, one per button (the first vam-* class after vam-card-tool).
const kinds = tools => buttons(tools).map(b => b.cls.split(' ').find(c => c.startsWith('vam-') && c !== 'vam-card-tool'));
const paint = (h, key) => { const tools = element('div'); h.view.cardToolbar.paintCardToolbar(tools, h.node(key)); return tools; };
const popoverIn = (h, tools) => [tools, h.view.contentEl, h.view.mapCanvas.stageEl, h.view.mapCanvas.viewportEl].flatMap(root => findAll(root, i => has(i, 'vam-style-popover')))[0];
const openStyle = (h, key) => {
  const tools = paint(h, key);
  const style = buttons(tools).find(b => has(b, 'vam-card-tool-style'));
  assert.ok(style, 'the toolbar has Style');
  style.click();
  const pop = popoverIn(h, tools);
  assert.ok(pop, 'Style opens the style popover');
  return { tools, style, pop, choice: id => findAll(pop, i => i.dataset?.styleChoice === id)[0] };
};
const settle = async () => { for (let i = 0; i < 6; i++) await dom.tick(); };

test('B08 toolbar: an ordinary card shows AI | Style | Note | More, with no Add and no Add summary', async () => {
  const h = await harness([['a', null, { noAi: true }]]);
  const tools = paint(h, 'a');
  assert.deepEqual(kinds(tools), ['vam-card-tool-ai', 'vam-card-tool-style', 'vam-detail-button', 'vam-card-tool-more']);
  const [ai, style] = buttons(tools);
  assert.equal(ai.attrs['aria-haspopup'], 'menu');
  assert.equal(style.attrs['aria-haspopup'], 'dialog');
  assert.ok(!buttons(tools).some(b => has(b, 'vam-add-child-tool') || has(b, 'vam-card-tool-add-summary')));
});

test('相關卡片 stands after Note where the summaries show, only when there is another map; a card in 逐層看 has a tab for it instead', async () => {
  const h = await harness([['a', null, { noAi: true }]]);
  let others = true, reads = false;
  Object.defineProperty(h.view, 'relatedJumps', { value: { offered: () => others } });
  Object.defineProperty(h.view, 'levels', { value: { holds: () => reads } });
  const shown = () => buttons(paint(h, 'a')).some(b => has(b, 'vam-card-tool-related'));
  assert.equal(kinds(paint(h, 'a')).indexOf('vam-card-tool-related'), 3);
  reads = true;
  assert.equal(shown(), false);
  [reads, others] = [false, false];
  assert.equal(shown(), false);
});

test('B08 toolbar: a legacy AI card (locked, ordinary) shows the ordinary toolbar', async () => {
  const h = await harness([['idle', null], ['locked', null, { locked: true }]]);
  for (const key of ['idle', 'locked'])
    assert.deepEqual(kinds(paint(h, key)), ['vam-card-tool-ai', 'vam-card-tool-style', 'vam-detail-button', 'vam-card-tool-more'], key);
});

test('B08 toolbar: read-only (notes still loading) leaves only Note and ⋯ (its rows greyed, decision #35) on an ordinary and an AI card', async () => {
  const h = await harness([['a', null, { noAi: true }], ['b', null]]);
  h.view.noteLoading.noteLoad = { pending: true };
  for (const key of ['a', 'b']) assert.deepEqual(kinds(paint(h, key)), ['vam-detail-button', 'vam-card-tool-more'], `${key} while loading`);
});

test('B08 style popover: changing the colour writes only the topic-color key, in one step that one undo reverts byte for byte', async () => {
  const h = await harness([['a', null, { noAi: true }]]);
  const before = h.raw('a');
  const { choice } = openStyle(h, 'a');
  choice('color-red').click();
  await until(() => h.raw('a') !== before);
  await settle();
  const after = h.raw('a');
  const lines = s => s.split('\n');
  const changed = lines(after).filter(l => !lines(before).includes(l));
  assert.deepEqual(changed.map(l => l.split(':')[0]), ['topic-color'], 'only the colour key is added');
  assert.deepEqual(lines(before).filter(l => !lines(after).includes(l)), [], 'nothing else is removed or rewritten');
  await h.view.history.undo().undo();
  assert.equal(h.raw('a'), before, 'one undo reverts it');
  assert.equal(h.view.history.canUndo, false, 'the change was one step');
});

test('B08 style popover: while the card is being merged, or read-only, a click writes nothing', async () => {
  const h = await harness([['a', null, { noAi: true }], ['kid', 'a', { noAi: true }]]);
  const before = { a: h.raw('a'), kid: h.raw('kid') };
  const merging = openStyle(h, 'a');
  h.view.runAvailability.isMerging = () => true;
  merging.choice('branch').checked = true; merging.choice('branch').change();
  merging.choice('color-blue').click();
  merging.choice('bold').click();
  await settle();
  assert.deepEqual({ a: h.raw('a'), kid: h.raw('kid') }, before, 'merging: no write');
  h.view.runAvailability.isMerging = () => false;
  const ro = openStyle(h, 'a');
  h.view.noteLoading.noteLoad = { pending: true };
  ro.choice('color-blue').click();
  ro.choice('size-large').click();
  await settle();
  assert.deepEqual({ a: h.raw('a'), kid: h.raw('kid') }, before, 'read-only: no write');
  h.view.noteLoading.noteLoad = null;
  const shown = openStyle(h, 'a');
  h.view.presentationSession.presentation = true;
  shown.choice('color-green').click();
  shown.choice('line-thick').click();
  await settle();
  assert.deepEqual({ a: h.raw('a'), kid: h.raw('kid') }, before, 'presentation: no write');
  assert.equal(h.view.history.canUndo, false);
});

test('B08 style popover: "whole branch" with only the subtopic merging refuses the whole write (neither card changes); without it the card alone is styled', async () => {
  const h = await harness([['a', null, { noAi: true }], ['kid', 'a', { noAi: true }]]);
  const before = { a: h.raw('a'), kid: h.raw('kid') };
  const kidId = h.node('kid').id;
  h.view.runAvailability.isMerging = id => id === kidId;
  const { choice } = openStyle(h, 'a');
  choice('branch').checked = true; choice('branch').change();
  choice('color-blue').click();
  choice('bold').click();
  await settle();
  assert.deepEqual({ a: h.raw('a'), kid: h.raw('kid') }, before, 'a merging subtopic blocks the branch write for both cards');
  assert.equal(h.view.history.canUndo, false);
  choice('branch').checked = false; choice('branch').change();
  choice('color-blue').click();
  await until(() => h.raw('a') !== before.a);
  await settle();
  assert.equal(h.raw('kid'), before.kid, 'the merging subtopic stays as it was');
});

test('B08 render: an ordinary card builds one action context and never looks the selection up for references; a legacy AI card is built the same way', async () => {
  const h = await harness([['a', null, { noAi: true }], ['b', null]]);
  h.view.cardMarks.labelCard = () => {};
  const count = { ctx: 0, outline: 0 };
  const ctxOf = h.view.cardActionContext.bind(h.view), outlineOf = h.view.outlineImportRun.outlineImportTarget.bind(h.view);
  h.view.cardActionContext = target => { count.ctx++; return ctxOf(target); };
  h.view.outlineImportRun.outlineImportTarget = () => { count.outline++; return outlineOf(); };
  h.view.renderNode(h.node('a'));
  assert.deepEqual(count, { ctx: 1, outline: 0 }, 'ordinary card');
  count.ctx = 0; count.outline = 0;
  h.view.renderNode(h.node('b'));
  assert.deepEqual(count, { ctx: 1, outline: 0 }, 'legacy AI card');
  assert.equal(findAll(h.view.mapCanvas.cardEls.get(h.node('b').id), i => has(i, 'vam-card-tool-run')).length, 0, 'no Run');
});

test('B08 toolbar: Add subcard and Add summary left the toolbar and are in both the card ⋯ and its right-click menu', async () => {
  const h = await harness([['a', null, { noAi: true }]]);
  const tools = paint(h, 'a');
  const moreButton = buttons(tools).find(b => has(b, 'vam-card-tool-more'));
  moreButton.getBoundingClientRect = () => ({ left: 0, bottom: 0 });
  moreButton.click();
  const more = h.menus.at(-1).items.map(i => i.title);
  const Menu = h.menus[0].constructor;
  const context = new Menu();
  h.view.cardMenu.addCardMenuActions(context, h.node('a'));
  const right = context.items.map(i => i.title);
  for (const title of ['Add subcard', 'Add summary']) {
    assert.ok(more.includes(title), `⋯ has ${title}: ${more.join(' | ')}`);
    assert.ok(right.includes(title), `right-click has ${title}: ${right.join(' | ')}`);
  }
  assert.ok(right.includes('Style…') && !more.includes('Style…'), 'Style is on the toolbar and the right-click, not in ⋯');
});

test('B08 style popover: "apply to the whole branch" styles the card and its subtopic in one step that one undo reverts', async () => {
  const h = await harness([['a', null, { noAi: true }], ['kid', 'a', { noAi: true }]]);
  const before = { a: h.raw('a'), kid: h.raw('kid') };
  const { choice } = openStyle(h, 'a');
  choice('branch').checked = true;
  choice('bold').click();
  await until(() => h.raw('kid') !== before.kid);
  await settle();
  for (const key of ['a', 'kid']) assert.match(h.raw(key), /topic-style:[\s\S]*bold/, `${key} is bold`);
  await h.view.history.undo().undo();
  assert.deepEqual({ a: h.raw('a'), kid: h.raw('kid') }, before, 'one undo reverts both');
  assert.equal(h.view.history.canUndo, false, 'the branch change was one step');
});

test('B08 toolbar (B19b-x, decision #62: the structure lock covers parent and order only): Style stays under the picture-book structure lock and under the AI lock', async () => {
  const h = await harness([['a', null, { noAi: true }]]);
  h.view.runAvailability.bookLock = () => ({ ai: false, structure: true });
  assert.deepEqual(kinds(paint(h, 'a')), ['vam-card-tool-ai', 'vam-card-tool-style', 'vam-detail-button', 'vam-card-tool-more']);
  h.view.runAvailability.bookLock = () => ({ ai: true, structure: false });
  assert.deepEqual(kinds(paint(h, 'a')), ['vam-card-tool-style', 'vam-detail-button', 'vam-card-tool-more']);
});

test('B19b-x style popover under both picture-book locks: every choice writes (colour only topic-color, the rest only topic-style, the whole branch too); Map.md unchanged', async () => {
  const h = await harness([['a', null, { noAi: true }], ['kid', 'a', { noAi: true }], ['other', null, { noAi: true }]]);
  h.view.runAvailability.bookLock = () => ({ ai: true, structure: true });
  const map = () => h.contents.get(MAP);
  const before = { a: h.raw('a'), kid: h.raw('kid'), other: h.raw('other'), map: map() };
  const lines = s => s.split('\n');
  const { choice } = openStyle(h, 'a');
  choice('color-red').click();
  await until(() => h.raw('a') !== before.a);
  await settle();
  assert.deepEqual(lines(h.raw('a')).filter(l => !lines(before.a).includes(l)).map(l => l.split(':')[0]), ['topic-color'], 'colour: only the topic-color key is added');
  assert.deepEqual(lines(before.a).filter(l => !lines(h.raw('a')).includes(l)), [], 'colour: nothing else is removed or rewritten');
  assert.equal(h.raw('kid'), before.kid, 'colour: the subtopic is not touched');
  assert.equal(map(), before.map, 'colour: Map.md unchanged');
  const colored = h.raw('a');
  for (const id of ['bold', 'border-thick', 'line-thick', 'size-large']) {
    const was = h.raw('a');
    choice(id).click();
    await until(() => h.raw('a') !== was);
    await settle();
  }
  assert.match(h.raw('a'), /topic-style:[\s\S]*bold[\s\S]*text-large/, 'bold, outline, line and size all written');
  const strip = s => s.replace(/^topic-style:.*(\n\s+- .*)*\n?/m, '');
  assert.equal(strip(h.raw('a')), strip(colored), 'styles: only the topic-style key changes');
  const kidBefore = h.raw('kid');
  choice('branch').checked = true; choice('branch').change();
  choice('size-small').click();
  await until(() => h.raw('kid') !== kidBefore);
  await settle();
  assert.match(h.raw('kid'), /text-small/, 'the whole branch is styled under the lock');
  assert.equal(strip(h.raw('kid')), strip(before.kid), 'branch: only topic-style changes on the subtopic');
  assert.equal(h.raw('other'), before.other, 'a card outside the branch is not touched');
  assert.equal(map(), before.map, 'Map.md unchanged (no parent, order or position change)');
});

test('B08 style popover: a refused choice puts the saved pressed state back (no colour stays pressed)', async () => {
  const h = await harness([['a', null, { noAi: true }]]);
  const before = h.raw('a');
  const { choice } = openStyle(h, 'a');
  h.view.runAvailability.isMerging = () => true;
  choice('color-red').click();
  await settle();
  assert.equal(h.raw('a'), before, 'no write');
  assert.equal(choice('color-red').attrs['aria-pressed'], 'false', 'red is not left pressed');
  assert.equal(choice('color-none').attrs['aria-pressed'], 'true', 'the saved "none" is pressed again');
});

test('B08 style popover: a repaint takes it out and puts it back under its card; it closes when the card is gone', async () => {
  const h = await harness([['a', null, { noAi: true }]]);
  const overlay = h.view.contentEl.createDiv('vam-canvas-overlay');
  h.view.mapCanvas.cardEls.set(h.node('a').id, element('div'));
  const { pop } = openStyle(h, 'a');
  const inside = findAll(pop, i => i.tag === 'button')[0];
  h.view.contentEl.ownerDocument = { activeElement: inside };
  let refocused = 0; inside.focus = () => { refocused++; };
  const held = h.view.cardStyle.detachStylePopover();
  assert.equal(held, inside, 'it held the focus');
  assert.ok(!findAll(h.view.contentEl, i => i === pop).length, 'taken out for the repaint');
  h.view.cardStyle.remountStylePopover(held);
  assert.ok(overlay.children.includes(pop), 'put back into the overlay');
  assert.equal(refocused, 1, 'the focus goes back inside');
  assert.ok(h.view.cardStyle.styleOpen, 'still open');
  h.view.mapCanvas.cardEls.delete(h.node('a').id);
  h.view.cardStyle.remountStylePopover(h.view.cardStyle.detachStylePopover());
  assert.equal(h.view.cardStyle.styleOpen, null, 'closed: the card is gone');
});
