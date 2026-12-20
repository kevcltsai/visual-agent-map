// Shift+F10 on macOS opens the menu of a focused card, picture or anchor (macOS sends no contextmenu for it).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');

const { menuKeyTarget, openMenuFromKey } = load('experiences/visual-map/menu-key.ts');

function key(target, extra = {}) {
  let prevented = false;
  return {
    key: 'F10', shiftKey: true, metaKey: false, ctrlKey: false, altKey: false, repeat: false, target,
    get defaultPrevented() { return prevented; }, preventDefault() { prevented = true; }, ...extra
  };
}
function element(matches) {
  const sent = [];
  const el = { sent, closest: selector => (selector.split(', ').some(part => matches.includes(part)) ? el : null), dispatchEvent: event => { sent.push(event); return true; }, ownerDocument: { defaultView: { MouseEvent: class { constructor(type, init) { Object.assign(this, { type }, init); } } } } };
  return el;
}

test('menu key: Shift+F10 on a focused picture, anchor or card sends a contextmenu at (0, 0) on macOS', () => {
  for (const cls of ['.vam-canvas-image', '.vam-anchor', '.vam-node']) {
    const el = element([cls]);
    const event = key(el);
    assert.equal(openMenuFromKey(event, true), true, cls);
    assert.equal(event.defaultPrevented, true);
    assert.equal(el.sent.length, 1);
    assert.deepEqual([el.sent[0].type, el.sent[0].clientX, el.sent[0].clientY, el.sent[0].bubbles], ['contextmenu', 0, 0, true]);
  }
});

test('counter-example: other systems (they send it themselves), other keys and other targets open nothing', () => {
  const el = element(['.vam-canvas-image']);
  assert.equal(openMenuFromKey(key(el), false), false, 'Windows and Linux already send contextmenu');
  assert.equal(menuKeyTarget(key(el, { shiftKey: false }), true), null);
  assert.equal(menuKeyTarget(key(el, { metaKey: true }), true), null);
  assert.equal(menuKeyTarget(key(el, { key: 'F9' }), true), null);
  assert.equal(menuKeyTarget(key(el, { repeat: true }), true), null);
  assert.equal(menuKeyTarget(key(element([])), true), null, 'the empty canvas has no item menu');
  assert.equal(el.sent.length, 0);
});
