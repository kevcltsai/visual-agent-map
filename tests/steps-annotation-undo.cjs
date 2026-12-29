// What leaves a note with an annotation comes back with undo (Kevin's audit, 2026-12-27, B13/B38): the annotations live outside the note's
// text, so the editor's undo brought the words back and lost the instructions. In a reading view there was no undo at all.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, loadSource } = require('./support-replay.cjs');
const dom = require('./support-dom.cjs');

const j = value => JSON.parse(JSON.stringify(value));

const editor = () => {
  const M = loadSource(`
    export * from './experiences/markdown-context/annotations/editor-extension';
    export { EditorState, Transaction } from '@codemirror/state';
    export { history, undo, redo } from '@codemirror/commands';
  `, { obsidian: {} });
  const item = { id: 'a', from: 4, to: 8, text: 'beta', prefix: 'one ', suffix: ' two', instruction: 'shorter' };
  const h = { M, item, last: null };
  // As the controller stores it: each annotation as its mark stands now.
  const now = state => M.markedRanges(state).map(mark => ({ ...item, from: mark.from, to: mark.to, text: state.doc.sliceString(mark.from, mark.to) }));
  const hooks = { annotationsOf: now, changed() {}, drawn() {}, destroyed() {}, travelled() {} };
  h.state = M.EditorState.create({ doc: 'one beta two', extensions: [M.history(), M.annotationExtension(hooks)] });
  h.send = spec => { h.last = spec.state ? spec : h.state.update(spec); h.state = h.last.state; };
  h.travel = name => M[name]({ state: h.state, dispatch: tr => h.send(tr) });
  h.said = type => j(h.last.effects.flatMap(effect => effect.is(M[type]) ? effect.value.map(one => one.id) : []));
  h.send({ effects: M.setAnnotationMarks.of([{ id: 'a', from: 4, to: 8, failed: false }]), annotations: M.Transaction.addToHistory.of(false) });
  return h;
};

test('undo after the annotated words were deleted names the annotation that came back; redo names it as gone', () => {
  const h = editor();
  h.send({ changes: { from: 3, to: 8 } });
  assert.deepEqual(j(h.M.markedRanges(h.state)), []);
  assert.equal(h.travel('undo'), true);
  assert.equal(h.state.doc.toString(), 'one beta two');
  assert.deepEqual(h.said('annotationsBack'), ['a']);
  h.travel('redo');
  assert.deepEqual(h.said('annotationsGone'), ['a']);
  h.travel('undo');
  assert.deepEqual(h.said('annotationsBack'), ['a']);
});

test('words deleted letter by letter, or in part, come back with the annotation over all of them', () => {
  const back = h => j(h.last.effects.flatMap(effect => effect.is(h.M.annotationsBack) || effect.is(h.M.annotationsWere) ? effect.value : [])).at(-1);
  for (const letters of [4, 2]) {
    const h = editor();
    for (let i = 0; i < letters; i++) h.send({ changes: { from: 7 - i, to: 8 - i }, userEvent: 'delete.backward' });
    h.travel('undo');
    assert.equal(h.state.doc.toString(), 'one beta two', 'one step');
    assert.deepEqual([back(h).from, back(h).to, back(h).text], [4, 8, 'beta']);
    h.send({ effects: h.M.setAnnotationMarks.of([{ id: 'a', from: 4, to: 8, failed: false }]), annotations: h.M.Transaction.addToHistory.of(false) });
    h.travel('redo');
    assert.deepEqual(h.said('annotationsGone'), letters === 4 ? ['a'] : [], 'what is left of it stays');
    h.travel('undo');
    assert.equal(back(h).text, 'beta', 'also after a redo');
  }
});

test('a cleared annotation is a step of its own, and a run gives text and annotation back in one step', () => {
  const h = editor();
  h.send({ effects: h.M.annotationsGone.of([h.item]) });
  assert.equal(h.travel('undo'), true, 'clearing changed no text, and still can be undone');
  assert.deepEqual(h.said('annotationsBack'), ['a']);
  const run = editor();
  run.send({ changes: { from: 4, to: 8, insert: 'b' }, effects: run.M.annotationsGone.of([run.item]) });
  run.travel('undo');
  assert.equal(run.state.doc.toString(), 'one beta two');
  assert.deepEqual(run.said('annotationsBack'), ['a'], 'once, not twice');
});

test('typing beside the annotation, drawing marks again and loading another file put nothing about annotations into undo', () => {
  const h = editor();
  h.send({ changes: { from: 0, insert: 'x' } });
  h.travel('undo');
  assert.deepEqual(h.said('annotationsBack'), []);
  assert.equal(h.travel('undo'), false, 'the drawing itself is no step');
  h.send({ changes: { from: 0, to: h.state.doc.length, insert: 'another note' } });
  h.travel('undo');
  assert.deepEqual(h.said('annotationsBack'), []);
});

/** The real controller over one note that is open for reading only. */
/** The stand-in elements with what the note header asks of them besides. */
const full = el => {
  const child = el.child;
  return Object.assign(el, { setAttribute: el.setAttr, appendText(words) { this.child('span', words && { text: words }); }, getBoundingClientRect: () => ({ left: 0, bottom: 0 }), child(...args) { return full(child.apply(this, args)); } });
};

function reading(text = 'One beta two.\n', header = false) {
  const document = dom.element('document');
  document.documentElement = document.createEl('html');
  document.body = document.createDiv();
  document.activeElement = document.body;
  class MarkdownView {}
  class TFile { constructor(path) { this.path = path; } }
  class Component { registerEvent() {} registerDomEvent(target, name, fn) { target.addEventListener(name, fn); } }
  const file = new TFile('Note.md'), h = { text, notices: [], answer: 'OK' };
  h.view = Object.assign(new MarkdownView(), { file, containerEl: document.body, getMode: () => h.mode ?? 'preview', editor: {}, leaf: {
    getViewState: () => ({ type: 'markdown', state: { file: 'Note.md', mode: 'preview' } }), getEphemeralState: () => ({ scroll: 3 }),
    setViewState: async (state, place) => { h.mode = state.state.mode; h.place = place; }
  } });
  if (header) h.view.actionsEl = full(dom.element('div'));
  const obsidian = new Proxy({ MarkdownView, TFile, Component, Platform: {}, editorInfoField: {}, setIcon() {}, parseYaml: () => ({}), Notice: class { constructor(words) { h.notices.push(String(words)); } } }, { get: (own, name) => own[name] ?? class {} });
  const { MarkdownAnnotations } = load('experiences/markdown-context/annotations/controller.ts', { obsidian }, {
    document, createDiv: options => full(dom.element('div', options)), Node: Object, Element: Object, HTMLElement: Object, DOMRect: class {}, CSS: {},
    window: { setTimeout: () => 0, clearTimeout() {}, requestAnimationFrame: fn => fn() }
  });
  const saved = new Map();
  h.store = { get: path => saved.get(path) ?? [], set: (path, list) => saved.set(path, [...list]) };
  h.store.set('Note.md', [{ id: 'a', from: 4, to: 8, text: 'beta', prefix: 'One ', suffix: ' two.\n', instruction: 'shorter' }]);
  const vault = { on() {}, getAbstractFileByPath: () => file, read: async () => h.text, process: async (_file, change) => (h.text = change(h.text)) };
  const workspace = { on() {}, onLayoutReady() {}, getActiveViewOfType: () => h.view, getActiveFile: () => file, getLeavesOfType: () => [{ view: h.view }] };
  h.annotations = new MarkdownAnnotations({ workspace, vault }, {
    store: h.store, model: () => 'm', language: () => 'en', run: async () => JSON.stringify({ results: [{ target: 't1', status: 'ok', replacement: h.answer }] })
  });
  h.annotations.onload();
  h.run = () => h.annotations.runNote('Note.md');
  h.ids = () => h.store.get('Note.md').map(item => `${item.id}:${item.instruction}`);
  h.undo = async (event = {}) => {
    let taken = false;
    document.fire('keydown', { key: 'z', ctrlKey: true, target: { closest: () => null }, preventDefault() { taken = true; }, ...event });
    for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0));
    return taken;
  };
  return h;
}

test('reading view: Mod+Z after a run gives back the text and the annotation, once', async () => {
  const h = reading();
  await h.run();
  assert.equal(h.text, 'One OK two.\n');
  assert.deepEqual(h.ids(), []);
  assert.equal(await h.undo(), true);
  assert.equal(h.text, 'One beta two.\n');
  assert.deepEqual(h.ids(), ['a:shorter']);
  assert.equal(await h.undo(), false, 'nothing left to undo: the key is Obsidian\'s again');
});

test('reading view: a note edited since the run keeps the edit, and it is said', async () => {
  const h = reading();
  await h.run();
  h.text += 'Mine.\n';
  await h.undo();
  assert.equal(h.text, 'One OK two.\nMine.\n');
  assert.match(h.notices.join(), /^This note was edited after that/);
  assert.deepEqual(h.ids(), []);
});

test('a picture swapped after the text edits of a run keeps those undoable; the same change is made to the old text only where it is clear', () => {
  const { sameEdit } = load('experiences/markdown-context/annotations/controller.ts', { obsidian: new Proxy({}, { get: () => class {} }) });
  assert.equal(sameEdit('OK\n![[a.png]]\nend', 'OK\n![[b.png]]\nend', 'beta\n![[a.png]]\nend'), 'beta\n![[b.png]]\nend');
  assert.equal(sameEdit('OK\n![[a.png]]', 'OK\n![[b.png]]', '![[a.png]]\n![[a.png]]'), null, 'twice');
  assert.equal(sameEdit('OK\n![[a.png]]', 'OK\n![[b.png]]', 'beta'), null, 'not there');
});

test('reading view: "clear all" can be undone; keys in a field, with Shift, or in an editor are left alone', async () => {
  const h = reading();
  h.annotations.clearAll('Note.md');
  assert.deepEqual(h.ids(), []);
  assert.equal(await h.undo({ target: { closest: () => ({}) } }), false);
  assert.equal(await h.undo({ shiftKey: true }), false);
  h.mode = 'source';
  assert.equal(await h.undo(), false);
  h.mode = 'preview';
  assert.equal(await h.undo(), true);
  assert.deepEqual(h.ids(), ['a:shorter']);
  assert.equal(h.text, 'One beta two.\n');
});

test('note header, reading view: the annotation button goes to editing, and what was not applied is a button that opens it', async () => {
  const h = reading('One beta two.\n', true);
  h.store.set('Note.md', [{ ...h.store.get('Note.md')[0], failure: 'failed' }]);
  h.annotations.syncHeaders();
  const button = dom.find(h.view.actionsEl, el => dom.hasCls(el, 'vam-annotation-button')), unapplied = dom.find(h.view.actionsEl, el => el.tag === 'button' && /not applied/.test(el.text));
  assert.ok(unapplied, 'the number can be pressed');
  let opened = null;
  h.annotations.showCard = (_path, id) => { opened = id; };
  unapplied.click();
  assert.equal(opened, 'a');
  button.fire('click', { target: button });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(h.mode, 'source');
  assert.deepEqual(h.place, { scroll: 3 }, 'at the same place in the note');
});

test('in a note that is only read, each press of 核對 is a step of its own, and a cleared annotation before them comes back last', async () => {
  const { obsidian } = require('./support.cjs');
  const { MarkdownAnnotations } = load('experiences/markdown-context/annotations/controller.ts', { obsidian: { ...obsidian, ...Object.fromEntries(['Component', 'Modal', 'ItemView', 'MarkdownRenderChild', 'Menu', 'SuggestModal', 'FuzzySuggestModal', 'EditorSuggest', 'AbstractInputSuggest'].map(name => [name, obsidian[name] ?? class {}])) } });
  const file = Object.create(obsidian.TFile.prototype);
  let text = 'one';
  const back = [];
  const c = Object.create(MarkdownAnnotations.prototype);
  Object.assign(c, {
    fileUndos: new Map([['n.md', { gone: [{ id: 'a' }] }]]), sourceEditor: () => undefined, travelled(path, gone) { this.fileUndos.delete(path); back.push(gone.length); },
    app: { vault: { getAbstractFileByPath: () => file, process: async (_file, change) => (text = change(text)) } }
  });
  const undo = () => c.undoFile('n.md', c.fileUndos.get('n.md'));
  await c.writeText('n.md', 'one', 'two');
  await c.writeText('n.md', 'two', 'three');
  await undo();
  assert.equal(text, 'two');
  await c.writeText('n.md', 'two', 'four');
  await c.writeText('n.md', 'four', 'two', true);
  await undo();
  assert.equal(text, 'one', 'the undo of the window took its own step away');
  await undo();
  assert.deepEqual([text, back, c.fileUndos.size], ['one', [0, 0, 1], 0]);
  await c.writeText('n.md', 'one', 'two');
  text = 'by hand';
  await c.writeText('n.md', 'by hand', 'five');
  await undo();
  assert.deepEqual([text, c.fileUndos.size], ['by hand', 0], 'a step from before a change by hand is no step any more');
});
