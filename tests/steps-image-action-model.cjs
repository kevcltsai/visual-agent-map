// MS-05 P5a: the image-translate action reads the current model when a run starts, warns beforehand under a Claude model,
// and goes through plugin.currentModelChoice() (the Markdown image action in image-action.ts).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./support-replay.cjs');

const root = path.resolve(__dirname, '..');

class FakeElement {
  constructor(tag = 'div') { Object.assign(this, { tag, children: [], style: {}, listeners: {}, attrs: {}, hidden: false, value: '', disabled: false, textContent: '', isConnected: true, scrollHeight: 100, cls: '', dataset: {} }); }
  createEl(tag, options = {}) { const child = new FakeElement(tag); child.cls = options.cls ?? ''; child.textContent = options.text ?? ''; Object.assign(child.attrs, options.attr); this.children.push(child); return child; }
  createDiv(options) { return this.createEl('div', options); }
  createSpan(options) { return this.createEl('span', options); }
  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
  setText(text) { this.textContent = text; }
  toggleClass(name, on) { const set = new Set(this.cls.split(' ').filter(Boolean)); if (on) set.add(name); else set.delete(name); this.cls = [...set].join(' '); }
  addClass(name) { this.toggleClass(name, true); }
  setAttribute(name, value) { this.attrs[name] = value; }
  empty() { this.children = []; }
  getBoundingClientRect() { return { left: 0, right: 100, top: 0, bottom: 20, width: 100, height: 20 }; }
  descendants() { return this.children.flatMap(child => [child, ...child.descendants()]); }
  querySelector(selector) { return this.descendants().find(item => item.cls.split(' ').includes(selector.replace(/^\./, ''))) ?? new FakeElement(); }
  querySelectorAll() { return []; }
  contains() { return true; }
  closest() { return null; }
  focus() {}
  remove() {}
}

function setup(modelRef, inMenu = true, page = {}) {
  const listeners = {}, menus = new Map(), targets = new Set();
  // Obsidian's Menu.forEvent: one menu per event, the host's own entries in it too; asking for it claims the event.
  class Menu {
    static forEvent(event) { event.defaultPrevented = true; if (!menus.has(event)) menus.set(event, new Menu()); return menus.get(event); }
    items = [];
    addItem(build) { const item = { setTitle(title) { item.title = title; return item; }, setIcon() { return item; }, onClick(run) { item.run = run; return item; } }; build(item); this.items.push(item); return this; }
  }
  class Component {
    load() { this.onload?.(); }
    unload() { this.onunload?.(); }
    registerDomEvent(target, type, listener) { targets.add(target); (listeners[type] ??= []).push(listener); }
    registerEvent() {}
    addChild(child) { child.load(); return child; }
  }
  class MarkdownView {}
  class HTMLImageElement { constructor() { this.alt = 'image'; this.src = ''; this.currentSrc = ''; this.isConnected = true; } getAttribute() { return null; } closest(selector) { return selector === '.internal-embed' && page.embed ? { getAttribute: () => page.embed } : null; } getBoundingClientRect() { return { left: 0, right: 10, top: 0, bottom: 10, width: 10, height: 10 }; } }
  class Setting { addButton(build) { const button = { setButtonText() { return button; }, setCta() { return button; }, onClick() { return button; } }; build(button); return this; } }
  const obsidian = { Component, MarkdownView, Menu, MarkdownRenderer: { render: async () => {} }, Notice: class {}, Setting, setIcon() {}, Platform: { isMacOS: true }, requestUrl: async () => ({ json: {} }) };
  const globals = {
    HTMLElement: FakeElement, HTMLImageElement, HTMLTextAreaElement: class {}, HTMLButtonElement: class {},
    document: { activeElement: null },
    window: { getSelection: () => null, innerWidth: 1000, innerHeight: 800, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout: (run, ms) => setTimeout(run, ms).unref(), clearTimeout }
  };
  const { MarkdownImageAction, markdownImageTarget } = load('experiences/markdown-context/image-action.ts', { obsidian }, globals);
  const markdown = page.markdown ?? 'Intro. Selected words here. Outro.';
  const selected = 'Selected words here.';
  const view = Object.assign(new MarkdownView(), {
    file: { path: 'Note.md' }, containerEl: new FakeElement(), getMode: () => 'source',
    editor: { getValue: () => markdown, getSelection: () => selected, getCursor: () => ({ line: 0, ch: 0 }), posToOffset: () => markdown.indexOf(selected), replaceRange() {} }
  });
  const app = {
    workspace: { containerEl: Object.assign(new FakeElement(), { ownerDocument: { name: 'notes window' } }), getLeavesOfType: () => [{ view }], getActiveViewOfType: () => view, on: () => ({}) },
    metadataCache: { getFirstLinkpathDest: link => page.resolve?.(link) ?? null }
  };
  const sentModels = [];
  const ai = new MarkdownImageAction(app, { model: () => modelRef.value, imageNeedsCodex: () => modelRef.value.startsWith('claude:'), inMenu: () => inMenu, language: () => 'English', run: async (_prepared, model) => { sentModels.push(model); return ''; } });
  ai.load();
  const fire = (type, event = {}) => { for (const listener of listeners[type] ?? []) listener(event); };
  const rightClick = target => { const event = { target, clientX: 40, clientY: 30 }; fire('contextmenu', event); return { event, items: menus.get(event)?.items ?? [] }; };
  return { ai, app, fire, rightClick, targets, sentModels, image: new HTMLImageElement(), markdownImageTarget };
}

const hintOf = app => {
  const popover = app.workspace.containerEl.children.find(item => item.cls.includes('vam-image-action-popover'));
  assert.ok(popover, 'the translate popover is open');
  return popover.descendants().find(item => item.cls === 'vam-image-action-hint');
};
const openPopover = (rightClick, image) => rightClick(image).items[0].run();

test('image translate under a Claude current model shows the needs-Codex hint beside the buttons', () => {
  const { app, rightClick, image } = setup({ value: 'claude:sonnet' });
  openPopover(rightClick, image);
  const hint = hintOf(app);
  assert.equal(hint.hidden, false);
  assert.ok(hint.textContent.length > 0, 'the hint has text');
  assert.notEqual(hint.textContent, 'ui.image_translate_needs_codex', 'the key exists in the language tables');
});

test('image translate under a Codex current model shows no hint', () => {
  const { app, rightClick, image } = setup({ value: 'gpt-5.6-luna' });
  openPopover(rightClick, image);
  const hint = hintOf(app);
  assert.equal(hint.hidden, true);
  assert.equal(hint.textContent, '');
});

test('pressing a translate button re-reads the model, so a switch to Claude shows the hint and the run still goes ahead', async () => {
  const modelRef = { value: 'gpt-5.6-luna' };
  const { app, rightClick, image, sentModels } = setup(modelRef);
  openPopover(rightClick, image);
  const popover = app.workspace.containerEl.children.find(item => item.cls.includes('vam-image-action-popover'));
  assert.equal(hintOf(app).hidden, true);
  modelRef.value = 'claude:sonnet';
  const buttons = popover.descendants().find(item => item.cls === 'vam-image-action-buttons').children;
  buttons[1].listeners.click[0]();
  assert.equal(hintOf(app).hidden, false, 'the hint appears on press');
  for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sentModels, ['claude:sonnet'], 'the run still sends, so the runtime error stays the last defence');
});

test('under a Claude current model both translate buttons are off, under Codex they are on', () => {
  for (const [model, off] of [['claude:sonnet', true], ['gpt-5.6-luna', false]]) {
    const { app, rightClick, image } = setup({ value: model });
    openPopover(rightClick, image);
    const popover = app.workspace.containerEl.children.find(item => item.cls.includes('vam-image-action-popover'));
    const [replace, add] = popover.descendants().find(item => item.cls === 'vam-image-action-buttons').children;
    assert.equal(add.disabled, off, `${model}: new picture`);
    assert.equal(replace.disabled, true, `${model}: replace stays off without a located embed`);
  }
});

test('a local picture written as ![](path) is located like ![[path]], so it can be replaced', () => {
  const picture = { path: 'Attachments/a.png' };
  const resolve = link => (['Attachments/a.png', 'a.png'].includes(link) ? picture : null);
  for (const markdown of ['Intro\n![](Attachments/a.png)\nOutro', 'Intro\n![alt](<Attachments/a.png> "title")\n', 'Intro\n![[a.png]]\n']) {
    const { app, rightClick, image } = setup({ value: 'gpt-5.6-luna' }, true, { markdown, embed: 'Attachments/a.png', resolve });
    openPopover(rightClick, image);
    const popover = app.workspace.containerEl.children.find(item => item.cls.includes('vam-image-action-popover'));
    const [replace] = popover.descendants().find(item => item.cls === 'vam-image-action-buttons').children;
    assert.equal(replace.disabled, false, markdown);
  }
});

test('markdownImageTarget reads the target of a Markdown image', () => {
  const { markdownImageTarget } = setup({ value: 'gpt-5.6-luna' });
  assert.equal(markdownImageTarget('![](Attachments/a.png)'), 'Attachments/a.png');
  assert.equal(markdownImageTarget('![x](<My Picture.png>)'), 'My Picture.png');
  assert.equal(markdownImageTarget('![x](My%20Picture.png "t")'), 'My Picture.png');
  assert.equal(markdownImageTarget('![x](https://e.com/a%20b.png)'), 'https://e.com/a%20b.png');
});

test('the image action takes the model from plugin.currentModelChoice()', () => {
  const main = fs.readFileSync(path.join(root, 'main.ts'), 'utf8');
  const choices = fs.readFileSync(path.join(root, 'experiences/visual-map/model-choices.ts'), 'utf8');
  assert.match(choices, /currentModelChoice\(plugin: ModelChoicePlugin\): ModelChoice \{\s*const \{ model, reasoning \} = resolveTaskModel\(\{\s*current:/);
  assert.match(main, /currentModelChoice\(\): ModelChoice \{\s*return currentModelChoice\(this\);/);
  assert.match(main, /new MarkdownImageAction\(this\.app, \{\s*model: \(\) => this\.currentModelChoice\(\)\.model,\s*imageNeedsCodex/);
  assert.match(main, /imageNeedsCodex: \(\) => this\.runtimeIdFor\(this\.currentModelChoice\(\)\.model\) === "claude"/);
  const action = fs.readFileSync(path.join(root, 'experiences/markdown-context/image-action.ts'), 'utf8');
  assert.doesNotMatch(action, /this\.model\b/, 'the action keeps no model copy');
});

test('a plain click on an image is left to Obsidian: nothing of ours appears', () => {
  const { app, fire, image } = setup({ value: 'gpt-5.6-luna' });
  fire('click', { target: image });
  assert.deepEqual(app.workspace.containerEl.children, []);
});

test('the right-click menu of an image has one entry; the choices open only when it is picked', () => {
  const { app, rightClick, image } = setup({ value: 'gpt-5.6-luna' });
  const { items } = rightClick(image);
  assert.equal(items.length, 1);
  assert.notEqual(items[0].title, 'ui.image_translate_action', 'the key exists in the language tables');
  assert.deepEqual(app.workspace.containerEl.children, []);
  items[0].run();
  assert.equal(app.workspace.containerEl.children.length, 1);
});

test('it listens to the window of the notes, not to the settings window the plugin may be enabled from', () => {
  const { app, targets } = setup({ value: 'gpt-5.6-luna' });
  assert.ok(targets.has(app.workspace.containerEl.ownerDocument));
  assert.equal(targets.size, 2, 'that document, and the window for its resize');
});

test('with the setting off, or beside an image, the right click stays Obsidian\'s own', () => {
  const off = setup({ value: 'gpt-5.6-luna' }, false);
  const { event, items } = off.rightClick(off.image);
  assert.deepEqual([event.defaultPrevented, items], [undefined, []]);
  const on = setup({ value: 'gpt-5.6-luna' });
  assert.equal(on.rightClick(new FakeElement()).event.defaultPrevented, undefined);
});

test('the menu entry setting defaults to on, an older save keeps its choice, and it is wired into the image action and settings tab', () => {
  const { DEFAULT_SETTINGS } = load('repository.ts', { obsidian: { App: class {}, TFile: class {}, TFolder: class {}, normalizePath: value => value, parseYaml: () => ({}), stringifyYaml: () => '' } });
  assert.equal(DEFAULT_SETTINGS.markdownSelectionAiAutoOpen, true);
  assert.match(fs.readFileSync(path.join(root, 'settings-from-saved.ts'), 'utf8'), /markdownSelectionAiAutoOpen: saved\?\.markdownSelectionAiAutoOpen !== false/);
  const main = fs.readFileSync(path.join(root, 'main.ts'), 'utf8');
  assert.match(main, /new MarkdownImageAction\(this\.app, \{[\s\S]*?inMenu: \(\) => this\.settings\.markdownSelectionAiAutoOpen/);
  const tab = fs.readFileSync(path.join(root, 'ui/settings-tab.ts'), 'utf8');
  assert.match(tab, /this\.plugin\.settings\.markdownSelectionAiAutoOpen = value/);
});

test('annotations controller source check: the annotate-selection command refuses outside source mode (reading mode)', () => {
  const source = fs.readFileSync(path.join(root, 'experiences/markdown-context/annotations/controller.ts'), 'utf8');
  const start = source.indexOf('annotateSelection(checking: boolean): boolean {');
  assert.ok(start >= 0, 'annotateSelection exists');
  const body = source.slice(start, source.indexOf('\n  }\n', start));
  assert.match(body, /view\.getMode\(\) !== "source"[^\n]*\) return false;/);
});
