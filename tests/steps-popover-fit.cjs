// popoverPlace / fitPopover: the menus that open above the message box (model, "+", settings) stay whole or scroll, never cut (B1).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./support.cjs');
const loaded = load('experiences/visual-map/popover-fit.ts');
const { fitPopover } = loaded;
// The module runs in its own context: its objects are copied into this one before they are compared.
const popoverPlace = room => ({ ...loaded.popoverPlace(room) });

test('a menu with room above opens above, at its CSS height', () => {
  assert.deepEqual(popoverPlace({ need: 300, menuBottom: 700, boxBottom: 780, clipTop: 0, clipBottom: 900 }), { below: false, maxHeight: null });
});

test('the opening card (little room above, more below) opens the menu below the box, whole when it fits there', () => {
  assert.deepEqual(popoverPlace({ need: 400, menuBottom: 300, boxBottom: 380, clipTop: 0, clipBottom: 900 }), { below: true, maxHeight: null });
  // Not enough room below either: as tall as the room, so the menu scrolls to its first and last rows.
  assert.deepEqual(popoverPlace({ need: 600, menuBottom: 300, boxBottom: 380, clipTop: 0, clipBottom: 800 }), { below: true, maxHeight: 412 });
});

test('the side window (box at the bottom, no room below) keeps the menu above, no taller than the room there', () => {
  assert.deepEqual(popoverPlace({ need: 500, menuBottom: 400, boxBottom: 440, clipTop: 100, clipBottom: 450 }), { below: false, maxHeight: 292 });
});

test('fitPopover measures the clipping ancestors and the window, and sets the class and height', () => {
  const classes = new Set(['is-below']); const style = { maxHeight: '10px', removeProperty(name) { if (name === 'max-height') this.maxHeight = ''; } };
  const el = (top, bottom, overflowY, parentElement = null) => ({ parentElement, overflowY, getBoundingClientRect: () => ({ top, bottom }) });
  const workspace = el(0, 900, 'hidden'); const slot = el(50, 850, 'auto', workspace); const body = el(300, 400, 'visible', slot);
  const win = { innerHeight: 900, getComputedStyle: node => ({ overflowY: node.overflowY }) };
  const menu = { ownerDocument: { defaultView: win }, offsetParent: { getBoundingClientRect: () => ({ top: 320, bottom: 390 }) }, parentElement: body,
    scrollHeight: 498, offsetHeight: 200, clientHeight: 198, style, getBoundingClientRect: () => ({ top: 100, bottom: 350 }),
    removeClass(name) { classes.delete(name); }, toggleClass(name, on) { if (on) classes.add(name); else classes.delete(name); } };
  fitPopover(menu);
  // Above: 350 - 50 - 8 = 292; below: 850 - 390 - 8 = 452; it needs 500.
  assert.ok(classes.has('is-below')); assert.equal(style.maxHeight, '452px');
  menu.scrollHeight = 98; fitPopover(menu);
  assert.ok(!classes.has('is-below'), 'room above again: back above'); assert.equal(style.maxHeight, '');
});

test('the opening card does not clip its menus, and each menu has a below place', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
  assert.match(css, /\.vam-map-chat\.is-hero \.vam-map-chat-body \{[^}]*overflow: visible;/);
  for (const menu of ['vam-map-chat-plus-menu', 'vam-map-chat-settings-menu', 'vam-model-menu'])
    assert.match(css, new RegExp(`\\.${menu}\\.is-below[^{]*\\{[^}]*top: calc\\(100% \\+ 4px\\); bottom: auto;`), menu);
});
