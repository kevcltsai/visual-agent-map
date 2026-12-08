// Tree kinds P7b: the result list of 全部校對.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const P = load('experiences/visual-map/tree-proof-panel.ts');

const base = { changed: [], answerChanged: [], outdated: [], notChanged: [], notProofread: [], missing: [], calls: 1, stopped: false };
const open = (result, over = {}) => {
  const host = dom.element('div');
  const calls = { focus: [], undo: 0, close: 0 };
  const panel = P.openTreeProofPanel(host, { result: { ...base, ...result }, titleOf: id => `T-${id}`, onFocusCard: id => calls.focus.push(id), onUndo: async () => { calls.undo++; return over.kept ?? []; }, onClose: () => calls.close++ });
  return { host, panel, calls, text: () => dom.texts(panel.el) };
};

test('titles: N cards, none, stopped; model text stays text; added sentence shows the reason as before', () => {
  const edits = [{ before: '<b>x</b>', after: '<i>y</i>', why: 'w' }];
  const a = open({ changed: [{ card: 'a', edits }, { card: 'b', edits: [{ before: 'Old.', after: 'Old. New.', why: 'why b' }] }], answerChanged: ['a'] });
  assert.equal(a.panel.el.attrs['aria-label'], 'Proofread done: 2 cards changed');
  assert.ok(a.text().includes('<b>x</b>') && a.text().includes('The answer changed') && a.text().includes('why b') && a.text().includes('New.'));
  const marked = open({ changed: [{ card: 'a', edits: [{ before: '- **Most dense.** In 2019 [a report](https://x.example/a) said so.[^1][^2]', after: '- **Dense.** In 2019 [a report](https://x.example/a) said so.[^1][^2]', why: 'w' }] }] }).text();
  assert.ok(marked.includes('Most dense. In 2019 a report said so.') && marked.includes('Dense. In 2019 a report said so.'), 'no markdown signs, link addresses or footnote marks');
  assert.equal(open({}).panel.el.attrs['aria-label'], 'Nothing needs changing');
  assert.equal(open({ stopped: true }).panel.el.attrs['aria-label'], 'Stopped: no card changed yet');
  assert.equal(dom.button(open({}).panel.el, 'Undo all'), undefined, 'no changes: no undo');
});

test('warnings, reasons, missing topic; a locked card is named once; buttons work; Esc closes', async () => {
  const r = open({ changed: [{ card: 'a', edits: [{ before: 'a', after: 'b', why: 'w' }] }], outdated: ['l'], notChanged: [{ card: 'l', reason: 'locked' }, { card: 'c', reason: 'calc' }, { card: 'c', reason: 'calc' }], notProofread: [{ card: 'h', reason: 'busy' }], missing: [{ card: 'h', topic: 'Cost', why: '' }] }, { kept: ['T-a'] });
  const lines = r.text();
  assert.equal(lines.filter(x => x.includes('"T-l"')).length, 1);
  assert.equal(lines.filter(x => x.includes('the calculation does not add up')).length, 1);
  assert.ok(lines.some(x => x.includes('Not proofread: "T-h"')) && lines.some(x => x.includes('"Cost"')));
  dom.find(r.panel.el, i => i.cls?.includes('vam-tree-proof-card')).click();
  assert.deepEqual(r.calls.focus, ['a']);
  dom.button(r.panel.el, 'Undo all').click();
  await dom.tick();
  assert.equal(r.calls.undo, 1);
  assert.ok(r.text().some(x => x.includes('T-a')));
  r.panel.el.keydown({ key: 'Escape' });
  assert.equal(r.calls.close, 1);
  r.panel.close();
  assert.equal(r.calls.close, 1);
});

test('a chart line shows as it was and as it is, never as an added sentence; an uncertain chart is named', () => {
  const r = open({ changed: [{ card: 'a', edits: [{ before: '"Rent" : 12050', after: '"Rent" : 120500', why: 'chart' }] }], notChanged: [{ card: 'b', reason: 'chart' }] }).text();
  assert.ok(r.includes('"Rent" : 12050') && r.includes('"Rent" : 120500'), r);
  assert.ok(r.includes('Something in "T-b" was not changed: the chart may still show the old numbers; please check it'));
});
