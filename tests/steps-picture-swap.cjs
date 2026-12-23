// "Change picture" on hover: where the button goes, and that it shows only on a chapter's own picture.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const support = require('./support.cjs');
const { loadSource } = require('./support-replay.cjs');
const bundle = loadSource(`
export { PictureSwapButton, swapButtonRight } from "./experiences/book-figures/swap-button";
export { setUiLanguage } from "./i18n";
`, { obsidian: support.obsidian });
bundle.setUiLanguage('zh-TW');

test('the button stands left of the host\'s own corner buttons and never over them', () => {
  const picture = { right: 600, top: 100 };
  assert.equal(bundle.swapButtonRight(picture, []), 594);
  assert.equal(bundle.swapButtonRight(picture, [{ left: 560, right: 590, top: 106, bottom: 130 }, { left: 525, right: 555, top: 106, bottom: 130 }]), 519);
  assert.equal(bundle.swapButtonRight(picture, [{ left: 560, right: 590, top: 300, bottom: 330 }, { left: 0, right: 0, top: 0, bottom: 0 }]), 594, 'one further down or not drawn does not count');
});

const scene = ({ path = 'Book/1.md', figure = true, running = false, src = 'https://upload.wikimedia.org/a.jpg' } = {}) => {
  const shown = [], pressed = [];
  const doc = { defaultView: { innerWidth: 1000 }, body: { appendChild: el => shown.push(el) }, createElement: () => ({ style: {}, on: {}, addEventListener(type, run) { this.on[type] = run; }, contains: () => false, remove() { shown.splice(shown.indexOf(this), 1); } }) };
  const picture = { isConnected: true, ownerDocument: doc, parentElement: null, getAttribute: () => src, getBoundingClientRect: () => ({ right: 600, top: 100 }) };
  picture.closest = selector => selector === 'img' ? picture : null;
  const elsewhere = { closest: () => null };
  const button = new bundle.PictureSwapButton({ chapterAt: () => path, isFigure: async () => figure, isRunning: () => running, press: (...args) => pressed.push(args) });
  return { shown, pressed, picture, elsewhere, button };
};
const settle = () => new Promise(resolve => setImmediate(resolve));

test('it shows on a chapter\'s picture, presses the same job as the menu item, and goes when the pointer leaves', async () => {
  const s = scene();
  s.button.onOver(s.picture); await settle();
  assert.deepEqual(s.shown.map(b => b.textContent), ['換圖']);
  s.button.onOver(s.picture); await settle();
  assert.equal(s.shown.length, 1);
  s.shown[0].on.click();
  assert.deepEqual(s.pressed, [['Book/1.md', 'https://upload.wikimedia.org/a.jpg']]);
  assert.equal(s.shown.length, 0);
  s.button.onOver(s.picture); await settle();
  s.button.onOver(s.elsewhere);
  assert.equal(s.shown.length, 0);
});

test('nothing shows outside a chapter, on a picture that is not the chapter\'s own, on a local file, or after the pointer has left', async () => {
  for (const s of [scene({ path: '' }), scene({ figure: false }), scene({ src: 'app://local/x.png' })]) {
    s.button.onOver(s.picture); await settle();
    if (s.shown.length) assert.fail('shown');
  }
  const s = scene();
  s.button.onOver(s.picture); s.button.onOver(s.elsewhere); await settle();
  assert.equal(s.shown.length, 0);
});

test('while a search runs in the chapter the button stops it', async () => {
  const s = scene({ running: true });
  s.button.onOver(s.picture); await settle();
  assert.equal(s.shown[0].textContent, '停止重找這張圖');
});
