// The tone tabs in a shared file (share-tones.ts, plain-texts.ts): what the tabs of the map hold travels, and nothing more.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');

const { carriedTones, renderTones, shareTones } = load('experiences/sharing/share-tones.ts', { obsidian });
const { readToneTexts } = load('experiences/visual-map/plain-texts.ts', { obsidian });
const { buildSharePayload } = load('experiences/sharing/share-format.ts', { obsidian });
const { scanPayloadForLeaks } = load('experiences/sharing/share-leak-scan.ts', { obsidian });
const plain = value => JSON.parse(JSON.stringify(value));

const node = (id, parentId, extra = {}) => ({ id, parentId, path: `Maps/${id}.md`, x: 0, y: 0, collapsed: false, ...extra });
const tab = (id, name) => ({ id, name, instruction: 'Secret instruction' });
const map = {
  id: 'm', title: 'M', version: 1, viewport: { x: 0, y: 0, zoom: 1 },
  nodes: [node('r', null), node('a', 'r'), node('b', 'r'), node('book', null, { treeKind: 'book' }), node('c', 'book'), node('s', null), node('t', 's')],
  plainTabs: { r: [tab('p1', 'Easy [[x]]'), tab('p2', 'Short')], book: [tab('p3', 'No')], gone: [tab('p4', 'No')] }
};
const noteOf = { 'Maps/a.md': '---\nplain-summary-p1: easy a\n---\nbody\n\n## P · Easy\n\n<!-- vam-plain:p1 -->\nEasy **preview**\n<!-- /vam-plain:p1 -->\n\n## D · Easy\n\n<!-- vam-plain-detail:p1 -->\nEasy content\n<!-- /vam-plain-detail:p1 -->\n', 'Maps/r.md': 'no tab here', 'Maps/c.md': '---\nplain-summary-p3: no\n---\n' };
const vault = {
  getAbstractFileByPath: path => (path === 'Maps/b.md' || path in noteOf ? Object.assign(new obsidian.TFile(path), { path }) : null),
  cachedRead: async file => { if (!(file.path in noteOf)) throw new Error('locked'); return noteOf[file.path]; }
};

test('the texts of the tabs are read from the notes; a book, a note without one and one that cannot be read give none', async () => {
  const texts = await readToneTexts(vault, map);
  assert.deepEqual(plain([...texts]), [['a', { p1: { summary: 'easy a', preview: 'Easy **preview**', detail: 'Easy content' } }]]);
  assert.equal((await readToneTexts(vault, { ...map, plainTabs: undefined })).size, 0);
});

test('the file names the tabs of its trees, the one shown and what is folded in it, never the instruction', () => {
  const tones = { texts: new Map(), shown: new Map([['r', 'p2']]), folds: new Map([['a', true], ['t', true]]) };
  const list = plain(shareTones(map, tones, text => text.replace(/\[\[|\]\]/g, '')));
  assert.deepEqual(list, [{ root: 'r', id: 'p1', name: 'Easy x' }, { root: 'r', id: 'p2', name: 'Short', shown: true, folds: { a: true } }]);
  assert.ok(!JSON.stringify(list).includes('Secret'));
  assert.deepEqual(plain(shareTones({ ...map, nodes: map.nodes.slice(5) }, tones, text => text)), [], 'a file of another tree');
});

test('the summary of a tab travels with the card, its preview and content only with the notes, and both are scanned', async () => {
  const texts = { p1: { summary: 'easy', preview: 'preview', detail: 'content' }, p2: { summary: '', preview: '', detail: '' } };
  const drawn = await renderTones(texts, async text => `<p>${text}</p>`);
  assert.deepEqual(plain(drawn), { p1: { previewHtml: '<p>preview</p>', detailHtml: '<p>content</p>' }, p2: {} });
  assert.equal(await renderTones(undefined, async text => text), undefined);
  const note = { title: 'A', summary: 'one', status: 'completed', tones: carriedTones(texts, drawn, text => text, html => html) };
  const options = { includeDetail: true, includeImages: false, language: 'en', vamVersion: '1', exportedAt: '2026-12-24T00:00:00Z', tones: [{ root: 'r', id: 'p1', name: 'Easy' }] };
  const of = (over, more = {}) => buildSharePayload(map, { a: { ...note, ...more } }, { ...options, ...over });
  const card = payload => plain(payload.nodes.find(item => item.id === 'a'));
  assert.deepEqual(card(of({})).tones, { p1: { summary: 'easy', previewHtml: '<p>preview</p>', detailHtml: '<p>content</p>' } });
  assert.deepEqual(card(of({ includeDetail: false })).tones, { p1: { summary: 'easy' } });
  assert.ok(!('tones' in of({ tones: [] })) && !('tones' in card(of({}, { tones: undefined }))), 'a map without tabs keeps its file unchanged');
  const leak = [{ value: 'Private/Folder', category: 'path' }];
  for (const key of ['summary', 'previewHtml', 'detailHtml'])
    assert.equal(scanPayloadForLeaks(of({}, { tones: { p1: { [key]: 'in Private/Folder' } } }), leak).length, 1, key);
});
