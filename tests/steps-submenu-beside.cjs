// keepSubmenuBeside: a submenu that Obsidian clamped onto its own menu is moved so the two sit side by side.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { keepSubmenuBeside } = load('experiences/visual-map/submenu-beside.ts');

// A menu box whose place is its style.left (Obsidian's presenter writes left/top), with a fixed width.
function box(width, win) {
  const dom = { style: { left: '0px' }, isConnected: true, ownerDocument: { defaultView: win },
    getBoundingClientRect() { const left = parseFloat(this.style.left); return { left, right: left + width, width, top: 0, bottom: 100, height: 100 }; } };
  return { dom };
}
// Obsidian's placement: right of the row, else left of the menu, else clamped into the window.
function obsidianSub(width, win) {
  const sub = box(width, win);
  sub.showAtPosition = ({ x, width: rowWidth }) => {
    const right = x + rowWidth, left = x - width;
    sub.dom.style.left = `${right + width <= win.innerWidth ? right : left >= 0 ? left : Math.max(0, Math.min(x, win.innerWidth - width))}px`;
    return sub;
  };
  return sub;
}
const rect = m => m.dom.getBoundingClientRect();
const overlaps = (a, b) => rect(a).left < rect(b).right - 1 && rect(b).left < rect(a).right - 1;

test('a submenu clamped onto its menu (no room on either side) is moved beside it when the window fits both', () => {
  const win = { innerWidth: 400 };
  const main = box(200, win); main.dom.style.left = '40px';
  const sub = obsidianSub(170, win);
  keepSubmenuBeside(sub, main);
  sub.showAtPosition({ x: 40, y: 0, width: 200 });
  assert.equal(overlaps(main, sub), false, `menu ${JSON.stringify(rect(main))} sub ${JSON.stringify(rect(sub))}`);
  assert.ok(rect(sub).right <= win.innerWidth && rect(main).left >= 0, 'both stay in the window');
});

test('a submenu Obsidian already put beside its menu is left where it is', () => {
  const win = { innerWidth: 1200 };
  const main = box(200, win); main.dom.style.left = '40px';
  const sub = obsidianSub(170, win);
  keepSubmenuBeside(sub, main);
  sub.showAtPosition({ x: 40, y: 0, width: 200 });
  assert.equal(rect(main).left, 40); assert.equal(rect(sub).left, 240);
});

test('a window narrower than both: menu at the left edge, submenu at the right edge (the least cover)', () => {
  const win = { innerWidth: 300 };
  const main = box(200, win); main.dom.style.left = '50px';
  const sub = obsidianSub(170, win);
  keepSubmenuBeside(sub, main);
  sub.showAtPosition({ x: 50, y: 0, width: 200 });
  assert.equal(rect(main).left, 0); assert.equal(rect(sub).right, 300);
});
