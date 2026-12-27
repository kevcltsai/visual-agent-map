// Map images P6 (ticket 35): the export wiring of the view. The geometry comes from the drawn DOM (cards, edge paths,
// including the fishbone spine), colours from computed styles, pictures become data URIs; limits, stale results and
// the two destinations (Vault, download) are checked here with a real view over a fake vault and a fake DOM.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian, core, withExpansionCoordinator, deferred } = require('./support.cjs');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const dom = require('./support-dom.cjs');
const { element } = dom;
const TOPICS = 'Agent Workspace/Topics';
const MAP = `${TOPICS}/map-x/Map.md`;
const MEDIA = 'Media';
const ex = load('experiences/visual-map/map-export.ts');
const { wrapText } = load('experiences/visual-map/wrap-text.ts');

const png = (w = 40, h = 20) => {
  const b = new Uint8Array(33);
  b.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b.buffer;
};
const style = values => ({ getPropertyValue: name => values[name] ?? '', ...values });
const THEME = { '--background-primary': '#ffffff', '--text-normal': '#222222', '--background-modifier-border': '#cccccc' };

async function harness({ aim = false, attachmentSetting = MEDIA } = {}) {
  const { repo, app, contents, files } = fixture('en', { linkIndex: true });
  const settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  const doc = { id: 'map-x', title: 'Export: Map?', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders(`${TOPICS}/map-x`);
  const root = await repo.createNote('Root', 'gpt-6-luna', doc, MAP, 'workspace');
  doc.nodes.push(root);
  const child = await repo.createNote('Child <b>', 'gpt-6-luna', doc, MAP, 'workspace');
  child.parentId = root.id;
  doc.nodes.push(child);
  await app.vault.create(MAP, core.serializeMap(doc));
  await repo.saveMap(MAP, doc);
  await repo.rebuildDerivedData();
  const counts = { createBinary: 0, readBinary: 0 };
  const createBinary = app.vault.createBinary;
  app.vault.createBinary = async (p, data) => { counts.createBinary++; return createBinary(p, data); };
  app.vault.readBinary = async f => { counts.readBinary++; return contents.get(f.path); };
  const asked = [];
  // Obsidian's attachmentFolderPath; the fake getAvailablePathForAttachment below stands for this fixed folder.
  app.vault.getConfig = key => (key === 'attachmentFolderPath' ? attachmentSetting : undefined);
  app.fileManager.getAvailablePathForAttachment = async (name, source) => {
    asked.push([name, source]);
    if (!files.has(MEDIA)) await app.vault.createFolder(MEDIA);
    return `${MEDIA}/${name}`;
  };
  await app.vault.createBinary(`${MEDIA}/c.png`, png(100, 50));
  await app.vault.createBinary(`${MEDIA}/free.png`, png(30, 30));
  await app.vault.createBinary(`${MEDIA}/fake.png`, new TextEncoder().encode('http://evil not an image').buffer);
  counts.createBinary = 0;
  const rootNote = app.vault.getAbstractFileByPath(root.path);
  app.metadataCache.getFileCache = f => (f.path === root.path ? { frontmatter: { 'topic-cover': '[[Media/c.png]]' } } : { frontmatter: {} });
  app.metadataCache.getFirstLinkpathDest = link => app.vault.getAbstractFileByPath(link) ?? null;
  const notices = [];
  const timers = [];
  const urls = { created: [], revoked: [] };
  const clicks = [];
  const menuTitles = [];
  class Menu {
    addItem(cb) { const item = { setTitle(t) { menuTitles.push(t); this.title = t; return this; }, setIcon() { return this; }, setChecked(v) { this.checked = v; return this; }, onClick(fn) { this.fn = fn; return this; } }; cb(item); this.items = [...(this.items ?? []), item]; Menu.last = this; return this; }
    addSeparator() { this.separators = [...(this.separators ?? []), (this.items ?? []).length]; return this; } showAtMouseEvent() { this.mouse = true; return this; } showAtPosition(at) { this.at = at; return this; }
  }
  const globals = {
    createFragment: dom.createFragment,
    getComputedStyle: (el, pseudo) => style((pseudo ? el.pseudo : el.computed) ?? {}),
    setTimeout: fn => { timers.push(fn); return timers.length; }, clearTimeout() {},
    URL: { createObjectURL: blob => { urls.created.push(blob); return `blob:${urls.created.length}`; }, revokeObjectURL: u => urls.revoked.push(u) }
  };
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Menu, Notice: dom.makeNotice(notices) } }, globals);
  let pending = Promise.resolve();
  const plugin = withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    mutate: work => (pending = Promise.resolve().then(work))
  });
  const view = new VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = element('div'); view.mapCanvas.stageEl = element('div');
  view.mapCanvas.viewportEl = element('div'); view.mapCanvas.viewportEl.computed = style(THEME);
  if (aim) view.map.aim = { version: 1 };
  view.selection.exitMultiSelect('emptyMap');
  view.mapWrite.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  await view.mapWrite.hydrate();
  // The drawn DOM: two cards, a parent edge, the fishbone spine, a relation with an arrowhead marker, and a marker def.
  const card = (n, box, computed, extra = {}) => {
    const c = element('div', 'vam-node');
    Object.assign(c, { offsetLeft: box.x, offsetTop: box.y, offsetWidth: box.w, offsetHeight: box.h });
    c.computed = style(computed); c.pseudo = style(extra.pseudo ?? {});
    if (extra.topic) c.dataset.topicColor = extra.topic;
    const title = c.createDiv('vam-card-title'); title.text = n; title.computed = style({ color: extra.text ?? 'rgb(34, 34, 34)' });
    if (extra.cover) { const f = c.createDiv('vam-card-cover'); Object.assign(f, { offsetLeft: 0, offsetTop: 8, offsetWidth: box.w, offsetHeight: 96 }); }
    return c;
  };
  const path = (d, computed, attrs = {}) => { const p = element('path'); p.tagName = 'path'; p.attrs = { d, ...attrs }; p.getAttribute = n => p.attrs[n] ?? null; p.computed = style(computed); return p; };
  view.mapCanvas.cardEls = new Map();
  view.mapCanvas.cardEls.set(root.id, card('Root', { x: 100, y: 50, w: 280, h: 140 }, { backgroundColor: 'color(srgb 0.98 0.9 0.9)', borderTopColor: 'rgb(204, 204, 204)' }, { topic: 'red', pseudo: { backgroundColor: 'rgb(180, 40, 40)' }, cover: true }));
  view.mapCanvas.cardEls.set(child.id, card('Child <b>', { x: 500, y: 300, w: 280, h: 60 }, { backgroundColor: 'rgb(255, 255, 255)', borderTopColor: 'rgb(204, 204, 204)' }));
  view.mapCanvas.edgesEl = element('svg');
  const edgeStyle = { stroke: 'rgb(100, 100, 100)', display: 'inline' };
  view.mapCanvas.edgesEl.children.push(
    path('M 380 120 C 440 120, 440 330, 500 330', edgeStyle, { class: 'vam-edge' }),
    path('M 20 120 L 100 120', edgeStyle, { 'data-spine': '' }),
    path('M 1 1 L 2 2 http://evil.example', edgeStyle),
    path('M 300 190 L 300 300', { stroke: 'none' }),
    Object.assign(element('defs'), { tagName: 'defs', children: [path('M 0 0 L 9 9', edgeStyle)] })
  );
  view.keyboardNav.canvasNodes = () => view.map.nodes;
  const entries = [];
  const push = view.history.push.bind(view.history);
  view.history.push = entry => { entries.push(entry); push(entry); };
  const settle = async () => { await pending; await dom.tick(); await pending; await dom.tick(); };
  return { repo, app, view, counts, notices, timers, urls, clicks, menuTitles, Menu, asked, contents, files, root, child, rootNote, settle, entries, doc, path, card };
}
const created = h => [...h.files.values()].filter(f => f.path !== MAP && /\.(svg|png|md)$/.test(f.path) && f.path.startsWith(MEDIA) && !/^Media\/(c|free|fake)\.png$/.test(f.path)).map(f => f.path);

test('the scene reads cards, every edge path (spine included) and computed colours, topic colour among them', async () => {
  const h = await harness();
  const got = await h.view.mapExport.collectExportScene(() => true);
  const svg = ex.buildMapSvg(got.scene);
  assert.equal(got.refuse, undefined);
  assert.match(svg, />Root</);
  assert.match(svg, />Child &lt;b&gt;</, 'a title is escaped text');
  assert.match(svg, /d="M 380 120 C 440 120, 440 330, 500 330"/, 'parent edge');
  assert.match(svg, /d="M 20 120 L 100 120"/, 'fishbone spine (data-spine) is exported too');
  assert.doesNotMatch(svg, /M 0 0 L 9 9/, 'a path in defs is a marker, not a line');
  assert.doesNotMatch(svg, /M 300 190/, 'a path that is not drawn (stroke none) is left out');
  // Ticket 37: the red card keeps its tint (resolved from color(srgb ...)) and its colour bar, and differs from the plain card.
  assert.match(svg, /fill="rgb\(250, 230, 230\)"/, 'card tint as drawn');
  assert.match(svg, /fill="rgb\(180, 40, 40\)"/, 'topic colour bar as drawn');
  assert.match(svg, /fill="rgb\(255, 255, 255\)"/, 'uncoloured card keeps its own fill');
  assert.equal([...svg.matchAll(/rgb\(180, 40, 40\)/g)].length, 1, 'only the coloured card has a bar');
  assert.match(svg, /fill="#ffffff"/, 'background from the theme variable');
});

test('the drawing area is the cards plus a margin, and nothing else is written to the SVG', async () => {
  const h = await harness();
  const { scene } = await h.view.mapExport.collectExportScene(() => true);
  assert.equal(scene.x, 100 - 24);
  assert.equal(scene.y, 50 - 24);
  assert.equal(scene.width, 780 - 100 + 48);
  assert.equal(scene.height, 360 - 50 + 48);
  const svg = ex.buildMapSvg(scene);
  assert.ok(!/<script|foreignObject|style|url\(|\son\w+=/i.test(svg));
  for (const m of svg.matchAll(/href="([^"]*)"/g)) assert.match(m[1], /^data:image\/(png|jpeg|gif|webp);base64,/);
});

test('a cover and a free canvas image become data URIs read with readBinary; a file that is not an image is skipped', async () => {
  const h = await harness();
  h.view.map.canvasItems = [
    { id: 'i1', kind: 'image', path: `${MEDIA}/free.png`, x: 10, y: 400, w: 30, h: 30 },
    { id: 'i2', kind: 'image', path: `${MEDIA}/fake.png`, x: 10, y: 450, w: 30, h: 30 },
    { id: 'i3', kind: 'image', path: `${MEDIA}/gone.png`, x: 10, y: 500, w: 30, h: 30 }
  ];
  const { scene } = await h.view.mapExport.collectExportScene(() => true);
  const svg = ex.buildMapSvg(scene);
  assert.ok(scene.cards.some(c => c.cover?.fit === 'contain'), 'the scene asks for the whole picture');
  assert.equal([...svg.matchAll(/<image /g)].length, 2, 'cover + the one real free image');
  assert.match(svg, /preserveAspectRatio="xMidYMid meet"/, 'the cover shows the whole picture like object-fit: contain');
  assert.doesNotMatch(svg, /xMidYMid slice/, 'no cropping');
  assert.doesNotMatch(svg.replace('xmlns="http://www.w3.org/2000/svg"', ''), /evil|http/);
  assert.equal(h.counts.readBinary, 3, 'cover, free image, fake image; the missing file is never read');
});

test('a framed cover exports the same region: the whole picture placed so the window shows only the frame, still the original file', async () => {
  const h = await harness();
  const cacheOf = h.view.app.metadataCache;
  const rootEl = h.view.mapCanvas.cardEls.get(h.root.id);
  const frameEl = rootEl.children.find(c => c.classes.includes('vam-card-cover'));
  // The window as the stylesheet lays it out: the region fills the frame (x 0, 8 from the card top, 280 x 96).
  const win = frameEl.createDiv('vam-card-cover-window');
  Object.assign(win, { offsetLeft: 0, offsetTop: 0, offsetWidth: 280, offsetHeight: 96 });
  // F3 counter-example: a framed cover that is not yet sized (lazy 96 px placeholder) is never stretched to the window: whole picture, meet.
  const frameCache = f => (f.path === h.root.path ? { frontmatter: { 'topic-cover': '[[Media/c.png]]', 'topic-cover-frame': '0.25 0.5 0.5 0.25' } } : { frontmatter: {} });
  cacheOf.getFileCache = frameCache;
  const unsized = (await h.view.mapExport.collectExportScene(() => true)).scene.cards.find(c => c.cover).cover;
  assert.equal(unsized.fit, 'contain', 'not sized: proportional, not fill');
  assert.ok(!('window' in unsized));
  frameEl.addClass('is-sized');
  cacheOf.getFileCache = f => (f.path === h.root.path ? { frontmatter: { 'topic-cover': '[[Media/c.png]]', 'topic-cover-frame': '0.25 0.5 0.5 0.25' } } : { frontmatter: {} });
  const { scene } = await h.view.mapExport.collectExportScene(() => true);
  const cover = scene.cards.find(c => c.cover).cover;
  // Image rectangle: the window is 0.5 x 0.25 of the picture -> picture 560 x 384; its top-left sits 0.25 / 0.5 of that left and above the window.
  assert.equal(cover.w, 560);
  assert.equal(cover.h, 384);
  assert.equal(cover.x, 100 + 0 - 0.25 * 560);
  assert.equal(cover.y, 50 + 8 + 0 - 0.5 * 384);
  assert.deepEqual(JSON.parse(JSON.stringify(cover.window)), { x: 100, y: 58, w: 280, h: 96 });
  assert.equal(cover.fit, 'fill');
  const svg = ex.buildMapSvg(scene);
  assert.ok(svg.includes('viewBox="100 58 280 96"'));
  // Counter-example: an invalid frame exports the whole picture exactly as before.
  cacheOf.getFileCache = f => (f.path === h.root.path ? { frontmatter: { 'topic-cover': '[[Media/c.png]]', 'topic-cover-frame': '0.9 0 0.5 1' } } : { frontmatter: {} });
  const whole = (await h.view.mapExport.collectExportScene(() => true)).scene.cards.find(c => c.cover).cover;
  assert.equal(whole.fit, 'contain');
  assert.ok(!('window' in whole));
});

test('card-style: a styled card and a thick line carry size, weight, border and edge width into the scene; an unstyled card has none', async () => {
  const h = await harness();
  const rootEl = h.view.mapCanvas.cardEls.get(h.root.id);
  Object.assign(rootEl.dataset, { topicStyleBold: 'true', topicStyleSize: 'large', topicStyleBorder: 'thick' });
  rootEl.computed = style({ backgroundColor: 'rgb(255, 255, 255)', borderTopColor: 'rgb(204, 204, 204)', borderTopWidth: '3px' });
  rootEl.children.find(c => c.classes.includes('vam-card-title')).computed = style({ color: 'rgb(34, 34, 34)', fontSize: '18px' });
  h.view.mapCanvas.edgesEl.children.push(h.path('M 10 10 L 20 20', { stroke: 'rgb(100, 100, 100)', display: 'inline', strokeWidth: '4px' }, { 'data-line-thick': '' }));
  const { scene } = await h.view.mapExport.collectExportScene(() => true);
  const styled = scene.cards.find(c => c.title.join ? c.title.join('').includes('Root') : String(c.title).includes('Root'));
  const plainCard = scene.cards.find(c => c !== styled && !(c.title.join ? c.title.join('') : String(c.title)).includes('Root'));
  assert.equal(styled.titleSize, Math.round((18 * 13) / 15));
  assert.equal(styled.titleWeight, 800);
  assert.equal(styled.strokeWidth, 3);
  for (const key of ['titleSize', 'titleWeight', 'strokeWidth']) assert.ok(!(key in plainCard), `an unstyled card has no ${key}`);
  const thick = scene.edges.filter(e => e.width !== undefined);
  assert.equal(JSON.stringify(thick.map(e => [e.d, e.width])), JSON.stringify([['M 10 10 L 20 20', 4]]));
  assert.ok(scene.edges.length > 1 && scene.edges.some(e => e.width === undefined), 'ordinary edges carry no width');
});

test('counterexample 1: no http text from the scene ever reaches the SVG', async () => {
  const h = await harness();
  h.view.map.canvasItems = [{ id: 'i2', kind: 'image', path: 'http://evil.example/a.png', x: 0, y: 0, w: 30, h: 30 }];
  const { scene } = await h.view.mapExport.collectExportScene(() => true);
  assert.doesNotMatch(ex.buildMapSvg(scene).replace('xmlns="http://www.w3.org/2000/svg"', ''), /http|evil/);
});

test('saving to the Vault asks for the attachment path of Map.md, writes one file and adds no undo step', async () => {
  const h = await harness();
  const before = h.contents.get(MAP);
  await h.view.mapExport.exportMap('svg', 'vault');
  await h.settle();
  assert.deepEqual(h.asked, [['Export- Map-.svg', MAP]]);
  assert.equal(h.counts.createBinary, 1);
  assert.deepEqual(created(h), [`${MEDIA}/Export- Map-.svg`]);
  assert.match(new TextDecoder().decode(h.contents.get(`${MEDIA}/Export- Map-.svg`)), /^<svg /);
  assert.equal(h.entries.length, 0, 'an export is not a map edit');
  assert.equal(h.contents.get(MAP), before, 'Map.md is untouched');
  assert.ok(h.notices.some(n => /Saved/.test(String(n))), 'the result is said');
});

test('downloading makes a blob URL, clicks an anchor, and revokes the URL afterwards', async () => {
  const h = await harness();
  let anchor = null;
  const create = h.view.contentEl.createEl.bind(h.view.contentEl);
  h.view.contentEl.createEl = (tag, options) => { const el = create(tag, options); if (tag === 'a') { anchor = el; el.click = () => { h.clicks.push([el.attrs.href, el.attrs.download]); }; } return el; };
  await h.view.mapExport.exportMap('svg', 'download');
  assert.equal(h.urls.created.length, 1);
  assert.deepEqual(h.clicks, [['blob:1', 'Export- Map-.svg']]);
  assert.equal(h.counts.createBinary, 0, 'a download writes nothing to the Vault');
  assert.ok(anchor);
  assert.deepEqual(h.urls.revoked, [], 'not yet: the browser is still taking the file');
  for (const fn of h.timers.splice(0)) fn();
  assert.deepEqual(h.urls.revoked, ['blob:1']);
});

test('Markdown is the whole outline, collapsed branches included, saved as .md', async () => {
  const h = await harness();
  h.view.map.nodes[0].collapsed = true;
  await h.view.mapExport.exportMap('md', 'vault');
  await h.settle();
  assert.deepEqual(created(h), [`${MEDIA}/Export- Map-.md`]);
  assert.equal(new TextDecoder().decode(h.contents.get(`${MEDIA}/Export- Map-.md`)), '# Root\n## Child <b>\n');
});

test('persona 15: Markdown carries summaries, follows the on-screen order, and imports back', async () => {
  const h = await harness();
  const { repo } = h;
  const second = h.view.map.nodes[1];
  h.view.notes.get(h.root.id).summary = 'Why this map';
  h.view.notes.get(second.id).summary = 'The child\nsummary';
  const third = { ...second, id: 'zz-third', parentId: h.root.id, y: -500 };
  h.view.notes.set(third.id, { ...h.view.notes.get(second.id), title: 'Above', summary: '' });
  second.y = 500;
  h.view.map.nodes.push(third);
  await h.view.mapExport.exportMap('md', 'vault');
  await h.settle();
  const text = new TextDecoder().decode(h.contents.get(`${MEDIA}/Export- Map-.md`));
  assert.ok(text.includes('> Why this map') && text.includes('> The child summary'), text);
  assert.ok(text.indexOf('Above') < text.indexOf('Child <b>'), 'the card higher on screen comes first');
  const parsed = load('experiences/visual-map/outline-import.ts', { obsidian }).parseOutline(text);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.errors)), []);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.nodes.map(n => [n.title, n.parent]))), [['Root', null], ['Above', 0], ['Child <b>', 0]]);
});

test('PNG goes through the injected canvas at the limit-approved scale', async () => {
  const h = await harness();
  const calls = [];
  h.view.mapExport.pngBlob = async (svg, w, hh, scale) => { calls.push([w, hh, scale]); return new Blob(['png'], { type: 'image/png' }); };
  await h.view.mapExport.exportMap('png', 'vault');
  await h.settle();
  assert.equal(calls.length, 1);
  assert.equal(calls[0][2], 2, 'a small map is drawn at 2x');
  assert.deepEqual(created(h), [`${MEDIA}/Export- Map-.png`]);
});

test('counterexample 2: over the limits no canvas is made, nothing is written, only a Notice', async () => {
  const h = await harness();
  Object.assign(h.view.mapCanvas.cardEls.get(h.root.id), { offsetWidth: 20000, offsetHeight: 20000 });
  let canvases = 0;
  h.view.mapExport.pngBlob = async () => { canvases++; return new Blob(['x']); };
  for (const format of ['png', 'svg']) for (const target of ['vault', 'download']) await h.view.mapExport.exportMap(format, target);
  await h.settle();
  assert.equal(canvases, 0);
  assert.equal(h.counts.createBinary, 0);
  assert.equal(h.urls.created.length, 0);
  assert.equal(h.notices.length, 4);
  assert.ok(h.notices.every(n => /too large/.test(String(n))));
});

test('too many embedded bytes is refused before anything is encoded or written', async () => {
  const h = await harness();
  // 192 references to one 300,000-byte image add up to 57,600,000 bytes, about 10% over the 50 MB limit (the old test: 5 references to 11 MB = 55 MB); each reference is counted, but only 300 KB is ever encoded.
  const big = new Uint8Array(300000);
  big.set(new Uint8Array(png()));
  await h.app.vault.createBinary(`${MEDIA}/big.png`, big.buffer);
  h.counts.createBinary = 0;
  h.view.map.canvasItems = Array.from({ length: 192 }, (_, i) => ({ id: `b${i}`, kind: 'image', path: `${MEDIA}/big.png`, x: i * 10, y: 400, w: 30, h: 30 }));
  await h.view.mapExport.exportMap('svg', 'vault');
  await h.settle();
  assert.equal(h.counts.createBinary, 0);
  assert.ok(h.notices.some(n => /50 MB/.test(String(n))));
});

test('a long map is scaled down to 8192 and the user is told', async () => {
  const h = await harness();
  Object.assign(h.view.mapCanvas.cardEls.get(h.child.id), { offsetLeft: 12000 });
  const calls = [];
  h.view.mapExport.pngBlob = async (svg, w, hh, scale) => { calls.push([w, hh, scale]); return new Blob(['p']); };
  await h.view.mapExport.exportMap('png', 'download');
  assert.equal(calls.length, 1);
  assert.ok(calls[0][0] * calls[0][2] <= 8192 + 1);
  assert.ok(calls[0][2] < 1);
  assert.ok(h.notices.some(n => /8192/.test(String(n))));
});

test('counterexample 3: a view closed or switched mid-export writes and downloads nothing', async () => {
  for (const stale of ['closed', 'epoch', 'path']) {
    for (const target of ['vault', 'download']) {
      const h = await harness();
      const gate = deferred();
      h.app.vault.readBinary = async f => { await gate.promise; return h.contents.get(f.path); };
      const run = h.view.mapExport.exportMap('svg', target);
      await dom.tick();
      if (stale === 'closed') h.view.closed = true;
      else if (stale === 'epoch') h.view.mapQueue.mapOpenEpoch++;
      else h.view.path = `${TOPICS}/other/Map.md`;
      gate.resolve();
      await run;
      await h.settle();
      assert.equal(h.counts.createBinary, 0, `${stale}/${target}: no file`);
      assert.equal(h.urls.created.length, 0, `${stale}/${target}: no download`);
      assert.equal(h.notices.length, 0, `${stale}/${target}: no notice for a map nobody is looking at`);
    }
  }
});

test('PNG results that arrive after the view closed are dropped', async () => {
  const h = await harness();
  const gate = deferred();
  h.view.mapExport.pngBlob = async () => { await gate.promise; return new Blob(['p']); };
  const run = h.view.mapExport.exportMap('png', 'vault');
  await dom.tick();
  h.view.closed = true;
  gate.resolve();
  await run;
  await h.settle();
  assert.equal(h.counts.createBinary, 0);
});

test('svgToPngBlob draws once at the scaled size and releases the decode, and fails cleanly without a context', async () => {
  const drawn = []; let released = 0;
  const env = ctx => ({ load: async () => ({ image: 'IMG', release: () => released++ }), canvas: (w, h) => ({ context: ctx ? { drawImage: (...a) => drawn.push(a) } : null, toBlob: async () => new Blob([`${w}x${h}`]) }) });
  const blob = await ex.svgToPngBlob('<svg/>', 100, 50, 2, env(true));
  assert.equal(await blob.text(), '200x100');
  assert.deepEqual(drawn, [['IMG', 0, 0, 200, 100]]);
  assert.equal(released, 1);
  await assert.rejects(() => ex.svgToPngBlob('<svg/>', 100, 50, 1, env(false)));
  assert.equal(released, 2);
});

test('AIM and integration mode can all export', async () => {
  for (const mode of [{ aim: true }]) {
    const h = await harness(mode);
    await h.view.mapExport.exportMap('svg', 'vault');
    await h.settle();
    assert.equal(h.counts.createBinary, 1, JSON.stringify(mode));
  }
  const h = await harness();
  h.view.selection.toggleMultiSelect();
  await h.view.mapExport.exportMap('svg', 'vault');
  await h.settle();
  assert.equal(h.counts.createBinary, 1, 'integration');
});

test('C6: Share is one labelled header button; its menu lists four formats, then the one remembered destination (vault or download) for Markdown, PNG and SVG', async () => {
  const h = await harness();
  const stored = new Map();
  h.view.app.loadLocalStorage = key => stored.get(key) ?? null;
  h.view.app.saveLocalStorage = (key, value) => stored.set(key, value);
  const ran = [];
  h.view.mapExport.exportMap = async (format, target) => { ran.push([format, target]); };
  const shared = [];
  h.view.plugin.openShare = view => shared.push(view);
  const open = () => { h.menuTitles.length = 0; Menu.last = null; h.view.mapExport.addExportButton(element('div')).click(); return h.Menu.last; };
  const { Menu } = h;
  const button = h.view.mapExport.addExportButton(element('div'));
  assert.equal(button.text ?? button.textContent, 'Share');
  assert.equal(button.attrs['aria-label'], 'Export or share map');
  let menu = open();
  const formats = ['Notes (one per card)…', 'Markdown (titles and conclusions)', 'Image (PNG)', 'Vector (SVG)', 'Web page (HTML)'];
  assert.deepEqual(h.menuTitles, [...formats, 'Exports save to the vault', 'Exports download as a file']);
  assert.deepEqual(menu.separators, [5], 'the destination is set apart from the formats');
  assert.deepEqual(menu.items.slice(5).map(item => item.checked), [true, false], 'vault is the first-time default');
  menu.items[2].fn();
  assert.deepEqual(ran, [['png', 'vault']]);
  menu.items[6].fn(); // choose Download
  assert.equal(stored.get('vam-export-target'), 'download', 'remembered on this device');
  menu = open();
  assert.deepEqual(menu.items.slice(5).map(item => item.checked), [false, true], 'the menu shows the remembered choice');
  menu.items[1].fn(); menu.items[3].fn();
  assert.deepEqual(ran.slice(1), [['md', 'download'], ['svg', 'download']], 'every file format follows the remembered destination');
  menu.items[4].fn();
  assert.deepEqual(shared, [h.view], 'HTML opens the same dialog as the share command');
  h.view.map.aim = { branches: [] };
  open();
  assert.deepEqual(h.menuTitles, [...formats.slice(1), 'Exports save to the vault', 'Exports download as a file'], 'an old AIM map shares like any map, so HTML is offered; its questions are no notes');
  h.view.app.loadLocalStorage = () => { throw new Error('no storage'); };
  menu = open();
  assert.deepEqual(menu.items.slice(4).map(item => item.checked), [true, false], 'unreadable storage falls back to vault');
});

test('helpers: colour normalising, data URI, file stem', () => {
  assert.equal(ex.normalizeCssColor('color(srgb 1 0 0.5 / 0.5)'), 'rgba(255, 0, 128, 0.5)');
  assert.equal(ex.normalizeCssColor('rgba(0, 0, 0, 0)'), '');
  assert.equal(ex.normalizeCssColor('transparent'), '');
  assert.equal(ex.normalizeCssColor(' rgb(1, 2, 3) '), 'rgb(1, 2, 3)');
  assert.equal(ex.toDataUri('image/png', new Uint8Array([1, 2, 3, 4])), 'data:image/png;base64,AQIDBA==');
  assert.equal(ex.exportFileStem('a/b:c?#[x]'), 'a-b-c---x-');
  assert.equal(ex.exportFileStem('  '), 'Mind map');
  assert.deepEqual(JSON.parse(JSON.stringify(wrapText('abcdefghij', 35))), ['abcde', 'fghij']);
});

test('frames (ticket 43) are exported as drawn: measured from the cards, label as text, a frame without cards left out', async () => {
  const h = await harness();
  h.view.map.canvasItems = [
    { id: 'f1', kind: 'boundary', members: [h.root.id, h.child.id], label: '<b>Team</b>' },
    { id: 'f2', kind: 'boundary', members: ['gone'] }
  ];
  const { scene } = await h.view.mapExport.collectExportScene(() => true);
  assert.equal(scene.boundaries.length, 1);
  assert.deepEqual([scene.boundaries[0].x, scene.boundaries[0].y, scene.boundaries[0].w, scene.boundaries[0].h], [84, 34, 712, 342]);
  assert.equal(scene.x, 84 - 24, 'the drawing area grows to hold the frame');
  const svg = ex.buildMapSvg(scene);
  assert.match(svg, /stroke-dasharray="6 4"/);
  assert.match(svg, />&lt;b&gt;Team&lt;\/b&gt;</, 'the label is escaped text');
  assert.doesNotMatch(svg, /<b>/);
});

test('tree-text-node: a text node is exported as plain text with its text escaped, and a script text stays literal', async () => {
  const h = await harness();
  const el = element('div', 'vam-text-node');
  Object.assign(el, { offsetLeft: 600, offsetTop: 40, offsetWidth: 300, offsetHeight: 50 });
  el.computed = style({ backgroundColor: 'rgb(255, 255, 255)', borderTopColor: 'rgb(204, 204, 204)' });
  const body = el.createDiv('vam-text-node-body');
  body.text = 'note <script>alert(1)</script> <img src=x onerror=alert(1)>';
  body.computed = style({ color: 'rgb(34, 34, 34)' });
  h.view.mapCanvas.textEls = new Map([['t1', el]]);
  const got = await h.view.mapExport.collectExportScene(() => true);
  const svg = ex.buildMapSvg(got.scene);
  assert.match(svg, /note &lt;script&gt;/);
  assert.doesNotMatch(svg, /<script|<img/);
  assert.ok(got.scene.cards.some(c => c.x === 600 && c.y === 40 && c.plain === true), 'the text node is in the scene as plain text');
  assert.doesNotMatch(svg, /<rect x="600" y="40"/, 'a text node is drawn without a box, like on screen');
});

test('text-node-width: a fitted one-line text block exports its whole text (real padding is 14, not 28)', async () => {
  const h = await harness();
  const el = element('div', 'vam-text-node');
  // "hello~~" is 7 characters: the exporter's width guess is 49, the fitted box (46 text + 14 padding and border) is 60 wide and one line high.
  Object.assign(el, { offsetLeft: 600, offsetTop: 40, offsetWidth: 60, offsetHeight: 28 });
  el.computed = style({ backgroundColor: 'rgb(255, 255, 255)', borderTopColor: 'rgb(204, 204, 204)' });
  const body = el.createDiv('vam-text-node-body');
  body.text = 'hello~~';
  body.computed = style({ color: 'rgb(34, 34, 34)' });
  h.view.mapCanvas.textEls = new Map([['t1', el]]);
  const got = await h.view.mapExport.collectExportScene(() => true);
  const card = got.scene.cards.find(c => c.plain === true);
  assert.equal(card.title.length === 1 && card.title[0], 'hello~~', 'one line, nothing wrapped away');
  assert.match(ex.buildMapSvg(got.scene), />hello~~</);
  // A taller block (two lines on screen) may wrap, but never to more lines than the screen shows.
  body.text = 'hello world again and again';
  Object.assign(el, { offsetWidth: 90, offsetHeight: 28 + 19 });
  const two = (await h.view.mapExport.collectExportScene(() => true)).scene.cards.find(c => c.plain === true);
  assert.ok(two.title.length <= 2, two.title.join('|'));
  assert.equal(two.title.join('').replace(/\s/g, ''), 'helloworldagainandagain', 'no text lost');
});

test('Bug bash E #22: a selected card and a selected text block export the stroke of their saved style, and stay selected on screen afterwards', async () => {
  const h = await harness();
  const SELECTED = 'rgb(152, 115, 247)', SAVED = 'rgb(204, 204, 204)';
  // the computed border follows the class like styles.css: .is-selected switches border-color to the accent
  const follow = (el, fill) => Object.defineProperty(el, 'computed', { configurable: true, get: () => style({ backgroundColor: fill, borderTopColor: el.hasClass('is-selected') ? SELECTED : SAVED }) });
  const rootCard = h.view.mapCanvas.cardEls.get(h.root.id);
  follow(rootCard, 'rgb(255, 255, 255)');
  rootCard.addClass('is-selected');
  const el = element('div', 'vam-text-node is-selected');
  Object.assign(el, { offsetLeft: 600, offsetTop: 40, offsetWidth: 300, offsetHeight: 50 });
  follow(el, 'rgb(255, 255, 255)');
  const body = el.createDiv('vam-text-node-body');
  body.text = 'note'; body.computed = style({ color: 'rgb(34, 34, 34)' });
  h.view.mapCanvas.textEls = new Map([['t1', el]]);
  const got = await h.view.mapExport.collectExportScene(() => true);
  const boxed = got.scene.cards.filter(c => !c.plain);
  assert.equal(boxed.map(c => c.stroke).join('|'), [SAVED, SAVED].join('|'), 'the selected card and the plain card carry the saved stroke');
  assert.equal(got.scene.cards.filter(c => c.plain).length, 1, 'the selected text block is exported as plain text (no box, so no stroke to pick)');
  assert.equal(rootCard.hasClass('is-selected'), true, 'the selection is still shown on screen');
  assert.equal(el.hasClass('is-selected'), true);
  assert.doesNotMatch(ex.buildMapSvg(got.scene), /152, 115, 247/);
});

test('Bug bash E #22 (round 2): the border is read with transitions off, so a card that animates its border colour exports the final saved colour, not a mid-transition one', async () => {
  const h = await harness();
  const SAVED = 'rgb(204, 204, 204)';
  // like the live card: the border colour transitions, so right after a class change it is a colour the export cannot parse
  const animated = el => {
    Object.defineProperty(el, 'computed', { configurable: true, get: () => style({ backgroundColor: 'rgb(255, 255, 255)', borderTopColor: el.hasClass('vam-export-measure') ? SAVED : 'oklab(0.6 0.05 -0.1)' }) });
  };
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'styles.css'), 'utf8');
  assert.match(css, /^\.vam-view \.vam-node\.vam-export-measure, \.vam-view \.vam-text-node\.vam-export-measure \{ transition: none; \}/m, 'the measuring class switches the transition off');
  const card = h.view.mapCanvas.cardEls.get(h.root.id);
  animated(card);
  card.addClass('is-selected');
  const el = element('div', 'vam-text-node is-selected');
  Object.assign(el, { offsetLeft: 600, offsetTop: 40, offsetWidth: 300, offsetHeight: 50 });
  animated(el);
  const body = el.createDiv('vam-text-node-body');
  body.text = 'note'; body.computed = style({ color: 'rgb(34, 34, 34)' });
  h.view.mapCanvas.textEls = new Map([['t1', el]]);
  const got = await h.view.mapExport.collectExportScene(() => true);
  const strokes = got.scene.cards.map(c => c.stroke);
  assert.equal(strokes[0], SAVED, 'selected card');
  assert.equal(got.scene.cards[2].plain, true, 'the selected text block is plain text: no box, no stroke');
  assert.equal(strokes[2], undefined, 'no stroke is read for the text block');
  assert.equal(card.hasClass('vam-export-measure') || el.hasClass('vam-export-measure'), false, 'the measuring class is taken off again');
  assert.equal(card.hasClass('is-selected'), true);
});

test('canvas-text-node: a free text link path is exported as a dashed edge, other edges stay solid', async () => {
  const h = await harness();
  h.view.mapCanvas.edgesEl.children.push(h.path('M 10 10 L 90 90', { stroke: 'rgb(100, 100, 100)', display: 'inline' }, { class: 'vam-text-link' }));
  const got = await h.view.mapExport.collectExportScene(() => true);
  const svg = ex.buildMapSvg(got.scene);
  assert.match(svg, /<path d="M 10 10 L 90 90"[^>]*stroke-dasharray="5 4"/);
  assert.doesNotMatch(svg.match(/<path d="M 380 120[^>]*>/)[0], /dasharray/);
});

test('card-height: the scene marks clipped:true only for a fixed-height card the view shows as clipped', async () => {
  const h = await harness();
  const titleOf = c => (c.title.join ? c.title.join('') : String(c.title));
  const sceneCards = async () => { const { scene } = await h.view.mapExport.collectExportScene(() => true); return { root: scene.cards.find(c => titleOf(c).includes('Root')), child: scene.cards.find(c => titleOf(c).includes('Child')) }; };
  let cards = await sceneCards();
  assert.ok(!('clipped' in cards.root) && !('clipped' in cards.child), 'no heights: no clipped key');
  h.view.map.nodes.find(n => n.id === h.root.id).height = 100;
  cards = await sceneCards();
  assert.ok(!('clipped' in cards.root), 'a fixed height whose content fits is not clipped');
  h.view.mapCanvas.cardEls.get(h.child.id).addClass('is-clipped');
  cards = await sceneCards();
  assert.ok(!('clipped' in cards.child), 'the class without a stored height is ignored');
  h.view.mapCanvas.cardEls.get(h.root.id).addClass('is-clipped');
  cards = await sceneCards();
  assert.equal(cards.root.clipped, true, 'fixed height and clipped');
  assert.ok(!('clipped' in cards.child));
});

test('Bug bash E #22 (follow-up): a not-yet-researched (idea) card keeps its darker saved border in the export, the same as on screen, and a selected idea card too', async () => {
  const h = await harness();
  const IDEA = 'rgb(63, 63, 63)', PLAIN = 'rgb(115, 115, 115)', SELECTED = 'rgb(152, 115, 247)';
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'styles.css'), 'utf8');
  // the screen rules this follows: the idea status is a saved, designed look (the hover token), not a transient state
  assert.match(css, /^\.vam-node:not\(\[data-aim-kind\]\)\[data-status="idea"\] \{ border-color: var\(--background-modifier-border-hover\);/m);
  assert.match(css, /^:where\(\[data-node-id\]\)\.vam-node:where\(:not\(\[data-aim-kind\]\)\) \{ border-color: color-mix\(in srgb, var\(--text-muted\) 45%, var\(--background-modifier-border-hover\)\); \}/m);
  const follow = el => Object.defineProperty(el, 'computed', { configurable: true, get: () => style({ backgroundColor: 'rgb(255, 255, 255)', borderTopColor: el.hasClass('is-selected') ? SELECTED : el.dataset?.status === 'idea' ? IDEA : PLAIN }) });
  const card = h.view.mapCanvas.cardEls.get(h.root.id);
  card.dataset = { ...(card.dataset || {}), status: 'idea' };
  follow(card);
  const plain = h.view.mapCanvas.cardEls.get(h.child.id);
  follow(plain);
  card.addClass('is-selected');
  const got = await h.view.mapExport.collectExportScene(() => true);
  const strokes = got.scene.cards.map(c => c.stroke).sort();
  assert.equal(strokes.join('|'), [IDEA, PLAIN].sort().join('|'), 'the idea card exports its own saved stroke, the plain card the ordinary one');
  assert.equal(card.hasClass('is-selected'), true);
});

test('card editor 03: a card with its picture at the bottom or beside the text exports the title where the card draws it; a top cover is unchanged', async () => {
  const h = await harness();
  const rootEl = h.view.mapCanvas.cardEls.get(h.root.id);
  const titleEl = rootEl.children.find(c => c.classes.includes('vam-card-title'));
  Object.assign(titleEl, { offsetLeft: 140, offsetTop: 8, offsetWidth: 126 });
  const top = (await h.view.mapExport.collectExportScene(() => true)).scene.cards.find(c => c.cover);
  assert.ok(!('titleAt' in top), 'top: the scene is as before');
  rootEl.addClass('has-cover-left');
  const side = (await h.view.mapExport.collectExportScene(() => true)).scene.cards.find(c => c.cover);
  assert.deepEqual(JSON.parse(JSON.stringify(side.titleAt)), { x: 100 + 140, y: 50 + 8 });
  assert.ok(ex.buildMapSvg((await h.view.mapExport.collectExportScene(() => true)).scene).includes('<text x="240" y="72"'), 'drawn in the text column');
  rootEl.removeClass('has-cover-left');
  rootEl.addClass('has-cover-bottom');
  const bottom = (await h.view.mapExport.collectExportScene(() => true)).scene.cards.find(c => c.cover);
  assert.equal(bottom.titleAt.y, 58, 'bottom: the title above the picture');
});

test('persona 32: a card that shows a summary exports it (lines clamped like the screen); a card without one draws none', async () => {
  const h = await harness();
  const rootEl = h.view.mapCanvas.cardEls.get(h.root.id);
  const summary = rootEl.createDiv('vam-card-summary');
  summary.text = 'First summary sentence that keeps going well past one line of the card width here';
  Object.assign(summary, { offsetLeft: 14, offsetTop: 60, offsetWidth: 140 });
  summary.computed = style({ color: 'rgb(90, 90, 90)', fontSize: '12px', '-webkit-line-clamp': '3' });
  const scene = (await h.view.mapExport.collectExportScene(() => true)).scene;
  const rootCard = scene.cards.find(c => c.x === 100);
  assert.ok(rootCard.summary, 'the summary is in the scene');
  assert.equal(rootCard.summary.lines.length, 3, 'clamped to the screen line count');
  assert.match(rootCard.summary.lines[2], /…$/);
  const svg = ex.buildMapSvg(scene);
  assert.match(svg, /First summary/, 'drawn in the PNG source');
  assert.match(svg, /fill="rgb\(90, 90, 90\)"/);
  assert.equal(scene.cards.find(c => c.x === 500).summary, undefined, 'no summary element: nothing drawn');
});

test('persona 32: latin words are not cut in the middle when the title wraps', () => {
  const lines = JSON.parse(JSON.stringify(wrapText('Manage your subscription plan', 120)));
  assert.ok(lines.every(l => !/subsc$|^ription/.test(l.trim())), `got ${JSON.stringify(lines)}`);
  assert.ok(lines.some(l => l.includes('subscription')));
  assert.deepEqual(JSON.parse(JSON.stringify(wrapText('abcdefghij', 35))), ['abcde', 'fghij'], 'a word wider than a line is still cut');
  assert.deepEqual(JSON.parse(JSON.stringify(wrapText('中文標題很長很長', 39))), ['中文標', '題很長', '很長']);
  assert.deepEqual(JSON.parse(JSON.stringify(wrapText('中文標，題很長', 39))), ['中文', '標，題', '很長'], 'a line never starts with a closing mark');
  for (let width = 39; width < 120; width += 13) assert.equal(wrapText('超過（兩成。）就難留下利潤，真的「很難」。', width).some(line => /^[，。）」]/.test(line)), false, `width ${width}`);
  assert.equal(wrapText('，，，，，', 13).join(''), '，，，，，', 'marks alone: nothing is lost');
});

test('annotated image (P3a): exported as a plain picture, with no title bar, pill, note or anchors', async () => {
  const h = await harness();
  h.view.map.canvasItems = [
    { id: 'ai1', kind: 'annotated-image', path: `${MEDIA}/free.png`, x: 10, y: 400, w: 30, h: 30, note: 'SECRET-NOTE', anchors: [{ id: 'a1', at: { kind: 'image-2d', x: 0.5, y: 0.5 }, note: 'SECRET-ANCHOR' }] }
  ];
  const { scene } = await h.view.mapExport.collectExportScene(() => true);
  assert.equal(scene.images.length, 1);
  assert.deepEqual(Object.keys(scene.images[0]).sort(), ['fit', 'h', 'href', 'w', 'x', 'y']);
  const svg = ex.buildMapSvg(scene);
  assert.equal([...svg.matchAll(/<image /g)].length, 2, 'cover + the annotated image drawn as a picture');
  assert.doesNotMatch(svg, /SECRET|Annotated image|map-pin/);
});

test('image root (finding 11): a very long bar title stays on one line inside the 44 px bar and ends in an ellipsis; a short one and an ordinary card are unchanged', async () => {
  const h = await harness();
  const LONG = 'A very long title for the picture\'s root topic that goes on and on well past the width of the bar and then some more words';
  const root = h.view.mapCanvas.cardEls.get(h.root.id);
  Object.assign(root, { offsetLeft: 500, offsetTop: 356, offsetWidth: 300, offsetHeight: 44 });
  root.addClass('is-image-root');
  const titleEl = root.children.find(c => c.classes.includes('vam-card-title'));
  titleEl.text = LONG; titleEl.textContent = LONG;
  const titleOf = (scene, id) => scene.cards.find(c => c.x === 500 && c.y === 356);
  let { scene } = await h.view.mapExport.collectExportScene(() => true);
  let bar = titleOf(scene);
  assert.equal(bar.title.length, 1, 'one line');
  assert.ok(String(bar.title[0]).endsWith('…'), `ends in an ellipsis: ${bar.title[0]}`);
  assert.ok(LONG.startsWith(String(bar.title[0]).slice(0, -1).trimEnd()), 'the start of the title, cut');
  assert.ok(String(bar.title[0]).length * 7 <= 300 - 28 + 7, 'within the bar width');
  const svg = ex.buildMapSvg(scene);
  assert.equal((svg.match(/<text[^>]*>A very long title/g) ?? []).length, 1, 'one text line in the SVG');
  titleEl.text = 'Short'; titleEl.textContent = 'Short';
  ({ scene } = await h.view.mapExport.collectExportScene(() => true));
  assert.deepEqual(JSON.parse(JSON.stringify(titleOf(scene).title)), ['Short']);
  assert.deepEqual(JSON.parse(JSON.stringify(ex.oneLineTitle('中文標題很長很長很長很長', 80))), ['中文標題很…'].map(x => x), 'wide characters count 13');
  assert.ok(wrapText(LONG, 272).length > 1, 'the same title wraps on an ordinary card');
});

test('image root: the bar at the picture\'s full width, the picture and the dashed line to a part lie inside the exported area, and the part line is drawn dashed', async () => {
  const h = await harness();
  const root = h.view.mapCanvas.cardEls.get(h.root.id);
  Object.assign(root, { offsetLeft: 500, offsetTop: 356, offsetWidth: 720, offsetHeight: 44 });
  const part = h.view.mapCanvas.cardEls.get(h.child.id);
  Object.assign(part, { offsetLeft: 700, offsetTop: 1000, offsetWidth: 280, offsetHeight: 60 });
  h.view.map.canvasItems = [{ id: 'ai1', kind: 'annotated-image', path: `${MEDIA}/free.png`, x: 500, y: 400, w: 720, h: 480, topicId: h.root.id, anchors: [] }];
  const dashed = element('path');
  dashed.tagName = 'path'; dashed.attrs = { d: 'M 860 880 L 840 1000', class: 'vam-edge vam-image-part-line' };
  dashed.getAttribute = n => dashed.attrs[n] ?? null; dashed.computed = style({ stroke: 'rgb(100, 100, 100)', display: 'inline' });
  dashed.getBBox = () => ({ x: 840, y: 880, width: 20, height: 120 });
  h.view.mapCanvas.edgesEl.children.push(dashed);
  const { scene } = await h.view.mapExport.collectExportScene(() => true);
  const inside = (x, y) => x >= scene.x && x <= scene.x + scene.width && y >= scene.y && y <= scene.y + scene.height;
  const bar = scene.cards.find(c => c.title.join('') === 'Root');
  assert.deepEqual([bar.x, bar.w, bar.h, bar.y + bar.h], [500, 720, 44, 400], 'the bar is as wide as the picture and stands on its top edge');
  for (const [x, y] of [[500, 356], [1220, 356], [500, 880], [1220, 880], [860, 880], [840, 1000], [980, 1060]]) assert.ok(inside(x, y), `(${x}, ${y}) is inside the exported area`);
  assert.deepEqual([scene.images.find(i => i.w === 720).x, scene.images.find(i => i.w === 720).y], [500, 400]);
  const line = scene.edges.find(e => e.d === 'M 860 880 L 840 1000');
  assert.ok(line, 'the part line is exported');
  assert.equal(line.dashed, true);
  assert.match(ex.buildMapSvg(scene), /d="M 860 880 L 840 1000" fill="none"[^>]*stroke-dasharray="5 4"/);
  assert.equal(scene.edges.filter(e => e.dashed).length, 1, 'the ordinary lines stay solid');
});

test('default attachment setting (vault root): saving to the Vault writes into the map folder\'s Attachments, a second save gets " 1"', async () => {
  const h = await harness({ attachmentSetting: '' });
  const folder = `${TOPICS}/map-x/Attachments`;
  await h.view.mapExport.exportMap('svg', 'vault');
  await h.settle();
  await h.view.mapExport.exportMap('svg', 'vault');
  await h.settle();
  assert.deepEqual(h.asked, [], 'Obsidian is not asked for the vault root');
  assert.equal(h.counts.createBinary, 2);
  assert.match(new TextDecoder().decode(h.contents.get(`${folder}/Export- Map-.svg`)), /^<svg /);
  assert.match(new TextDecoder().decode(h.contents.get(`${folder}/Export- Map- 1.svg`)), /^<svg /);
  assert.deepEqual(created(h), []);
});
