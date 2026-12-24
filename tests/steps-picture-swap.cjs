// "Change picture" on hover and in the picture's own right-click menu: where the button goes, and that both stay with a chapter's own picture.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const support = require('./support.cjs');
const { loadSource } = require('./support-replay.cjs');
// Obsidian's Menu.forEvent: one menu per event, the host's own entries in it too.
const menus = new Map();
class Menu {
  items = [];
  static forEvent(event) { event.defaultPrevented = true; if (!menus.has(event)) menus.set(event, new Menu()); return menus.get(event); }
  addItem(build) { const item = { setTitle(title) { this.title = title; return this; }, setIcon() { return this; }, onClick(run) { this.run = run; return this; } }; build(item); this.items.push(item); return this; }
}
const bundle = loadSource(`
export { PictureSwapButton, swapButtonRight } from "./experiences/book-figures/swap-button";
export { setUiLanguage } from "./i18n";
`, { obsidian: { ...support.obsidian, Menu } });
bundle.setUiLanguage('zh-TW');

test('the button stands left of the host\'s own corner buttons and never over them', () => {
  const picture = { right: 600, top: 100 };
  assert.equal(bundle.swapButtonRight(picture, []), 594);
  assert.equal(bundle.swapButtonRight(picture, [{ left: 560, right: 590, top: 106, bottom: 130 }, { left: 525, right: 555, top: 106, bottom: 130 }]), 519);
  assert.equal(bundle.swapButtonRight(picture, [{ left: 560, right: 590, top: 300, bottom: 330 }, { left: 0, right: 0, top: 0, bottom: 0 }]), 594, 'one further down or not drawn does not count');
});

const scene = ({ path = 'Book/1.md', figure = true, running = false, src = 'https://upload.wikimedia.org/a.jpg' } = {}) => {
  const shown = [], pressed = [], state = { running };
  const doc = { defaultView: { innerWidth: 1000 }, body: { appendChild: el => shown.push(el) }, createElement: () => ({ style: {}, on: {}, addEventListener(type, run) { this.on[type] = run; }, contains: () => false, remove() { shown.splice(shown.indexOf(this), 1); } }) };
  const picture = { isConnected: true, ownerDocument: doc, parentElement: null, getAttribute: () => src, getBoundingClientRect: () => ({ right: 600, top: 100 }) };
  picture.closest = selector => selector === 'img' ? picture : null;
  const elsewhere = { closest: () => null };
  const button = new bundle.PictureSwapButton({ chapterAt: () => path, isFigure: () => figure, isRunning: () => state.running, press: (...args) => pressed.push(args) });
  return { shown, pressed, picture, elsewhere, button, state };
};

test('it shows on a chapter\'s picture, presses the same job as the menu item, and goes when the pointer leaves', () => {
  const s = scene();
  s.button.onOver(s.picture);
  assert.deepEqual(s.shown.map(b => b.textContent), ['換圖']);
  s.button.onOver(s.picture);
  assert.equal(s.shown.length, 1);
  s.shown[0].on.click();
  assert.deepEqual(s.pressed, [['Book/1.md', 'https://upload.wikimedia.org/a.jpg']]);
  assert.equal(s.shown.length, 0);
  s.button.onOver(s.picture);
  s.button.onOver(s.elsewhere);
  assert.equal(s.shown.length, 0);
});

test('nothing shows outside a chapter, on a picture that is not the chapter\'s own, on a local file, or after the pointer has left', () => {
  for (const s of [scene({ path: '' }), scene({ figure: false }), scene({ src: 'app://local/x.png' })]) {
    s.button.onOver(s.picture);
    if (s.shown.length) assert.fail('shown');
  }
  const s = scene();
  s.button.onOver(s.picture); s.button.onOver(s.elsewhere);
  assert.equal(s.shown.length, 0);
});

test('while a search runs in the chapter the button stops it', () => {
  const s = scene({ running: true });
  s.button.onOver(s.picture);
  assert.equal(s.shown[0].textContent, '停止重找這張圖');
});

test('a "stop" button left standing after the search ended does not start another one', () => {
  const s = scene({ running: true });
  s.button.onOver(s.picture);
  s.state.running = false;
  s.shown[0].on.click();
  assert.deepEqual(s.pressed, []);
  assert.equal(s.shown.length, 0);
});

test('a right click on the picture itself offers the same job in the menu, and takes the click from the enlarged view', () => {
  const s = scene(), event = { target: s.picture };
  s.button.onOver(s.picture);
  s.button.onMenu(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(s.shown.length, 0, 'the hover button makes room');
  assert.deepEqual(menus.get(event).items.map(item => item.title), ['讓 AI 上網重找這張圖']);
  menus.get(event).items[0].run();
  assert.deepEqual(s.pressed, [['Book/1.md', 'https://upload.wikimedia.org/a.jpg']]);
  const running = scene({ running: true }), again = { target: running.picture };
  running.button.onMenu(again);
  assert.deepEqual(menus.get(again).items.map(item => item.title), ['停止重找這張圖']);
});

test('a right click anywhere else is left to the host', () => {
  for (const [s, target] of [[scene({ path: '' })], [scene({ figure: false })], [scene({ src: 'app://local/x.png' })], [scene(), 'elsewhere']]) {
    const event = { target: s[target ?? 'picture'] };
    s.button.onMenu(event);
    assert.equal(event.defaultPrevented, undefined);
    assert.equal(menus.has(event), false);
  }
});
