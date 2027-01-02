// The AI work under the map's header (run-stack.ts): which line shows, what stands behind it, and when it is not swapped.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const dom = require('./support-dom.cjs');
const S = require('./support.cjs');
const { loadSource } = require('./support-replay.cjs');

const timers = [];
class ResizeObserver { observe() {} disconnect() {} }
const { RunStack, runBox, runToggle, setUiLanguage } = loadSource(
  'export * from "./experiences/visual-map/run-stack"; export * from "./experiences/visual-map/run-box"; export { setUiLanguage } from "./i18n";',
  { obsidian: { ...S.obsidian } },
  { ResizeObserver, CSS: { escape: text => text }, queueMicrotask: run => run(), window: { setTimeout: run => timers.push(run) } }
);
setUiLanguage('zh-TW');

/** A stack with these lines, in the order they are painted: [run, rank]. */
function rig() {
  const settings = { open: false }, top = dom.element('div'), body = dom.element('body');
  const doc = { body, activeElement: body };
  const stack = new RunStack({ detailsOpen: () => settings.open, setDetailsOpen: open => { settings.open = open; } });
  const paint = (runs, map = 'Tea/Map.md') => {
    top.children = [];
    // The stand-in has no document of its own.
    const make = top.createDiv.bind(top);
    top.createDiv = value => Object.assign(make(value), { ownerDocument: doc, isConnected: true, matches: () => false });
    const el = stack.mount(top, map);
    top.createDiv = make;
    for (const [run, rank, asks] of runs) {
      const box = runBox(el, run, rank), row = box.createDiv('vam-run-row');
      row.createEl('button', { cls: 'stop', text: '停止' });
      runToggle(row);
      const ask = box.createDiv('vam-run-ask');
      if (asks) ask.createDiv('card');
    }
    stack.painted();
    return el;
  };
  return { settings, stack, paint, doc };
}
const shown = el => dom.findAll(el, box => dom.hasCls(box, 'vam-run') && !dom.hasCls(box, 'is-behind')).map(box => box.dataset.run);
/** A key of the line, with the class list as the browser has it. */
const keyOf = (el, cls) => Object.assign(dom.find(el, item => dom.hasCls(item, cls)), { classList: [cls] });
const more = el => dom.find(el, item => dom.hasCls(item, 'vam-run-more'));

test('one line shows: what waits for the user, then a book at work, then other work, then what is only left standing', () => {
  const { paint } = rig();
  assert.deepEqual(shown(paint([['points', 'runs'], ['book', 'book'], ['synthesis', 'waits']])), ['synthesis']);
  assert.deepEqual(shown(paint([['points', 'runs'], ['book', 'book']], 'b')), ['book']);
  const el = paint([['book', 'rests'], ['points', 'runs']], 'c');
  assert.deepEqual(shown(el), ['points']);
  assert.equal(el.children[0].dataset.run, 'points', 'in front for the Tab key too');
  assert.ok(dom.hasCls(dom.find(el, item => item.dataset.run === 'book').parent, 'vam-run-list'), 'the other one scrolls below the line, inside its box');
  assert.deepEqual(shown(paint([['points', 'waits'], ['book', 'rests', true]], 'd')), ['book'], 'what was just asked comes first');
});

test('the others are counted, and it says that one of them waits', () => {
  const { paint } = rig();
  const el = paint([['a', 'waits'], ['b', 'waits'], ['c', 'runs']]);
  assert.equal(more(el).text, '還有 2 件');
  assert.ok(dom.texts(el).includes('等你'));
  const calm = paint([['a', 'book'], ['c', 'runs']], 'calm');
  assert.ok(!dom.texts(calm).includes('等你'));
  assert.equal(more(paint([['a', 'book']], 'one')), undefined);
});

test('a line in use is not swapped: the pointer on it, or the keyboard in it; a focus that a click left behind does not hold it', () => {
  const book = [['book', 'book']], waits = [...book, ['synthesis', 'waits']];
  const key = el => keyOf(el, 'stop');
  const pointer = rig();
  let el = pointer.paint(book);
  el.fire('mouseenter');
  el = pointer.paint(waits);
  assert.deepEqual(shown(el), ['book']);
  el.fire('mouseleave');
  assert.deepEqual(shown(el), ['synthesis']);

  const keys = rig();
  el = keys.paint(book);
  el.fire('focusin', { target: key(el) });
  el.fire('keyup');
  assert.deepEqual(shown(keys.paint(waits)), ['book']);

  const click = rig();
  el = click.paint(book);
  el.fire('pointerdown');
  el.fire('focusin', { target: key(el) });
  assert.deepEqual(shown(click.paint(waits)), ['synthesis']);
});

test('on the way from one key of the line to the next the line stays', () => {
  const { paint } = rig();
  let el = paint([['book', 'book']]);
  el.fire('focusin', { target: keyOf(el, 'stop') });
  el.fire('keyup');
  el = paint([['book', 'book'], ['synthesis', 'waits']]);
  el.fire('focusout', { relatedTarget: dom.find(el, item => dom.hasCls(item, 'vam-run-toggle')) });
  assert.deepEqual(shown(el), ['book']);
  el.fire('focusout', { relatedTarget: null });
  assert.deepEqual(shown(el), ['synthesis']);
});

test('the details are one choice for every line, kept in the settings; the list of the others is not kept', () => {
  const { paint, settings } = rig();
  const runs = [['book', 'book'], ['points', 'runs']];
  let el = paint(runs);
  el.fire('click', { target: dom.find(el, item => dom.hasCls(item, 'vam-run-toggle')) });
  assert.equal(settings.open, true);
  assert.ok(dom.hasCls(el, 'is-details-open'));
  el.fire('click', { target: more(el) });
  assert.ok(dom.hasCls(el, 'is-list-open'));
  assert.ok(dom.hasCls(paint(runs), 'is-list-open'), 'a repaint closes nothing');
  el = paint(runs, 'other');
  assert.ok(!dom.hasCls(el, 'is-list-open') && dom.hasCls(el, 'is-details-open'));
});

test('a question that appears is brought into sight once', () => {
  const { paint } = rig();
  let el = paint([['book', 'book']]);
  el.scrollTop = 90;
  el.fire('scroll', { target: el });
  el = paint([['book', 'book']]);
  assert.equal(el.scrollTop, 90, 'a repaint keeps the place');
  el = paint([['book', 'book', true]]);
  assert.equal(el.scrollTop, 0);
});
