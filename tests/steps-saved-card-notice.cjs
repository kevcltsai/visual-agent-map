'use strict';
// Kevin, 2026-12-26, after "Save as a new card" under a comparison: 「但是他應該要有個完成的通知」. What came of the press stands at the top left
// with the rest of what was just finished: which card it made and the way there, or why there is none. No AI call.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { openView, words } = require('./support-screen-marks.cjs');

const disk = () => ({
  storage: {}, closedHints: [], files: [],
  notes: ['c0', 'c1', 'c2'].map((id, i) => ({ id, title: `Card ${i}`, status: 'completed', summary: 'S', detail: 'D', markers: [], links: [] }))
});
/** The open map, with a saver that answers `results` one after another. */
function open(...results) {
  const view = openView(disk()), went = [];
  view.revealPath = async path => { went.push(path); return true; };
  view.mapCamera.showMade = () => {};
  const { saveComparison } = view.chatMapLinks.comparisonHost(() => ({ block: () => null, save: async () => results.shift() }));
  const header = () => { const el = dom.element('div'); view.researchPaint.renderResearchProgress(el, null); return el; };
  const chips = () => dom.findAll(header(), item => dom.hasCls(item, 'vam-saved-card'));
  const press = i => dom.findAll(chips()[0], item => item.tag === 'button')[i].click();
  return { view, went, header, chips, press, save: () => saveComparison({}, { path: 'x', id: 'm' }), says: () => chips().map(words) };
}
const made = id => ({ ok: true, nodeId: id });

test('a saved card is told by its name at the top left; a press goes to it and the words are gone', async () => {
  const f = open(made('c2'));
  assert.deepEqual(f.says(), [], 'nothing before the press');
  await f.save();
  assert.deepEqual(f.says(), ['Saved as a new card: Card 2 ✕']);
  assert.equal(dom.findAll(f.chips()[0], item => item.tag === 'button')[0].attrs.title, 'Saved as a new card: Card 2', 'the whole name where the header cuts it');
  f.press(0);
  assert.deepEqual(f.went, ['c2.md']);
  assert.deepEqual(f.says(), []);
});

test('the ✕ takes it away and goes nowhere; opening the card does too, opening another card does not', async () => {
  const f = open(made('c2'), made('c2'));
  await f.save(); f.press(1);
  assert.deepEqual([f.says(), f.went], [[], []]);
  await f.save();
  f.view.noteRecord.justDone.see('m', 'c1');
  assert.equal(f.says().length, 1, 'another card says nothing about this one');
  f.view.noteRecord.justDone.see('m', 'c2');
  assert.deepEqual(f.says(), []);
});

test('undone, the card is not told any more; done again, it is', async () => {
  const f = open(made('c2')), { nodes } = f.view.map;
  await f.save();
  f.view.map.nodes = nodes.slice(0, 2);
  assert.deepEqual(f.says(), []);
  f.view.map.nodes = nodes;
  assert.equal(f.says().length, 1);
});

test('a save that failed says why in orange, until it is pressed or tried again; only the newest is told', async () => {
  const f = open({ ok: false, reason: 'disk full' }, made('c1'), made('c2'), { ok: false, reason: 'disk full' });
  await f.save();
  assert.deepEqual(f.says(), ['New card not saved: disk full ✕']);
  assert.ok(dom.hasCls(f.chips()[0], 'is-failed'));
  await f.save();
  assert.deepEqual(f.says(), ['Saved as a new card: Card 1 ✕'], 'the retry takes its place');
  assert.ok(!dom.hasCls(f.chips()[0], 'is-failed'));
  await f.save();
  assert.deepEqual(f.says(), ['Saved as a new card: Card 2 ✕']);
  await f.save(); f.press(0);
  assert.deepEqual([f.says(), f.went], [[], []], 'there is no card to go to');
});

test('a saved conversation is told by the name of its note; a press opens the note, and a deleted note is not told', () => {
  const f = open(), { app } = f.view, opened = [], path = 'Topics/m/Chats/2026-12-26 Beans.md';
  const there = app.vault.getAbstractFileByPath;
  app.vault.getAbstractFileByPath = at => (at === path ? { path } : there(at));
  app.workspace.openLinkText = async (...args) => { opened.push(args); };
  const { justDone } = f.view.noteRecord;
  justDone.tellSaved('m', { path });
  assert.deepEqual(f.says(), ['Chat saved as a note: 2026-12-26 Beans ✕']);
  f.press(0);
  assert.deepEqual([opened, f.says()], [[[path, '', 'tab']], []]);
  justDone.tellSaved('m', { path });
  app.vault.getAbstractFileByPath = there;
  assert.deepEqual(f.says(), []);
});

test('a save that ends on another map is told on its own map; the marks of a research stay as they were', async () => {
  const f = open(made('c2')), { view } = f;
  view.noteRecord.justDone.written('m', 'c1');
  const saving = f.save(), { map } = view;
  view.map = { ...map, id: 'other' };
  await saving;
  assert.deepEqual(f.says(), []);
  view.map = map;
  assert.equal(f.says().length, 1);
  assert.match(words(f.header()), /\b1 ✕/, 'the just written card is still marked');
});

test('it is told while a research runs and on a map with a picture book', async () => {
  const f = open(made('c2'));
  await f.save();
  const header = (plain, book) => { const el = dom.element('div'); f.view.researchPaint.renderResearchProgress(el, plain, book); return words(el); };
  assert.match(header({ done: 1, total: 3 }), /Saved as a new card: Card 2/);
  assert.match(header(null, true), /Saved as a new card: Card 2/);
});

test('a failed write whose caller says so on the screen raises no notice of its own; every other one still does', async () => {
  const notices = [], { default: Plugin } = load('main.ts', { obsidian: { ...obsidian, Notice: dom.makeNotice(notices) } });
  const failing = async options => {
    const plugin = { queue: Promise.resolve(), unloaded: false, writing: 0, syncSeq: 0, logs: { logged: 0, appendLog() { this.logged++; } } };
    const { error } = console; console.error = () => {};
    try { await assert.rejects(Plugin.prototype.mutate.call(plugin, async () => { throw new Error('disk full'); }, options)); await plugin.queue; } finally { console.error = error; }
    return [plugin.logs.logged, notices.splice(0).length];
  };
  assert.deepEqual(await failing({ told: true }), [1, 0], 'still in the log');
  assert.deepEqual(await failing(), [1, 1]);
});
