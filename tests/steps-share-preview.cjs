// The preview beside a card in a shared file (share-preview.ts, viewer/hover-preview.ts): the same text and picture the map shows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');

const { onlyPicturesOf, previewCovers, previewMarkdown } = load('experiences/sharing/share-preview.ts', { obsidian });
const { pictureRefs } = load('experiences/sharing/share-image-check.ts', { obsidian });
const { buildSharePayload } = load('experiences/sharing/share-format.ts', { obsidian });
const { scanPayloadForLeaks } = load('experiences/sharing/share-leak-scan.ts', { obsidian });
const { previewCoverOf } = load('experiences/visual-map/hover-card.ts', { obsidian });
const plain = value => JSON.parse(JSON.stringify(value));

const map = { id: 'm', title: 'M', version: 1, nodes: [{ id: 'a', parentId: null, path: 'Maps/a.md', x: 0, y: 0, collapsed: false }], viewport: { x: 0, y: 0, zoom: 1 } };
const note = { title: 'A', summary: 'one', status: 'completed', detailHtml: '<p>note</p>', previewHtml: '<p>preview</p>' };
const options = { includeDetail: true, includeImages: true, language: 'en', vamVersion: '1', exportedAt: '2026-12-24T00:00:00Z', assets: { 'asset-1': 'data:image/webp;base64,AAAA' }, previewCovers: { a: { asset: 'asset-1', credit: 'Ann, CC BY' } } };

test('a picture its owner left out of the note does not come back through the preview; one written in another way stays', () => {
  const files = { 'asset-1': 'Maps/p.png', 'asset-2': 'Maps/q.png', 'asset-3': 'Maps/p.png' };
  const fileOf = name => files[name] ?? name;
  const detail = '<p><img src="vam-asset:asset-1" alt=""></p>';
  const preview = '<p>x <img alt="" src="vam-asset:asset-1"> <img src="vam-asset:asset-2"> <img src="vam-asset:asset-3"> <img src="https://a.example/b.png"></p>';
  assert.equal(onlyPicturesOf(detail, preview, fileOf), '<p>x <img alt="" src="vam-asset:asset-1">  <img src="vam-asset:asset-1"> </p>');
  assert.equal(onlyPicturesOf('', preview, fileOf), '<p>x    </p>');
  const text = 'a\n\n![[Maps/p.png|300]]\n來源：x.example\n\n![x](My%20Pics/q.png "t")\n\n![](<r s.png>)\n';
  assert.deepEqual(plain(pictureRefs(text, new Set([0, 1, 2]))), ['Maps/p.png', 'My Pics/q.png', 'r s.png']);
  assert.deepEqual(plain(pictureRefs(text, new Set([1]))), ['My Pics/q.png']);
});

test('the summary stands above the picture only when the preview does not say it', () => {
  const deep = 'One.\n\n- *first*\n- second';
  assert.equal(previewMarkdown(undefined, false), null);
  assert.equal(previewMarkdown({ summary: 'plain', preview: '' }, false), null);
  assert.equal(previewMarkdown({ summary: 'plain', preview: ' text ' }, false).text, 'text');
  const both = previewMarkdown({ summary: deep, preview: 'own' }, false);
  const html = both.text.split('\n\n').map(part => `<p dir="auto">${part}</p>`).join('');
  assert.equal(both.split(html), '<div class="vam-hover-summary"><p dir="auto">One.</p><p dir="auto">- *first*\n- second</p></div><p dir="auto">own</p>');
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

const exportOf = async ({ detail, preview = 'text', cover, cardCover, drop, dropLater, embedded, book = false, deep = 'S' }) => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const { ShareExporter } = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const clean = load('experiences/sharing/share-clean.ts');
  const files = ['Pics/p.png', 'Pics/q.png', ...(embedded ? ['Notes/e.md'] : [])];
  const app = {
    vault: { adapter: new FileSystemAdapter(), getName: () => 'V', cachedRead: async () => embedded, getFileByPath: path => (files.includes(path) ? { path } : null), readBinary: async file => new TextEncoder().encode(file.path).buffer },
    metadataCache: { getFirstLinkpathDest: ref => { const hit = files.find(path => path === ref || path.split('/').pop() === ref); return hit ? { path: hit, extension: hit.split('.').pop(), basename: 'e' } : null; } }
  };
  const one = { ...map, outputLanguage: 'en', nodes: map.nodes.map(node => ({ ...node })) };
  const exporter = new ShareExporter(app, { map: one, notes: new Map([['a', { title: 'A', summary: deep, status: 'completed', model: '', detail, preview, ...(book ? { bookRole: 'chapter' } : {}) }]]), covers: new Map(cardCover ? [['a', cardCover]] : []), previewCovers: new Map(cover ? [['a', cover]] : []), mapPath: 'Maps/Map.md' }, { vamVersion: '1', language: 'en' });
  exporter.renderOne = async markdown => {
    const cleaned = clean.cleanShareMarkdown(markdown, { titleOf: () => undefined, assets: exporter.registry });
    const out = cleaned.markdown.split('\n\n').map(part => `<p>${part.replace(/!\[[^\]]*\]\((vam-asset:[^)]+)\)/g, '<img src="$1">')}</p>`).join('');
    return { html: out, diagrams: [], diagramsUnsourced: 0, localRefs: 0, attachments: cleaned.attachments.map(item => item.name), files: [], mermaidUndrawn: 0, mermaidBlocked: 0 };
  };
  if (drop) exporter.dropFigures(new Map([['a', new Set(drop)]]));
  const ticket = { generation: 0, signal: new AbortController().signal, isCurrent: () => true };
  const build = async () => {
    await exporter.ensureRendered(ticket, () => {});
    await exporter.ensureImages(ticket, () => {});
    for (const name of [...exporter.images.keys()]) exporter.images.set(name, `data:image/webp;base64,${exporter.resolveImageFile(name).path}`);
    return exporter.assemble({ includeDetail: true, includeImages: true }).payload;
  };
  const first = await build();
  if (!dropLater) return first;
  assert.ok(JSON.stringify(plain(first.assets)).includes('Pics/p.png'), 'it is there before');
  exporter.dropFigures(new Map([['a', new Set(dropLater)]]));
  return build();
};

test('the picture of a preview stays out with the one its owner left out of the note, however it is written there', async () => {
  const cover = { path: 'Pics/p.png', credit: 'Ann', source: 'https://commons.wikimedia.org/wiki/File:P.png' };
  const kept = await exportOf({ detail: 'x\n\n![[p.png]]\n來源：x.example', cover });
  assert.equal(kept.assets[kept.nodes[0].previewCover.asset], 'data:image/webp;base64,Pics/p.png');
  assert.equal(Object.keys(kept.assets).length, 1, 'one file, carried once');
  const out = await exportOf({ detail: 'x\n\n![[p.png]]\n來源：x.example', cover, drop: [0] });
  assert.ok(!('previewCover' in out.nodes[0]));
  assert.ok(!JSON.stringify(plain(out)).includes('Pics/p.png'), 'nor its bytes');
  const book = { book: true, detail: 'x\n\n![[p.png]]\n來源：x.example' };
  // A book is no exception: its owner decides, as on a map (the dialog lists the picture); nothing goes without a word.
  assert.ok('previewCover' in (await exportOf({ ...book, cover })).nodes[0], 'of unknown licence in a book: in the file');
  assert.ok(JSON.stringify(plain(await exportOf(book))).includes('Pics/p.png'), 'in the text as well');
  assert.ok(!JSON.stringify(plain(await exportOf({ ...book, cover, drop: [0] }))).includes('Pics/p.png'), 'left out once its owner says so');
  assert.ok('previewCover' in (await exportOf({ book: true, detail: 'x', cover: { path: 'Pics/p.png', credit: '' } })).nodes[0], 'a preview without a source, as on a map');
  const other = await exportOf({ detail: 'x\n\n![[q.png]]\n來源：x.example', cover, drop: [0] });
  assert.equal(other.assets[other.nodes[0].previewCover.asset], 'data:image/webp;base64,Pics/p.png');
});

test('a picture the note shows is in the preview too, also when the two write it differently', async () => {
  const payload = await exportOf({ detail: 'x\n\n![[Pics/p.png]]', preview: 'own ![[p.png]] ![[q.png]]' });
  const src = /src="([^"]*)"/.exec(payload.nodes[0].detailHtml)[1];
  assert.deepEqual([...payload.nodes[0].previewHtml.matchAll(/src="([^"]*)"/g)].map(match => match[1]), [src]);
  assert.ok(!JSON.stringify(plain(payload)).includes('q.png'));
});

test('the summary of a deep card is rendered like the rest of the preview', async () => {
  const payload = await exportOf({ detail: 'x', deep: 'One.\n\n- *first*\n- second' });
  assert.match(payload.nodes[0].previewHtml, /^<div class="vam-hover-summary"><p>One\.<\/p>.*first.*<\/div><p>text<\/p>$/s);
});

test('a picture left out after the file was made once leaves no bytes, as a cover, in a preview or in an embedded note', async () => {
  const cover = { path: 'Pics/p.png', credit: 'Ann', source: 'https://commons.wikimedia.org/wiki/File:P.png' };
  const detail = 'x\n\n![[p.png#center]]\n來源：x.example';
  for (const input of [{ detail }, { detail, cover }, { detail, cardCover: 'Pics/p.png' }, { detail: 'x\n\n![[Notes/e.md]]', embedded: 'y\n\n![[p.png]]\n來源：x.example', cover }]) {
    const payload = await exportOf({ ...input, dropLater: [0] });
    assert.ok(!JSON.stringify(plain(payload)).includes('Pics/p.png'), JSON.stringify(input));
    assert.ok(!('cover' in payload.nodes[0]) && !('previewCover' in payload.nodes[0]));
  }
});
