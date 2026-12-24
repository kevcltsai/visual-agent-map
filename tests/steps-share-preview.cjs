// The preview beside a card in a shared file (share-preview.ts, viewer/hover-preview.ts): the same text and picture the map shows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');

const { onlyPicturesOf, previewCovers, previewMarkdown } = load('experiences/sharing/share-preview.ts', { obsidian });
const { buildSharePayload } = load('experiences/sharing/share-format.ts', { obsidian });
const { scanPayloadForLeaks } = load('experiences/sharing/share-leak-scan.ts', { obsidian });
const { previewCoverOf } = load('experiences/visual-map/hover-card.ts', { obsidian });
const plain = value => JSON.parse(JSON.stringify(value));

const map = { id: 'm', title: 'M', version: 1, nodes: [{ id: 'a', parentId: null, path: 'Maps/a.md', x: 0, y: 0, collapsed: false }], viewport: { x: 0, y: 0, zoom: 1 } };
const note = { title: 'A', summary: 'one', status: 'completed', detailHtml: '<p>note</p>', previewHtml: '<p>preview</p>' };
const options = { includeDetail: true, includeImages: true, language: 'en', vamVersion: '1', exportedAt: '2026-12-24T00:00:00Z', assets: { 'asset-1': 'data:image/webp;base64,AAAA' }, previewCovers: { a: { asset: 'asset-1', credit: 'Ann, CC BY' } } };

test('a picture its owner left out of the note does not come back through the preview', () => {
  const detail = '<p><img src="vam-asset:asset-1" alt=""></p>';
  const preview = '<p>x <img alt="" src="vam-asset:asset-1"> <img src="vam-asset:asset-2"> <img src="https://a.example/b.png"></p>';
  assert.equal(onlyPicturesOf(detail, preview), '<p>x <img alt="" src="vam-asset:asset-1">  </p>');
  assert.equal(onlyPicturesOf('', preview), '<p>x   </p>');
  assert.equal(previewMarkdown(undefined, false), '');
  assert.equal(previewMarkdown({ preview: ' text ' }, false), 'text');
});

test('the preview travels with the notes, its picture with the pictures, and the vault path never', () => {
  const full = buildSharePayload(map, { a: note }, { ...options, previewScale: 160 });
  assert.equal(full.nodes[0].previewHtml, '<p>preview</p>');
  assert.deepEqual(plain(full.nodes[0].previewCover), { asset: 'asset-1', credit: 'Ann, CC BY' });
  assert.equal(full.previewScale, 160);
  const bare = buildSharePayload(map, { a: note }, { ...options, includeDetail: false, previewScale: 120 });
  assert.ok(!('previewHtml' in bare.nodes[0]) && !('previewCover' in bare.nodes[0]) && !('previewScale' in bare));
  assert.ok(!('previewCover' in buildSharePayload(map, { a: note }, { ...options, assets: {} }).nodes[0]), 'a picture that could not be read');
  const named = plain(previewCovers(new Map([['a', 'asset-1'], ['b', 'asset-2']]), new Map([['a', { path: 'Secret/x.png', credit: '', source: 'https://commons.wikimedia.org/wiki/File:X.png' }]])));
  assert.deepEqual(named, { a: { asset: 'asset-1', source: 'https://commons.wikimedia.org/wiki/File:X.png' }, b: { asset: 'asset-2' } });
});

test('code in a preview may hold double brackets, its text may not', () => {
  const rule = [{ value: '[[', category: 'wikilink' }];
  const hits = html => scanPayloadForLeaks(buildSharePayload(map, { a: { ...note, previewHtml: html } }, options), rule).length;
  assert.equal(hits('<p><code>[[x]]</code></p>'), 0);
  assert.equal(hits('<p>[[x]]</p>'), 1);
});

test('the map and the export take the picture of a preview from the same place', () => {
  const file = new obsidian.TFile('Maps/a.md');
  const picture = { path: 'Maps/Attachments/p.webp' };
  const app = frontmatter => ({ vault: { getAbstractFileByPath: path => (path === file.path ? file : null) }, metadataCache: { getFileCache: () => ({ frontmatter }), getFirstLinkpathDest: link => (link === 'p.webp' ? picture : null) } });
  const fm = { cover: '[[p.webp|x]]', 'cover-source': 'https://commons.wikimedia.org/wiki/File:P.png', 'cover-credit': 'Ann' };
  const found = previewCoverOf(app(fm), file.path);
  assert.equal(found.file, picture);
  assert.equal(found.credit, 'Ann');
  assert.match(found.source, /commons\.wikimedia\.org/);
  assert.equal(previewCoverOf(app({ cover: '[[gone.webp]]' }), file.path), null);
  assert.equal(previewCoverOf(app({}), file.path), null);
});
