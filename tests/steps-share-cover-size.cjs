// The exported page carries a picture that is only a card's cover smaller (1024 px, quality 0.75); every other picture keeps 1600 px, 0.82.
const assert = require('node:assert/strict');
const { test, load, obsidian, plain } = require('./support.cjs');

// A stand-in for the browser's picture functions: every picture is 2000 x 1500 (small.png 800 x 600) and the "encoded" picture says its size and quality.
const BROWSER = `
const createImageBitmap = async blob => ({ ...(/small/.test(await blob.text()) ? { width: 800, height: 600 } : { width: 2000, height: 1500 }), close() {} });
class FileReader { readAsDataURL(blob) { blob.text().then(text => { this.result = 'data:image/webp;base64,' + text; this.onload(); }); } }
`;
const createEl = () => {
  const canvas = { getContext: () => ({ drawImage() {} }), toBlob: (done, _type, quality) => done(new Blob([`${canvas.width}x${canvas.height}@${quality}`])) };
  return canvas;
};
const COVER = '1024x768@0.75', FULL = '1600x1200@0.82', PREVIEW = '640x480@0.82';
const FILES = ['Pics/p.png', 'Pics/q.png', 'Pics/small.png', 'Pics/two words.png', 'Else/p.png'];
class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
const sharing = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } }, { createEl }, { banner: { js: BROWSER } });
const clean = load('experiences/sharing/share-clean.ts');
const ticket = { generation: 0, signal: new AbortController().signal, isCurrent: () => true };

/** `cards`: id -> { detail, preview, cover, frame, tones, previewCover }; the first is the root. Returns path -> sizes in the file. */
const exporting = ({ cards, items, embedded, everyTree, book, web }) => {
  const files = [...FILES, ...(embedded ? ['Notes/e.md'] : [])];
  const ids = Object.keys(cards);
  const app = {
    vault: { adapter: new FileSystemAdapter(), getName: () => 'V', cachedRead: async () => embedded, getFileByPath: path => (files.includes(path) ? { path } : null), readBinary: async file => new TextEncoder().encode(file.path).buffer },
    metadataCache: { getFirstLinkpathDest: ref => { const hit = files.find(path => path === ref || path.split('/').pop() === ref); return hit ? { path: hit, extension: hit.split('.').pop(), basename: 'e' } : null; } }
  };
  const having = key => new Map(ids.filter(id => cards[id][key] !== undefined).map(id => [id, cards[id][key]]));
  const map = { id: 'map-1', title: 'Map', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: ids.map((id, i) => ({ id, path: `Maps/${id}.md`, parentId: i ? ids[0] : null, x: 0, y: 0, collapsed: false })), ...(items ? { canvasItems: items } : {}) };
  const source = {
    map, mapPath: 'Maps/Map.md', everyTree,
    notes: new Map(ids.map(id => [id, { title: id, summary: 'S', status: 'idea', model: '', detail: cards[id].detail, preview: cards[id].preview, ...(book ? { bookRole: 'chapter' } : {}) }])),
    covers: having('cover'), previewCovers: having('previewCover'),
    coverLooks: new Map(ids.filter(id => cards[id].cover).map(id => [id, { frame: cards[id].frame ?? null, size: 1, position: 'top' }])),
    ...(having('tones').size ? { tones: { texts: having('tones'), trees: [] } } : {})
  };
  const exporter = new sharing.ShareExporter(app, source, { vamVersion: '1', language: 'en', ...(web ? { fetchWebImage: async () => ({ status: 200, bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]).buffer }) } : {}) });
  exporter.renderOne = async (markdown, _titles, _ids, embeds, fromPath) => {
    const cleaned = clean.cleanShareMarkdown(markdown, { titleOf: () => undefined, embedOf: target => embeds.get(target), assets: clean.registryByFile(exporter.registry, ref => exporter.locateFile(ref, fromPath)?.path) });
    const html = cleaned.markdown.replace(/!\[[^\]]*\]\((vam-asset:[^)]+|https:[^)]+)\)/g, '<img src="$1">');
    return { html, diagrams: [], diagramsUnsourced: 0, localRefs: 0, attachments: cleaned.attachments.map(item => item.name), files: [], mermaidUndrawn: 0, mermaidBlocked: 0 };
  };
  const build = async () => {
    await exporter.ensureRendered(ticket, () => {});
    await exporter.ensureImages(ticket, () => {});
    const sizes = {};
    for (const [name, data] of exporter.images) if (exporter.shownImages.has(name)) (sizes[exporter.resolveImageFile(name).path.replace('Pics/', '')] ??= []).push(data?.split(',')[1]);
    return sizes;
  };
  return { exporter, build };
};
const sizesOf = given => exporting(given).build();
const P = 'Pics/p.png', Q = 'Pics/q.png';

test('a picture that is only a cover is carried at 1024 px, one that is smaller is not enlarged', async () => {
  const sizes = await sizesOf({ cards: { a: { detail: 'Body', cover: P }, b: { cover: 'Pics/small.png' }, c: { detail: 'Other', cover: 'Pics/two words.png' } } });
  assert.deepEqual(sizes, { 'p.png': [COVER], 'small.png': ['800x600@0.75'], 'two words.png': [COVER] });
});

test('a picture a text shows keeps its size and is carried once, also as the cover of the same card or of another one', async () => {
  const shown = {
    'own note': { a: { detail: 'x\n\n![[p.png]]', cover: P } },
    'own note, as a Markdown link': { a: { detail: 'x\n\n![](../Pics/p.png)', cover: P } },
    'another card': { a: { detail: 'x', cover: P }, b: { detail: '![[p.png]]' } },
    'another card, by its path from there': { a: { detail: 'x', cover: P }, b: { detail: '![](../Pics/p.png)' } },
    'two cards, each in its own way': { a: { detail: '![[p.png]]', cover: P }, b: { detail: '![](../Pics/p.png)' }, c: { detail: '![[Pics/p.png]]' } },
    'the preview': { a: { detail: 'x', preview: 'y\n\n![[p.png]]', cover: P } },
    'a tone tab': { a: { detail: 'x', cover: P, tones: { plain: { detail: 'z\n\n![[p.png]]' } } } }
  };
  for (const [where, cards] of Object.entries(shown)) assert.deepEqual(await sizesOf({ cards }), { 'p.png': [FULL] }, where);
  assert.deepEqual(await sizesOf({ cards: { a: { detail: 'x\n\n![](../Pics/two%20words.png)', cover: 'Pics/two words.png' } } }), { 'two words.png': [FULL] }, 'a name written another way is the same picture');
  const embedded = await sizesOf({ embedded: 'In it\n\n![[p.png]]', cards: { a: { detail: 'x', cover: P }, b: { detail: '![[e.md]]' } } });
  assert.deepEqual(embedded, { 'p.png': [FULL] }, 'an embedded note');
  const own = await sizesOf({ embedded: 'In it\n\n![[p.png]]', cards: { a: { detail: '![[e.md]]', cover: P } } });
  assert.deepEqual(own, { 'p.png': [FULL] }, 'a note embedded in the card with that cover');
});

test('two pictures with one name in two folders stay two', async () => {
  assert.deepEqual(await sizesOf({ cards: { a: { detail: '![[Pics/p.png]]' }, b: { detail: '![[Else/p.png]]' }, c: { cover: 'Else/p.png' } } }), { 'p.png': [FULL], 'Else/p.png': [FULL] });
});

test('a picture a note only names, in code, a comment or plain words, is still only a cover', async () => {
  for (const detail of ['The file is p.png', '```\n![[p.png]]\n```', 'x %%![[p.png]]%% y'])
    assert.deepEqual(await sizesOf({ cards: { a: { detail, cover: P }, b: { detail, cover: P } } }), { 'p.png': [COVER] }, detail);
});

test('a picture on the map and a cropped cover keep their size; a cover shared with a cropped one is carried once', async () => {
  const image = kind => [{ id: 'i', kind, path: P, x: 0, y: 0, w: 10, h: 10, anchors: [], relations: [] }];
  for (const kind of ['image', 'annotated-image']) assert.deepEqual(await sizesOf({ items: image(kind), cards: { a: { detail: 'x', cover: P }, b: { cover: Q } } }), { 'p.png': [FULL], 'q.png': [COVER] }, kind);
  const frame = { x: 0.1, y: 0.1, w: 0.4, h: 0.4 };
  assert.deepEqual(await sizesOf({ cards: { a: { detail: 'x', cover: P, frame }, b: { detail: 'y', cover: P }, c: { cover: Q } } }), { 'p.png': [FULL], 'q.png': [COVER] });
  assert.deepEqual(await sizesOf({ cards: { a: { detail: 'x', cover: P, frame: { x: 0, y: 0, w: 1, h: 1 } } } }), { 'p.png': [FULL] }, 'a frame round the whole picture is a frame');
  const { parseCoverFrame } = load('experiences/visual-map/card-cover.ts', { obsidian });
  assert.equal(parseCoverFrame('not a frame'), null, 'a broken one is none');
});

test('the preview picture VAM adds does not count as text: a cover stays a cover, any other stays at 640 px', async () => {
  const previewCover = path => ({ path, credit: 'Ann' });
  assert.deepEqual(await sizesOf({ cards: { a: { detail: 'x', cover: P, previewCover: previewCover(P) }, b: { detail: 'y', previewCover: previewCover(Q) } } }), { 'p.png': [COVER], 'q.png': [PREVIEW] });
});

test('a book keeps every picture; in the whole of a map with several trees its cards are cards', async () => {
  const cards = { a: { detail: 'x', cover: P }, b: { detail: 'y', cover: Q } };
  assert.deepEqual(await sizesOf({ book: true, cards }), { 'p.png': [FULL], 'q.png': [FULL] });
  assert.deepEqual(await sizesOf({ book: true, everyTree: true, cards }), { 'p.png': [COVER], 'q.png': [COVER] });
});

test('leaving a picture out of a note, or taking it back, sizes the cover again', async () => {
  const { exporter, build } = exporting({ cards: { a: { detail: 'x', cover: P }, b: { detail: 'y\n\n![[p.png]]\n來源：x.example' } } });
  assert.deepEqual(await build(), { 'p.png': [FULL] });
  exporter.dropFigures(new Map([['b', new Set([0])]]));
  assert.deepEqual(await build(), { 'p.png': [COVER] });
  exporter.dropFigures(new Map());
  assert.deepEqual(await build(), { 'p.png': [FULL] });
});

test('a web picture keeps 1600 px and quality 0.82', async () => {
  const { exporter, build } = exporting({ web: true, cards: { a: { detail: '![](https://example.com/a.png)', cover: P } } });
  assert.deepEqual(await build(), { 'p.png': [COVER] });
  assert.deepEqual(plain([...exporter.webImages.values()].map(item => item.data.split(',')[1])), [FULL]);
});
