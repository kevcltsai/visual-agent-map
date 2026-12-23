// 「讀這本書」 inside VAM: the shared ebook's reader in a sandboxed frame. What may cross the frame's border, what the page carries that
// a shared file never does, and that an exporter for the owner's own reading makes no file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian, plain } = require('./support.cjs');
const page = load('experiences/sharing/book-reader-page.ts');
const { renderEbookHtml, renderHostedEbookHtml } = load('experiences/sharing/share-html.ts');
const { toEbookPayload } = load('experiences/sharing/share-ebook-format.ts');
const { ebookViewerUiFor } = load('experiences/sharing/share-ebook-text.ts');
const bundle = load('experiences/sharing/viewer-bundle.generated.ts');

const node = (id, parentId, title) => ({ id, parentId, x: 0, y: 0, collapsed: false, status: 'idea', title, summary: `S ${title}`, detailHtml: '<p>Text</p>' });
const book = () => toEbookPayload({
  format: 'vam-share', version: 1, title: 'Book', language: 'en', exportedAt: '2026-12-04T00:00:00.000Z', source: { vamVersion: '1', mapId: 'm1' },
  viewport: { x: 0, y: 0, zoom: 1 }, nodes: [node('root', null, 'Book'), node('c1', 'root', 'Ch 1')], assets: {}
});
const message = extra => ({ channel: page.READER_CHANNEL, ...extra });

test('the frame may say three things only; everything else is dropped', () => {
  assert.deepEqual(plain(page.readerMessage(message({ type: 'keep', key: 'pos', value: 'c1' }))), { type: 'keep', key: 'pos', value: 'c1' });
  assert.deepEqual(plain(page.readerMessage(message({ type: 'where', id: '' }))), { type: 'where', id: '' });
  assert.deepEqual(
    plain(page.readerMessage(message({ type: 'key', key: 'w', code: 'KeyW', meta: true, extra: 1 }))),
    { type: 'key', key: 'w', code: 'KeyW', meta: true, ctrl: false, shift: false }
  );
  for (const bad of [
    null, 'where', {}, { type: 'where', id: 'c1' }, { channel: 'other', type: 'where', id: 'c1' }, message({ type: 'open', id: 'c1' }),
    message({ type: 'where', id: 5 }), message({ type: 'where', id: 'x'.repeat(201) }),
    message({ type: 'keep', key: '__proto__', value: 'x' }), message({ type: 'keep', key: 'pos', value: {} }),
    message({ type: 'key', key: 'w', code: 'KeyW' }), message({ type: 'key', key: 'Delete', code: 'Delete', ctrl: true }),
    message({ type: 'key', key: 'wt', code: 'KeyW', ctrl: true })
  ]) assert.equal(page.readerMessage(bad), null, JSON.stringify(bad));
});

test('the page inside VAM follows Obsidian for light and dark, starts from what was remembered and carries no notice for strangers', () => {
  const start = { memory: { pos: 'c1</script>' }, dark: true };
  const html = renderHostedEbookHtml(book(), ebookViewerUiFor('en'), start);
  assert.match(html, /<html lang="en" data-vam-hosted>/);
  assert.match(html, /Content-Security-Policy/);
  const style = /<style>([\s\S]*?)<\/style>/.exec(html)[1];
  assert.ok(!style.includes('prefers-color-scheme'), 'the system setting decides nothing');
  assert.match(style, /:root\.theme-dark \{ color-scheme: dark;/);
  assert.deepEqual(JSON.parse(/id="vam-hosted">([\s\S]*?)<\/script>/.exec(html)[1]), start);
  assert.ok(!html.includes('id="vam-license-notice"'));
  assert.ok(html.indexOf(bundle.BOOK_HOSTED_JS) < html.indexOf(bundle.SHARE_EBOOK_JS), 'the stand-ins are there before the reader');
});

test('a shared book file carries nothing of the page inside VAM', () => {
  const html = renderEbookHtml(book(), ebookViewerUiFor('en'));
  assert.ok(bundle.BOOK_HOSTED_JS.length > 200);
  assert.ok(!html.includes(bundle.BOOK_HOSTED_JS));
  assert.ok(!html.includes('id="vam-hosted"') && !html.includes(page.READER_CHANNEL) && !/<html[^>]*data-vam-hosted/.test(html));
  assert.match(html, /prefers-color-scheme/);
  assert.match(html, /id="vam-license-notice"/);
});

test("an exporter for the owner's own reading makes no file, and one that makes files does not serve as a reader", () => {
  class FileSystemAdapter { getBasePath() { return '/v'; } }
  const { ShareExporter } = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} } } });
  const map = { id: 'm', title: 'M', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, bookPipeline: {}, nodes: [{ id: 'a', path: 'A.md', parentId: null, x: 0, y: 0, collapsed: false }] };
  const notes = new Map([['a', { title: 'A', summary: 'S', status: 'idea', model: '' }]]);
  const make = extra => new ShareExporter({ vault: { adapter: new FileSystemAdapter(), getName: () => 'V' } }, { map, notes, mapPath: 'M.md' }, { vamVersion: '1', language: 'en', ...extra });
  assert.equal(make({ ownReading: true }).ownReading().title, 'A');
  assert.throws(() => make({ ownReading: true }).assemble({ includeDetail: true, includeImages: true, layout: 'ebook' }), /never makes a file/);
  assert.throws(() => make({}).ownReading(), /own reading/);
});

test('moving, zooming or changing the research leaves the page alone; a changed book makes it again', () => {
  const { bookSignature } = load('experiences/visual-map/book-reader-source.ts', { obsidian: { ...obsidian, TFile: class {} } });
  const at = (id, parentId, y, extra = {}) => ({ id, path: `${id}.md`, parentId, x: 0, y, collapsed: false, ...extra });
  const map = (nodes, extra = {}) => bookSignature({ id: 'm', title: 'M', nodes, viewport: { x: 0, y: 0, zoom: 1 }, ...extra });
  const nodes = [at('r', null, 0), at('b', null, 9, { treeKind: 'book' }), at('b1', 'b', 9), at('b2', 'b', 20)];
  const now = map(nodes);
  assert.equal(map(nodes, { viewport: { x: 50, y: 5, zoom: 2 } }), now);
  assert.equal(map([at('r', null, 77), ...nodes.slice(1)]), now);
  assert.notEqual(map(nodes.slice(0, 3)), now);
  assert.notEqual(map([...nodes.slice(0, 3), at('b2', 'b', 1)]), now);
});

test('the book is read from the vault: the research beside it stays out, a chapter whose note is gone is skipped', async () => {
  const { readBookSource } = load('experiences/visual-map/book-reader-source.ts', { obsidian: { ...obsidian, TFile: class {} } });
  const app = { vault: { getAbstractFileByPath: () => null } };
  const at = (id, parentId, extra = {}) => ({ id, path: `${id}.md`, parentId, x: 0, y: 0, collapsed: false, ...extra });
  const map = { id: 'm', title: 'M', nodes: [at('r', null), at('r1', 'r'), at('b', null, { treeKind: 'book' }), at('b1', 'b'), at('b2', 'b')] };
  const repo = { readMap: async () => map, readNote: async path => { if (path === 'b2.md') throw new Error('gone'); return { title: path }; } };
  const found = await readBookSource(app, repo, 'M.md');
  assert.equal(found.rootId, 'b');
  assert.deepEqual(found.source.map.nodes.map(n => n.id), ['b', 'b1', 'b2']);
  assert.deepEqual([...found.source.notes.keys()], ['b', 'b1']);
  assert.equal(await readBookSource(app, { ...repo, readNote: async () => { throw new Error('gone'); } }, 'M.md'), null);
});
