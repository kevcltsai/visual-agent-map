// Selecting text with the keyboard in annotation mode (the owner, 2026-12-26: Shift+arrow could not select more than one letter, because the
// box opened on the first one and took the cursor). The real controller over a small document; the keys are the events a browser sends.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const dom = require('./support-dom.cjs');

const TEXT = 'alpha beta gamma';

function harness() {
  const document = dom.element('document');
  document.documentElement = document.createEl('html');
  document.body = document.createDiv();
  const note = document.body.createDiv({ cls: 'cm-content' });
  document.activeElement = note;
  const watch = el => { el.focus = () => { document.activeElement = el; }; return el; };
  const createDiv = document.body.createDiv.bind(document.body);
  document.body.createDiv = options => {
    const el = createDiv(options), createEl = el.createEl.bind(el);
    el.setAttribute = el.setAttr;
    el.createEl = (tag, value) => watch(createEl(tag, value));
    return el;
  };
  const selection = { from: 0, to: 0 };
  class MarkdownView {}
  class Component { registerEvent() {} registerDomEvent(target, name, fn) { target.addEventListener(name, fn); } }
  const view = Object.assign(new MarkdownView(), {
    file: { path: 'Note.md' }, containerEl: document.body, getMode: () => 'source',
    editor: {
      somethingSelected: () => selection.from !== selection.to, getCursor: end => selection[end], posToOffset: at => at,
      getValue: () => TEXT, focus: () => { document.activeElement = note; }
    }
  });
  const globals = {
    document, Node: Object, Element: Object, HTMLElement: Object, DOMRect: class {},
    window: { setTimeout, clearTimeout, innerWidth: 1200, innerHeight: 800, getSelection: () => null, requestAnimationFrame: fn => fn() }
  };
  view.containerEl.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0 });
  const obsidian = new Proxy({ MarkdownView, Component, Platform: {}, editorInfoField: {}, setIcon() {} }, { get: (own, name) => own[name] ?? class {} });
  const { MarkdownAnnotations } = load('experiences/markdown-context/annotations/controller.ts', { obsidian }, globals);
  const saved = new Map();
  const store = { get: path => saved.get(path) ?? [], set: (path, list) => saved.set(path, list) };
  const workspace = { on() {}, onLayoutReady() {}, getActiveViewOfType: () => view, getLeavesOfType: () => [] };
  const annotations = new MarkdownAnnotations({ workspace, vault: { on() {} } }, { store });
  annotations.onload();
  annotations.modes.set(view, true);
  const send = (name, event) => {
    let kept = true;
    document.fire(name, { target: document.activeElement, preventDefault() { kept = false; }, stopPropagation() {}, ...event });
    return kept;
  };
  const shift = down => send(down ? 'keydown' : 'keyup', { key: 'Shift', shiftKey: down });
  /** One press of an arrow with Shift held: it only reaches the selection while the cursor is in the note. */
  const arrow = (to, from = 0) => {
    send('keydown', { key: 'ArrowRight', shiftKey: true });
    if (document.activeElement === note) Object.assign(selection, { from, to });
    send('keyup', { key: 'ArrowRight', shiftKey: true });
  };
  const box = () => document.body.querySelector('.vam-annotation-box');
  return {
    annotations, selection, send, shift, arrow, box, saved, store,
    card: () => document.body.querySelector('.vam-annotation-card'),
    inNote: () => document.activeElement === note,
    select: to => { shift(true); arrow(to); shift(false); }
  };
}

test('with Shift held the selection grows and shrinks press after press; the box waits until Shift is let go and leaves the cursor in the note', () => {
  const h = harness();
  h.shift(true);
  for (const to of [1, 2, 3, 4, 5, 4]) {
    h.arrow(to);
    assert.equal(h.selection.to, to, 'the press reached the note');
    assert.equal(h.box(), null, 'no box while Shift is held');
  }
  h.shift(false);
  assert.ok(h.box(), 'the box is there once the selection is made');
  assert.ok(h.inNote(), 'the cursor stays in the note');
});

test('Shift let go between presses: the box goes with the next key and the selection goes on', () => {
  const h = harness();
  for (const to of [1, 2, 3]) {
    h.select(to);
    assert.equal(h.selection.to, to);
    assert.ok(h.box());
  }
  h.shift(true);
  assert.equal(h.box(), null, 'pressing Shift again already puts it away');
});

test('one of two Shift keys let go is not the end of the selection', () => {
  const h = harness();
  h.shift(true);
  h.arrow(2);
  h.send('keyup', { key: 'Shift', shiftKey: true });
  assert.equal(h.box(), null);
});

test('after a keyboard selection the next key belongs to the note: typing, deleting and dictation put the box away; Escape does only that', () => {
  for (const [name, event] of [['keydown', { key: 'x' }], ['keydown', { key: 'Backspace' }], ['input', {}]]) {
    const h = harness();
    h.select(5);
    assert.ok(h.send(name, event), 'the note still gets it');
    assert.equal(h.box(), null);
    assert.ok(h.inNote());
  }
  const h = harness();
  h.select(5);
  assert.equal(h.send('keydown', { key: 'Escape' }), false, 'the editor does not see this Escape, so the selection stays');
  assert.equal(h.box(), null);
  assert.ok(h.send('keydown', { key: 'Escape' }), 'the next one is the editor\'s again');
  h.shift(true);
  h.shift(false);
  assert.equal(h.box(), null, 'Shift alone does not bring back what was put away');
});

test('the box beside a keyboard selection can be used: a click into it keeps it, the command puts the cursor in it', () => {
  const h = harness();
  h.select(5);
  const input = h.box().querySelector('.vam-annotation-input');
  input.focus();
  h.send('keydown', { key: 'a' });
  assert.ok(h.box(), 'typing in the box does not close it');
  const other = harness();
  other.select(5);
  other.annotations.annotateSelection(false);
  assert.ok(other.box());
  assert.ok(!other.inNote(), 'the cursor is in the box');
  other.send('keydown', { key: 'a' });
  assert.ok(other.box());
});

test('the mouse as before: the box opens at once with the cursor in it, and stays while typing', () => {
  const h = harness();
  Object.assign(h.selection, { from: 0, to: 5 });
  h.send('pointerup', {});
  assert.ok(h.box());
  assert.ok(!h.inNote());
  h.send('keydown', { key: 'a' });
  assert.ok(h.box());
});

test('selecting on past an existing annotation: its card opens beside the selection and goes with the next key', () => {
  const h = harness();
  h.saved.set('Note.md', [{ id: 'a', from: 0, to: 5, text: 'alpha', prefix: '', suffix: ' beta', instruction: 'shorter' }]);
  h.select(3);
  assert.ok(h.card());
  assert.ok(h.inNote());
  h.shift(true);
  h.arrow(8);
  assert.equal(h.card(), null);
  assert.equal(h.selection.to, 8);
  h.shift(false);
  assert.ok(h.card(), 'the longer selection still holds the annotated text: its card again');
  assert.ok(h.inNote());
});

test('the command on words that already have an annotation puts the cursor in its card; the mouse leaves it in the note', () => {
  const annotated = [{ id: 'a', from: 0, to: 5, text: 'alpha', prefix: '', suffix: ' beta', instruction: 'shorter' }];
  const h = harness();
  h.saved.set('Note.md', annotated);
  Object.assign(h.selection, { from: 0, to: 3 });
  h.annotations.annotateSelection(false);
  assert.ok(h.card());
  assert.ok(!h.inNote());
  const mouse = harness();
  mouse.saved.set('Note.md', annotated);
  Object.assign(mouse.selection, { from: 0, to: 3 });
  mouse.send('pointerup', {});
  assert.ok(mouse.card());
  assert.ok(mouse.inNote());
});
