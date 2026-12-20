// Annotated image P3a: how the view draws an annotated image, its right-click menu, convert / edit note / convert back /
// delete (one undo step each), and the read-only cases. The data layer is tested in steps-annotated-image.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian, core, withExpansionCoordinator } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { loadSource } = require('./support-replay.cjs');
const { element, find, findAll } = dom;
const plain = value => JSON.parse(JSON.stringify(value));
const TOPICS = 'Agent Workspace/Topics';
const MAP = `${TOPICS}/map-a/Map.md`;
const image = (over = {}) => ({ id: 'img1', kind: 'image', path: 'attachments/a.png', x: 100, y: 50, w: 200, h: 100, ...over });
const annotated = (over = {}) => ({ id: 'img1', kind: 'annotated-image', path: 'attachments/a.png', x: 100, y: 50, w: 200, h: 100, anchors: [], ...over });
const anchor = (id = 'a1') => ({ id, at: { kind: 'image-2d', x: 0.5, y: 0.5 }, note: 'cow back' });

async function harness(items, lang = 'en') {
  const { repo, app, contents, trashed } = fixture(lang, { linkIndex: true });
  const settings = { ...DEFAULT_SETTINGS, language: lang, cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  const doc = { id: 'map-a', title: 'A', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders(`${TOPICS}/map-a`);
  await app.vault.create(MAP, core.serializeMap(doc));
  const root = await repo.createNote('Root', 'gpt-6-luna', doc, MAP, 'workspace');
  doc.nodes.push(root);
  if (items) doc.canvasItems = typeof items === 'function' ? items(root.id) : items;
  await repo.saveMap(MAP, doc);
  await repo.rebuildDerivedData();
  await app.vault.create('attachments/a.png', 'png-bytes');
  app.vault.getResourcePath = file => `app://vault/${file.path}`;
  const opened = [];
  app.workspace = { getLeaf: () => ({ openFile: async file => { opened.push(file.path); } }) };
  const menus = [];
  class Menu {
    constructor() { this.items = []; menus.push(this); }
    addItem(cb) { const item = { title: '', disabled: false, dom: element('div'), setTitle(t) { this.title = t; return this; }, setIcon(i) { this.icon = i; return this; }, setWarning() { this.warning = true; return this; }, setDisabled(d) { this.disabled = d; return this; }, onClick(fn) { this.fn = fn; return this; } }; cb(item); this.items.push(item); return this; }
    addSeparator() { return this; } showAtMouseEvent() { this.mouse = true; return this; } showAtPosition(at) { this.at = at; return this; }
  }
  const modals = [];
  const BaseModal = dom.makeModal();
  class Modal extends BaseModal { constructor(a) { super(a); modals.push(this); } }
  const notices = [];
  /** Just enough of Obsidian's Setting for the topic picker: a row with a name and buttons. */
  class Setting {
    constructor(parent) { this.el = parent.createDiv('setting-item'); }
    setName(text) { this.el.createSpan({ text }); return this; } setDesc(text) { this.el.createSpan({ text }); return this; }
    addButton(cb) { const b = this.el.createEl('button'); cb({ setButtonText(t) { b.text = t; return this; }, onClick(fn) { b.addEventListener('click', fn); return this; } }); return this; }
  }
  const { VisualAgentMapView, setUiLanguage } = lang === 'en'
    ? { ...load('main.ts', { obsidian: { ...obsidian, Menu, Modal, Setting, Notice: dom.makeNotice(notices) } }, { createFragment: dom.createFragment, createSvg: dom.createSvg, CSS: { escape: v => v }, requestAnimationFrame: run => { run(); return 1; }, cancelAnimationFrame() {} }), setUiLanguage() {} }
    : loadSource('export { VisualAgentMapView } from "./main"; export { setUiLanguage } from "./i18n";', { obsidian: { ...obsidian, Menu, Modal, Setting, Notice: dom.makeNotice(notices) } }, { createFragment: dom.createFragment, createSvg: dom.createSvg, CSS: { escape: v => v }, requestAnimationFrame: run => { run(); return 1; }, cancelAnimationFrame() {} });
  setUiLanguage(lang);
  let pending = Promise.resolve();
  const plugin = withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    mutate: work => (pending = Promise.resolve().then(work))
  });
  const view = new VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = element('div'); view.mapCanvas.stageEl = element('div');
  view.mapCamera.focusNode = () => {}; view.openDetails = () => {};
  view.mapWrite.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  await view.mapWrite.hydrate();
  view.render = () => { view.mapCanvas.stageEl.children = []; view.mapCanvas.stageEl.child('div', 'vam-node'); view.canvasImageLayer.renderCanvasItems(); };
  const settle = async () => { await pending; await dom.tick(); await pending; await dom.tick(); };
  const onDisk = async () => { const got = (await repo.readMap(MAP)).canvasItems; return got === undefined ? undefined : plain(got); };
  const imageEl = () => find(view.mapCanvas.stageEl, i => i.hasClass('vam-canvas-image'));
  /** A right-click (or, with `keyboard`, the Menu key at (0, 0)) on the image; returns the menu it opened, if any. */
  const contextMenu = (keyboard = false) => {
    const el = imageEl(), before = menus.length;
    el.getBoundingClientRect = () => ({ left: 7, bottom: 99 });
    let prevented = false;
    view.onCanvasContextMenu({ target: { closest: sel => (sel === '.vam-canvas-image' ? el : null) }, clientX: keyboard ? 0 : 5, clientY: keyboard ? 0 : 5, preventDefault() { prevented = true; } });
    return menus.length > before ? Object.assign(menus.at(-1), { prevented }) : null;
  };
  const titleOf = item => (typeof item.title === 'string' ? item.title : findAll(item.title, i => i.tag === 'span').map(i => i.text).join(' | '));
  const pick = (menu, text) => menu.items.find(i => titleOf(i).startsWith(text));
  return { repo, app, view, settle, onDisk, imageEl, contextMenu, titleOf, pick, menus, modals, notices, opened, contents, trashed, fileText: () => contents.get(MAP) };
}

const bar = el => find(el, i => i.hasClass('vam-annotated-bar'));

test('plain image: no annotated class, no title bar, same aria-label', async () => {
  const h = await harness([image()]);
  h.view.render();
  const el = h.imageEl();
  assert.equal(el.cls, 'vam-canvas-image');
  assert.equal(el.attrs['aria-label'], 'Image: a.png');
  assert.equal(bar(el), undefined);
});

test('annotated image: accent class, title bar with pill, note and anchor count, aria-label', async () => {
  const h = await harness([annotated({ note: 'Cow scan', anchors: [anchor('a1'), anchor('a2')] })]);
  h.view.render();
  const el = h.imageEl();
  assert.ok(el.hasClass('is-annotated'));
  assert.equal(el.attrs['aria-label'], 'Annotated image: Cow scan');
  assert.equal(el.attrs.role, 'group');
  assert.equal(el.tabIndex, 0);
  const b = bar(el);
  assert.equal(find(b, i => i.hasClass('vam-annotated-pill')).children.map(c => c.text).join(''), 'Annotated image');
  assert.equal(find(b, i => i.hasClass('vam-annotated-pill-icon')).iconName, 'map-pin');
  assert.equal(find(b, i => i.hasClass('vam-annotated-note')).text, 'Cow scan');
  assert.equal(find(b, i => i.hasClass('vam-annotated-count')).text, '2 anchor(s)');
  assert.equal(find(el, i => i.tag === 'img').attrs.src, 'app://vault/attachments/a.png');
  assert.ok(find(el, i => i.hasClass('vam-canvas-image-handle')));
});

test('annotated image without a note shows the file name', async () => {
  const h = await harness([annotated()]);
  h.view.render();
  assert.equal(find(bar(h.imageEl()), i => i.hasClass('vam-annotated-note')).text, 'a.png');
  assert.equal(h.imageEl().attrs['aria-label'], 'Annotated image: a.png');
});

test('counter-example (security): hostile notes stay plain text in the bar and the aria-label', async () => {
  for (const hostile of ['<img src=x onerror=alert(1)>', 'javascript:alert(1)', '{{x}}', 'line one\nline two', 'x'.repeat(300)]) {
    const h = await harness([annotated({ note: hostile })]);
    h.view.render();
    const el = h.imageEl();
    const note = h.view.map.canvasItems[0].note;
    assert.ok(note.length <= 200 && !note.includes('\n'), hostile);
    assert.equal(find(bar(el), i => i.hasClass('vam-annotated-note')).text, note);
    assert.equal(el.attrs['aria-label'], `Annotated image: ${note}`);
    const imgs = findAll(el, i => i.tag === 'img');
    assert.equal(imgs.length, 1, 'only the real picture is an img element');
    assert.equal(imgs[0].attrs.onerror, undefined);
    assert.equal(findAll(bar(el), i => i.tag === 'img').length, 0);
  }
});

test('counter-example (missing file): placeholder shows, bar and data stay, the file is unchanged', async () => {
  const items = [annotated({ path: 'attachments/lost.png', note: 'gone', anchors: [anchor()] })];
  const h = await harness(items);
  const before = h.fileText();
  h.view.render();
  const el = h.imageEl();
  assert.ok(el.hasClass('is-missing'));
  assert.ok(bar(el), 'title bar stays');
  assert.equal(findAll(el, i => i.tag === 'span' && i.text === 'lost.png').length, 1);
  assert.equal(find(el, i => i.tag === 'img'), undefined);
  await h.repo.saveMap(MAP, await h.repo.readMap(MAP));
  assert.equal(h.fileText(), before);
  assert.deepEqual(await h.onDisk(), items);
});

test('a missing picture that fails to load keeps the bar too', async () => {
  const h = await harness([annotated({ note: 'n' })]);
  h.view.render();
  const el = h.imageEl();
  find(el, i => i.tag === 'img').fire('error', {});
  assert.ok(el.hasClass('is-missing'));
  assert.ok(bar(el));
  assert.equal(find(el, i => i.tag === 'img'), undefined);
});

test('menu on a plain image: image exploration, convert, open original, delete; the Menu key opens it beside the image', async () => {
  const h = await harness([image()]);
  h.view.render();
  const menu = h.contextMenu();
  assert.ok(menu.prevented && menu.mouse);
  assert.deepEqual(menu.items.map(h.titleOf), ['Image exploration…', 'Convert to annotated image…', 'Open original file', 'Delete image']);
  const key = h.contextMenu(true);
  assert.deepEqual(plain(key.at), { x: 7, y: 99 });
  menu.items[2].fn();
  assert.deepEqual(h.opened, ['attachments/a.png']);
});

test('convert: dialog with note, hint and buttons; Convert writes one undo step and undo restores the plain image', async () => {
  const h = await harness([image()]);
  h.view.render();
  h.pick(h.contextMenu(), 'Convert').fn();
  const modal = h.modals.at(-1);
  assert.equal(modal.titleEl.text, 'Convert to annotated image');
  assert.ok(findAll(modal.modalEl, i => i.text.startsWith('Write what this picture is')).length);
  assert.deepEqual(dom.buttons(modal.modalEl), ['Cancel', 'Convert']);
  const input = find(modal.modalEl, i => i.tag === 'input');
  assert.equal(input.attrs.maxlength, '200');
  input.value = '  Cow scan  ';
  const entries = h.view.history.past.length;
  dom.button(modal.modalEl, 'Convert').click();
  await h.settle();
  assert.equal(h.view.history.past.length, entries + 1);
  assert.deepEqual(await h.onDisk(), [annotated({ note: 'Cow scan' })]);
  await h.view.history.undoEntry.undo();
  assert.deepEqual(await h.onDisk(), [image()]);
});

test('convert with a blank note keeps no note field', async () => {
  const h = await harness([image()]);
  h.view.render();
  h.pick(h.contextMenu(), 'Convert').fn();
  dom.button(h.modals.at(-1).modalEl, 'Convert').click();
  await h.settle();
  assert.deepEqual(await h.onDisk(), [annotated()]);
});

test('counter-example (cancel): Cancel or closing the dialog leaves the map and the undo stack alone', async () => {
  const h = await harness([image()]);
  h.view.render();
  const before = h.fileText(), entries = h.view.history.past.length;
  h.pick(h.contextMenu(), 'Convert').fn();
  find(h.modals.at(-1).modalEl, i => i.tag === 'input').value = 'typed';
  dom.button(h.modals.at(-1).modalEl, 'Cancel').click();
  h.pick(h.contextMenu(), 'Convert').fn();
  h.modals.at(-1).close();
  await h.settle();
  assert.equal(h.fileText(), before);
  assert.equal(h.view.history.past.length, entries);
});

test('edit note: dialog starts with the current note; Save changes it in one undo step; blank clears it', async () => {
  const h = await harness([annotated({ note: 'old', anchors: [anchor()] })]);
  h.view.render();
  assert.deepEqual(h.contextMenu().items.map(i => h.titleOf(i).split(' | ')[0]), ['Image exploration', 'Place anchor', 'Edit note…', 'Convert back to plain image', 'Delete (with its anchors and relations)']);
  h.pick(h.contextMenu(), 'Edit note').fn();
  const modal = h.modals.at(-1);
  assert.equal(modal.titleEl.text, 'Edit note');
  const input = find(modal.modalEl, i => i.tag === 'input');
  assert.equal(input.value, 'old');
  input.value = 'new';
  const entries = h.view.history.past.length;
  dom.button(modal.modalEl, 'Save').click();
  await h.settle();
  assert.equal(h.view.history.past.length, entries + 1);
  assert.deepEqual(await h.onDisk(), [annotated({ note: 'new', anchors: [anchor()] })]);
  await h.view.history.undoEntry.undo();
  assert.deepEqual(await h.onDisk(), [annotated({ note: 'old', anchors: [anchor()] })]);
  h.view.render();
  h.pick(h.contextMenu(), 'Edit note').fn();
  find(h.modals.at(-1).modalEl, i => i.tag === 'input').value = '';
  dom.button(h.modals.at(-1).modalEl, 'Save').click();
  await h.settle();
  assert.equal('note' in (await h.onDisk())[0], false);
});

test('counter-example (convert back): disabled with anchors and a click changes nothing; with none it gives a field-for-field plain image', async () => {
  const h = await harness([annotated({ note: 'n', anchors: [anchor(), anchor('a2')] })]);
  h.view.render();
  const item = h.pick(h.contextMenu(), 'Convert back');
  assert.equal(item.disabled, true);
  assert.equal(h.titleOf(item), 'Convert back to plain image | Delete the 2 anchor(s) first to convert back');
  const before = h.fileText(), entries = h.view.history.past.length;
  item.fn();
  await h.settle();
  assert.equal(h.fileText(), before);
  assert.equal(h.view.history.past.length, entries);

  const free = await harness([annotated({ note: 'n' })]);
  free.view.render();
  const ok = free.pick(free.contextMenu(), 'Convert back');
  assert.equal(ok.disabled, false);
  const count = free.view.history.past.length;
  ok.fn();
  await free.settle();
  assert.equal(free.view.history.past.length, count + 1);
  const [back] = await free.onDisk();
  assert.deepEqual(back, image());
  assert.deepEqual(Object.keys(back).sort(), Object.keys(image()).sort(), 'no note, anchors or relations field');
  await free.view.history.undoEntry.undo();
  assert.deepEqual(await free.onDisk(), [annotated({ note: 'n' })]);
});

test('delete: menu and Delete key remove the image with its anchors and relations in one undo step', async () => {
  const items = [annotated({ note: 'n', anchors: [anchor()], relations: [{ kind: 'related', from: 'a1', to: 'x' }] })];
  for (const how of ['menu', 'key']) {
    const h = await harness(items);
    h.view.render();
    const entries = h.view.history.past.length;
    if (how === 'menu') h.pick(h.contextMenu(), 'Delete').fn();
    else h.imageEl().fire('keydown', { key: 'Delete', preventDefault() {} });
    await h.settle();
    assert.equal(await h.onDisk(), undefined, how);
    assert.equal(h.view.history.past.length, entries + 1, how);
    await h.view.history.undoEntry.undo();
    const back = await h.onDisk();
    assert.equal(back[0].anchors.length, 1, how);
    assert.equal(back[0].id, 'img1', how);
  }
});

test('a plain image can be deleted from its menu', async () => {
  const h = await harness([image()]);
  h.view.render();
  h.pick(h.contextMenu(), 'Delete image').fn();
  await h.settle();
  assert.equal(await h.onDisk(), undefined);
  assert.ok(h.app.vault.getAbstractFileByPath('attachments/a.png'), 'the file stays');
});

test('moving and resizing an annotated image keeps its anchors; one undo step each', async () => {
  const h = await harness([annotated({ note: 'n', anchors: [anchor()] })]);
  h.view.render();
  const entries = h.view.history.past.length;
  h.imageEl().fire('pointerdown', { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
  h.imageEl().fire('pointermove', { clientX: 40, clientY: 30 });
  h.imageEl().fire('pointerup', {});
  await h.settle();
  assert.equal(h.view.history.past.length, entries + 1);
  const [moved] = await h.onDisk();
  assert.deepEqual([moved.kind, moved.x, moved.y, moved.anchors.length], ['annotated-image', 130, 70, 1]);
  h.view.render();
  find(h.imageEl(), i => i.hasClass('vam-canvas-image-handle')).fire('pointerdown', { button: 0, clientX: 0, clientY: 0, pointerId: 2 });
  h.imageEl().fire('pointermove', { clientX: 100, clientY: 0 });
  h.imageEl().fire('pointerup', {});
  await h.settle();
  const [sized] = await h.onDisk();
  assert.equal(sized.w, 300);
  assert.equal(sized.h, 150);
  assert.equal(sized.anchors.length, 1);
});

test('counter-example (read-only): selection mode draws the look but give no menu, handle, drag or conversion', async () => {
  for (const mode of ['selection']) {
    const h = await harness([annotated({ note: 'n' }), image({ id: 'img2', x: 400 })]);
    if (mode === 'selection') h.view.selection.toggleMultiSelect();
    h.view.render();
    const els = findAll(h.view.mapCanvas.stageEl, i => i.hasClass('vam-canvas-image'));
    assert.ok(els[0].hasClass('is-annotated'), mode);
    assert.ok(bar(els[0]), mode);
    for (const el of els) {
      assert.equal(find(el, i => i.hasClass('vam-canvas-image-handle')), undefined, mode);
      assert.equal(el.listeners.pointerdown, undefined, mode);
      assert.equal(el.listeners.keydown, undefined, mode);
    }
    // V3.3 G04-x: the menu opens, every row greyed (an annotated image has no read-only row) and none runs.
    assert.ok(h.contextMenu().items.every(i => i.disabled && !i.fn), mode);
    const before = h.fileText();
    h.view.imageActions.convertImageDialog('img2');
    await h.view.canvasItemEdits.removeCanvasItem('img1');
    assert.equal(h.modals.length, 0, mode);
    assert.equal(h.fileText(), before, mode);
  }
});

// ---- P3b: anchors (draw, tooltip, place mode, dialog, edit, delete) ----------------------------------------------------
const anchorsOf = el => findAll(el, i => i.hasClass('vam-anchor'));
const at = (id, x, y, note) => ({ id, at: { kind: 'image-2d', x, y }, ...(note ? { note } : {}) });
const key = (el, k, extra = {}) => { let prevented = false; el.fire('keydown', { key: k, preventDefault() { prevented = true; }, ...extra }); return prevented; };
/** Press a key where the focus is on the image (the place mode listens on the stage). */
const stageKey = (h, k, extra = {}) => { let prevented = false; h.view.mapCanvas.stageEl.fire('keydown', { key: k, target: h.imageEl(), preventDefault() { prevented = true; }, ...extra }); return prevented; };
const crosshair = h => find(h.imageEl(), i => i.hasClass('vam-anchor-crosshair'));
const hint = h => find(h.view.contentEl, i => i.hasClass('vam-place-hint'));

test('anchors: 2D anchors are buttons at their percentages in DOM order after the picture; unknown kinds are not drawn', async () => {
  const h = await harness(root => [annotated({ note: 'n', anchors: [at('a1', 0.25, 0.75, 'cow back'), { id: 'a2', at: { kind: 'model-3d', x: 1 } }, at('a3', 1, 0)], relations: [{ kind: 'supports', from: root, to: 'a1' }] })]);
  h.view.render();
  const el = h.imageEl();
  const list = anchorsOf(el);
  assert.deepEqual(list.map(a => a.dataset.anchorId), ['a1', 'a3']);
  const order = el.children.map(c => c.tag + '.' + c.cls.split(' ')[0]);
  assert.ok(order.indexOf('button.vam-anchor') > order.indexOf('img.'), order.join());
  assert.equal(list[0].tag, 'button');
  assert.equal(list[0].tabIndex, 0);
  assert.match(list[0].style.left, /^\d+(\.\d+)?%$/);
  assert.equal(list[0].style.left, '25%');
  assert.equal(list[0].style.top, '75%');
  assert.ok(list[0].hasClass('is-linked'));
  assert.ok(!list[1].hasClass('is-linked'));
  assert.equal(list[0].attrs['aria-label'], 'Anchor: cow back. Linked to 1 topic(s)');
  assert.equal(list[1].attrs['aria-label'], 'Anchor (no note). Not linked to any topic');
  const tip = find(list[0], i => i.hasClass('vam-anchor-tip'));
  assert.equal(list[0].attrs['aria-describedby'], tip.attrs.id);
  assert.equal(tip.attrs.role, 'tooltip');
  assert.deepEqual(findAll(tip, i => i.tag === 'span' && i.text).map(i => i.text), ['cow back', 'Linked to 1 topic(s) · click to hide them']);
  assert.deepEqual(findAll(find(list[1], i => i.hasClass('vam-anchor-tip')), i => i.text).map(i => i.text), ['Not linked to any topic']);
  assert.equal(findAll(h.view.mapCanvas.stageEl, i => i.hasClass('vam-anchor')).length, 2, 'exported scene never sees them: they live only in the item element');
});

test('counter-example (security): hostile anchor notes are plain text in the label and the tooltip, style is numbers only', async () => {
  for (const hostile of ['<img src=x onerror=alert(1)>', 'javascript:alert(1)', '{{x}}', 'line one\nline two', 'x'.repeat(300)]) {
    const h = await harness([annotated({ anchors: [at('a1', 0.5, 0.5, hostile)] })]);
    h.view.render();
    const [a] = anchorsOf(h.imageEl());
    const note = h.view.map.canvasItems[0].anchors[0].note;
    assert.ok(note.length <= 200 && !note.includes('\n'), hostile);
    assert.equal(a.attrs['aria-label'], `Anchor: ${note}. Not linked to any topic`);
    assert.equal(find(a, i => i.hasClass('vam-anchor-tip-note')).text, note);
    assert.equal(findAll(a, i => i.tag === 'img').length, 0);
    assert.match(a.style.left + ' ' + a.style.top, /^\d+(\.\d+)?% \d+(\.\d+)?%$/);
    assert.equal(a.attrs.onerror, undefined);
  }
});

test('anchors: pointerdown and click on an anchor do not reach the image (no drag)', async () => {
  const h = await harness([annotated({ anchors: [at('a1', 0.5, 0.5)] })]);
  h.view.render();
  const [a] = anchorsOf(h.imageEl());
  for (const name of ['pointerdown', 'click']) {
    let stopped = false;
    for (const fn of a.listeners[name] ?? []) fn({ stopPropagation() { stopped = true; }, preventDefault() {}, button: 0 });
    assert.ok(stopped, name);
  }
});

test('place mode: menu item starts it with a centred crosshair and the hint bar; arrows move 2%, Shift 10%, clamped to 0-1', async () => {
  const h = await harness([annotated({ note: 'n' })]);
  h.view.render();
  assert.equal(h.titleOf(h.contextMenu().items[1]), 'Place anchor');
  h.pick(h.contextMenu(), 'Place anchor').fn();
  assert.equal(hint(h).attrs.role, 'status');
  assert.equal(hint(h).text, '← ↑ → ↓ to move, Shift to move further, Enter to place, Esc to cancel, or just click with the mouse');
  assert.equal(crosshair(h).style.left, '50%');
  assert.equal(crosshair(h).style.top, '50%');
  assert.ok(stageKey(h, 'ArrowRight'));
  assert.equal(crosshair(h).style.left, '52%');
  stageKey(h, 'ArrowDown', { shiftKey: true });
  assert.equal(crosshair(h).style.top, '60%');
  for (let i = 0; i < 12; i++) stageKey(h, 'ArrowLeft', { shiftKey: true });
  assert.equal(crosshair(h).style.left, '0%');
  for (let i = 0; i < 20; i++) stageKey(h, 'ArrowUp', { shiftKey: true });
  assert.equal(crosshair(h).style.top, '0%');
  for (let i = 0; i < 20; i++) stageKey(h, 'ArrowRight', { shiftKey: true });
  assert.equal(crosshair(h).style.left, '100%');
});

test('place mode: Enter on the focused annotated image enters it; a plain image does nothing', async () => {
  const h = await harness([annotated({ note: 'n' })]);
  h.view.render();
  assert.ok(key(h.imageEl(), 'Enter'));
  assert.ok(hint(h));
  const p = await harness([image()]);
  p.view.render();
  key(p.imageEl(), 'Enter');
  assert.equal(hint(p), undefined);
});

test('counter-example (cancel): Esc leaves the place mode, the map and the undo stack unchanged', async () => {
  const h = await harness([annotated({ note: 'n' })]);
  h.view.render();
  const before = h.fileText(), entries = h.view.history.past.length;
  h.view.imageAnchors.startPlacingAnchor('img1');
  stageKey(h, 'ArrowRight');
  assert.ok(stageKey(h, 'Escape'));
  await h.settle();
  assert.equal(hint(h), undefined);
  assert.equal(crosshair(h), undefined);
  assert.equal(h.modals.length, 0);
  assert.equal(h.fileText(), before);
  assert.equal(h.view.history.past.length, entries);
  stageKey(h, 'Enter');
  assert.equal(h.modals.length, 0, 'mode is over: Enter does nothing');
});

test('place mode: a mouse click on the image places at the pointer (clamped); a click elsewhere cancels', async () => {
  const h = await harness([annotated({ note: 'n' })]);
  h.view.render();
  h.imageEl().getBoundingClientRect = () => ({ left: 100, top: 50, width: 200, height: 100 });
  h.view.imageAnchors.startPlacingAnchor('img1');
  h.view.mapCanvas.stageEl.fire('click', { target: h.imageEl(), clientX: 150, clientY: 125 });
  const modal = h.modals.at(-1);
  assert.equal(modal.titleEl.text, 'New anchor');
  assert.equal(hint(h), undefined);
  dom.button(modal.modalEl, 'Done').click();
  await h.settle();
  const [a] = (await h.onDisk())[0].anchors;
  assert.deepEqual(plain(a.at), { kind: 'image-2d', x: 0.25, y: 0.75 });
  h.view.render();
  h.view.imageAnchors.startPlacingAnchor('img1');
  h.view.mapCanvas.stageEl.fire('click', { target: element('div') });
  assert.equal(hint(h), undefined);
  assert.equal(h.modals.length, 1, 'a click away cancels without a dialog');
});

test('dialog: new topic is the default; Done writes one anchor, one topic, one related relation in one undo step', async () => {
  const h = await harness([annotated({ note: 'n' })]);
  h.view.render();
  const nodes = h.view.map.nodes.length, entries = h.view.history.past.length;
  h.view.imageAnchors.startPlacingAnchor('img1');
  stageKey(h, 'ArrowRight');
  stageKey(h, 'Enter');
  const modal = h.modals.at(-1);
  assert.deepEqual(dom.buttons(modal.modalEl), ['Cancel', 'Done']);
  const radios = findAll(modal.modalEl, i => i.tag === 'input' && i.type === 'radio');
  assert.equal(radios.length, 3);
  assert.equal(radios.filter(r => r.checked).length, 1);
  assert.ok(radios[0].checked, 'the first choice (new topic) is preselected');
  assert.deepEqual(findAll(modal.modalEl, i => i.tag === 'span' && i.text).map(i => i.text).slice(0, 3), ['Add a new topic (relation: related)', 'Pick an existing topic…', 'Do not link yet']);
  const input = find(modal.modalEl, i => i.tag === 'input' && i.type === 'text');
  assert.equal(input.attrs.maxlength, '200');
  input.value = 'Cow back';
  dom.button(modal.modalEl, 'Done').click();
  await h.settle();
  assert.equal(h.view.history.past.length, entries + 1);
  const disk = await h.repo.readMap(MAP);
  assert.equal(disk.nodes.length, nodes + 1);
  const created = disk.nodes.at(-1);
  assert.equal((await h.repo.readNote(created.path, disk)).title, 'Cow back');
  const [img] = plain(disk.canvasItems);
  assert.equal(img.anchors.length, 1);
  assert.equal(img.anchors[0].note, 'Cow back');
  assert.deepEqual(img.anchors[0].at, { kind: 'image-2d', x: 0.52, y: 0.5 });
  assert.match(img.anchors[0].id, /^[A-Za-z0-9_-]{1,64}$/);
  assert.ok(!disk.nodes.some(n => n.id === img.anchors[0].id), 'anchor id never equals a node id');
  assert.deepEqual(img.relations, [{ kind: 'related', from: img.anchors[0].id, to: created.id, ring: true }]);
  assert.equal(created.parentId, null, 'image-centre: a new topic is top level, not a child of the main topic');
  await h.view.history.undoEntry.undo();
  const back = await h.repo.readMap(MAP);
  assert.equal(back.nodes.length, nodes);
  assert.deepEqual(plain(back.canvasItems), [annotated({ note: 'n' })]);
});

test('dialog: a blank note gives the default new-topic title; "do not link yet" adds only the anchor', async () => {
  const h = await harness([annotated({ note: 'n' })]);
  h.view.render();
  h.view.imageAnchors.startPlacingAnchor('img1');
  stageKey(h, 'Enter');
  dom.button(h.modals.at(-1).modalEl, 'Done').click();
  await h.settle();
  const disk = await h.repo.readMap(MAP);
  assert.equal(disk.nodes.length, 2);
  assert.equal((await h.repo.readNote(disk.nodes.at(-1).path, disk)).title, 'New topic');
  assert.equal('note' in plain(disk.canvasItems)[0].anchors[0], false);

  const g = await harness([annotated({ note: 'n' })]);
  g.view.render();
  g.view.imageAnchors.startPlacingAnchor('img1');
  stageKey(g, 'Enter');
  const radios = findAll(g.modals.at(-1).modalEl, i => i.tag === 'input' && i.type === 'radio');
  radios[2].checked = true; radios[2].change();
  const entries = g.view.history.past.length;
  dom.button(g.modals.at(-1).modalEl, 'Done').click();
  await g.settle();
  const after = await g.repo.readMap(MAP);
  assert.equal(after.nodes.length, 1);
  assert.equal(plain(after.canvasItems)[0].anchors.length, 1);
  assert.equal(plain(after.canvasItems)[0].relations, undefined);
  assert.equal(g.view.history.past.length, entries + 1);
});

test('dialog: an existing topic is chosen with the topic picker; cancelling the picker places nothing', async () => {
  const h = await harness([annotated({ note: 'n' })]);
  h.view.render();
  const root = h.view.map.nodes[0];
  h.view.imageAnchors.startPlacingAnchor('img1');
  stageKey(h, 'Enter');
  const radios = findAll(h.modals.at(-1).modalEl, i => i.tag === 'input' && i.type === 'radio');
  radios[1].checked = true; radios[1].change();
  dom.button(h.modals.at(-1).modalEl, 'Done').click();
  await h.settle();
  const picker = h.modals.at(-1);
  assert.ok(dom.button(picker.contentEl, 'Select'), 'the picker lists the map topics');
  const before = h.fileText();
  picker.close();
  await h.settle();
  assert.equal(h.fileText(), before, 'picker closed without choosing');
  h.view.imageAnchors.startPlacingAnchor('img1');
  stageKey(h, 'Enter');
  const again = findAll(h.modals.at(-1).modalEl, i => i.tag === 'input' && i.type === 'radio');
  again[1].checked = true; again[1].change();
  dom.button(h.modals.at(-1).modalEl, 'Done').click();
  await h.settle();
  dom.button(h.modals.at(-1).contentEl, 'Select').click();
  await h.settle();
  const [img] = plain((await h.repo.readMap(MAP)).canvasItems);
  assert.equal(img.anchors.length, 1);
  assert.deepEqual(img.relations, [{ kind: 'related', from: img.anchors[0].id, to: root.id }]);
});

test('counter-example (cancel): the dialog Cancel or closing it places no anchor and no topic', async () => {
  const h = await harness([annotated({ note: 'n' })]);
  h.view.render();
  const before = h.fileText(), entries = h.view.history.past.length;
  h.view.imageAnchors.startPlacingAnchor('img1');
  stageKey(h, 'Enter');
  dom.button(h.modals.at(-1).modalEl, 'Cancel').click();
  h.view.imageAnchors.startPlacingAnchor('img1');
  stageKey(h, 'Enter');
  h.modals.at(-1).close();
  await h.settle();
  assert.equal(h.fileText(), before);
  assert.equal(h.view.history.past.length, entries);
});

test('counter-example (limit): a full image says so before the crosshair or the note dialog, and places nothing', async () => {
  const anchors = Array.from({ length: 200 }, (_, index) => at(`a${index}`, (index % 20) / 20, Math.floor(index / 20) / 10));
  const h = await harness([annotated({ note: 'n', anchors })]);
  h.view.render();
  const before = h.fileText();
  h.view.imageAnchors.startPlacingAnchor('img1');
  assert.equal(crosshair(h), undefined, 'no place mode');
  assert.equal(hint(h), undefined);
  assert.equal(h.notices.length, 1);
  assert.match(h.notices[0], /200/);
  stageKey(h, 'Enter');
  assert.equal(h.modals.length, 0, 'no note dialog to type into');
  assert.equal(h.fileText(), before);
});

test('first anchor on an image without a note: a Notice, once per image', async () => {
  const h = await harness([annotated()]);
  h.view.render();
  const place = async () => {
    h.view.imageAnchors.startPlacingAnchor('img1');
    stageKey(h, 'Enter');
    const radios = findAll(h.modals.at(-1).modalEl, i => i.tag === 'input' && i.type === 'radio');
    radios[2].checked = true; radios[2].change();
    dom.button(h.modals.at(-1).modalEl, 'Done').click();
    await h.settle();
    h.view.render();
  };
  await place();
  assert.deepEqual(h.notices, ['This image has no note yet. Research and expansion don\'t look at images; add one sentence on what it is and what to research. Mind map chat can see the image you select.']);
  await place();
  assert.equal(h.notices.length, 1, 'only once');
  const withNote = await harness([annotated({ note: 'has note' })]);
  withNote.view.render();
  withNote.view.imageAnchors.startPlacingAnchor('img1');
  stageKey(withNote, 'Enter');
  dom.button(withNote.modals.at(-1).modalEl, 'Done').click();
  await withNote.settle();
  assert.equal(withNote.notices.length, 0);
});

test('edit: Enter on an anchor opens the dialog with only the note; Save changes it in one undo step', async () => {
  const h = await harness([annotated({ note: 'n', anchors: [at('a1', 0.5, 0.5, 'old'), at('a2', 0.1, 0.1)] })]);
  h.view.render();
  const [a] = anchorsOf(h.imageEl());
  assert.ok(key(a, 'Enter'));
  const modal = h.modals.at(-1);
  assert.equal(modal.titleEl.text, 'Edit anchor');
  assert.equal(findAll(modal.modalEl, i => i.type === 'radio').length, 0);
  const input = find(modal.modalEl, i => i.tag === 'input' && i.type === 'text');
  assert.equal(input.value, 'old');
  input.value = 'new';
  const entries = h.view.history.past.length;
  dom.button(modal.modalEl, 'Save').click();
  await h.settle();
  assert.equal(h.view.history.past.length, entries + 1);
  assert.deepEqual((await h.onDisk())[0].anchors.map(x => x.note), ['new', undefined]);
  await h.view.history.undoEntry.undo();
  assert.equal((await h.onDisk())[0].anchors[0].note, 'old');
});

test('delete: Delete or Backspace on an anchor removes it and its relations only; one undo step; focus returns to the image', async () => {
  const make = root => [annotated({ note: 'n', anchors: [at('a1', 0.5, 0.5), at('a2', 0.1, 0.1)], relations: [{ kind: 'related', from: 'a1', to: root }, { kind: 'related', from: 'a2', to: root }] })];
  for (const k of ['Delete', 'Backspace']) {
    const h = await harness(make);
    const root = h.view.map.nodes[0].id, items = make(root);
    h.view.render();
    const [a] = anchorsOf(h.imageEl());
    const entries = h.view.history.past.length;
    let stopped = false;
    a.fire('keydown', { key: k, preventDefault() {}, stopPropagation() { stopped = true; } });
    assert.ok(stopped, 'the image is not deleted with it');
    await h.settle();
    const [img] = await h.onDisk();
    assert.deepEqual(img.anchors.map(x => x.id), ['a2'], k);
    assert.deepEqual(img.relations, [{ kind: 'related', from: 'a2', to: root }], k);
    assert.equal(h.view.history.past.length, entries + 1, k);
    assert.equal(h.imageEl().focused, true, k + ': focus returns to the image');
    await h.view.history.undoEntry.undo();
    assert.deepEqual((await h.onDisk())[0], items[0], k);
  }
});

test('counter-example (read-only): selection mode draws anchors and tooltips but cannot place, edit or delete', async () => {
  for (const mode of ['selection']) {
    const h = await harness([annotated({ note: 'n', anchors: [at('a1', 0.5, 0.5, 'x')] })]);
    if (mode === 'selection') h.view.selection.toggleMultiSelect();
    h.view.render();
    const [a] = anchorsOf(h.imageEl());
    assert.ok(a, mode);
    assert.ok(find(a, i => i.hasClass('vam-anchor-tip')), mode);
    assert.equal(a.listeners.keydown, undefined, mode);
    const before = h.fileText();
    h.view.imageAnchors.startPlacingAnchor('img1');
    assert.equal(hint(h), undefined, mode);
    await h.view.imageAnchors.deleteAnchor('img1', 'a1');
    assert.equal(h.fileText(), before, mode);
    assert.equal(h.modals.length, 0, mode);
  }
});

test('counter-example (unknown kind): an anchor with an unknown position kind is not drawn, not focusable and survives a save', async () => {
  const weird = { id: 'w1', at: { kind: 'model-3d', x: 1, y: 2 }, note: 'keep' };
  const h = await harness([annotated({ note: 'n', anchors: [weird, at('a1', 0.5, 0.5)] })]);
  h.view.render();
  assert.deepEqual(anchorsOf(h.imageEl()).map(a => a.dataset.anchorId), ['a1']);
  h.view.imageAnchors.startPlacingAnchor('img1');
  stageKey(h, 'Enter');
  const radios = findAll(h.modals.at(-1).modalEl, i => i.tag === 'input' && i.type === 'radio');
  radios[2].checked = true; radios[2].change();
  dom.button(h.modals.at(-1).modalEl, 'Done').click();
  await h.settle();
  assert.deepEqual((await h.onDisk())[0].anchors[0], weird);
});

test('anchor aria name: the joiner is localised (". " in English, "。" in Chinese)', async () => {
  for (const [lang, joiner] of [['en', '. '], ['zh-TW', '。'], ['zh-CN', '。']]) {
    const h = await harness(root => [annotated({ note: 'n', anchors: [at('a1', 0.25, 0.75, 'cow'), at('a2', 0.5, 0.5, '')], relations: [{ kind: 'supports', from: root, to: 'a1' }] })], lang);
    h.view.render();
    const [first, second] = anchorsOf(h.imageEl());
    for (const label of [first.attrs['aria-label'], second.attrs['aria-label']]) {
      assert.ok(label.includes(joiner), `${lang}: ${label}`);
      if (lang !== 'en') assert.ok(!label.includes('. '), `${lang} has no ASCII joiner: ${label}`);
    }
  }
});

// ---- Image centre P3: a ring of topics around the picture (new topic, move, resize, delete, drag preview) -----------------------
const replay = require('./support-replay.cjs');
const ringLib = replay.load('experiences/visual-map/image-ring.ts');
const ringLayout = replay.load('map-layout-text.ts');
const rectOfNode = (n, h = 120) => ({ x: n.x, y: n.y, w: n.width ?? 280, h });
const statesOf = (map, img = map.canvasItems.find(i => i.kind === 'annotated-image')) => ringLib.ringMembers(map.canvasItems, map.nodes)
  .map(m => ({ id: m.topicId, ...rectOfNode(map.nodes.find(n => n.id === m.topicId)), anchorX: m.x, anchorY: m.y }));
const addTopic = async (h, title, parentId, x, y) => {
  const n = await h.repo.createNote(title, 'gpt-6-luna', h.view.map, MAP, 'workspace');
  n.parentId = parentId; n.x = x; n.y = y; h.view.map.nodes.push(n);
  return n;
};
const reload = async h => { await h.repo.saveMap(MAP, h.view.map); await h.repo.rebuildDerivedData(); h.view.map = await h.repo.readMap(MAP); await h.view.mapWrite.hydrate(); };
const BIG = { x: 1000, y: 1000, w: 720, h: 360 };
/** A picture with three ring cards (one has a folded child and a text block), an unrelated card and a text block beside them. */
async function ringHarness() {
  const h = await harness([]);
  const root = h.view.map.nodes[0];
  root.x = 80; root.y = 80;
  const t1 = await addTopic(h, 'T1', null, 400, 500), t2 = await addTopic(h, 'T2', null, 900, 500), t3 = await addTopic(h, 'T3', null, 1500, 500);
  const kid = await addTopic(h, 'Kid', t1.id, 400, 700); t1.collapsed = true;
  const far = await addTopic(h, 'Far', root.id, 400, 80);
  h.view.map.canvasItems = [
    annotated({ ...BIG, anchors: [at('a1', 0.2, 0.5), at('a2', 0.5, 0.5), at('a3', 0.8, 0.5)], relations: [
      { kind: 'related', from: 'a1', to: t1.id, ring: true }, { kind: 'related', from: 'a2', to: t2.id, ring: true }, { kind: 'related', from: 'a3', to: t3.id, ring: true }] }),
    { id: 'tx-kid', kind: 'text', text: 'under kid', parentId: kid.id, x: 450, y: 750 },
    { id: 'tx-t2', kind: 'text', text: 'under t2', parentId: t2.id, x: 950, y: 560 },
    { id: 'tx-far', kind: 'text', text: 'far', parentId: far.id, x: 450, y: 130 }
  ];
  await reload(h);
  h.view.render();
  return Object.assign(h, { ids: { root: root.id, t1: t1.id, t2: t2.id, t3: t3.id, kid: kid.id, far: far.id } });
}
const nodeIn = (map, id) => map.nodes.find(n => n.id === id);
const textIn = (map, id) => map.canvasItems.find(i => i.id === id);

test('P3 moving the picture: cards of the ring, their branches (folded too) and the text under them go along in one undo step; nothing else moves', async () => {
  const h = await ringHarness();
  const before = plain(await h.repo.readMap(MAP));
  const entries = h.view.history.past.length;
  await h.view.canvasItemEdits.moveCanvasItem('img1', 30, -20);
  const after = await h.repo.readMap(MAP);
  assert.equal(h.view.history.past.length, entries + 1, 'one undo step');
  const pic = after.canvasItems.find(i => i.id === 'img1');
  assert.deepEqual([pic.x, pic.y], [1030, 980]);
  for (const id of [h.ids.t1, h.ids.t2, h.ids.t3, h.ids.kid]) {
    const was = nodeIn(before, id), now = nodeIn(after, id);
    assert.deepEqual([now.x, now.y], [was.x + 30, was.y - 20], id);
  }
  assert.deepEqual([textIn(after, 'tx-kid').x, textIn(after, 'tx-kid').y], [480, 730], 'text under a folded branch');
  assert.deepEqual([textIn(after, 'tx-t2').x, textIn(after, 'tx-t2').y], [980, 540]);
  for (const id of [h.ids.root, h.ids.far]) assert.deepEqual(plain(nodeIn(after, id)), plain(nodeIn(before, id)), 'unrelated card');
  assert.deepEqual(plain(textIn(after, 'tx-far')), plain(textIn(before, 'tx-far')));
  await h.view.history.undoEntry.undo();
  assert.deepEqual(plain(await h.repo.readMap(MAP)), before, 'undo restores every coordinate');
  await h.view.history.undoEntry.redo?.();
});

test('counter-example (plain picture): moving a picture without a ring (or with a relation that is not a ring one) moves only the picture', async () => {
  const h = await ringHarness();
  const t4 = await addTopic(h, 'T4', null, 5000, 5000);
  h.view.map.canvasItems = [annotated({ ...BIG, anchors: [at('a1', 0.2, 0.5)], relations: [{ kind: 'related', from: 'a1', to: h.ids.t1 }] }), image({ id: 'plain', x: 10, y: 10 })];
  await reload(h);
  const before = plain((await h.repo.readMap(MAP)).nodes);
  await h.view.canvasItemEdits.moveCanvasItem('img1', 50, 50);
  await h.view.canvasItemEdits.moveCanvasItem('plain', 5, 5);
  const after = await h.repo.readMap(MAP);
  assert.deepEqual(plain(after.nodes), before);
  assert.deepEqual(plain(after.canvasItems.map(i => [i.id, i.x, i.y])), [['img1', 1050, 1050], ['plain', 15, 15]]);
  assert.ok(t4);
});

test('resize: a picture that grows over its ring cards solves the ring again against the new size; a plain picture changes nothing else', async () => {
  const h = await ringHarness();
  // Put the ring in a valid state first.
  await h.view.mapWrite.mapChange(map => h.view.mapLayout.solveRingsIn(map, { imageIds: new Set(['img1']) }), false);
  const before = await h.repo.readMap(MAP);
  assert.deepEqual(plain(ringLib.ringViolations(before.canvasItems[0], statesOf(before))), [], 'setup: a clean ring');
  const entries = h.view.history.past.length;
  await h.view.canvasImageLayer.resizeCanvasItem('img1', 1500);
  const after = await h.repo.readMap(MAP);
  assert.equal(h.view.history.past.length, entries + 1);
  const pic = after.canvasItems.find(i => i.id === 'img1');
  assert.equal(pic.w, 1500);
  assert.deepEqual(plain(ringLib.ringViolations(pic, statesOf(after), { memberCount: 3 })), [], 'no card on the bigger picture');
  const plainMap = await harness([image()]);
  plainMap.view.render();
  const nodes = plain((await plainMap.repo.readMap(MAP)).nodes);
  await plainMap.view.canvasImageLayer.resizeCanvasItem('img1', 300);
  assert.deepEqual(plain((await plainMap.repo.readMap(MAP)).nodes), nodes);
});

test('delete the picture: the cards stay, stay top-level, lay out as plain topics; one undo brings picture, anchors, relations, ring and coordinates back', async () => {
  const h = await ringHarness();
  const before = plain(await h.repo.readMap(MAP));
  const entries = h.view.history.past.length;
  await h.view.canvasItemEdits.removeCanvasItem('img1');
  const after = await h.repo.readMap(MAP);
  assert.equal(h.view.history.past.length, entries + 1);
  assert.equal(after.canvasItems.some(i => i.kind === 'annotated-image'), false);
  for (const id of [h.ids.t1, h.ids.t2, h.ids.t3]) {
    assert.deepEqual([nodeIn(after, id).x, nodeIn(after, id).y, nodeIn(after, id).parentId], [nodeIn(before, id).x, nodeIn(before, id).y, null], 'stays where it was');
  }
  assert.equal(ringLayout.ringMemberIds(after.nodes, after.canvasItems).size, 0);
  // Laid out afterwards they are ordinary top-level topics: the same as arranging the map without any picture.
  h.view.map = after;
  h.view.mapLayout.arrangeAll(h.view.map);
  const alone = replay.load('map-layout.ts').arrangeMap(after.nodes.map(n => ({ ...n })), new Set(), h.view.mapLayout.cardHeightOf, 'right');
  const arranged = h.view.map.nodes.filter(n => [h.ids.t1, h.ids.t2, h.ids.t3].includes(n.id));
  assert.equal(new Set(arranged.map(n => n.x)).size, 1, 'one column, as plain roots');
  assert.ok(alone.length);
  h.view.map = await h.repo.readMap(MAP);
  await h.view.history.undoEntry.undo();
  assert.deepEqual(plain(await h.repo.readMap(MAP)), before);
});

test('delete an anchor: its card stays where it was and leaves the ring (the other cards stay in it)', async () => {
  const h = await ringHarness();
  const before = await h.repo.readMap(MAP);
  await h.view.imageAnchors.deleteAnchor('img1', 'a2');
  const after = await h.repo.readMap(MAP);
  assert.deepEqual([nodeIn(after, h.ids.t2).x, nodeIn(after, h.ids.t2).y, nodeIn(after, h.ids.t2).parentId], [nodeIn(before, h.ids.t2).x, nodeIn(before, h.ids.t2).y, null]);
  assert.deepEqual([...ringLayout.ringMemberIds(after.nodes, after.canvasItems)].sort(), [h.ids.t1, h.ids.t3].sort());
});

test('counter-example (drag a card onto another card): it gets that parent and leaves the ring; the other cards do not move', async () => {
  const h = await ringHarness();
  const before = await h.repo.readMap(MAP);
  await h.view.topicMove.moveBranches([nodeIn(h.view.map, h.ids.t3)], nodeIn(h.view.map, h.ids.far));
  const after = await h.repo.readMap(MAP);
  assert.equal(nodeIn(after, h.ids.t3).parentId, h.ids.far);
  assert.deepEqual([...ringLayout.ringMemberIds(after.nodes, after.canvasItems)].sort(), [h.ids.t1, h.ids.t2].sort());
  for (const id of [h.ids.t1, h.ids.t2]) assert.deepEqual([nodeIn(after, id).x, nodeIn(after, id).y], [nodeIn(before, id).x, nodeIn(before, id).y], id);
});

/** The preview of a drag needs what a paint made: card elements, edge paths and anchor lines. */
function previewParts(h) {
  const card = (n, w = 280, hh = 120) => Object.assign(element('div', 'vam-node'), { offsetLeft: n.x, offsetTop: n.y, offsetWidth: w, offsetHeight: hh });
  const path = () => ({ d: '', setAttribute(k, v) { this[k] = v; } });
  const map = h.view.map;
  h.view.mapCanvas.cardEls = new Map(map.nodes.map(n => [n.id, card(n)]));
  h.view.mapCanvas.textEls = new Map();
  h.view.mapCanvas.edgeEls = new Map([[`${h.ids.t1}\u0000${h.ids.kid}`, path()], [`${h.ids.root}\u0000${h.ids.far}`, path()]]);
  h.view.relationLines.relationEls = new Map();
  h.view.relationLines.anchorLinks = new Map();
  const pic = map.canvasItems.find(i => i.id === 'img1');
  for (const [anchor, topic] of [['a1', h.ids.t1], ['a2', h.ids.t2], ['a3', h.ids.t3]]) {
    const a = pic.anchors.find(x => x.id === anchor);
    const key = `anchor:img1:${anchor}:${topic}`;
    h.view.relationLines.anchorLinks.set(key, { imageId: 'img1', anchorId: anchor, topicId: topic, point: { x: pic.x + a.at.x * pic.w, y: pic.y + a.at.y * pic.h }, fromAnchor: true, anchorNote: '' });
    h.view.relationLines.relationEls.set(key, path());
    const n = nodeIn(map, topic);
    h.view.relationLines.placeAnchorLine(key, h.view.relationLines.anchorLinks.get(key), { x: n.x, y: n.y, width: 280, height: 120 });
  }
  const textEl = Object.assign(element('div', 'vam-text-node'), { offsetLeft: 950, offsetTop: 560 });
  h.view.mapCanvas.textEls.set('tx-t2', textEl);
  return { path };
}

test('drag preview: the cards, the tree edge, the text and the anchor lines follow the picture at once; a cancelled drag puts all of it back', async () => {
  const h = await ringHarness();
  previewParts(h);
  const lines = () => [...h.view.relationLines.relationEls.values()].map(p => p.d);
  const first = lines();
  h.view.render();
  const el = h.imageEl();
  const cardOf = id => h.view.mapCanvas.cardEls.get(id);
  const edge = h.view.mapCanvas.edgeEls.get(`${h.ids.t1}\u0000${h.ids.kid}`);
  const other = h.view.mapCanvas.edgeEls.get(`${h.ids.root}\u0000${h.ids.far}`);
  const farBefore = cardOf(h.ids.far).style.left;
  el.fire('pointerdown', { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
  el.fire('pointermove', { clientX: 40, clientY: 25 });
  assert.equal(cardOf(h.ids.t2).style.left, '940px');
  assert.equal(cardOf(h.ids.t2).style.top, '525px');
  assert.equal(cardOf(h.ids.t1).style.left, '440px');
  assert.equal(h.view.mapCanvas.textEls.get('tx-t2').style.left, '990px');
  assert.equal(cardOf(h.ids.far).style.left, farBefore, 'a card that is not part of the ring stays');
  assert.notEqual(edge.d, '', 'the tree edge below a ring card follows');
  assert.equal(other.d, '', 'an edge of another tree is not touched');
  const moved = lines();
  assert.ok(moved.every((d, i) => d && d !== first[i]), 'every anchor line moved');
  // The cards moved with the picture, so a line keeps its length: the start moves by (40, 25) and so does the card end.
  const num = d => d.match(/-?\d+(\.\d+)?/g).map(Number);
  const m0 = num(moved[1]), f0 = num(first[1]);
  assert.ok(Math.abs((m0[0] - f0[0]) - 40) < 1e-6 && Math.abs((m0[1] - f0[1]) - 25) < 1e-6, 'the line starts on the moved anchor');
  el.fire('pointercancel', {});
  assert.equal(cardOf(h.ids.t2).style.left, '900px');
  assert.equal(cardOf(h.ids.t2).style.top, '500px');
  assert.equal(h.view.mapCanvas.textEls.get('tx-t2').style.left, '950px');
  assert.deepEqual(lines(), first, 'every anchor line is where it was');
  assert.equal(el.style.left, '1000px');
  assert.equal((await h.repo.readMap(MAP)).canvasItems[0].x, 1000, 'nothing written');
  assert.equal(h.view.history.past.length, 0);
});

test('drag preview: releasing writes the move once; a picture without a ring previews only itself', async () => {
  const h = await ringHarness();
  previewParts(h);
  h.view.render();
  const el = h.imageEl();
  el.fire('pointerdown', { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
  el.fire('pointermove', { clientX: 40, clientY: 25 });
  el.fire('pointerup', {});
  await h.settle();
  const after = await h.repo.readMap(MAP);
  assert.deepEqual([after.canvasItems[0].x, nodeIn(after, h.ids.t2).x], [1040, 940]);
  assert.equal(h.view.history.past.length, 1);

  const p = await harness([image({ id: 'p1', x: 10, y: 10 })]);
  p.view.render();
  p.view.mapCanvas.cardEls = new Map([[p.view.map.nodes[0].id, Object.assign(element('div'), { offsetLeft: 5, offsetTop: 5, offsetWidth: 5, offsetHeight: 5 })]]);
  const pe = p.imageEl();
  pe.fire('pointerdown', { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
  pe.fire('pointermove', { clientX: 40, clientY: 25 });
  assert.equal(pe.style.left, '50px');
  assert.equal(p.view.mapCanvas.cardEls.get(p.view.map.nodes[0].id).style.left, undefined, 'a card is not previewed');
  pe.fire('pointercancel', {});
  assert.equal(pe.style.left, '10px');
});

// ---- new topic from the anchor dialog: top level, ring, free slot first, then the whole ring ------------------------------------
const newAnchor = (h, x, y, note = 'New') => h.view.imageAnchors.commitAnchor('img1', { x, y }, note, { kind: 'new' });

test('new topic: a top-level topic with ring true; the picture grows to ring size once; the card is outside it; one undo step', async () => {
  const h = await harness([annotated({ note: 'n' })]);
  h.view.render();
  const entries = h.view.history.past.length, before = plain(await h.repo.readMap(MAP));
  await newAnchor(h, 0.3, 0.4, 'Cow back');
  const disk = await h.repo.readMap(MAP);
  const created = disk.nodes.at(-1);
  assert.equal(created.parentId, null);
  const pic = disk.canvasItems[0];
  assert.deepEqual(plain(pic.relations), [{ kind: 'related', from: pic.anchors[0].id, to: created.id, ring: true }]);
  assert.equal(Math.max(pic.w, pic.h), 720, 'long side 720, centre and ratio kept');
  assert.equal(pic.w / pic.h, 2, 'ratio kept');
  assert.deepEqual(plain(ringLib.ringViolations(pic, statesOf(disk), { memberCount: 1 })), []);
  assert.equal(h.view.history.past.length, entries + 1);
  await h.view.history.undoEntry.undo();
  assert.deepEqual(plain(await h.repo.readMap(MAP)), before);
});

test('new topic: a write that fails leaves no note file, no note in memory and the map as it was', async () => {
  const h = await harness([annotated({ note: 'n' })]);
  h.view.render();
  // The mock vault only records a trashed file.
  const files = () => h.app.vault.getMarkdownFiles().map(file => file.path).filter(file => !h.trashed.includes(file)).sort();
  const before = files(), map = plain(await h.repo.readMap(MAP)), notes = h.view.notes.size;
  h.view.mapLayout.placeRingMember = () => { throw new Error('injected failure'); };
  await assert.rejects(newAnchor(h, 0.3, 0.4, 'Cow back'), /injected failure/);
  assert.deepEqual(plain(files()), plain(before));
  assert.equal(h.view.notes.size, notes);
  assert.deepEqual(plain(await h.repo.readMap(MAP)), map);
});

test('new topic: a second one takes a free slot, no other card moves and the picture is not resized again', async () => {
  const h = await harness([annotated({ note: 'n' })]);
  h.view.render();
  await newAnchor(h, 0.3, 0.4, 'One');
  const one = await h.repo.readMap(MAP);
  const first = plain(nodeIn(one, one.nodes.at(-1).id));
  h.view.map = one; await h.view.mapWrite.hydrate();
  await newAnchor(h, 0.7, 0.6, 'Two');
  const two = await h.repo.readMap(MAP);
  assert.deepEqual(plain(nodeIn(two, first.id)), first, 'the first card did not move');
  assert.deepEqual(plain(two.canvasItems[0]).w, one.canvasItems[0].w);
  assert.equal(ringLayout.ringMemberIds(two.nodes, two.canvasItems).size, 2);
  assert.deepEqual(plain(ringLib.ringViolations(two.canvasItems[0], statesOf(two), { memberCount: 2 })), []);
});

test('counter-example (no free slot): when a big obstacle leaves no qualified slot the ring is solved again around it', async () => {
  const h = await harness([annotated({ note: 'n' })]);
  h.view.render();
  await newAnchor(h, 0.3, 0.4, 'One');
  const one = await h.repo.readMap(MAP);
  // A huge picture over everything: no slot around the ring is free.
  one.canvasItems.push({ id: 'wall', kind: 'image', path: 'attachments/wall.png', x: -3000, y: -3000, w: 7000, h: 7000 });
  await h.repo.saveMap(MAP, one); h.view.map = await h.repo.readMap(MAP); await h.view.mapWrite.hydrate();
  await newAnchor(h, 0.7, 0.6, 'Two');
  const two = await h.repo.readMap(MAP);
  const pic = two.canvasItems.find(i => i.id === 'img1'), wall = two.canvasItems.find(i => i.id === 'wall');
  assert.equal(ringLayout.ringMemberIds(two.nodes, two.canvasItems).size, 2);
  assert.deepEqual(plain(ringLib.ringViolations(pic, statesOf(two), { memberCount: 2, others: [wall] })), [], 'the whole ring is clean and clear of the wall');
  assert.ok(pic.x + pic.w <= wall.x || pic.x >= wall.x + wall.w || pic.y + pic.h <= wall.y || pic.y >= wall.y + wall.h, 'the ring moved off the wall');
});

test('counter-example (existing topics): linking an existing topic (a top-level one too) sets no ring and moves nothing', async () => {
  const h = await ringHarness();
  const topTopic = h.ids.far, child = h.ids.kid;
  const t5 = await addTopic(h, 'T5', null, 3000, 3000);
  await reload(h);
  const before = plain(await h.repo.readMap(MAP));
  for (const id of [t5.id, topTopic, child])
    await h.view.imageAnchors.commitAnchor('img1', { x: 0.1, y: 0.1 }, '', { kind: 'existing', topicId: id });
  const after = await h.repo.readMap(MAP);
  assert.deepEqual(plain(after.nodes), before.nodes, 'no card moved');
  const pic = after.canvasItems.find(i => i.id === 'img1');
  assert.deepEqual([pic.x, pic.y, pic.w, pic.h], [BIG.x, BIG.y, BIG.w, BIG.h], 'the picture stayed');
  const added = pic.relations.slice(3);
  assert.equal(added.length, 3);
  assert.ok(added.every(r => !('ring' in r)));
});

test('counter-example (card height not measured yet): the first place uses the default height; after the card is drawn the ring is placed once more in the same undo step', async () => {
  const h = await harness([annotated({ note: 'n' })]);
  const heights = {};
  h.view.mapLayout.cardHeightOf = id => heights[id];
  let tidied = 0;
  const tidy = h.view.mapLayout.tidyAfterResize.bind(h.view.mapLayout);
  h.view.mapLayout.tidyAfterResize = (...a) => { tidied++; return tidy(...a); };
  h.view.render = () => { for (const n of h.view.map.nodes.slice(1)) heights[n.id] = 700; };
  const entries = h.view.history.past.length;
  await newAnchor(h, 0.5, 0.02, 'Tall');
  const disk = await h.repo.readMap(MAP);
  const created = disk.nodes.at(-1);
  assert.equal(tidied, 1, 'placed again after measuring');
  assert.equal(h.view.history.past.length, entries + 1, 'one undo step for both');
  const state = { id: created.id, x: created.x, y: created.y, w: 280, h: 700, anchorX: 0.5, anchorY: 0.02 };
  assert.deepEqual(plain(ringLib.ringViolations(disk.canvasItems[0], [state], { memberCount: 1 })), [], 'clean with the real height');
  // The same card that is as tall as expected is not touched again.
  const g = await harness([annotated({ note: 'n' })]);
  let again = 0;
  const gt = g.view.mapLayout.tidyAfterResize.bind(g.view.mapLayout);
  g.view.mapLayout.tidyAfterResize = (...a) => { again++; return gt(...a); };
  g.view.render();
  await g.view.imageAnchors.commitAnchor('img1', { x: 0.5, y: 0.02 }, 'Short', { kind: 'new' });
  assert.equal(again, 0);
});

// Anchor menu: right-click on a real anchor button offers edit / delete-only-this-anchor.
const anchorMenu = (h, { keyboard = false, anchorId = 'a1', preview = false } = {}) => {
  const el = h.imageEl(), before = h.menus.length;
  const dot = find(h.view.mapCanvas.stageEl, i => i.dataset && i.dataset.anchorId === anchorId) ?? { dataset: { anchorId } };
  dot.getBoundingClientRect = () => ({ left: 11, bottom: 33 });
  let prevented = false;
  const closest = sel => (sel === '.vam-canvas-image' ? el : sel === '.vam-anchor[data-anchor-id]' && !preview ? dot : null);
  h.view.onCanvasContextMenu({ target: { closest }, clientX: keyboard ? 0 : 5, clientY: keyboard ? 0 : 5, preventDefault() { prevented = true; } });
  return h.menus.length > before ? Object.assign(h.menus.at(-1), { prevented }) : null;
};
/** The same semantics as main.ts mutate(): every write waits for the earlier ones, so a write started inside a write never finishes. */
const serialMutate = view => {
  let queue = Promise.resolve(), tail = Promise.resolve();
  view.plugin.mutate = work => { const result = queue.then(work); queue = result.catch(() => {}); tail = queue; return result; };
  return async () => {
    const stuck = Symbol('stuck');
    let timer;
    const got = await Promise.race([Promise.resolve().then(() => dom.tick()).then(() => tail), new Promise(r => { timer = setTimeout(() => r(stuck), 1000); })]);
    clearTimeout(timer);
    assert.notEqual(got, stuck, 'the write queue deadlocked');
  };
};
const withRelations = root => [annotated({ note: 'n', anchors: [anchor('a1'), anchor('a2')], relations: [{ kind: 'related', from: 'a1', to: 'a2' }, { kind: 'supports', from: root, to: 'a2' }] })];

test('anchor menu: right-click on an anchor offers Edit anchor and Delete anchor; the Menu key opens it beside the anchor', async () => {
  const h = await harness(withRelations);
  h.view.render();
  const menu = anchorMenu(h);
  assert.deepEqual(menu.items.map(i => h.titleOf(i)), ['Edit anchor…', 'Delete anchor']);
  assert.equal(menu.items[1].warning, true);
  assert.equal(menu.prevented, true);
  assert.equal(menu.mouse, true);
  assert.deepEqual(plain(anchorMenu(h, { keyboard: true }).at), { x: 11, y: 33 });
});

test('counter-example (destructive): Delete anchor removes only that anchor and its lines; image, other anchor and topics stay; one undo restores all', async () => {
  const h = await harness(withRelations);
  h.view.render();
  const nodes = h.view.map.nodes.length, entries = h.view.history.past.length;
  const before = await h.onDisk();
  const drained = serialMutate(h.view);
  anchorMenu(h).items[1].fn();
  await drained();
  const [img] = await h.onDisk();
  assert.equal(img.id, 'img1');
  assert.deepEqual(img.anchors.map(a => a.id), ['a2']);
  assert.deepEqual((img.relations ?? []).filter(r => r.from === 'a1' || r.to === 'a1'), []);
  assert.deepEqual(img.relations, [{ kind: 'supports', from: h.view.map.nodes[0].id, to: 'a2' }]);
  assert.equal(h.view.map.nodes.length, nodes);
  assert.equal((await h.repo.readMap(MAP)).nodes.length, nodes);
  assert.equal(h.view.history.past.length, entries + 1);
  await h.view.history.undoEntry.undo();
  assert.deepEqual(await h.onDisk(), before);
});

test('counter-example (read-only): right-click on an anchor in selection mode opens no menu and changes nothing', async () => {
  for (const mode of ['selection']) {
    const h = await harness(withRelations);
    if (mode === 'selection') h.view.selection.toggleMultiSelect();
    h.view.render();
    const before = h.fileText();
    assert.equal(anchorMenu(h), null, mode);
    assert.equal(h.fileText(), before, mode);
  }
});

test('counter-example (preview anchor): a preview span without data-anchor-id still opens the image menu', async () => {
  const h = await harness(withRelations);
  h.view.render();
  const menu = anchorMenu(h, { preview: true });
  assert.deepEqual(menu.items.map(i => h.titleOf(i).split(' | ')[0]), ['Image exploration', 'Place anchor', 'Edit note…', 'Convert back to plain image', 'Delete (with its anchors and relations)']);
});

test('counter-example (image blank area): right-click outside any anchor keeps the image menu (Image exploration first, then the four image items)', async () => {
  const h = await harness(withRelations);
  h.view.render();
  assert.deepEqual(h.contextMenu().items.map(i => h.titleOf(i).split(' | ')[0]), ['Image exploration', 'Place anchor', 'Edit note…', 'Convert back to plain image', 'Delete (with its anchors and relations)']);
});

test('regression: deleting the image from its menu keeps every topic of a ringed map', async () => {
  const h = await ringHarness();
  const ids = Object.values(h.ids), before = plain(h.view.map.nodes.map(n => n.id));
  assert.ok(ids.length >= 6);
  h.pick(h.contextMenu(), 'Delete').fn();
  await h.settle();
  assert.equal((await h.onDisk()).some(i => i.kind === 'annotated-image'), false);
  for (const map of [h.view.map, await h.repo.readMap(MAP)]) {
    assert.deepEqual(plain(map.nodes.map(n => n.id)), before);
    for (const id of ids) assert.ok(map.nodes.some(n => n.id === id), id);
  }
});

test('counter-example (right press on an anchor): button 2 starts no drag and moves nothing, and the anchor menu opens', async () => {
  const h = await dragHarness();
  const before = h.fileText();
  press(h.dot(), 1100, 550, { button: 2 });
  h.dot().fire('pointermove', { clientX: 1180, clientY: 590 });
  const menu = anchorMenu(h);
  h.dot().fire('pointerup', {});
  await h.settle();
  assert.deepEqual(menu.items.map(i => h.titleOf(i)), ['Edit anchor…', 'Delete anchor']);
  assert.equal(h.dot().style.left, '50%');
  assert.equal(h.dot().style.top, '50%');
  assert.equal(h.fileText(), before);
  assert.equal(docListeners(h), 0);
});

test('counter-example (modes): in place mode or topic-pick mode a right-click on an anchor keeps the image menu', async () => {
  for (const mode of ['placing', 'picking']) {
    const h = await harness(withRelations);
    h.view.render();
    if (mode === 'placing') h.view.imageAnchors.startPlacingAnchor('img1');
    else h.view.imageAnchors.picking = { topicId: 't', kind: 'related' };
    assert.ok(h.view.imageAnchors[mode], mode);
    const menu = anchorMenu(h);
    assert.deepEqual(menu.items.map(i => h.titleOf(i).split(' | ')[0]), ['Image exploration', 'Place anchor', 'Edit note…', 'Convert back to plain image', 'Delete (with its anchors and relations)'], mode);
  }
});

// ---- anchor drag: an existing anchor moves with the mouse; the screen follows at once, Map.md is written on release -------------
/** An annotated image whose element is 200x100 at (1000, 500) on screen, with a fake document for the Esc listener. */
async function dragHarness(over = {}, items) {
  const h = await harness(root => items?.(root) ?? [annotated({ note: 'n', anchors: [at('a1', 0.5, 0.5, 'cow')], ...over })]);
  h.doc = element('div');
  h.view.contentEl.ownerDocument = h.doc;
  h.view.render();
  h.imageEl().getBoundingClientRect = () => ({ left: 1000, top: 500, width: 200, height: 100 });
  h.dot = () => anchorsOf(h.imageEl())[0];
  h.anchorOnDisk = async () => (await h.onDisk())[0].anchors[0].at;
  return h;
}
const press = (dot, x = 1100, y = 550, extra = {}) => dot.fire('pointerdown', { button: 0, clientX: x, clientY: y, pointerId: 7, ...extra });
const docListeners = h => Object.values(h.doc.listeners).flat().length;

test('anchor drag: the dot follows the pointer, release writes once as one undo step and the focus stays on the anchor', async () => {
  const h = await dragHarness();
  const entries = h.view.history.past.length;
  const imageLeft = h.imageEl().style.left;
  const before = h.fileText();
  assert.ok(h.dot().hasClass('is-draggable'));
  press(h.dot());
  h.dot().fire('pointermove', { clientX: 1150, clientY: 575 });
  assert.equal(h.dot().style.left, '75%');
  assert.equal(h.dot().style.top, '75%');
  assert.ok(h.dot().hasClass('is-dragging'));
  assert.equal(h.fileText(), before, 'nothing is written while dragging');
  assert.equal(h.imageEl().style.left, imageLeft, 'the picture stays');
  assert.equal(h.view.map.canvasItems[0].x, 100);
  h.dot().fire('pointerup', {});
  assert.ok(!h.dot().hasClass('is-dragging'));
  await h.settle();
  assert.deepEqual(await h.anchorOnDisk(), { kind: 'image-2d', x: 0.75, y: 0.75 });
  assert.equal(h.view.history.past.length, entries + 1);
  assert.equal(h.dot().focused, true);
  assert.equal(docListeners(h), 0, 'no document listener is left');
  await h.view.history.undoEntry.undo();
  assert.deepEqual(await h.anchorOnDisk(), { kind: 'image-2d', x: 0.5, y: 0.5 });
});

test('anchor drag: the lines of the dragged anchor are redrawn with the live point; a cancel puts them back', async () => {
  const h = await dragHarness({}, root => [annotated({ anchors: [at('a1', 0.5, 0.5), at('a2', 0.1, 0.1)], relations: [{ kind: 'supports', from: root, to: 'a1' }] })]);
  const rootId = h.view.map.nodes[0].id;
  const path = () => ({ d: '', setAttribute(k, v) { this[k] = v; }, toggleClass() {} });
  h.view.mapCanvas.cardEls = new Map([[rootId, Object.assign(element('div'), { offsetLeft: 900, offsetTop: 700, offsetWidth: 100, offsetHeight: 50 })]]);
  h.view.mapCanvas.textEls = new Map();
  const key = `anchor:img1:a1:${rootId}`, other = `anchor:img1:a2:${rootId}`;
  h.view.relationLines.anchorLinks = new Map([[key, { imageId: 'img1', anchorId: 'a1', topicId: rootId, point: { x: 200, y: 100 }, fromAnchor: false, anchorNote: '' }], [other, { imageId: 'img1', anchorId: 'a2', topicId: rootId, point: { x: 120, y: 60 }, fromAnchor: false, anchorNote: '' }]]);
  h.view.relationLines.relationEls = new Map([[key, path()], [other, path()]]);
  h.view.relationLines.placeAnchorLine(key, h.view.relationLines.anchorLinks.get(key), { x: 900, y: 700, width: 100, height: 50 });
  const first = h.view.relationLines.relationEls.get(key).d;
  assert.notEqual(first, '');
  const imageLeft = h.imageEl().style.left;
  press(h.dot());
  h.dot().fire('pointermove', { clientX: 1200, clientY: 600 });
  const moved = h.view.relationLines.relationEls.get(key).d;
  assert.notEqual(moved, first, 'the line follows');
  assert.equal(h.view.relationLines.relationEls.get(other).d, '', 'another anchor line is not touched');
  assert.equal(h.view.imageAnchors.hoverAnchor, `img1\u0000a1`, 'the lines get the emphasis');
  const card = h.view.mapCanvas.cardEls.get(rootId), nodeBefore = [h.view.map.nodes[0].x, h.view.map.nodes[0].y];
  assert.equal(card.style.left, undefined, 'the linked card is not moved');
  assert.deepEqual([h.view.map.nodes[0].x, h.view.map.nodes[0].y], nodeBefore);
  assert.equal(h.imageEl().style.left, imageLeft, 'the picture is not moved');
  assert.deepEqual(h.view.relationLines.anchorLinks.get(key).point, { x: 200, y: 100 }, 'the stored line is not changed');
  h.dot().fire('pointercancel', {});
  assert.equal(h.view.relationLines.relationEls.get(key).d, first);
});

test('counter-example (click, under 3px): the anchor stays, nothing is written, no history entry', async () => {
  const h = await dragHarness();
  const entries = h.view.history.past.length, before = h.fileText();
  press(h.dot());
  h.dot().fire('pointermove', { clientX: 1101, clientY: 551 });
  assert.equal(h.dot().style.left, '50%');
  h.dot().fire('pointerup', {});
  await h.settle();
  assert.equal(h.fileText(), before);
  assert.equal(h.view.history.past.length, entries);
  assert.equal(docListeners(h), 0);
});

test('counter-example (cancel): Esc, pointercancel and lostpointercapture restore the dot, write nothing and leave the selection alone', async () => {
  for (const how of ['Escape', 'pointercancel', 'lostpointercapture']) {
    const h = await dragHarness();
    const entries = h.view.history.past.length, before = h.fileText();
    h.view.selection.click(h.view.map.nodes[0].id);
    assert.equal(h.view.selection.state.selected, h.view.map.nodes[0].id);
    press(h.dot());
    h.dot().fire('pointermove', { clientX: 1180, clientY: 590 });
    assert.equal(h.dot().style.left, '90%', how);
    let stopped = false;
    if (how === 'Escape') h.doc.fire('keydown', { key: 'Escape', stopPropagation() { stopped = true; } });
    else h.dot().fire(how, {});
    assert.equal(stopped, how === 'Escape', how);
    assert.equal(h.dot().style.left, '50%', how);
    assert.equal(h.dot().style.top, '50%', how);
    assert.ok(!h.dot().hasClass('is-dragging'), how);
    h.dot().fire('pointerup', {});
    await h.settle();
    assert.equal(h.fileText(), before, how);
    assert.equal(h.view.history.past.length, entries, how);
    assert.equal(h.view.selection.state.selected, h.view.map.nodes[0].id, how);
    assert.equal(docListeners(h), 0, how);
  }
});

test('counter-example (out of range): dragging past the picture clamps the anchor to 0 and 1', async () => {
  const h = await dragHarness();
  press(h.dot());
  h.dot().fire('pointermove', { clientX: 5000, clientY: -300 });
  assert.equal(h.dot().style.left, '100%');
  assert.equal(h.dot().style.top, '0%');
  h.dot().fire('pointerup', {});
  await h.settle();
  assert.deepEqual(await h.anchorOnDisk(), { kind: 'image-2d', x: 1, y: 0 });
});

test('counter-example (read-only): selection-mode anchors have no drag, no grab class and write nothing', async () => {
  for (const mode of ['selection']) {
    const h = await harness([annotated({ anchors: [at('a1', 0.5, 0.5)] })]);
    h.doc = element('div');
    h.view.contentEl.ownerDocument = h.doc;
    if (mode === 'selection') h.view.selection.toggleMultiSelect();
    h.view.render();
    h.imageEl().getBoundingClientRect = () => ({ left: 1000, top: 500, width: 200, height: 100 });
    const [dot] = anchorsOf(h.imageEl());
    const before = h.fileText();
    assert.ok(!dot.hasClass('is-draggable'), mode);
    assert.equal(dot.listeners.pointerdown.length, 1, `${mode}: only the stopPropagation listener`);
    press(dot);
    dot.fire('pointermove', { clientX: 1180, clientY: 590 });
    dot.fire('pointerup', {});
    await h.settle();
    assert.equal(dot.style.left, '50%', mode);
    assert.equal(h.fileText(), before, mode);
    assert.equal(docListeners(h), 0, mode);
  }
});

test('counter-example (other buttons): a right or middle press does not start a drag', async () => {
  for (const button of [1, 2]) {
    const h = await dragHarness();
    const before = h.fileText();
    press(h.dot(), 1100, 550, { button });
    h.dot().fire('pointermove', { clientX: 1180, clientY: 590 });
    h.dot().fire('pointerup', {});
    await h.settle();
    assert.equal(h.dot().style.left, '50%', String(button));
    assert.equal(h.fileText(), before, String(button));
    assert.equal(docListeners(h), 0, String(button));
  }
});

test('counter-example (Ctrl+click on a Mac is a right click): button 0 with ctrlKey starts no drag, moves nothing and leaves no listener', async () => {
  const h = await dragHarness();
  const before = h.fileText();
  press(h.dot(), 1100, 550, { ctrlKey: true });
  h.dot().fire('pointermove', { clientX: 1180, clientY: 590 });
  h.dot().fire('pointerup', {});
  await h.settle();
  assert.equal(h.dot().style.left, '50%');
  assert.equal(h.dot().style.top, '50%');
  assert.equal(h.fileText(), before);
  assert.equal(docListeners(h), 0);
});

test('counter-example (repaint mid-drag): the old dot writes nothing and leaves no document listener', async () => {
  const h = await dragHarness();
  const entries = h.view.history.past.length, before = h.fileText();
  const old = h.dot();
  press(old);
  old.fire('pointermove', { clientX: 1180, clientY: 590 });
  assert.equal(docListeners(h), 1);
  h.view.render();
  assert.equal(docListeners(h), 0);
  assert.equal(h.view.imageAnchors.hoverAnchor, null, 'the emphasis does not outlive the drag');
  old.fire('pointermove', { clientX: 1190, clientY: 595 });
  old.fire('pointerup', {});
  await h.settle();
  assert.equal(h.fileText(), before);
  assert.equal(h.view.history.past.length, entries);
  assert.equal(h.dot().style.left, '50%', 'the new dot is where the data says');
});

test('counter-example (repaint on focus): a dot replaced by the press starts no drag and does not throw', async () => {
  const h = await dragHarness();
  const entries = h.view.history.past.length, before = h.fileText();
  const old = h.dot();
  old.focus = () => { old.isConnected = false; };
  old.setPointerCapture = () => { throw new Error('setPointerCapture on a detached dot'); };
  assert.doesNotThrow(() => press(old));
  assert.equal(h.view.imageAnchors.anchorDragCancel, null);
  assert.equal(docListeners(h), 0);
  old.fire('pointermove', { clientX: 1180, clientY: 590 });
  old.fire('pointerup', {});
  await h.settle();
  assert.equal(h.fileText(), before);
  assert.equal(h.view.history.past.length, entries);
});

test('anchor drag: Esc while pressed but not yet moved 3px is not swallowed, and the release is still a click', async () => {
  const h = await dragHarness();
  const entries = h.view.history.past.length, before = h.fileText();
  press(h.dot());
  h.dot().fire('pointermove', { clientX: 1101, clientY: 550 });
  let stopped = false;
  h.doc.fire('keydown', { key: 'Escape', stopPropagation() { stopped = true; } });
  assert.equal(stopped, false);
  h.dot().fire('pointerup', {});
  await h.settle();
  assert.equal(h.fileText(), before);
  assert.equal(h.view.history.past.length, entries);
  assert.equal(docListeners(h), 0);
});

test('anchor drag: a left press focuses the anchor (preventDefault would otherwise skip it), a right press does not', async () => {
  const h = await dragHarness();
  press(h.dot(), 1100, 550, { button: 2 });
  assert.ok(!h.dot().focused);
  press(h.dot());
  assert.equal(h.dot().focused, true);
  h.dot().fire('pointerup', {});
});

test('anchor drag: ending exactly where it started writes nothing and adds no history entry', async () => {
  const h = await dragHarness();
  const entries = h.view.history.past.length, before = h.fileText();
  press(h.dot());
  h.dot().fire('pointermove', { clientX: 1180, clientY: 590 });
  h.dot().fire('pointermove', { clientX: 1100, clientY: 550 });
  h.dot().fire('pointerup', {});
  await h.settle();
  assert.equal(h.fileText(), before);
  assert.equal(h.view.history.past.length, entries);
});

test('anchor drag: the written position is rounded to 0.001', async () => {
  const h = await dragHarness();
  press(h.dot());
  h.dot().fire('pointermove', { clientX: 1150.8, clientY: 575.23 });
  h.dot().fire('pointerup', {});
  await h.settle();
  assert.deepEqual(await h.anchorOnDisk(), { kind: 'image-2d', x: 0.754, y: 0.752 });
});

test('a linked anchor is a toggle: a click hides its topic, a second click (or Show all) brings it back; nothing is saved', async () => {
  const h = await harness(rootId => [annotated({ anchors: [anchor('a1'), anchor('a2')], relations: [{ kind: 'related', from: 'a1', to: rootId }] })]);
  const rootId = h.view.map.nodes[0].id;
  const before = h.fileText();
  const dot = id => find(h.imageEl(), i => i.hasClass('vam-anchor') && i.dataset?.anchorId === id);
  const showAll = () => find(bar(h.imageEl()), i => i.hasClass('vam-annotated-showall'));
  const drawn = () => [...h.view.keyboardNav.canvasNodes().map(n => n.id)];
  h.view.render();
  assert.equal(dot('a1').attrs['aria-pressed'], 'false');
  assert.equal(dot('a2').attrs['aria-pressed'], undefined, 'an unlinked anchor is no toggle');
  assert.deepEqual(drawn(), [rootId]);
  assert.equal(showAll(), undefined);
  dot('a2').click();
  assert.deepEqual(drawn(), [rootId], 'an unlinked anchor hides nothing');
  dot('a1').click();
  assert.deepEqual(drawn(), []);
  assert.ok(dot('a1').hasClass('is-topics-hidden'));
  assert.equal(dot('a1').attrs['aria-pressed'], 'true');
  assert.equal(showAll().text, 'Show all (1 hidden)');
  dot('a1').click();
  assert.deepEqual(drawn(), [rootId]);
  assert.ok(!dot('a1').hasClass('is-topics-hidden'));
  dot('a1').click();
  showAll().click();
  assert.deepEqual(drawn(), [rootId]);
  assert.equal(showAll(), undefined);
  await h.settle();
  assert.equal(h.fileText(), before, 'hiding is a view state: Map.md is unchanged');
});

test('the click that ends an anchor drag does not toggle the anchor', async () => {
  const h = await harness(rootId => [annotated({ anchors: [anchor('a1')], relations: [{ kind: 'related', from: 'a1', to: rootId }] })]);
  h.view.render();
  h.view.imageAnchors.anchorClickSuppressed = true;
  find(h.imageEl(), i => i.hasClass('vam-anchor')).click();
  assert.equal(h.view.keyboardNav.canvasNodes().length, 1);
  assert.equal(h.view.imageAnchors.anchorClickSuppressed, false);
});

// V3.3 G05 / P5.4: only a picture that would really be sent (an annotated one) becomes the chat picture by focus or click.
test('focus and click: an annotated image becomes the chat picture; an ordinary image does not (and drops an earlier choice)', async () => {
  const h = await harness([annotated({ note: 'n' })]);
  h.view.render();
  h.imageEl().fire('focus');
  assert.equal(h.view.chatPicture.chatImageId, 'img1');
  const g = await harness([image()]);
  g.view.render();
  g.imageEl().fire('focus'); g.imageEl().click();
  assert.equal(g.view.chatPicture.chatImageId, null, 'a plain image is not sent, so it is not the chat picture');
  assert.equal(g.view.chatPicture.chatImage(), null);
  g.view.chatPicture.chatImageId = 'other'; g.imageEl().fire('focus');
  assert.equal(g.view.chatPicture.chatImageId, null, 'focusing an ordinary image takes the earlier choice off');
});

// V3.3 G04 / P5.3: "Image exploration" is the image right-click's first row, drawn from the card action list (image-explore).
test('image exploration (annotated): the menu row makes the image the chat picture at once and writes nothing', async () => {
  const h = await harness([annotated({ note: 'n' })]);
  h.view.render();
  const before = h.fileText(), entries = h.view.history.past.length;
  const row = h.contextMenu().items[0];
  assert.equal(h.titleOf(row), 'Image exploration');
  assert.equal(row.icon, 'scan-search');
  assert.equal(row.disabled, false);
  row.fn();
  await h.settle();
  assert.equal(h.view.chatPicture.chatImageId, 'img1');
  assert.deepEqual(plain(h.view.chatPicture.chatImage()), { id: 'img1', kind: 'annotated', note: 'n', name: 'a.png' });
  assert.equal(h.modals.length, 0);
  assert.equal(h.fileText(), before);
  assert.equal(h.view.history.past.length, entries);
});

test('image exploration (plain): it asks first; Convert and explore converts in one undo step, then the chat gets the picture', async () => {
  const h = await harness([image()]);
  h.view.render();
  const entries = h.view.history.past.length;
  h.pick(h.contextMenu(), 'Image exploration…').fn();
  const modal = h.modals.at(-1);
  assert.equal(modal.titleEl.text, 'Convert to an annotated image and let the AI see it?');
  assert.deepEqual(dom.buttons(modal.modalEl), ['Cancel', 'Convert and explore']);
  assert.equal(h.view.chatPicture.chatImageId, null, 'nothing goes to the chat before the user agrees');
  find(modal.modalEl, i => i.tag === 'input').value = 'Cow scan';
  dom.button(modal.modalEl, 'Convert and explore').click();
  await h.settle();
  assert.deepEqual(await h.onDisk(), [annotated({ note: 'Cow scan' })]);
  assert.equal(h.view.history.past.length, entries + 1);
  assert.equal(h.view.chatPicture.chatImageId, 'img1');
  assert.equal(h.view.chatPicture.chatImage().kind, 'annotated');
});

test('counter-example (cancel): Cancel or closing the image exploration dialog writes nothing and gives the chat no picture', async () => {
  const h = await harness([image()]);
  h.view.render();
  const before = h.fileText(), entries = h.view.history.past.length;
  h.pick(h.contextMenu(), 'Image exploration…').fn();
  find(h.modals.at(-1).modalEl, i => i.tag === 'input').value = 'typed';
  dom.button(h.modals.at(-1).modalEl, 'Cancel').click();
  h.pick(h.contextMenu(), 'Image exploration…').fn();
  h.modals.at(-1).close();
  await h.settle();
  assert.equal(h.fileText(), before);
  assert.equal(h.view.history.past.length, entries);
  assert.equal(h.view.chatPicture.chatImageId, null);
});

test('counter-example (stale menu): a row clicked after the map turned read-only, selection mode or a presentation does nothing', async () => {
  for (const mode of ['loading', 'selection', 'presentation'])
    for (const items of [[image()], [annotated()]]) {
      const h = await harness(items);
      h.view.render();
      const before = h.fileText();
      const row = h.contextMenu().items[0];
      if (mode === 'loading') h.view.noteLoading.notesLoading = () => true;
      if (mode === 'selection') h.view.selection.toggleMultiSelect();
      if (mode === 'presentation') h.view.presentationSession.presentation = {};
      row.fn();
      await h.settle();
      assert.equal(h.modals.length, 0, mode);
      assert.equal(h.view.chatPicture.chatImageId, null, mode);
      assert.equal(h.fileText(), before, mode);
    }
});

// V3.3 G04-x (decision #35): while the notes load or topics are picked the image menu still opens; every row that writes or
// asks the AI is greyed with the reason on the next line and a click does nothing. Open original file (read-only) stays.
const reasonOf = item => find(item.dom, i => i.hasClass('vam-menu-reason'))?.text;
for (const [mode, reason] of [['loading', 'Notes are still loading'], ['selection', 'Not available while selecting several topics']])
  test(`G04-x: ${mode}: the image menu opens, its writing rows greyed with "${reason}"; a click writes nothing and sets no chat picture`, async () => {
    for (const [items, titles] of [
      [[image()], ['Image exploration…', 'Convert to annotated image…', 'Open original file', 'Delete image']],
      [[annotated({ note: 'n' })], ['Image exploration', 'Place anchor', 'Edit note…', 'Convert back to plain image', 'Delete (with its anchors and relations)']]
    ]) {
      const h = await harness(items);
      h.view.render();
      if (mode === 'loading') h.view.noteLoading.notesLoading = () => true;
      if (mode === 'selection') h.view.selection.toggleMultiSelect();
      const before = h.fileText(), entries = h.view.history.past.length;
      const menu = h.contextMenu();
      assert.ok(menu && menu.prevented && menu.mouse, mode);
      assert.deepEqual(menu.items.map(h.titleOf), titles, mode);
      for (const row of menu.items) {
        const readOnly = h.titleOf(row) === 'Open original file';
        assert.equal(row.disabled, !readOnly, `${mode}: ${h.titleOf(row)}`);
        assert.equal(reasonOf(row), readOnly ? undefined : reason, `${mode}: ${h.titleOf(row)}`);
        if (!readOnly) assert.equal(row.fn, undefined, `${mode}: ${h.titleOf(row)} has no click`);
      }
      menu.items.find(row => h.titleOf(row) === 'Open original file')?.fn();
      await h.settle();
      assert.equal(h.modals.length, 0, mode);
      assert.equal(h.view.chatPicture.chatImageId, null, mode);
      assert.equal(h.view.imageAnchors.placing ?? null, null, mode);
      assert.equal(h.fileText(), before, mode);
      assert.equal(h.view.history.past.length, entries, mode);
      assert.deepEqual(h.opened, items[0].kind === 'image' ? ['attachments/a.png'] : [], mode);
    }
  });

test('G04-x: the loading reason in Traditional Chinese is 筆記載入中', async () => {
  const h = await harness([image()], 'zh-TW');
  h.view.render();
  h.view.noteLoading.notesLoading = () => true;
  assert.equal(reasonOf(h.contextMenu().items[0]), '筆記載入中');
});

test('G04-x counter-example (presentation): the image menu does not open, loading or not', async () => {
  for (const loading of [false, true]) {
    const h = await harness([image()]);
    h.view.render();
    h.view.presentationSession.presentation = {};
    if (loading) h.view.noteLoading.notesLoading = () => true;
    assert.equal(h.contextMenu(), null, `loading ${loading}`);
  }
});

test('image exploration: the plain image row in Traditional Chinese (the annotated name is checked in steps-card-actions)', async () => {
  const h = await harness([image()], 'zh-TW');
  h.view.render();
  assert.equal(h.titleOf(h.contextMenu().items[0]), '圖像探索…');
});

// V3.3 G04-y: the right-click goes through the real binding (setupCanvasImageInput on the viewport), not the handler. It was
// bound only while the canvas was editable, so with several topics picked (or the notes loading) no menu ever opened.
/** Binds a fresh viewport like a render does, then right-clicks the image on it; returns the menu it opened, if any. */
const boundRightClick = h => {
  const el = h.imageEl(), before = h.menus.length;
  h.view.mapCanvas.viewportEl = element('div');
  h.view.imageDrop.setupCanvasImageInput();
  h.view.mapCanvas.viewportEl.fire('contextmenu', { target: { closest: sel => (sel === '.vam-canvas-image' ? el : null) }, clientX: 5, clientY: 5 });
  return h.menus.length > before ? h.menus.at(-1) : null;
};
const G04Y_ITEMS = [
  ['plain', [image()], ['Image exploration…', 'Convert to annotated image…', 'Open original file', 'Delete image']],
  ['annotated', [annotated({ note: 'n' })], ['Image exploration', 'Place anchor', 'Edit note…', 'Convert back to plain image', 'Delete (with its anchors and relations)']]
];
const assertGreyed = (h, menu, titles, reason, label) => {
  assert.ok(menu, label);
  assert.deepEqual(menu.items.map(h.titleOf), titles, label);
  for (const row of menu.items) {
    const readOnly = h.titleOf(row) === 'Open original file';
    assert.equal(row.disabled, !readOnly, `${label}: ${h.titleOf(row)}`);
    assert.equal(reasonOf(row), readOnly ? undefined : reason, `${label}: ${h.titleOf(row)}`);
    if (!readOnly) assert.equal(row.fn, undefined, `${label}: ${h.titleOf(row)} has no click`);
  }
};

for (const [kind, items, titles] of G04Y_ITEMS) {
  test(`G04-y: ${kind} image, several topics picked: the real contextmenu binding opens the menu, writing rows greyed with the reason`, async () => {
    const h = await harness(items);
    h.view.selection.toggleMultiSelect();
    h.view.render();
    assertGreyed(h, boundRightClick(h), titles, 'Not available while selecting several topics', 'multi-select');
  });
  test(`G04-y: ${kind} image, re-render while the notes load: the real binding opens the menu, writing rows greyed`, async () => {
    const h = await harness(items);
    h.view.render();
    h.view.noteLoading.notesLoading = () => true;
    h.view.render();
    assertGreyed(h, boundRightClick(h), titles, 'Notes are still loading', 'loading');
  });
  test(`G04-y: ${kind} image in a presentation: the real binding opens no menu; editable state still opens the full one`, async () => {
    const h = await harness(items);
    h.view.render();
    h.view.presentationSession.presentation = {};
    assert.equal(boundRightClick(h), null);
    h.view.presentationSession.presentation = null;
    const menu = boundRightClick(h);
    assert.deepEqual(menu.items.map(h.titleOf), titles);
    assert.ok(menu.items.filter(row => h.titleOf(row) !== 'Convert back to plain image').every(row => !row.disabled && row.fn));
  });
}

test('G04-y counter-example: without edit rights the binding answers only the image; other targets get no menu and no drop/drag listener', async () => {
  const h = await harness([image()]);
  h.view.selection.toggleMultiSelect();
  h.view.render();
  const before = h.menus.length;
  h.view.mapCanvas.viewportEl = element('div');
  h.view.imageDrop.setupCanvasImageInput();
  h.view.mapCanvas.viewportEl.fire('contextmenu', { target: { closest: () => null }, clientX: 5, clientY: 5 });
  assert.equal(h.menus.length, before);
  for (const name of ['dragover', 'dragleave', 'drop', 'dragstart', 'dragend', 'pointerdown', 'pointermove'])
    assert.equal(h.view.mapCanvas.viewportEl.listeners[name], undefined, name);
});

// ---- Image root (A2a): the picture's topic is a 44 px title bar on its top edge; the parts are its children ----------------
const anchorHide = replay.load('experiences/visual-map/anchor-hide.ts');
const at2 = (id, x = 0.5, y = 0.5) => ({ id, at: { kind: 'image-2d', x, y } });
const pxOf = el => ['left', 'top', 'width', 'height'].map(k => parseFloat(el.style[k]));
/** A map with a top topic, the picture's root `ir` under it, a part with an anchor (`pa`), a part without (`pn`) and a child under `pa`. */
async function rootHarness({ w = 720, rooted = true, hidden, nested = false } = {}) {
  const h = await harness([]);
  const top = h.view.map.nodes[0];
  top.x = 0; top.y = 0;
  const ir = await addTopic(h, 'Cow', top.id, 400, 100);
  const pa = await addTopic(h, 'Back', ir.id, 1300, 100), pn = await addTopic(h, 'Whole', ir.id, 1300, 400);
  const kid = await addTopic(h, 'Kid', pa.id, 1700, 100);
  h.view.map.canvasItems = [annotated({ x: 400, y: 300, w, h: w / 2, anchors: [at2('a1', 0.3, 0.4)], ...(rooted ? { topicId: ir.id } : {}), relations: [{ kind: 'related', from: 'a1', to: pa.id, ring: true }] })];
  // nested: a second picture whose root `ir2` hangs under the part `pa` of the first, with its own parts `pb` (anchor) and `pc`, and an unrelated card `solo`.
  let more = {};
  if (nested) {
    const ir2 = await addTopic(h, 'Inner', pa.id, 1800, 656);
    const pb = await addTopic(h, 'InnerA', ir2.id, 2400, 700), pc = await addTopic(h, 'InnerB', ir2.id, 2400, 950);
    const solo = await addTopic(h, 'Solo', top.id, 0, 700);
    h.view.map.canvasItems.push(annotated({ id: 'img2', x: 1800, y: 700, w: 400, h: 200, anchors: [at2('a2', 0.5, 0.5)], topicId: ir2.id, relations: [{ kind: 'related', from: 'a2', to: pb.id, ring: true }] }));
    more = { ir2: ir2.id, pb: pb.id, pc: pc.id, solo: solo.id };
  }
  await reload(h);
  Object.assign(h.view, { contentEl: element('div') });
  Object.assign(h.view.cardToolbar, { alignCardTools() {} });
  h.view.cardMarks.labelCard = () => {};
  Object.assign(h.view.relationLines ??= {}, { relationEls: new Map(), relationHitEls: new Map(), relationGapEls: new Map(), anchorLinks: new Map() });
  Object.assign(h.view.mapCanvas ??= {}, { cardEls: new Map(), textEls: new Map(), edgeEls: new Map(), stageEl: element('div') });
  if (hidden) h.view.imageAnchors.hiddenAnchors = hidden;
  const ids = { top: top.id, ir: ir.id, pa: pa.id, pn: pn.id, kid: kid.id, ...more };
  const paint = () => {
    h.view.mapCanvas.stageEl = element('div'); h.view.mapCanvas.cardEls.clear();
    h.view.mapCanvas.edgesEl = dom.createSvg('svg');
    h.view.relationsLayerEl = dom.createSvg('svg');
    h.view.canvasImageLayer.renderCanvasItems();
    for (const n of h.view.keyboardNav.canvasNodes()) h.view.renderNode(n);
    for (const [id, el] of h.view.mapCanvas.cardEls) {
      const n = nodeIn(h.view.map, id);
      Object.assign(el, { setPointerCapture() {}, offsetLeft: parseFloat(el.style.left ?? n.x), offsetTop: parseFloat(el.style.top ?? n.y), offsetWidth: parseFloat(el.style.width) || 280, offsetHeight: parseFloat(el.style.height) || 100 });
    }
    h.view.edgeLayer.drawEdges();
  };
  paint();
  return Object.assign(h, { ids, paint, card: id => h.view.mapCanvas.cardEls.get(id) });
}

test('A2a root bar: the root card is the picture wide and 44 high on its top edge, for a 720 and for a 200 wide picture; it gets is-image-root', async () => {
  for (const w of [720, 200]) {
    const h = await rootHarness({ w });
    const card = h.card(h.ids.ir);
    assert.ok(card.hasClass('is-image-root'), `${w}: class`);
    assert.deepEqual(pxOf(card), [400, 256, w, 44], `${w}: left, top, width, height (picture at 400, 300)`);
    assert.equal(h.card(h.ids.pa).hasClass('is-image-root'), false, 'a part is an ordinary card');
  }
});

test('A2a root bar: without a root the old title bar is drawn on the picture; with a root only the card carries it (no second bar)', async () => {
  const plainBar = await rootHarness({ rooted: false });
  assert.equal(findAll(plainBar.imageEl(), i => i.hasClass('vam-annotated-bar')).length, 1);
  assert.equal(plainBar.card(plainBar.ids.ir).hasClass('is-image-root'), false);
  const h = await rootHarness();
  assert.equal(findAll(h.imageEl(), i => i.hasClass('vam-annotated-bar')).length, 0, 'the picture has no bar of its own');
  assert.equal(findAll(h.card(h.ids.ir), i => i.hasClass('vam-annotated-pill')).length, 0);
});

test('A2a root bar: a picture without topicId is rendered exactly as before (same elements, no image-root class, no part line)', async () => {
  const h = await rootHarness({ rooted: false });
  assert.equal([...h.view.mapCanvas.cardEls.values()].some(c => c.hasClass('is-image-root')), false);
  assert.equal(h.view.mapCanvas.partLineEls.size, 0);
  assert.ok(h.view.mapCanvas.edgeEls.has(`${h.ids.ir}\u0000${h.ids.pa}`), 'the tree line to every child is drawn as before');
  assert.ok(h.view.mapCanvas.edgeEls.has(`${h.ids.ir}\u0000${h.ids.pn}`));
  assert.ok(!h.card(h.ids.ir).style.width, 'no width is forced on the card');
  assert.equal(findAll(h.imageEl(), i => i.hasClass('vam-annotated-count'))[0].text, '1 anchor(s)');
});

test('A2a root bar: the anchor count sits in the root card and follows the anchors; the show-all button appears there while anchors are hidden', async () => {
  const h = await rootHarness();
  const count = el => findAll(el, i => i.hasClass('vam-annotated-count'));
  assert.equal(count(h.card(h.ids.ir))[0].text, '1 anchor(s)');
  assert.equal(count(h.imageEl()).length, 0, 'not on the picture');
  assert.equal(findAll(h.card(h.ids.ir), i => i.hasClass('vam-annotated-showall')).length, 0, 'nothing hidden: no button');
  const hid = await rootHarness({ hidden: new Set([anchorHide.anchorRef('img1', 'a1')]) });
  assert.equal(findAll(hid.card(hid.ids.ir), i => i.hasClass('vam-annotated-showall')).length, 1, 'show all is in the root card');
  assert.equal(findAll(hid.imageEl(), i => i.hasClass('vam-annotated-showall')).length, 0);
});

const num = d => d.match(/-?\d+(\.\d+)?/g).map(Number);
const edgeD = (h, a, b) => h.view.mapCanvas.edgeEls.get(`${a}\u0000${b}`)?.attrs.d;
const down = (el, x = 0, y = 0, id = 1) => el.fire('pointerdown', { target: { closest: () => null }, button: 0, clientX: x, clientY: y, pointerId: id });

test('A2a root lines: no tree line for a part with an anchor; a part without one gets a dashed line from the exact middle of the bottom edge', async () => {
  const h = await rootHarness();
  const { ir, pa, pn, kid } = h.ids;
  assert.equal(h.view.mapCanvas.edgeEls.has(`${ir}\u0000${pa}`), false, 'the part with an anchor: its line is the anchor line');
  assert.equal(h.view.mapCanvas.edgeEls.has(`${ir}\u0000${pn}`), false, 'the part without one has no tree line either');
  const dashed = h.view.mapCanvas.partLineEls.get(pn);
  assert.ok(dashed.path.classes.includes('vam-image-part-line'));
  assert.deepEqual(num(dashed.path.attrs.d).slice(0, 2), [760, 660], 'picture at 400,300, 720 x 360: middle of the bottom edge');
  assert.ok(h.view.mapCanvas.edgeEls.has(`${pa}\u0000${kid}`), 'below a part the tree line is as before');
  assert.equal(h.view.mapCanvas.partLineEls.has(pa), false);
});

test('A2a root lines: the root\'s own parent line ends at the box of bar plus picture', async () => {
  const h = await rootHarness();
  // top card is 0,0,280 x 100 (right): the line runs to the left edge (x 400) and the vertical middle of bar + picture (256 .. 660).
  assert.deepEqual(num(edgeD(h, h.ids.top, h.ids.ir)), [280, 50, 340, 50, 340, 458, 400, 458]);
});

test('A2a root lines: the lines lie behind the bar (the edge layer is painted before the cards and neither is lifted)', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map/view.ts'), 'utf8');
  assert.ok(src.indexOf('this.mapCanvas.stageEl.appendChild(this.mapCanvas.edgesEl)') < src.indexOf('for (const node of shown) this.renderNode(node, cut)'), 'edges first, cards after');
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'styles.css'), 'utf8');
  for (const rule of css.split('\n').filter(line => /^\.vam-edges \{|is-image-root/.test(line))) assert.ok(!/z-index/.test(rule), rule.slice(0, 80));
});

test('A2a root drag: dragging the picture moves the bar, parts, their branch, lines and the root line at once; cancel puts all back; the drop is one undo step', async () => {
  const h = await rootHarness();
  const { top, ir, pa, pn, kid } = h.ids;
  const before = plain(h.view.map.nodes);
  const first = { dashed: h.view.mapCanvas.partLineEls.get(pn).path.attrs.d, root: edgeD(h, top, ir), kid: edgeD(h, pa, kid) };
  const el = h.imageEl();
  down(el); el.fire('pointermove', { clientX: 40, clientY: 25 });
  assert.deepEqual([h.card(ir).style.left, h.card(ir).style.top, h.card(ir).style.width], ['440px', '281px', '720px'], 'the bar moves with the picture');
  assert.deepEqual([h.card(pa).style.left, h.card(pn).style.top, h.card(kid).style.left], ['1340px', '425px', '1740px'], 'parts and their branch');
  assert.deepEqual(num(h.view.mapCanvas.partLineEls.get(pn).path.attrs.d).slice(0, 2), [800, 685], 'the dashed line starts at the moved picture');
  assert.deepEqual(num(edgeD(h, top, ir)).slice(-2), [440, 483], 'the root line ends at bar + picture (281 .. 685), not at the bar (281 .. 325)');
  assert.deepEqual(num(edgeD(h, pa, kid)), num(first.kid).map((v, i) => v + (i % 2 ? 25 : 40)), 'the tree line below a part moved');
  assert.equal(h.card(top).style.left, '0px', 'the topic above stays');
  el.fire('pointercancel', {});
  assert.deepEqual([h.card(ir).style.left, h.card(ir).style.top, h.card(pa).style.left], ['400px', '256px', '1300px']);
  assert.deepEqual({ dashed: h.view.mapCanvas.partLineEls.get(pn).path.attrs.d, root: edgeD(h, top, ir), kid: edgeD(h, pa, kid) }, first, 'every line is where it was');
  assert.deepEqual(plain(h.view.map.nodes), before, 'nothing written');
  assert.equal(h.view.history.past.length, 0);
  down(el); el.fire('pointermove', { clientX: 40, clientY: 25 }); el.fire('pointerup', {});
  await h.settle();
  const after = await h.repo.readMap(MAP);
  assert.equal(h.view.history.past.length, 1, 'one undo step');
  assert.deepEqual([after.canvasItems[0].x, after.canvasItems[0].y], [440, 325]);
  assert.deepEqual([nodeIn(after, ir).x, nodeIn(after, ir).y, 'width' in nodeIn(after, ir)], [440, 281, false]);
  const was = id => before.find(n => n.id === id);
  for (const id of [pa, pn, kid]) assert.deepEqual([nodeIn(after, id).x - was(id).x, nodeIn(after, id).y - was(id).y], [40, 25], id);
  assert.deepEqual([nodeIn(after, top).x, nodeIn(after, top).y], [was(top).x, was(top).y], 'the topic above does not move');
});

test('A2a root drag: dragging the bar moves the same things as dragging the picture, in one undo step', async () => {
  const viaPicture = await rootHarness();
  down(viaPicture.imageEl()); viaPicture.imageEl().fire('pointermove', { clientX: 40, clientY: 25 }); viaPicture.imageEl().fire('pointerup', {});
  await viaPicture.settle();
  const h = await rootHarness();
  const { top, ir, pa, pn, kid } = h.ids;
  const bar = h.card(ir);
  down(bar);
  bar.fire('pointermove', { clientX: 40, clientY: 25 });
  assert.deepEqual([bar.style.left, bar.style.top], ['440px', '281px']);
  assert.deepEqual([h.imageEl().style.left, h.imageEl().style.top], ['440px', '325px'], 'the picture follows the bar');
  assert.deepEqual([h.card(pa).style.left, h.card(kid).style.left], ['1340px', '1740px']);
  assert.deepEqual(num(edgeD(h, top, ir)).slice(-2), [440, 483], 'the root line ends at bar + picture also when the bar is dragged');
  assert.deepEqual(num(h.view.mapCanvas.partLineEls.get(pn).path.attrs.d).slice(0, 2), [800, 685]);
  bar.fire('pointerup', {});
  await h.settle();
  assert.equal(h.view.history.past.length, 1, 'one undo step');
  const a = plain((await h.repo.readMap(MAP)).nodes.map(n => [n.x, n.y])), b = plain((await viaPicture.repo.readMap(MAP)).nodes.map(n => [n.x, n.y]));
  assert.deepEqual(a, b, 'nodes end where a picture drag leaves them');
  assert.deepEqual(plain((await h.repo.readMap(MAP)).canvasItems.map(i => [i.x, i.y])), plain((await viaPicture.repo.readMap(MAP)).canvasItems.map(i => [i.x, i.y])), 'and so does the picture');
  await h.view.history.undoEntry.undo();
  assert.deepEqual([nodeIn(await h.repo.readMap(MAP), ir).x, (await h.repo.readMap(MAP)).canvasItems[0].x], [400, 400], 'one undo brings everything back');
});

// ---- Nested pictures: the inner picture is one of the followers of the outer one (every drag path) ----------------------------
const pos = (map, ids) => Object.fromEntries(ids.map(id => [id, [nodeIn(map, id).x, nodeIn(map, id).y]]));
const picPos = map => Object.fromEntries(map.canvasItems.filter(i => i.kind === 'annotated-image').map(i => [i.id, [i.x, i.y]]));
const NEST_NODES = ['top', 'ir', 'pa', 'pn', 'kid', 'ir2', 'pb', 'pc', 'solo'];
const nestedOf = h => NEST_NODES.map(k => h.ids[k]);
/** What a drag by (dx, dy) leaves: the listed nodes and pictures shifted, every other one where it was. */
const expectMoved = (h, before, nodeKeys, picIds, dx, dy) => {
  const pics = Object.fromEntries(Object.entries(before.pics).map(([id, at]) => [id, picIds.includes(id) ? [at[0] + dx, at[1] + dy] : at]));
  // A moved root is docked on its picture (the bar's top is 44 above it); every other moved node is shifted.
  const bars = { [h.ids.ir]: 'img1', [h.ids.ir2]: 'img2' };
  const wanted = Object.fromEntries(nestedOf(h).map(id => {
    if (!nodeKeys.some(k => h.ids[k] === id)) return [id, before.nodes[id]];
    return [id, bars[id] ? [pics[bars[id]][0], pics[bars[id]][1] - 44] : [before.nodes[id][0] + dx, before.nodes[id][1] + dy]];
  }));
  return { wanted, pics };
};
const snap = h => ({ nodes: pos(h.view.map, nestedOf(h)), pics: picPos(h.view.map) });
const picEl = (h, id) => h.view.mapCanvas.canvasImageEls.get(id);
const liveLeftTop = (h, id) => [picEl(h, id).style.left, picEl(h, id).style.top];
const lineStarts = h => Object.fromEntries([...h.view.mapCanvas.partLineEls].map(([id, { path }]) => [id, num(path.attrs.d).slice(0, 2)]));
const anchorDs = h => Object.fromEntries([...h.view.relationLines.anchorLinks.keys()].map(k => [k, h.view.relationLines.relationEls.get(k)?.attrs.d]));
const OUTER = ['ir', 'pa', 'pn', 'kid', 'ir2', 'pb', 'pc'];

test('nested pictures, picture drag: the inner root, its parts, the inner picture, anchor, dashed and tree lines follow live; cancel puts all back; one write, one undo step', async () => {
  const h = await rootHarness({ nested: true });
  const { pa, ir2, pb, pc, solo, top } = h.ids;
  const before = snap(h), first = { dashed: lineStarts(h), anchors: anchorDs(h), tree: edgeD(h, pa, ir2) };
  assert.ok(Object.keys(first.anchors).length >= 2 && first.dashed[pc], 'the harness draws the inner picture\'s anchor and dashed lines');
  const el = picEl(h, 'img1');
  down(el); el.fire('pointermove', { clientX: 40, clientY: 25 });
  assert.deepEqual(liveLeftTop(h, 'img2'), ['1840px', '725px'], 'the inner picture moves');
  assert.deepEqual([h.card(ir2).style.left, h.card(ir2).style.top], ['1840px', '681px'], 'its bar is docked on it');
  assert.deepEqual([h.card(pb).style.left, h.card(pc).style.top], ['2440px', '975px'], 'its parts');
  assert.deepEqual(lineStarts(h)[pc], [2040, 925], 'the inner dashed line starts at the moved inner picture');
  assert.deepEqual(num(edgeD(h, pa, ir2)), num(first.tree).map((v, i) => v + (i % 2 ? 25 : 40)), 'the tree line from the outer part to the inner root');
  const a2 = Object.entries(anchorDs(h)).filter(([k]) => k.includes('img2'));
  assert.ok(a2.length && a2.every(([k, d]) => d !== first.anchors[k]), 'the inner anchor line moved');
  assert.equal(h.card(solo).style.left, '0px', 'an unrelated card stays');
  el.fire('pointercancel', {});
  assert.deepEqual(liveLeftTop(h, 'img2'), ['1800px', '700px']);
  assert.deepEqual([h.card(ir2).style.left, h.card(pb).style.left, h.card(top).style.left], ['1800px', '2400px', '0px']);
  assert.deepEqual({ dashed: lineStarts(h), anchors: anchorDs(h), tree: edgeD(h, pa, ir2) }, first, 'every line is where it was');
  assert.deepEqual(snap(h), before);
  assert.equal(h.view.history.past.length, 0);
  down(el); el.fire('pointermove', { clientX: 40, clientY: 25 }); el.fire('pointerup', {});
  await h.settle();
  const after = await h.repo.readMap(MAP);
  assert.equal(h.view.history.past.length, 1, 'one undo step');
  const want = expectMoved(h, before, OUTER, ['img1', 'img2'], 40, 25);
  assert.deepEqual({ nodes: pos(after, nestedOf(h)), pics: picPos(after) }, { nodes: want.wanted, pics: want.pics });
  assert.deepEqual([nodeIn(after, ir2).x, nodeIn(after, ir2).y, 'width' in nodeIn(after, ir2)], [1840, 681, false], 'the inner root is docked');
  await h.view.history.undoEntry.undo();
  const undone = await h.repo.readMap(MAP);
  assert.deepEqual({ nodes: pos(undone, nestedOf(h)), pics: picPos(undone) }, before, 'one undo brings everything back');
});

test('nested pictures, bar drag: the outer bar takes the inner picture as well; the inner bar takes only the inner picture and its parts', async () => {
  const h = await rootHarness({ nested: true });
  const { ir, ir2 } = h.ids;
  const before = snap(h);
  const outer = h.card(ir);
  down(outer); outer.fire('pointermove', { clientX: 40, clientY: 25 });
  assert.deepEqual(liveLeftTop(h, 'img2'), ['1840px', '725px'], 'the inner picture follows the outer bar live');
  assert.deepEqual(lineStarts(h)[h.ids.pc], [2040, 925]);
  outer.fire('pointerup', {});
  await h.settle();
  assert.equal(h.view.history.past.length, 1);
  const want = expectMoved(h, before, OUTER, ['img1', 'img2'], 40, 25);
  const after = await h.repo.readMap(MAP);
  assert.deepEqual({ nodes: pos(after, nestedOf(h)), pics: picPos(after) }, { nodes: want.wanted, pics: want.pics });

  const g = await rootHarness({ nested: true });
  const b0 = snap(g), inner = g.card(g.ids.ir2);
  down(inner); inner.fire('pointermove', { clientX: 40, clientY: 25 });
  assert.equal(g.card(g.ids.ir).style.left, '400px', 'the outer bar stays');
  inner.fire('pointerup', {});
  await g.settle();
  const w2 = expectMoved(g, b0, ['ir2', 'pb', 'pc'], ['img2'], 40, 25);
  const a2 = await g.repo.readMap(MAP);
  assert.deepEqual({ nodes: pos(a2, nestedOf(g)), pics: picPos(a2) }, { nodes: w2.wanted, pics: w2.pics });
});

test('nested pictures, ordinary card drag: a card moves alone (as on a map without pictures), so a picture below it stays with its root', async () => {
  const h = await rootHarness({ nested: true });
  const { pa, solo } = h.ids;
  const before = snap(h);
  for (const id of [pa, solo]) {
    const card = h.card(id);
    down(card); card.fire('pointermove', { clientX: 40, clientY: 25 });
    assert.deepEqual(liveLeftTop(h, 'img2'), ['1800px', '700px'], 'the inner picture stays while the card is dragged');
    assert.equal(h.card(h.ids.ir2).style.left, '1800px');
    card.fire('pointercancel', { type: 'pointercancel' });
  }
  await h.settle();
  assert.deepEqual(snap(h), before);
  assert.equal(h.view.history.past.length, 0);
});

/** Picks the cards (selection mode) and drags `grab` by (40, 25); returns after the write. */
async function groupDrag(h, picked, grab) {
  h.view.selection.toggleMultiSelect();
  h.view.selection.replaceMulti(picked.map(k => h.ids[k]));
  const el = h.card(h.ids[grab]);
  down(el);
  el.fire('pointermove', { clientX: 40, clientY: 25 });
  return el;
}

test('nested pictures, several cards picked with a bar: the picture, its parts and the inner picture move once each, docked, in one undo step; live too', async () => {
  const h = await rootHarness({ nested: true });
  const { ir2, solo } = h.ids;
  const before = snap(h);
  const el = await groupDrag(h, ['ir', 'pa', 'solo'], 'ir');
  assert.deepEqual([h.card(solo).style.left, h.card(solo).style.top], ['40px', '725px'], 'a picked card moves once');
  assert.deepEqual(liveLeftTop(h, 'img1'), ['440px', '325px'], 'the picture of the picked bar');
  assert.deepEqual(liveLeftTop(h, 'img2'), ['1840px', '725px'], 'the inner picture');
  assert.deepEqual([h.card(h.ids.pa).style.left, h.card(h.ids.pn).style.left, h.card(ir2).style.left, h.card(h.ids.pb).style.left], ['1340px', '1340px', '1840px', '2440px'], 'a picked part moves once, not twice');
  assert.deepEqual(lineStarts(h)[h.ids.pc], [2040, 925]);
  el.fire('pointerup', {});
  await h.settle();
  assert.equal(h.view.history.past.length, 1, 'one undo step');
  const want = expectMoved(h, before, [...OUTER, 'solo'], ['img1', 'img2'], 40, 25);
  const after = await h.repo.readMap(MAP);
  assert.deepEqual({ nodes: pos(after, nestedOf(h)), pics: picPos(after) }, { nodes: want.wanted, pics: want.pics });
  assert.deepEqual([nodeIn(after, h.ids.ir).x, nodeIn(after, h.ids.ir).y, 'width' in nodeIn(after, h.ids.ir)], [440, 281, false], 'docked');
  await h.view.history.undoEntry.undo();
  const undone = await h.repo.readMap(MAP);
  assert.deepEqual({ nodes: pos(undone, nestedOf(h)), pics: picPos(undone) }, before);
});

test('nested pictures, several cards picked with a bar: a cancelled drag puts the pictures, parts and lines back', async () => {
  const h = await rootHarness({ nested: true });
  const before = snap(h), first = { dashed: lineStarts(h), anchors: anchorDs(h) };
  const el = await groupDrag(h, ['ir2', 'solo'], 'solo');
  assert.deepEqual(liveLeftTop(h, 'img2'), ['1840px', '725px'], 'the inner bar is picked: its picture follows');
  assert.deepEqual(liveLeftTop(h, 'img1'), ['400px', '300px'], 'the outer picture stays');
  el.fire('pointercancel', { type: 'pointercancel' });
  assert.deepEqual(liveLeftTop(h, 'img2'), ['1800px', '700px']);
  assert.deepEqual({ dashed: lineStarts(h), anchors: anchorDs(h) }, first);
  assert.deepEqual(snap(h), before);
  assert.equal(h.view.history.past.length, 0);
});

test('nested pictures, only the inner bar and an unrelated card picked: the inner picture and its parts move, the outer picture stays', async () => {
  const h = await rootHarness({ nested: true });
  const before = snap(h);
  const el = await groupDrag(h, ['ir2', 'solo'], 'ir2');
  el.fire('pointerup', {});
  await h.settle();
  const want = expectMoved(h, before, ['ir2', 'pb', 'pc', 'solo'], ['img2'], 40, 25);
  const after = await h.repo.readMap(MAP);
  assert.deepEqual({ nodes: pos(after, nestedOf(h)), pics: picPos(after) }, { nodes: want.wanted, pics: want.pics });
  assert.equal(h.view.history.past.length, 1);
});

test('counter-example (no topicId): picked cards of a map whose pictures have no root move only themselves, live and written', async () => {
  const h = await rootHarness({ rooted: false });
  const { top, ir, pa } = h.ids;
  const before = plain(h.view.map.nodes.map(n => [n.id, n.x, n.y])), pic = [h.view.map.canvasItems[0].x, h.view.map.canvasItems[0].y];
  h.view.selection.toggleMultiSelect();
  h.view.selection.replaceMulti([top, pa]);
  const el = h.card(pa);
  down(el); el.fire('pointermove', { clientX: 40, clientY: 25 });
  assert.equal(h.card(ir).style.left, '400px', 'an unpicked card stays');
  assert.equal(h.view.mapCanvas.canvasImageEls.get('img1').style.left, '400px', 'the picture stays');
  el.fire('pointerup', {});
  await h.settle();
  const after = await h.repo.readMap(MAP);
  const moved = plain(after.nodes.map(n => [n.id, n.x, n.y])).filter((row, i) => row[1] !== before[i][1] || row[2] !== before[i][2]).map(r => r[0]).sort();
  assert.deepEqual(moved, [top, pa].sort());
  assert.deepEqual([after.canvasItems[0].x, after.canvasItems[0].y], pic);
  assert.equal(h.view.history.past.length, 1);
});

test('A2a root resize: the bar stays as wide as the picture during the gesture and after cancel; the root line and the dashed line follow live', async () => {
  const h = await rootHarness();
  const { top, ir, pn } = h.ids;
  const dashed0 = h.view.mapCanvas.partLineEls.get(pn).path.attrs.d, root0 = edgeD(h, top, ir);
  const el = h.imageEl();
  find(el, i => i.hasClass('vam-canvas-image-handle')).fire('pointerdown', { button: 0, clientX: 0, clientY: 0, pointerId: 2 });
  el.fire('pointermove', { clientX: 80, clientY: 0 });
  assert.equal(el.style.width, '800px');
  assert.equal(h.card(ir).style.width, '800px', 'the bar is as wide as the picture during the gesture');
  assert.deepEqual(num(edgeD(h, top, ir)).slice(-2), [400, 256 + (44 + 400) / 2], 'the root line ends at the middle of bar + the grown picture');
  assert.deepEqual(num(h.view.mapCanvas.partLineEls.get(pn).path.attrs.d).slice(0, 2), [800, 700], 'the dashed line starts at the middle of the lower edge of the grown picture');
  el.fire('pointercancel', {});
  assert.equal(h.card(ir).style.width, '720px', 'after cancel');
  assert.equal(el.style.width, '720px');
  assert.deepEqual([edgeD(h, top, ir), h.view.mapCanvas.partLineEls.get(pn).path.attrs.d], [root0, dashed0], 'the lines are back');
  find(el, i => i.hasClass('vam-canvas-image-handle')).fire('pointerdown', { button: 0, clientX: 0, clientY: 0, pointerId: 3 });
  el.fire('pointermove', { clientX: 80, clientY: 0 });
  el.fire('pointerup', {});
  await h.settle();
  const after = await h.repo.readMap(MAP);
  assert.equal(after.canvasItems[0].w, 800);
  assert.equal('width' in nodeIn(after, ir), false, 'no width is stored; the bar is docked to the new width');
  assert.equal(h.view.history.past.length, 1, 'one undo step');
});

test('A2a root fold (finding a): a folded root carries has-fold (a class, not :has) and an open one does not; no :has( is left in the stylesheet', async () => {
  const h = await rootHarness();
  const { ir, pa } = h.ids;
  assert.equal(h.card(ir).hasClass('has-fold'), false, 'open');
  nodeIn(h.view.map, ir).collapsed = true;
  h.paint();
  assert.equal(h.card(ir).hasClass('has-fold'), true, 'folded: the Expand button is in the header');
  assert.ok(find(h.card(ir), i => i.hasClass('vam-collapse-button')));
  nodeIn(h.view.map, ir).collapsed = false;
  nodeIn(h.view.map, pa).collapsed = true;
  h.paint();
  assert.equal(h.card(pa).hasClass('has-fold'), false, 'an ordinary folded card is left as it was');
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'styles.css'), 'utf8');
  assert.ok(!css.includes(':has('), 'the store scan flags :has');
  assert.ok(css.includes('.is-image-root.has-fold > .vam-card-title'), 'the overview rule reads the class');
});

test('A2a root bar (finding 8, 10): the bar has the frame of any not-yet-researched card (dashed idea frame is the common look) and builds its toolbar once, like an ordinary card', async () => {
  const h = await rootHarness();
  const { ir, pa } = h.ids;
  assert.equal(h.card(ir).dataset.status, h.card(pa).dataset.status, 'same status as an ordinary new card');
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'styles.css'), 'utf8');
  assert.ok(/^\.vam-node:not\(\[data-aim-kind\]\)\[data-status="idea"\] \{ border-style: dashed;/m.test(css), 'the idea frame is dashed for every card');
  assert.ok(!/is-image-root[^{]*\{[^}]*border-style/.test(css), 'and no root rule changes it');
  const labels = id => findAll(h.card(id), i => i.tag === 'button').filter(b => { let up = b; while (up) { if (up.hasClass?.('vam-node-tools')) return true; up = up.parent; } return false; });
  const rootTools = findAll(h.card(ir), i => i.hasClass('vam-node-tools')), partTools = findAll(h.card(pa), i => i.hasClass('vam-node-tools'));
  assert.equal(rootTools.length, 1, 'one toolbar on the root');
  assert.equal(partTools.length, 1);
  assert.ok(labels(ir).length > 0, 'the toolbar has buttons');
  assert.equal(labels(ir).length, labels(pa).length, 'as many buttons as an ordinary card');
  const names = labels(ir).map(b => `${b.attrs?.['aria-label'] ?? ''}|${b.text ?? ''}`);
  assert.equal(new Set(names).size, names.length, 'no button twice');
});

test('A2a resize (finding 6): the anchor lines follow the live width of the picture, with a root and without, and are back on cancel', async () => {
  for (const rooted of [true, false]) {
    const h = await rootHarness({ rooted });
    const key = [...h.view.relationLines.anchorLinks.keys()][0];
    assert.ok(key, `${rooted}: an anchor line is drawn`);
    const d0 = h.view.relationLines.relationEls.get(key).attrs.d;
    const el = h.imageEl();
    find(el, i => i.hasClass('vam-canvas-image-handle')).fire('pointerdown', { button: 0, clientX: 0, clientY: 0, pointerId: 2 });
    el.fire('pointermove', { clientX: 80, clientY: 0 });
    const mid = h.view.relationLines.relationEls.get(key).attrs.d;
    assert.notEqual(mid, d0, `${rooted}: the line moved while the picture is being resized`);
    assert.ok(Math.abs(num(mid)[0] - num(d0)[0] - 0.3 * 80) < 3, `${rooted}: its anchor end moved by 0.3 of the 80 px the picture grew (${num(d0)[0]} -> ${num(mid)[0]})`);
    el.fire('pointercancel', {});
    assert.equal(h.view.relationLines.relationEls.get(key).attrs.d, d0, `${rooted}: back where it was on cancel`);
  }
});

test('A2a root collapse: collapsing the root hides the parts with their tree and anchor lines; the picture and the bar stay', async () => {
  const h = await rootHarness();
  const { ir, pa, pn, kid } = h.ids;
  assert.ok(h.view.mapCanvas.cardEls.has(pa) && h.view.mapCanvas.partLineEls.size === 1);
  nodeIn(h.view.map, ir).collapsed = true;
  h.paint();
  for (const id of [pa, pn, kid]) assert.equal(h.view.mapCanvas.cardEls.has(id), false, id);
  assert.equal(h.view.mapCanvas.partLineEls.size, 0, 'no dashed line');
  assert.equal([...h.view.mapCanvas.edgeEls.keys()].filter(k => k.includes(pa) || k.includes(pn) || k.includes(kid)).length, 0, 'no tree line');
  assert.equal([...h.view.relationLines.relationEls.keys()].filter(k => k.startsWith('anchor:')).length, 0, 'no anchor line');
  assert.ok(h.imageEl(), 'the picture stays');
  assert.ok(h.card(ir).hasClass('is-image-root'), 'and so does the bar');
});

// ---- Image root (A2b): "make this picture the root topic" ------------------------------------------------------------------
const WEB_NOTE = '網路圖片：back muscles anatomy diagram labeled', HIP_NOTE = '髖部肌肉';
const spread = (i, n) => [0.1 + 0.8 * ((i % 4) / 3), 0.1 + 0.8 * (Math.floor(i / 4) / Math.max(1, Math.floor((n - 1) / 4)))];
/**
 * A map for the conversion tests. `a`: two pictures of 12 (web note) and 5 (hip note) parentless ring parts; `b`: 12 ring parts and one
 * unlinked anchor among 60 topics; `c`: 11 parts under one parent, linked by `related`, no ring flag (`fit`: already standing in a clean ring).
 */
async function convHarness(shape, { fit = false, w = 720, noteOf, draw = false } = {}) {
  const h = await harness([]);
  const top = h.view.map.nodes[0]; top.x = 0; top.y = 0;
  const items = [], ids = { top: top.id, g1: [], g2: [], pa: null, filler: [] };
  const make = async (key, count, parent, ring, pic) => {
    const anchors = [], relations = [], list = [];
    for (let i = 0; i < count; i++) {
      const n = await addTopic(h, `${key}${i}`, parent, 5000 + 40 * i, 5000 + 300 * i);
      const [x, y] = spread(i, count);
      anchors.push(at2(`${key}-a${i}`, x, y)); relations.push({ kind: 'related', from: `${key}-a${i}`, to: n.id, ...(ring ? { ring: true } : {}) }); list.push(n.id);
    }
    Object.assign(pic, { anchors: [...pic.anchors, ...anchors], relations: [...(pic.relations ?? []), ...relations] });
    return list;
  };
  if (shape === 'a') {
    const p1 = annotated({ id: 'img1', x: 400, y: 300, w, h: w / 2, note: WEB_NOTE, anchors: [] }), p2 = annotated({ id: 'img2', x: 4000, y: 300, w, h: w / 2, note: HIP_NOTE, anchors: [] });
    ids.g1 = await make('A', 12, null, true, p1); ids.g2 = await make('H', 5, null, true, p2); items.push(p1, p2);
  } else if (shape === 'b') {
    const p = annotated({ id: 'img1', x: 400, y: 300, w, h: w / 2, note: noteOf ?? HIP_NOTE, anchors: [at2('lonely', 0.5, 0.05)] });
    ids.g1 = await make('B', 12, null, true, p); items.push(p);
    for (let i = 0; i < 47; i++) ids.filler.push((await addTopic(h, `F${i}`, top.id, 8000 + 300 * (i % 8), 100 + 200 * Math.floor(i / 8))).id);
  } else {
    const parent = await addTopic(h, 'Parent', top.id, 400, 100); ids.pa = parent.id;
    const p = annotated({ id: 'img1', x: 400, y: 600, w, h: w / 2, note: noteOf ?? HIP_NOTE, anchors: [] });
    if (fit) { ids.g1 = await make('C', 11, null, true, p); items.push(p); }
    else { ids.g1 = await make('C', 11, parent.id, false, p); items.push(p); }
  }
  h.view.map.canvasItems = items;
  await reload(h);
  if (fit) {
    // The ring is solved once the cards are loaded (their real heights), then its parts are hung under the parent with no ring flag: an older map as it stood.
    h.view.mapLayout.solveRingsIn(h.view.map, { enlarge: true });
    const pic = h.view.map.canvasItems[0];
    assert.equal(ringLayout.ringImagesInTheWay(h.view.map.nodes, h.view.map.canvasItems, h.view.mapLayout.cardHeightOf, h.view.mapLayout.textWidthOf, { images: new Set(['img1']) }).size, 0, 'setup: a clean ring');
    for (const id of ids.g1) nodeIn(h.view.map, id).parentId = ids.pa;
    for (const r of pic.relations) delete r.ring;
    await reload(h);
  }
  if (!draw) h.view.render = () => {};
  return Object.assign(h, { ids, disk: () => h.repo.readMap(MAP), titleOf: async id => (await h.repo.readNote(nodeIn(await h.repo.readMap(MAP), id).path)).title, files: () => [...h.contents.keys()].filter(f => !h.trashed.includes(f)).sort() });
}
const imageOnDisk = (map, id = 'img1') => map.canvasItems.find(i => i.id === id);

test('A2b 1/6 (a): two pictures convert separately and once: a new root each, all parts under it, anchors and relations kept; web note -> map name, other note -> note; the title is in edit mode', async () => {
  const h = await convHarness('a');
  const before = plain(await h.disk()), files = h.files();
  await h.view.imageActions.makeImageRoot('img1');
  let disk = await h.disk();
  assert.equal(disk.nodes.length, before.nodes.length + 1);
  const r1 = imageOnDisk(disk).topicId;
  assert.ok(r1 && !before.nodes.some(n => n.id === r1));
  assert.deepEqual(plain(disk.nodes.filter(n => n.parentId === r1).map(n => n.id)), h.ids.g1, '12 parts under the root');
  assert.equal(nodeIn(disk, r1).parentId, null);
  assert.deepEqual(plain(imageOnDisk(disk).relations), imageOnDisk(before).relations, 'relations kept (ring flags too)');
  assert.deepEqual(plain(imageOnDisk(disk).anchors), imageOnDisk(before).anchors, 'anchors kept');
  assert.equal(await h.titleOf(r1), 'A', 'a web-search note gives the map name');
  assert.equal(h.view.cardTextEdit.inlineName?.id, r1); assert.equal(h.view.cardTextEdit.inlineName.target, 'card'); assert.equal(h.view.cardTextEdit.inlineName.fresh, true);
  assert.equal(imageOnDisk(disk, 'img2').topicId, undefined, 'the other picture is untouched');
  assert.ok(h.ids.g2.every(id => nodeIn(disk, id).parentId === null), 'its parts stay top-level');
  h.view.cardTextEdit.inlineName = null;
  await h.view.imageActions.makeImageRoot('img1');
  assert.equal((await h.disk()).nodes.length, before.nodes.length + 1, 'a second conversion of the same picture does nothing');
  await h.view.imageActions.makeImageRoot('img2');
  disk = await h.disk();
  const r2 = imageOnDisk(disk, 'img2').topicId;
  assert.ok(r2 && r2 !== r1);
  assert.equal(disk.nodes.length, before.nodes.length + 2);
  assert.deepEqual(plain(disk.nodes.filter(n => n.parentId === r2).map(n => n.id)), h.ids.g2, '5 parts under the second root');
  assert.deepEqual(plain(disk.nodes.filter(n => n.parentId === r1).map(n => n.id)), h.ids.g1, 'the first root keeps its own');
  assert.equal(await h.titleOf(r2), HIP_NOTE, 'the note is the title');
  assert.equal(h.files().length, files.length + 2, 'one note file per root');
});

test('A2b 1 (b): 12 parts and an unlinked anchor among 60 topics: one new root takes the 12; the lonely anchor and everything else stay', async () => {
  const h = await convHarness('b');
  const before = plain(await h.disk());
  assert.equal(before.nodes.length, 60);
  await h.view.imageActions.makeImageRoot('img1');
  const disk = await h.disk(), root = imageOnDisk(disk).topicId;
  assert.equal(disk.nodes.length, before.nodes.length + 1);
  assert.deepEqual(plain(disk.nodes.filter(n => n.parentId === root).map(n => n.id)), h.ids.g1);
  assert.deepEqual(plain(imageOnDisk(disk).anchors), imageOnDisk(before).anchors, 'the unlinked anchor is kept');
  assert.deepEqual(plain(imageOnDisk(disk).relations), imageOnDisk(before).relations);
  for (const id of [h.ids.top, ...h.ids.filler]) assert.equal(nodeOf(disk, id).parentId, nodeOf(before, id).parentId, id);
  assert.equal(await h.titleOf(root), HIP_NOTE);
});
const nodeOf = nodeIn;

const rootOf = (map, id = 'img1') => imageOnDisk(map, id).topicId;
const partsAt = (map, ids) => plain(ids.map(id => { const n = nodeIn(map, id); return [n.x, n.y]; }));
const MAKE = 'Make this picture the root topic';

test('A2b 2 (c): 11 parts under one parent: no new card, the parent becomes the root, the relations become ring relations', async () => {
  const h = await convHarness('c', { w: 200 });
  const before = plain(await h.disk()), files = h.files();
  await h.view.imageActions.makeImageRoot('img1');
  const disk = await h.disk();
  assert.equal(disk.nodes.length, before.nodes.length, 'no new card');
  assert.deepEqual(h.files(), files, 'no new note file');
  assert.equal(rootOf(disk), h.ids.pa);
  assert.ok(imageOnDisk(disk).relations.every(r => r.ring === true));
  assert.deepEqual(plain(imageOnDisk(disk).anchors), imageOnDisk(before).anchors);
  assert.ok(h.ids.g1.every(id => nodeIn(disk, id).parentId === h.ids.pa), 'parts stay under the parent');
  assert.equal(h.view.cardTextEdit.inlineName, null, 'no title editor: the parent already has its title');
  assert.equal(nodeIn(disk, h.ids.pa).parentId, h.ids.top, 'the root keeps its own parent line');
  const img = imageOnDisk(disk);
  assert.deepEqual([nodeIn(disk, h.ids.pa).x, nodeIn(disk, h.ids.pa).y], [img.x, img.y - 44], 'the root card sits on the picture');
  assert.deepEqual(plain(ringLib.ringViolations(img, statesOf(disk, img), { memberCount: 11 })), [], 'the parts are placed in a clean ring');
  assert.equal(img.w, 200, 'a picture that fits its ring at its own size is not enlarged');
});

test('A2b 2 (c, finding 7): an adopted ring is brought into view with fitCards when a part stands outside it, and the view stays when everything is visible', async () => {
  const framed = async (viewport, size) => {
    const h = await convHarness('c', { w: 200 });
    const calls = [];
    Object.assign(h.view.mapCamera, { fitCards: ids => calls.push(new Set(ids)) });
  Object.assign(h.view.mapCanvas ??= {}, { viewportEl: { clientWidth: size[0], clientHeight: size[1] } });
    h.view.map.viewport = viewport;
    await h.view.imageActions.makeImageRoot('img1');
    return { h, calls, disk: await h.disk() };
  };
  const small = await framed({ x: 0, y: 0, zoom: 1 }, [900, 600]);
  assert.equal(small.calls.length, 1, 'parts outside a small view: framed once');
  const root = imageOnDisk(small.disk).topicId;
  assert.deepEqual([...small.calls[0]].sort(), [root, ...small.disk.nodes.filter(n => n.parentId === root).map(n => n.id)].sort(), 'the bar and its parts are framed (the picture comes with them)');
  const wide = await framed({ x: 4000, y: 4000, zoom: 1 }, [20000, 20000]);
  assert.equal(wide.calls.length, 0, 'everything already visible: the view does not move');
  const created = await (async () => { const h = await convHarness('a'); const calls = []; Object.assign(h.view.mapCamera, { fitCards: ids => calls.push(ids) });
  Object.assign(h.view.mapCanvas ??= {}, { viewportEl: { clientWidth: 100, clientHeight: 100 } }); await h.view.imageActions.makeImageRoot('img1'); return calls; })();
  assert.equal(created.length, 0, 'a new root card (no part moved) leaves the view alone');
});

test('A2b 2 (c, already a clean ring): the parts do not move and the picture does not grow; only the root card goes onto it', async () => {
  const h = await convHarness('c', { fit: true, w: 300 });
  const before = plain(await h.disk()), img0 = imageOnDisk(before);
  await h.view.imageActions.makeImageRoot('img1');
  const disk = await h.disk(), img = imageOnDisk(disk);
  assert.deepEqual(partsAt(disk, h.ids.g1), partsAt(before, h.ids.g1), 'no part moved');
  assert.deepEqual([img.x, img.y, img.w, img.h], [img0.x, img0.y, img0.w, img0.h], 'the picture neither moved nor grew');
  assert.equal(rootOf(disk), h.ids.pa);
  assert.deepEqual([nodeIn(disk, h.ids.pa).x, nodeIn(disk, h.ids.pa).y], [img.x, img.y - 44]);
});

test('A2b 3: the menu offers it when the picture can convert, and not on maps or pictures that cannot', async () => {
  const offers = async (setup, shape = 'c') => {
    const h = await convHarness(shape, { draw: true });
    h.view.render();
    if (setup) await setup(h);
    const menu = h.contextMenu();
    return menu && h.pick(menu, MAKE) ? { h, menu, row: h.pick(menu, MAKE) } : { h, menu, row: null };
  };
  const yes = await offers();
  assert.ok(yes.row && !yes.row.disabled && yes.row.fn, 'convertible: offered and live');
  assert.equal(yes.row.icon, 'network');
  assert.ok((await offers(null, 'a')).row, 'parentless ring parts: offered too');
  const no = { 'AIM map': h => { h.view.map.aim = { kind: 'aim' }; }, 'structure-locked book map': h => { h.view.runAvailability.bookLock = () => ({ structure: true }); }, 'a map outside the managed folder': h => { h.view.path = 'Elsewhere/Map.md'; } };
  for (const [label, setup] of Object.entries(no)) { const r = await offers(setup); assert.ok(r.menu, label); assert.equal(r.row, null, label); }
  const shown = await offers(h => { h.view.presentationSession.presentation = {}; });
  assert.equal(shown.menu, null, 'presented map: no menu at all');
  const multi = await offers(h => { h.view.selection.toggleMultiSelect(); });
  assert.ok(multi.row?.disabled && !multi.row.fn, 'selection mode: greyed, no click');
  const bare0 = await harness([annotated({ note: 'n' })]); bare0.view.render();
  assert.equal(bare0.pick(bare0.contextMenu(), MAKE), undefined, 'a picture with nothing linked');
  const rooted = await rootHarness();
  rooted.view.map.nodes.find(n => n.id === rooted.ids.ir).collapsed = false;
  const stage = rooted.view.mapCanvas.stageEl; void stage;
  assert.equal(rooted.view.imageActions.canMakeImageRoot('img1'), false, 'a picture that already has a root');
  const staging = await offers(h => { h.view.chatMapBatch = { on: true, base: null, created: [], cards: [], path: h.view.path, mapId: 'map-a', historyAt: 0, abandoned: false }; });
  assert.equal(staging.row, null, 'while a reply is being staged');
});

test('A2b 3 (staged reply): makeImageRoot writes nothing and opens no editor while a chat reply is being staged', async () => {
  const h = await convHarness('a');
  const text = h.fileText(), files = h.files();
  h.view.chatMapBatch = { on: true, base: null, created: [], cards: [], path: h.view.path, mapId: 'map-a', historyAt: 0, abandoned: false };
  await h.view.imageActions.makeImageRoot('img1');
  assert.equal(h.fileText(), text); assert.deepEqual(h.files(), files); assert.equal(h.view.cardTextEdit.inlineName, null);
  assert.equal(h.view.history.past.length, 0);
  assert.equal(h.view.map.canvasItems.every(i => i.topicId === undefined), true);
});

test('A2b 4: a failure at the note write or the map write leaves no note, an unchanged Map.md and no open title editor (the mock vault only records a trashed file: files() leaves those out)', async () => {
  const cases = {
    note: h => { const create = h.app.vault.create.bind(h.app.vault); h.app.vault.create = async (path, ...rest) => { if (path.includes('/Notes/')) throw new Error('disk full'); return create(path, ...rest); }; },
    map: h => { let failed = false; for (const k of ['modify', 'process', 'adapter']) { if (typeof h.app.vault[k] !== 'function') continue; const f = h.app.vault[k].bind(h.app.vault); h.app.vault[k] = async (file, ...rest) => { if (file.path === MAP && !failed) { failed = true; throw new Error('read only'); } return f(file, ...rest); }; } }
  };
  for (const [name, arm] of Object.entries(cases)) {
    const h = await convHarness('a');
    const text = h.fileText(), files = h.files();
    arm(h);
    await assert.rejects(h.view.imageActions.makeImageRoot('img1'), name);
    assert.equal(h.fileText(), text, `${name}: Map.md unchanged`);
    assert.deepEqual(h.files(), files, `${name}: no note left`);
    assert.equal(h.view.cardTextEdit.inlineName, null, `${name}: no title editor`);
    assert.equal(h.view.notes.size, h.view.map.nodes.length, `${name}: no stray note in memory`);
    assert.equal(h.view.map.canvasItems[0].topicId, undefined, `${name}: the open map has no root`);
  }
});

test('A2b 4 (derived data): a failing rebuild after the write leaves the map saved and undoable, as for every other operation; the new root keeps its note and its name field', async () => {
  const h = await convHarness('a');
  const text = h.fileText(), files = h.files();
  h.view.plugin.rebuildDerivedData = async () => { throw new Error('index down'); };
  await assert.rejects(h.view.imageActions.makeImageRoot('img1'), /index down/);
  assert.notEqual(h.fileText(), text, 'the change is saved');
  assert.equal(h.files().length, files.length + 1, 'with its note');
  assert.equal(h.view.history.past.length, 1, 'in history');
  const root = imageOnDisk(await h.disk()).topicId;
  assert.ok(root, 'the link is written');
  assert.ok(h.view.notes.has(root) && h.view.cardTextEdit.inlineName?.id === root, 'the saved root keeps its note and name field');
  h.view.plugin.rebuildDerivedData = async () => {};
  await h.view.historyTravel.travel(false);
  assert.equal(h.fileText(), text, 'Undo gives Map.md back');
});

for (const shape of ['a', 'c']) test(`A2b 5 (${shape}): one undo gives Map.md back exactly and removes the new note; redo restores both`, async () => {
  const h = await convHarness(shape);
  const text = h.fileText(), files = h.files(), entries = h.view.history.past.length;
  await h.view.imageActions.makeImageRoot('img1');
  assert.equal(h.view.history.past.length, entries + 1, 'one undo step');
  const done = h.fileText(), doneFiles = h.files();
  assert.notEqual(done, text);
  assert.equal(doneFiles.length, shape === 'a' ? files.length + 1 : files.length);
  await h.view.historyTravel.travel(false);
  assert.equal(h.fileText(), text, 'Map.md is back byte for byte');
  assert.deepEqual(h.files().filter(f => !f.includes('/Unassigned/')), files, 'the new note is gone from the map (undo parks it in Unassigned, as for any created note)');
  await h.view.historyTravel.travel(true);
  assert.equal(h.fileText(), done, 'redo restores Map.md');
  assert.deepEqual(h.files(), doneFiles, 'and the note');
});

for (const shape of ['a', 'c']) test(`A2b 6 (${shape}): after a conversion a second edit of the map raises no conflict (the open map and Map.md agree as text)`, async () => {
  const h = await convHarness(shape);
  await h.view.imageActions.makeImageRoot('img1');
  h.view.cardTextEdit.inlineName = null;
  const converted = h.fileText();
  assert.equal(JSON.stringify(h.view.map.canvasItems), JSON.stringify((await h.disk()).canvasItems), 'the open map and the saved one carry the same items, key for key');
  const before = h.modals.length;
  await h.view.canvasItemEdits.changeCanvasItems('img1', items => items.map(i => (i.id === 'img1' ? { ...i, x: i.x + 40 } : i)));
  assert.equal(h.modals.length, before, 'no conflict window opened');
  assert.equal(h.view.mapWrite.conflictOpen, false);
  assert.notEqual(h.fileText(), converted, 'the second edit was written');
  assert.equal(imageOnDisk(await h.disk()).x, 440);
});

test('A2b 8: a hand-placed anchor makes its topic under the root when there is one, top-level when there is not', async () => {
  const withRoot = await rootHarness();
  await withRoot.view.imageAnchors.commitAnchor('img1', { x: 0.5, y: 0.9 }, 'Leg', { kind: 'new' });
  let disk = await withRoot.repo.readMap(MAP);
  const made = disk.nodes.at(-1);
  assert.equal(made.parentId, withRoot.ids.ir, 'under the root');
  assert.equal(imageOnDisk(disk).relations.at(-1).to, made.id);
  const without = await rootHarness({ rooted: false });
  await without.view.imageAnchors.commitAnchor('img1', { x: 0.5, y: 0.9 }, 'Leg', { kind: 'new' });
  disk = await without.repo.readMap(MAP);
  assert.equal(disk.nodes.at(-1).parentId, null, 'top-level without a root');
});
