// Sharing viewer suite, part 2 of 5 (fixtures and helpers: tests/support-sharing-viewer.cjs; parts cut by measured time).
const {
  assert,
  fs,
  os,
  path,
  execFileSync,
  spawn,
  pathToFileURL,
  test,
  load,
  root,
  plain,
  reapIfOrphaned,
  buildSync,
  releaseBuild,
  html,
  bundle,
  text,
  uiModule,
  scan,
  edge,
  parseMap,
  language,
  viewerDetail,
  topicLinks,
  dictionaries,
  build,
  cssTools,
  read,
  payload,
  levelOnePayload,
  writeLevelOne,
  LANGUAGES,
  INSTALL_URL,
  SVG_NAMESPACE,
  forbiddenFor,
  pick,
  settled,
  dumpDomLight,
  findChrome,
  pageTools,
  depthsOf,
  TOGGLE,
  CONTRAST_PROBE,
  imageData,
  zlib,
  pngDataUri,
  NODE_BASE,
  ringPayload,
  pageOf,
  withChrome,
  BOXES,
  rootedPayload,
  ROOTED_STATE,
  ROOTED_COLOURS,
  nestedPayload,
  NESTED_STATE,
  TITLE_FIT,
  BAR_PARTS,
  TITLE_FIT_MESSAGE,
  onlyVamCustomProperties,
  ringFixture,
  RING_ROOT,
  ringSample,
  runRingSample,
  ringShape,
  driveRingSample,
  mapAnswer,
  near,
  assertRingSample,
  coverFoldPayload,
  OVERLAPS,
  ACT_THEN_SNAPSHOT,
  scaleOf,
  SCREEN_RECT,
  MENU_ITEM,
  drift,
  VNode,
  videoFixture,
  PHONE_BAR,
  PHONE_NOTE,
  BOOK_ORDER,
  BOOK_TITLES,
  READING_AUDIT,
  READING_STATE,
  MAP_STATE,
  bookPage,
  variantFile,
  NARROW_BAR,
  assertNarrowBar,
  READ_POSITION,
  BROKEN_STORAGE,
  SCALE_STATE,
  PANEL_SCALE,
  svgData,
  round2Book,
  NOTE,
  LIGHTBOX,
  ebookPage,
  EB_PAUSE,
  EB_FOLIO,
  EB_WIN_JS,
  EB_INDENT_JS,
  ebShow,
  EB_ON_PAGE,
  ebWalk,
  EB_LINES_JS,
  EB_SPLITS,
  ebookBook,
  EB_TOP,
  EB_STATE,
  EB_STRUCTURE,
  ebookPagesBook,
  EB_PAGE_AUDIT,
  EB_MATTER,
  kindPicture,
  KIND_SENTENCE,
  KIND_FIGURE,
  KIND_CHART,
  kindBookFile,
  EB_SNAP,
  EB_SETTLED,
  EB_LAYOUT,
  ebSettle,
  ebSnapshot,
  EB_GROUP_SIZES,
  EB_GROUP_PAGE,
  ebGroups,
  kindMermaid,
  kindPele,
  kindChartFile,
  CHART_PROBE,
  kindPortraitFile,
  EB_PICTURE_RATIOS,
  EB_HEADED_GROUPS,
  kindHeadedFile,
  kindTallFile,
  EB_TALL,
  EB_TALL_PAGES,
  ATLAS_WEB,
  atlasSettle,
  atlasPictureFile,
  ATLAS_PICTURES,
  ATLAS_SOURCE_WORDS,
  atlasCreditHtml,
  atlasCreditsFile,
  ATLAS_CREDITS,
  assertAtlasCredits,
  ATLAS_STATE,
  ATLAS_TOP
} = require('../support-sharing-viewer.cjs');

test('sharing viewer shapes: only whitelisted words are read; relation and frame readers keep ids that exist and plain text', () => {
  const copy = load('experiences/sharing/viewer/topic-shapes.ts');
  for (const bad of ['topic', 'Atomic', '<b>', 'evil" onclick="x', '', 5, null, {}, ['atomic']]) assert.equal(copy.readViewerKind(bad), undefined, String(bad));
  for (const bad of ['rounded', 'circle', 'RECT', '', 5, null, ['rect']]) assert.equal(copy.readViewerShape(bad), undefined, String(bad));
  const data = load('experiences/sharing/viewer/relation-data.ts');
  const ids = new Set(['a', 'b']);
  assert.deepEqual(plain(data.readFrames([{ id: 'f', members: ['a', 'gone', 5, 'a'], label: ' <b>x</b>\n y ' }, { id: 'g', members: ['gone'] }, { id: 'f', members: ['b'] }, { members: ['a'] }, 'x'], ids)), [{ id: 'f', members: ['a'], label: '<b>x</b> y' }]);
  assert.deepEqual(plain(data.readFrames({}, ids)), []);
  const names = { supports: 'S', derives_from: 'D' }, one = { kind: 'derives_from', from: 'a', to: 'b', description: '' };
  const link = { anchor: 'p', topic: 'a', kind: 'supports', ring: false, toAnchor: false, description: '' };
  const rows = (relations, links = []) => plain(data.relationRows('a', relations, [{ anchors: [{ id: 'p', note: 'N' }], links }], id => id.toUpperCase(), names)).map(row => row.text);
  assert.deepEqual(rows([one, { ...one, kind: 'supports' }]), ['B \u2192 D', 'S \u2192 B'], 'a derives from b: read from the basis b to a');
  assert.deepEqual(rows([], [link, { ...link, toAnchor: true }]), ['N \u2192 S', 'S \u2192 N'], 'an anchor line reads the way it is drawn');
});
test('sharing viewer: the new interface text for types, relations and frames exists in all six languages', () => {
  const everyUi = [...LANGUAGES.map(lang => text.shareViewerUiFor(lang)), ...Object.values(dictionaries.SHARE_VIEWER_UI_EXTRA)];
  assert.equal(everyUi.length, 6);
  const kinds = ['action', 'atomic', 'hypothesis', 'evidence', 'conclusion'];
  const relations = ['supports', 'contradicts', 'verifies', 'derives_from', 'related', 'prerequisite'];
  for (const ui of everyUi) {
    assert.match(ui.kindLabel, /\{0\}/, `${ui.lang}.kindLabel`);
    assert.match(ui.frameNamed, /\{0\}/, `${ui.lang}.frameNamed`);
    for (const key of ['frameLabel', 'relationsHeading']) assert.ok(String(ui[key]).trim(), `${ui.lang}.${key}`);
    for (const id of kinds) assert.ok(ui.kindNames[id]?.trim(), `${ui.lang}.kind.${id}`);
    for (const id of relations) assert.ok(ui.relationNames[id]?.trim(), `${ui.lang}.relation.${id}`);
  }
});
test('sharing viewer types, frames and free pictures: whitelisted kinds draw the map\'s shape, forged ones draw nothing, frames wrap drawn members, a free picture has no bar (headless Chrome)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-kinds-'));
  try {
    const data = payload();
    const ids = data.nodes.slice(0, 6).map(n => n.id);
    data.nodes[0].kind = 'hypothesis'; data.nodes[0].shape = 'diamond';
    data.nodes[1].kind = 'conclusion';
    data.nodes[2].kind = 'evil" onclick="document.title=1'; data.nodes[2].shape = 'circle';
    data.nodes[3].kind = 'topic'; data.nodes[3].shape = 'rounded';
    data.nodes[4].shape = 'rect';
    data.nodes[5].kind = ['atomic'];
    data.assets = { ...data.assets, pic: pngDataUri(4, 3, [9, 8, 7]) };
    data.images = [
      { id: 'freeok', x: 900, y: 0, w: 120, h: 90, asset: 'pic', free: true, anchors: [] },
      { id: 'freegone', x: 900, y: 200, w: 120, h: 90, free: true, anchors: [] },
      { id: 'oldplain', x: 900, y: 400, w: 120, h: 90, asset: 'pic', anchors: [] }
    ];
    data.boundaries = [
      { id: 'f1', members: [ids[0], ids[1], 'not-in-file', 'freeok'], label: '<img src=x onerror="document.title=1">' },
      { id: 'f2', members: ['not-in-file'], label: 'ghost' },
      { id: 'f3', members: [ids[4]] },
      { id: 'f4" onmouseover="x', members: [ids[3]] }
    ];
    const out = path.join(directory, 'kinds.html');
    fs.writeFileSync(out, html.renderShareHtml(data, text.shareViewerUiFor('en')));
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      return evaluate(`(() => {
        const card = id => document.querySelector('[data-node-id="' + id + '"]');
        const rect = el => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
        const frame = id => document.querySelector('[data-frame-id="' + id + '"]');
        const f1 = frame('f1');
        const members = ${JSON.stringify([ids[0], ids[1]])}.map(id => rect(card(id)));
        return {
          cards: ${JSON.stringify(ids)}.map(id => { const c = card(id); return { kind: c.dataset.topicKind ?? null, corners: c.querySelector('svg.vam-kind-shape polygon')?.getAttribute('points').trim().split(/ +/).length ?? 0, svg: c.querySelectorAll('svg.vam-kind-shape').length, polygons: c.querySelectorAll('svg.vam-kind-shape polygon').length, label: c.getAttribute('aria-label'), kindText: c.querySelector('.vam-hypothesis-tag')?.textContent ?? null, padding: c.style.padding }; }),
          frames: [...document.querySelectorAll('.vam-boundary')].map(f => f.dataset.frameId),
          frameLabel: f1 && f1.querySelector('.vam-boundary-label')?.textContent,
          frameChildren: f1 ? f1.querySelectorAll('*').length : -1,
          frameAria: f1 && f1.getAttribute('aria-label'),
          frameRole: f1 && f1.getAttribute('role'),
          frameContains: f1 ? members.every(m => { const r = rect(f1); return r.l <= m.l && r.t <= m.t && r.r >= m.r && r.b >= m.b; }) : false,
          frameBehind: !!document.querySelector('.vam-boundaries') && !!(document.querySelector('.vam-boundaries').compareDocumentPosition(card(${JSON.stringify(ids[0])})) & Node.DOCUMENT_POSITION_FOLLOWING),
          pics: ['freeok', 'freegone', 'oldplain'].map(id => { const e = document.querySelector('[data-item-id="' + id + '"]'); return { annotated: e.classList.contains('is-annotated'), bar: !!e.querySelector('.vam-annotated-bar'), missing: e.classList.contains('is-missing'), name: e.querySelector('.vam-canvas-image-name')?.textContent ?? null, img: !!e.querySelector('img') }; }),
          title: document.title, injected: document.querySelectorAll('img[src="x"]').length
        };
      })()`);
    });
    const [hyp, con, forged, plainTopic, rectOnly, listKind] = report.cards;
    assert.equal(hyp.kind, 'hypothesis'); assert.equal(hyp.corners, 4); assert.equal(hyp.svg, 1); assert.equal(hyp.polygons, 1);
    assert.match(hyp.label, /Type: Hypothesis/); assert.equal(hyp.kindText, 'Hypothesis');
    assert.ok(hyp.padding, 'the text is fitted inside the shape');
    assert.equal(con.kind, 'conclusion'); assert.equal(con.corners, 6, 'a kind without a shape takes the map\'s shape for it'); assert.equal(con.svg, 1);
    for (const card of [forged, plainTopic, listKind]) { assert.equal(card.kind, null); assert.equal(card.svg, 0); assert.equal(card.kindText, null); assert.ok(!/Type:/.test(card.label ?? ''), 'no type text'); }
    assert.equal(rectOnly.kind, null); assert.equal(rectOnly.svg, 0, 'a rectangle is the card\'s own frame');
    assert.deepEqual(report.frames, ['f1', 'f3', null], 'a frame with no member in the file is not drawn; an id outside the safe charset is drawn without a frame id');
    assert.equal(report.frameLabel, '<img src=x onerror="document.title=1">', 'a frame name stays text');
    assert.equal(report.frameChildren, 1); assert.equal(report.frameRole, 'group'); assert.match(report.frameAria, /^Frame: /);
    assert.equal(report.frameContains, true, 'the frame is drawn outside its members');
    assert.equal(report.frameBehind, true);
    assert.deepEqual(plain(report.pics[0]), { annotated: false, bar: false, missing: false, name: null, img: true });
    assert.equal(report.pics[1].annotated, false); assert.equal(report.pics[1].bar, false); assert.equal(report.pics[1].missing, true); assert.equal(report.pics[1].name, '[image not included]');
    assert.equal(report.pics[2].annotated, true, 'an old file\'s picture with no anchors stays annotated'); assert.equal(report.pics[2].bar, true);
    assert.notEqual(report.title, '1'); assert.equal(report.injected, 0);
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});
test('sharing viewer relations: lines, arrows and names for known kinds only; folded ends draw nothing; the panel lists them as text; note links go only to cards in the file (headless Chrome)', async t => {
  const candidates = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].filter(Boolean);
  const chrome = candidates.find(file => fs.existsSync(file));
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-rel-'));
  try {
    const data = payload();
    data.nodes.find(node => node.id === 'heat').collapsed = true;
    data.nodes.find(node => node.id === 'root').detailHtml = '<p><a class="vam-node-link" href="#vam-node-ghost">G</a> <a class="vam-node-link" href="#vam-node-water">W</a> <sup><a class="footnote-link" href="#fn-1" target="_blank">1</a></sup></p><ol><li id="fn-1">S</li></ol>';
    data.relations = [
      { kind: 'supports', from: 'water', to: 'salt', description: '<img src=x onerror="window.__pwned=1">hostile' },
      { kind: 'contradicts', from: 'salt', to: 'water' },
      { kind: 'derives_from', from: 'water', to: 'root' },
      { kind: 'related', from: 'salt', to: 'root' },
      { kind: 'evil" onload="window.__pwned=1', from: 'water', to: 'salt' },
      { kind: 'supports', from: 'maillard', to: 'salt' },
      { kind: 'supports', from: 'water', to: 'nowhere' }
    ];
    const source = path.join(directory, 'payload.json');
    fs.writeFileSync(source, JSON.stringify(data));
    const out = path.join(directory, 'rel.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en', '--payload', source], { cwd: root });
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      await wait(500);
      const lines = await evaluate(`(() => ({ paths: [...document.querySelectorAll('.vam-edges path.vam-relation')].map(e => e.getAttribute('class')), polygons: document.querySelectorAll('.vam-edges polygon').length, gaps: document.querySelectorAll('.vam-edges .vam-relation-gap').length, labels: [...document.querySelectorAll('.vam-edges text.vam-relation-label')].map(e => e.textContent), tip: (() => { const d = document.querySelector('.vam-edges path.vam-relation-derives_from').getAttribute('d').match(/-?[\\d.]+/g).map(Number), end = d.slice(-2), at = id => { const c = document.querySelector('[data-node-id="' + id + '"]'); return Math.hypot(c.offsetLeft + c.offsetWidth / 2 - end[0], c.offsetTop + c.offsetHeight / 2 - end[1]); }; return at('water') < at('root') ? 'water' : 'root'; })(), evil: !!document.querySelector('[class*="evil"]'), pwned: !!window.__pwned }))()`);
      await evaluate(`document.querySelector('[data-node-id="water"]').click()`);
      await wait(200);
      const panel = await evaluate(`(() => ({ rows: [...document.querySelectorAll('.vam-relation-item')].map(e => e.textContent), imgs: document.querySelectorAll('.vam-relations img').length, pwned: !!window.__pwned }))()`);
      await evaluate(`document.querySelector('[data-node-id="root"]').click()`);
      await wait(200);
      const numberTarget = await evaluate(`document.querySelector('a.footnote-link').getAttribute('target')`);
      await evaluate(`document.querySelector('a.vam-node-link[href="#vam-node-ghost"]').click()`);
      const afterGhost = await evaluate(`document.querySelector('.vam-node.is-selected')?.dataset.nodeId`);
      await evaluate(`document.querySelector('a.vam-node-link[href="#vam-node-water"]').click()`);
      await wait(200);
      return { lines, panel, numberTarget, afterGhost, afterWater: await evaluate(`document.querySelector('.vam-node.is-selected')?.dataset.nodeId`), hash: await evaluate('location.hash') };
    });
    assert.deepEqual(report.lines.paths.sort(), ['vam-relation vam-relation-contradicts', 'vam-relation vam-relation-derives_from', 'vam-relation vam-relation-related', 'vam-relation vam-relation-supports'], 'forged kind, folded end and unknown end draw nothing');
    assert.equal(report.lines.polygons, 4, 'supports 1, contradicts head and bar 2, derives 1, related 0');
    assert.equal(report.lines.gaps, 1);
    assert.deepEqual(report.lines.labels.sort(), ['Contradicts', 'Leads to', 'Related', 'Supports']);
    assert.equal(report.lines.tip, 'water', 'water derives from root: the arrow runs from the basis to the conclusion');
    assert.equal(report.lines.evil, false);
    assert.equal(report.lines.pwned, false);
    assert.equal(report.panel.rows.length, 3, 'water: supports out, contradicts in, derives_from in');
    assert.ok(report.panel.rows.some(row => row.trim().endsWith('→ Leads to')), 'read from the basis to this card');
    assert.ok(report.panel.rows.some(row => row.includes('hostile') && row.includes('<img')), 'the description is shown as text');
    assert.equal(report.panel.imgs, 0);
    assert.equal(report.panel.pwned, false);
    assert.equal(report.numberTarget, null, 'a source number leads to its place in the panel, not to a second tab');
    assert.equal(report.afterGhost, 'root', 'a link to an id that is not in the file does nothing');
    assert.equal(report.afterWater, 'water');
    assert.equal(report.hash, '', 'the link never changes the address');
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});
// ---- share-complete P5: file cards ----
test('sharing viewer attachments: a card offers an opaque download only for a well-formed octet-stream entry; everything else says not included', () => {
  const made = [];
  const makeEl = tag => ({ tag, attrs: {}, children: [], className: '', textContent: '', listeners: {}, setAttribute(k, v) { this.attrs[k] = v; }, append(...c) { this.children.push(...c); }, addEventListener(type, fn) { this.listeners[type] = fn; }, click() { made.push({ href: this.href, download: this.download }); } });
  const blobs = []; const revoked = []; const timers = [];
  const doc = { createElement: makeEl, defaultView: { atob: value => Buffer.from(value, 'base64').toString('binary'), Blob: class { constructor(parts, init) { blobs.push({ parts, type: init.type }); } }, URL: { createObjectURL: () => 'blob:x', revokeObjectURL: url => revoked.push(url) }, setTimeout: fn => timers.push(fn) } };
  const ui = { attachmentDownload: 'Download ({0})', attachmentNotIncluded: 'Not included' };
  const link = (name, text) => ({ textContent: text, getAttribute: () => `#vam-attachment-${name}` });
  const texts = card => card.children.map(child => child.textContent);
  const ok = viewerDetail.attachmentCard(doc, link('file-1', 'page.html'), { 'file-1': 'data:application/octet-stream;base64,QUJD' }, ui);
  assert.deepEqual(texts(ok), ['HTML', 'page.html', 'Download (3 B)']);
  ok.children[2].listeners.click();
  assert.equal(blobs[0].type, 'application/octet-stream', '.html is still an opaque Blob');
  assert.deepEqual(made, [{ href: 'blob:x', download: 'page.html' }]);
  assert.equal(revoked.length, 0); timers.forEach(fn => fn()); assert.deepEqual(revoked, ['blob:x'], 'the URL is revoked after the click');
  const notIncluded = ['data:text/html;base64,QUJD', 'data:image/svg+xml;base64,QUJD', 'data:application/octet-stream;base64,@@@', 'data:application/octet-stream;base64,QUJ', 5, undefined];
  for (const data of notIncluded) assert.deepEqual(texts(viewerDetail.attachmentCard(doc, link('file-1', 'a.svg'), { 'file-1': data }, ui)), ['SVG', 'a.svg', 'Not included']);
  assert.deepEqual(texts(viewerDetail.attachmentCard(doc, link('nope', 'a.pdf'), { 'file-1': 'data:application/octet-stream;base64,QUJD' }, ui)).slice(2), ['Not included'], 'an unknown name');
  assert.deepEqual(texts(viewerDetail.attachmentCard(doc, link('__proto__', 'a.pdf'), {}, ui)).slice(2), ['Not included']);
  assert.deepEqual(texts(viewerDetail.attachmentCard(doc, link('file-1', 'Private/Dir/archive.tar.gz'), {}, ui)).slice(0, 2), ['GZ', 'archive.tar.gz'], 'a path in the text shows its file name only');
  assert.equal(viewerDetail.formatFileSize(412 * 1024), '412 KB');
  assert.equal(viewerDetail.formatFileSize(5 * 1024 * 1024), '5.0 MB');
  for (const lang of ['en', 'zh-TW', 'zh-CN', 'ja', 'ko', 'es']) { const u = text.shareViewerUiFor(lang); assert.match(u.attachmentDownload, /\{0\}/, lang); assert.ok(u.attachmentNotIncluded, lang); }
  assert.equal(text.shareViewerUiFor('zh-TW').attachmentNotIncluded, '未附上');
});
test('sharing video: only a marked link to a real YouTube video becomes a card; a look-alike host or an author link stays a link', () => {
  const video = load('experiences/sharing/viewer/video.ts');
  const ui = text.shareViewerUiFor('en');
  const { doc, root, links } = videoFixture([['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'vam-video-link'], ['https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ', 'vam-video-link'], ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', ''], ['https://youtu.be/short', 'vam-video-link'], ['https://youtu.be/dQw4w9WgXcQ"onload=1', 'vam-video-link']]);
  video.upgradeVideoLinks(root, doc, ui);
  assert.deepEqual(root.kids.map(kid => kid.localName), ['div', 'a', 'a', 'a', 'a'], 'one card, the other four are untouched');
  assert.equal(links[1].getAttribute('class'), 'vam-video-link', 'a fake host keeps its link');
  const card = root.kids[0];
  assert.equal(card.className, 'vam-video-card');
  assert.equal(card.all().filter(node => node.localName === 'iframe').length, 0, 'no iframe before the click');
  assert.equal(card.all().filter(node => node.localName === 'iframe' || node.attrs.src).length, 0, 'nothing that could load');
  const open = card.kids[2];
  assert.equal(open, links[0]);
  assert.equal(open.text, ui.videoOpen, 'the original link stays as the fallback');
  assert.equal(open.getAttribute('href'), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(card.kids[1].text, ui.videoNote);
  const button = card.kids[0].kids[0];
  assert.equal(button.localName, 'button'); assert.equal(button.getAttribute('type') ?? button.type, 'button');
  button.handlers.click();
  const frames = card.all().filter(node => node.localName === 'iframe');
  assert.equal(frames.length, 1);
  assert.deepEqual(plain(frames[0].attrs), {
    src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1',
    allow: 'autoplay; encrypted-media; picture-in-picture', allowfullscreen: '', referrerpolicy: 'strict-origin-when-cross-origin',
    sandbox: 'allow-scripts allow-same-origin allow-presentation allow-popups', title: 'Cat video'
  });
});
test('sharing video: the player is never in the file; the viewer drops an iframe that arrives in a note and rebuilds the detail (and so the player) for each card', () => {
  const detail = read('experiences/sharing/viewer/detail.ts');
  assert.match(detail, /"script, iframe, frame, object, embed, applet, link, meta, base"/);
  assert.ok(detail.indexOf('upgradeVideoLinks(target, doc, ui)') > detail.indexOf('root.querySelectorAll("script, iframe'), 'the strip runs before the viewer builds its own player');
  const main = read('experiences/sharing/viewer/main.ts');
  assert.match(main, /inspector\.replaceChildren\(\);/);
  assert.match(main, /const detail = make\("div", "vam-sample-detail"\);/, 'each selection builds a new detail');
  assert.ok(/if \(\/\^\[A-Za-z0-9_-\]\{1,100\}\$\/\.test\(frame\.id\)\) el\.dataset\.frameId = frame\.id;/.test(main), 'frame ids are written only when safe');
  assert.ok(!bundle.SHARE_VIEWER_JS.includes('youtube-nocookie.com') || bundle.SHARE_VIEWER_JS.includes('vam-video-card'), 'the bundle carries the player builder');
  for (const forbidden of [/url\(/, /<\/script/i, /<!--/]) { assert.doesNotMatch(bundle.SHARE_VIEWER_JS, forbidden); assert.doesNotMatch(bundle.SHARE_VIEWER_CSS, forbidden); }
});
test('sharing video: the file policy allows only the no-cookie player frame, and every language has the card text', () => {
  const shell = html.renderShareShell(text.shareViewerUiFor('en'));
  assert.ok(shell.includes(`content="default-src 'none'; img-src data: https:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-src https://www.youtube-nocookie.com https://www.facebook.com https://www.instagram.com"`), 'exact policy');
  assert.equal((shell.match(/frame-src/g) ?? []).length, 1);
  for (const lang of ['en', 'zh-TW', 'zh-CN', 'ja', 'ko', 'es']) {
    const ui = Object.values(text.shareViewerUiExtras([lang]).uiByLanguage)[0];
    for (const key of ['videoPlay', 'videoNote', 'videoOpen']) assert.ok(typeof ui[key] === 'string' && ui[key].length > 3, `${lang}.${key}`);
  }
  assert.equal(text.shareViewerUiFor('zh-TW').videoNote, '播放時才會連到 YouTube（不記錄 cookie 的版本）');
  assert.equal(text.shareViewerUiFor('zh-TW').videoOpen, '在 YouTube 開啟');
  assert.equal(text.shareViewerUiFor('zh-TW').videoPlay, '按一下播放 YouTube 影片');
});
test('sharing video: opened from a local file (file://), play opens YouTube in a new tab instead of an embed that YouTube refuses (error 153)', () => {
  const video = load('experiences/sharing/viewer/video.ts');
  const ui = text.shareViewerUiFor('en');
  const { doc, root } = videoFixture([['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'vam-video-link']]);
  doc.location = { protocol: 'file:' };
  video.upgradeVideoLinks(root, doc, ui);
  const card = root.kids[0];
  const play = card.kids[0].kids[0];
  assert.equal(play.localName, 'a', 'a real link, so a click never builds an embed');
  assert.equal(play.getAttribute('href'), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(play.getAttribute('target'), '_blank');
  assert.equal(play.getAttribute('rel'), 'noopener noreferrer');
  assert.equal(play.handlers.click, undefined);
  assert.equal(card.all().filter(node => node.localName === 'iframe').length, 0);
  assert.equal(card.kids[1].text, ui.videoNoteLocal, 'the note says it plays on YouTube in a new tab');
  for (const lang of ['zh-TW', 'zh-CN', 'en', 'ja', 'ko', 'es']) assert.ok(text.shareViewerUiFor(lang).videoNoteLocal.length > 3, lang);
});
test('sharing video: Facebook and Instagram play in the card both from a file and from a web address, with their official embed', () => {
  const video = load('experiences/sharing/viewer/video.ts');
  const ui = text.shareViewerUiFor('en');
  for (const protocol of ['file:', 'http:']) {
    const { doc, root } = videoFixture([['https://www.instagram.com/reel/DgF28H6PcXh/', 'vam-video-link'], ['https://www.facebook.com/facebook/videos/1128464476453508/', 'vam-video-link']]);
    doc.location = { protocol };
    video.upgradeVideoLinks(root, doc, ui);
    const [ig, fb] = root.kids;
    for (const [card, site, src, tall] of [[ig, 'Instagram', 'https://www.instagram.com/reel/DgF28H6PcXh/embed', true], [fb, 'Facebook', 'https://www.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Ffacebook%2Fvideos%2F1128464476453508%2F&show_text=false', false]]) {
      assert.equal(card.className, 'vam-video-card', `${protocol} ${site}`);
      assert.equal(card.all().filter(node => node.localName === 'iframe').length, 0, 'nothing loads before the click');
      const button = card.kids[0].kids[0];
      assert.equal(button.localName, 'button', `${protocol} ${site}: plays in the card`);
      assert.equal(button.getAttribute('aria-label'), `${ui.videoPlaySite.replace('{0}', site)}: Cat video`);
      assert.equal(card.kids[1].text, ui.videoNoteSite.replace('{0}', site));
      assert.equal(card.kids[2].text, ui.videoOpenSite.replace('{0}', site));
      button.handlers.click();
      const frames = card.all().filter(node => node.localName === 'iframe');
      assert.equal(frames.length, 1);
      assert.equal(frames[0].attrs.src, src);
      assert.equal(frames[0].attrs.sandbox, 'allow-scripts allow-same-origin allow-presentation allow-popups');
      assert.equal(frames[0].attrs.referrerpolicy, 'strict-origin-when-cross-origin');
      assert.equal((frames[0].className ?? '').includes('vam-video-tall'), tall);
    }
  }
  const shell = html.renderShareShell(ui);
  assert.ok(shell.includes('frame-src https://www.youtube-nocookie.com https://www.facebook.com https://www.instagram.com"'), 'the policy allows exactly the three player hosts');
  for (const lang of ['en', 'zh-TW', 'zh-CN', 'ja', 'ko', 'es']) for (const key of ['videoPlaySite', 'videoNoteSite', 'videoOpenSite']) assert.match(text.shareViewerUiFor(lang)[key], /\{0\}/, `${lang}.${key}`);
  assert.equal(text.shareViewerUiFor('zh-TW').videoOpenSite, '在 {0} 開啟');
});
for (const [width, height] of [[375, 640], [320, 640], [1280, 800]]) {
  const phone = width < 700;
  test(`sharing viewer map page (not a book) at ${width}x${height}: ${phone ? 'one-line bar, heading scrolls with the text, install and license in the outline foot, Close in the bar' : 'wide DOM and behaviour unchanged'} (headless Chrome)`, async t => {
    const report = await bookPage(t, 'map-phone', ['--translate', 'ja', '--content-language', 'en', '--default-language', 'en'], width, height, async ({ evaluate, click, key, shot, send }) => {
      const result = { bar: await evaluate(PHONE_BAR) };
      await shot('1-bar');
      if (phone) {
        await click(TOGGLE);
        result.drawer = await evaluate(PHONE_BAR);
        result.drawerState = await evaluate(`(() => { const o = document.querySelector('.vam-outline'); o.scrollTop = o.scrollHeight; const f = document.querySelector('.vam-outline-footer').getBoundingClientRect(); const r = o.getBoundingClientRect(); return { hidden: o.hidden, footerInside: f.top >= r.top - 1 && f.bottom <= r.bottom + 1, install: document.querySelector('.vam-outline-footer .vam-install').getAttribute('href') }; })()`);
        await shot('2-drawer');
        await key('Escape');
      }
      await click('[data-node-id="heat"]');
      await new Promise(resolve => setTimeout(resolve, 300));
      result.open = await evaluate(PHONE_NOTE);
      await shot('3-note-top');
      result.scrolled = [];
      for (const y of [260, 700]) {
        await evaluate(`document.querySelector('.vam-inspector').scrollTop = ${y}`);
        result.scrolled.push(await evaluate(PHONE_NOTE));
        if (y === 700) await shot('4-note-scrolled');
      }
      if (phone) {
        await evaluate(`document.querySelector('.vam-inspector').scrollTop = 0`);
        await click('.vam-bar-close');
        result.closed = await evaluate(`({ hidden: document.querySelector('.vam-inspector').hidden, barClose: document.querySelector('.vam-bar-close').hidden, focusIsCard: document.activeElement === document.querySelector('[data-node-id="heat"]') })`);
        // The wide DOM comes back when the window grows (rotation): no leftovers of the phone bar.
        await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
        await new Promise(resolve => setTimeout(resolve, 400));
        result.grown = await evaluate(PHONE_BAR);
      }
      return result;
    });
    if (!report) return;
    const check = (bar, where) => {
      assert.ok(bar.pageOverflow <= 0, `no sideways scroll ${where}: ${bar.pageOverflow}`);
      if (phone) {
        assert.ok(bar.barHeight <= 56, `the fixed top area is one row of at most 56px ${where}: ${bar.barHeight}`);
        assert.equal(bar.oneRow, true, `every bar item sits inside the one row ${where}: ${bar.items}`);
        assert.deepEqual(bar.small, [], `controls are at least 44x44 ${where}`);
        assert.deepEqual(bar.sticky, [], `nothing is sticky ${where}`);
        assert.equal(bar.sharedInToolbar, false);
        assert.equal(bar.installInActions, false);
        assert.deepEqual(bar.footer, ['vam-shared', 'vam-made-with', 'vam-install', 'vam-license-notice'], `the foot holds read-only, install and license ${where}`);
        assert.equal(bar.licenseIn, 'footer');
        assert.equal(bar.licensePosition, 'static', 'the license no longer floats over the page');
      }
    };
    if (phone) {
      check(report.bar, 'at first');
      assert.deepEqual(report.bar.barClose, { hidden: true, display: 'none' }, 'Close is only in the bar while a topic is open');
      assert.ok(report.bar.items.includes('vam-lang-label'), 'the language menu, in its labelled box, stays in the bar');
      assert.equal(report.bar.installVisible, false, 'install is not in the shut drawer');
      assert.equal(report.drawerState.hidden, false);
      assert.equal(report.drawerState.footerInside, true, 'the foot is inside the drawer, at the end of the list');
      assert.match(report.drawerState.install, /^https:/);
      assert.equal(report.drawer.installVisible, true);
      assert.deepEqual(report.drawer.small, [], 'drawer controls are at least 44x44');
      assert.equal(report.drawer.pageOverflow <= 0, true);
      assert.equal(report.open.hidden, false);
      assert.equal(report.open.barClose, false, 'Close shows in the bar');
      assert.equal(report.open.headingButton, 'none', 'the panel heading has no Close of its own on a phone');
      assert.equal(report.open.headingPosition, 'static', 'the heading is not sticky');
      assert.ok(report.open.imgs > 0, 'the heat note has a picture to cover');
      for (const state of [report.open, ...report.scrolled]) {
        assert.ok(state.bar <= 56);
        assert.ok(state.panelTop >= state.toolbarBottom - 1, `the panel starts below the bar: ${state.panelTop} / ${state.toolbarBottom}`);
        assert.deepEqual(state.covered, [], `no text or picture is covered at scroll ${state.scrollTop}`);
        assert.ok(state.pageOverflow <= 0 && state.panelOverflow <= 0, `no sideways scroll at scroll ${state.scrollTop}: ${state.pageOverflow}/${state.panelOverflow}`);
      }
      assert.ok(report.scrolled[1].scrollTop > 0 && report.scrolled[1].headingBottom < report.scrolled[1].panelTop, 'the heading scrolled away with the text');
      assert.equal(report.closed.hidden, true, 'Close shuts the panel');
      assert.equal(report.closed.barClose, true, 'Close hides itself again');
      assert.equal(report.closed.focusIsCard, true, 'focus goes back to the card');
      assert.deepEqual([report.grown.footer, report.grown.barClose, report.grown.sharedInToolbar, report.grown.installInActions, report.grown.licensePosition], [null, null, true, true, 'fixed'], 'growing past the breakpoint puts everything back where the wide page has it');
    } else {
      assert.equal(report.bar.sharedInToolbar, true);
      assert.equal(report.bar.installInActions, true);
      assert.equal(report.bar.footer, null);
      assert.equal(report.bar.barClose, null, 'no phone Close on a wide page');
      assert.equal(report.bar.licensePosition, 'fixed', 'the license stays in its corner');
      assert.equal(report.open.headingButton, 'flex', 'the heading Close stays (a flex item of the heading row)');
    }
  });
}
for (const [width, height] of [[375, 640], [320, 640], [1280, 800]]) {
  const phone = width < 700;
  test(`sharing viewer reading page: book.open "read" opens one scrolling page that is clear of fixed layers, jumps by contents, goes to the map and back (headless Chrome, ${width}x${height})`, async t => {
    const report = await bookPage(t, 'book-read', ['--book', 'read'], width, height, async ({ evaluate, click, key, shot }) => {
      const result = { steps: [] };
      const sectionTop = id => evaluate(`Math.round(document.querySelector('.vam-read-section[data-read-id="${id}"]').getBoundingClientRect().top - document.querySelector('.vam-read-bar').getBoundingClientRect().bottom)`);
      result.first = await evaluate(READING_STATE);
      result.order = await evaluate(`Array.from(document.querySelectorAll('.vam-read-toc [data-read-id]')).map(el => el.dataset.readId)`);
      result.numbers = await evaluate(`Array.from(document.querySelectorAll('.vam-read-toc .vam-read-toc-n')).map(el => el.textContent)`);
      result.kickers = await evaluate(`Object.fromEntries(Array.from(document.querySelectorAll('.vam-read-section[data-read-id]')).map(el => [el.dataset.readId, el.querySelector('.vam-read-kicker')?.textContent ?? null]))`);
      result.sectionIds = await evaluate(`Array.from(document.querySelectorAll('.vam-read-section')).map(el => el.dataset.readId)`);
      result.cover = await evaluate(`({ title: document.querySelector('.vam-read-book-title').textContent, count: document.querySelector('.vam-read-count').textContent, summary: document.querySelector('.vam-read-cover .vam-read-summary')?.textContent ?? null, inlineToc: getComputedStyle(document.querySelector('.vam-read-intoc')).display, inlineTocAtTop: document.querySelector('.vam-read-intoc').getBoundingClientRect().top < window.innerHeight, mapHidden: getComputedStyle(document.querySelector('.vam-workspace')).visibility, mapInert: document.querySelector('.vam-workspace').hasAttribute('inert'), cards: document.querySelectorAll('.vam-node').length })`);
      await shot('1-cover');
      result.audits = [];
      for (const id of ['root', 'heat', 'maillard', 'water', 's1']) {
        await evaluate(`(() => { const el = document.querySelector('.vam-read-section[data-read-id="${id}"]'); document.scrollingElement.scrollTop = el.getBoundingClientRect().top - document.querySelector('.vam-read-bar').getBoundingClientRect().bottom + document.scrollingElement.scrollTop; })()`);
        result.audits.push({ id, ...(await evaluate(READING_AUDIT)) });
      }
      await evaluate(`document.scrollingElement.scrollTop = 1e6`);
      result.bottom = await evaluate(READING_AUDIT);
      result.license = await evaluate(`(() => { const l = document.getElementById('vam-license-notice'); return { inSlot: !!l.closest('.vam-read-license'), position: getComputedStyle(l).position, staticClass: l.classList.contains('is-static') }; })()`);
      await shot('2-end');
      await evaluate(`document.scrollingElement.scrollTop = 0`);
      // Contents: a jump lands the chapter under the bar and updates the bar.
      if (phone) {
        await click('.vam-read-menu');
        result.drawerOpen = await evaluate(READING_STATE);
        await shot('3-drawer');
        await click('.vam-read-toc.is-open [data-read-id="water"]');
      } else await click('.vam-read-toc [data-read-id="water"]');
      result.afterJump = await evaluate(READING_STATE);
      await shot('4-chapter');
      await evaluate(`document.scrollingElement.scrollTop = 0`);
      await evaluate(`document.querySelector('.vam-read-section[data-read-id="heat"] .vam-read-onto').scrollIntoView({ block: 'center' })`); // a real click only lands on what is on screen
      await click('.vam-read-section[data-read-id="heat"] .vam-read-onto');
      result.afterNext = await evaluate(READING_STATE);
      result.lastNext = await evaluate(`document.querySelectorAll('.vam-read-section[data-read-id="s1"] .vam-read-onto').length`);
      // The last chapter is too short to reach the top: it still becomes the current one.
      if (phone) { await click('.vam-read-menu'); await click('.vam-read-toc.is-open [data-read-id="s1"]'); } else await click('.vam-read-toc [data-read-id="s1"]');
      await new Promise(resolve => setTimeout(resolve, 200));
      result.afterLast = await evaluate(READING_STATE);
      // Escape shuts the drawer and gives focus back to the menu button.
      if (phone) {
        await click('.vam-read-menu');
        await key('Escape');
        result.afterEscape = await evaluate(READING_STATE);
      }
      // Reading -> map: the chapter being read is marked and in view.
      if (phone) await click('.vam-read-menu');
      await click(phone ? '.vam-read-toc.is-open [data-read-id="heat"]' : '.vam-read-toc [data-read-id="heat"]');
      result.beforeMap = await evaluate(READING_STATE);
      await click('.vam-read-map');
      result.map = await evaluate(MAP_STATE);
      await shot('5-map');
      result.licenseInMap = await evaluate(`(() => { const l = document.getElementById('vam-license-notice'); return { position: getComputedStyle(l).position, inSlot: !!l.closest('.vam-read-license') }; })()`);
      await click('[data-node-id="salt"]');
      result.afterCardClick = await evaluate(READING_STATE);
      await click('.vam-read-map');
      await evaluate(`document.querySelector('[data-node-id="water"]').focus()`);
      await key('Enter');
      result.afterEnter = await evaluate(READING_STATE);
      await click('.vam-read-map');
      await click('.vam-read-button');
      result.afterBack = await evaluate(READING_STATE);
      return result;
    });
    if (!report) return;
    assert.equal(report.first.readingShown, true);
    assert.equal(report.first.id, 'root');
    assert.deepEqual(report.order, BOOK_ORDER, 'the contents follow the outline order');
    assert.deepEqual(report.numbers, ['1', '2', '3'], 'only the direct children of the root are numbered');
    assert.deepEqual(report.sectionIds, BOOK_ORDER);
    assert.equal(report.kickers.maillard, 'Chapter 1 · Heat and food');
    assert.equal(report.kickers.deep, 'Chapter 1 · Heat and food');
    assert.equal(report.kickers.a1, 'Chapter 2 · Water in food');
    assert.equal(report.kickers.water, 'Chapter 2');
    assert.equal(report.cover.title, payload().title, 'the cover shows the book (map) title');
    assert.equal(report.cover.count, '3 chapters');
    assert.equal(report.cover.summary, 'The big picture of why food changes when we cook it.', 'the cover carries the root summary');
    assert.equal(report.cover.mapHidden, 'hidden');
    assert.equal(report.cover.mapInert, true);
    assert.ok(report.cover.cards > 0, 'the map keeps its cards (laid out, not removed)');
    if (phone) { assert.equal(report.cover.inlineToc, 'block'); assert.equal(report.cover.inlineTocAtTop, true, 'the phone shows the contents right under the cover'); } else assert.equal(report.cover.inlineToc, 'none');
    for (const audit of [...report.audits, report.bottom]) {
      const where = `at ${audit.id ?? 'bottom'}`;
      assert.deepEqual(audit.fixedOrSticky, [], `no fixed or sticky layer but the bar and the wide contents column ${where}`);
      assert.ok(audit.barHeight <= 56 && audit.barTop === 0, `one bar row of at most 56px ${where}: ${audit.barHeight}`);
      assert.equal(audit.stickyHeadings, 0);
      assert.ok(audit.pageOverflow <= 0 && audit.scrollOverflow <= 0, `no sideways scroll ${where}: ${audit.pageOverflow}/${audit.scrollOverflow}`);
      assert.ok(audit.minFont >= 17, `body text is at least 17px ${where}: ${audit.minFont}`);
      assert.deepEqual(audit.covered, [], `no text is covered ${where}`);
      assert.deepEqual(audit.small, [], `every control is at least 44x44 ${where}`);
      for (const img of audit.imgs) assert.ok(img.w <= img.col + 0.5, `image fits the column ${where}`);
    }
    assert.ok(report.audits.some(audit => audit.imgs.length), 'the heat chapter has an image to measure');
    assert.deepEqual(report.license, { inSlot: true, position: 'static', staticClass: true }, 'the license sits at the end of the book, not floating');
    if (phone) {
      assert.equal(report.audits[1].noteFont, 17, 'phone body text stays 17px');
      assert.equal(report.audits[1].noteLine, 1.75 * 17, 'phone line height is 1.75');
      assert.equal(report.audits[1].noteGap, 17, 'phone paragraph gap is 1em');
      assert.equal(report.first.menuDisplay, 'flex', 'shown (a flex item of the bar, so inline-flex computes to flex)');
      assert.equal(report.drawerOpen.drawer, true);
      assert.equal(report.drawerOpen.expanded, 'true');
    } else {
      assert.equal(report.first.menuDisplay, 'none');
      assert.equal(report.first.installDisplay, 'flex', 'the wide bar carries a small install button');
      assert.equal(report.first.tocWidth, 260);
      assert.ok(report.audits[1].columnWidth <= 612.5, `the reading column is at most 34em (612px at 18px): ${report.audits[1].columnWidth}`);
      assert.equal(report.audits[1].noteLine, 1.8 * 18, 'wide line height is 1.8');
      assert.equal(report.audits[1].noteFont, 18, 'wide body text is 18px');
      assert.ok(Math.abs(report.audits[1].columnLeft - report.audits[1].columnRight) <= 2, `the column is centred: ${report.audits[1].columnLeft} / ${report.audits[1].columnRight}`);
    }
    assert.equal(report.afterJump.id, 'water');
    assert.equal(report.afterJump.title, 'Water in food');
    assert.ok(report.afterJump.sectionTop >= 0 && report.afterJump.sectionTop <= 4, `the chapter is right under the bar: ${report.afterJump.sectionTop}`);
    assert.equal(report.afterJump.drawer, false, 'a jump shuts the drawer');
    assert.equal(report.afterJump.focusIsHeading, 'water', 'focus goes to the chapter heading');
    assert.equal(report.afterJump.focusTag, 'H2');
    assert.equal(report.afterNext.id, 'maillard');
    assert.equal(report.afterNext.title, 'Maillard reaction');
    assert.ok(report.afterNext.sectionTop >= 0 && report.afterNext.sectionTop <= 4);
    assert.equal(report.lastNext, 0, 'the last section has no next-chapter link');
    assert.equal(report.afterLast.id, 's1', 'a last section too short to reach the top is still the current one');
    assert.equal(report.afterLast.title, 'Brining');
    if (phone) {
      assert.equal(report.afterEscape.drawer, false);
      assert.equal(report.afterEscape.focusMenu, true, 'Escape returns focus to the menu button');
    }
    assert.equal(report.map.readingId, report.beforeMap.id, 'the card of the chapter being read is marked');
    assert.equal(report.map.inView, true, 'and it is in the visible part of the map');
    assert.equal(report.map.toolbarVisible, true);
    assert.equal(report.map.toolbarInert, false);
    assert.match(report.map.buttonText, /Back to reading/);
    assert.ok(report.map.buttonSize[0] >= 44 && report.map.buttonSize[1] >= 44, `the way back is at least 44x44: ${report.map.buttonSize}`);
    assert.equal(report.map.readingHidden, true);
    assert.equal(report.licenseInMap.inSlot, false);
    assert.equal(report.licenseInMap.position, phone ? 'static' : 'fixed', phone ? 'on a phone the map keeps the license in the outline foot' : 'on the map the license is back in its corner');
    assert.equal(report.afterCardClick.readingShown, true, 'a card leads back to its chapter');
    assert.equal(report.afterCardClick.id, 'salt');
    assert.equal(report.afterEnter.id, 'water', 'Enter on a card leads back to its chapter too');
    assert.equal(report.afterBack.readingShown, true);
    assert.equal(report.afterBack.id, 'water', 'the way back returns to the chapter that was being read');
  });
}
// Whole-page scrolling (owner decided from the research report): the document scrolls, the bar is sticky, the map overlay keeps the reader's place.
for (const [width, height] of [[375, 640], [1280, 800]]) {
  const phone = width < 700;
  test(`sharing viewer reading page: the whole page scrolls under a sticky one-row bar and the place survives a trip to the map (headless Chrome, ${width}x${height})`, async t => {
    const report = await bookPage(t, 'book-page-scroll', ['--book', 'read'], width, height, async ({ evaluate, click, shot }) => {
      const result = {};
      const facts = `(() => { const bar = document.querySelector('.vam-read-bar'); const b = bar.getBoundingClientRect(); const toc = document.querySelector('.vam-read-toc'); return {
        top: Math.round(document.scrollingElement.scrollTop), innerScroll: document.querySelector('.vam-read-scroll').scrollTop, innerOverflow: getComputedStyle(document.querySelector('.vam-read-scroll')).overflowY,
        docScrollable: document.scrollingElement.scrollHeight > window.innerHeight, barPosition: getComputedStyle(bar).position, barTop: Math.round(b.top), barHeight: Math.round(b.height),
        bodyOverflow: getComputedStyle(document.body).overflowY, tocPosition: getComputedStyle(toc).position, tocTop: Math.round(toc.getBoundingClientRect().top), tocDisplay: getComputedStyle(toc).display,
        pageOverflow: document.documentElement.scrollWidth - window.innerWidth, current: document.querySelector('.vam-read-toc [aria-current="true"]')?.dataset.readId ?? null
      }; })()`;
      result.start = await evaluate(facts);
      if (phone) { await click('.vam-read-menu'); await click('.vam-read-toc.is-open [data-read-id="water"]'); } else await click('.vam-read-toc [data-read-id="water"]');
      await evaluate(`document.scrollingElement.scrollTop += 90`);
      await new Promise(resolve => setTimeout(resolve, 150));
      result.scrolled = await evaluate(facts);
      await shot('1-scrolled');
      await click('.vam-read-map');
      result.map = await evaluate(`({ top: Math.round(document.scrollingElement.scrollTop), bodyOverflow: getComputedStyle(document.body).overflowY, scrollable: document.scrollingElement.scrollHeight > window.innerHeight, viewportH: Math.round(document.querySelector('.vam-viewport').getBoundingClientRect().height), cards: document.querySelectorAll('.vam-node').length })`);
      await evaluate(`window.scrollTo(0, 300)`);
      result.mapAfterWheel = await evaluate(`Math.round(document.scrollingElement.scrollTop)`);
      await click('.vam-read-button');
      await new Promise(resolve => setTimeout(resolve, 150));
      result.back = await evaluate(facts);
      return result;
    });
    if (!report) return;
    assert.equal(report.start.innerOverflow, 'visible', 'the old inner scroll box is gone');
    assert.equal(report.start.barPosition, 'sticky');
    assert.ok(report.start.barHeight <= 56, `one bar row: ${report.start.barHeight}`);
    assert.ok(report.scrolled.top > 0 && report.scrolled.docScrollable, `the document itself scrolls: ${report.scrolled.top}`);
    assert.equal(report.scrolled.innerScroll, 0);
    assert.equal(report.scrolled.barTop, 0, 'the bar stays at the top while the page scrolls');
    assert.equal(report.scrolled.current, 'water');
    assert.ok(report.scrolled.pageOverflow <= 0);
    if (!phone) { assert.equal(report.scrolled.tocPosition, 'sticky'); assert.ok(report.scrolled.tocTop <= report.scrolled.barHeight + 1, 'the wide contents column stays in view'); }
    assert.equal(report.map.bodyOverflow, 'hidden', 'the page does not scroll under the map');
    assert.equal(report.map.scrollable, false);
    assert.equal(report.mapAfterWheel, 0);
    assert.ok(report.map.cards > 0 && report.map.viewportH > 100, `the map still measures: ${JSON.stringify(report.map)}`);
    assert.ok(Math.abs(report.back.top - report.scrolled.top) <= 1, `the scroll place survives the map: ${report.scrolled.top} -> ${report.back.top}`);
    assert.equal(report.back.current, 'water');
  });
}
test('sharing viewer reading page: a file that opens on the map keeps its first screen and gains a Read button; a plain file has no reading page (headless Chrome, 375x640)', async t => {
  const report = await bookPage(t, 'book-map', ['--book', 'map'], 375, 640, async ({ evaluate, click, shot }) => {
    const result = {};
    result.start = await evaluate(`(() => { const b = document.querySelector('.vam-read-button'); const r = b.getBoundingClientRect(); return { text: b.textContent, hidden: b.hidden, size: [Math.round(r.width), Math.round(r.height)], reading: document.querySelector('.vam-read'), cards: document.querySelectorAll('.vam-node').length, mapVisible: getComputedStyle(document.querySelector('.vam-workspace')).visibility }; })()`);
    await shot('1-map');
    await click('.vam-read-button');
    result.read = await evaluate(READING_STATE);
    result.buttonHidden = await evaluate(`document.querySelector('.vam-read-button').hidden`);
    return result;
  });
  if (!report) return;
  assert.equal(report.start.text, 'Read');
  assert.equal(report.start.hidden, false);
  assert.ok(report.start.size[0] >= 44 && report.start.size[1] >= 44, `the Read button is at least 44x44: ${report.start.size}`);
  assert.equal(report.start.reading, null, 'the reading page is built only when asked for');
  assert.ok(report.start.cards > 0);
  assert.equal(report.start.mapVisible, 'visible');
  assert.equal(report.read.readingShown, true);
  assert.equal(report.buttonHidden, true);
  const plain = await bookPage(t, 'book-none', [], 375, 640, async ({ evaluate }) => evaluate(`({ reading: !!document.querySelector('.vam-read'), button: !!document.querySelector('.vam-read-button') })`));
  assert.deepEqual(plain, { reading: false, button: false });
});
test('sharing viewer reading page: switching the language rewrites the titles, notes and interface text and stays on the same chapter (headless Chrome, 375x640)', async t => {
  const ja = dictionaries.SHARE_VIEWER_UI_EXTRA.ja; // ja is an extra-dictionary language, not a plugin language
  const report = await bookPage(t, 'book-lang', ['--book', 'read', '--translate', 'en,ja', '--content-language', 'zh-TW'], 375, 640, async ({ evaluate, click, shot }) => {
    const result = {};
    await click('.vam-read-menu');
    await click('.vam-read-toc.is-open [data-read-id="water"]');
    result.before = await evaluate(READING_STATE);
    result.select = await evaluate(`(() => { const s = document.querySelector('.vam-read-lang'); const r = s.getBoundingClientRect(); return { hidden: s.hidden, values: Array.from(s.options).map(o => o.value), size: [Math.round(r.width), Math.round(r.height)] }; })()`);
    await evaluate(`(() => { const s = document.querySelector('.vam-read-lang'); s.value = 'ja'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await new Promise(resolve => setTimeout(resolve, 300));
    result.after = await evaluate(READING_STATE);
    result.texts = await evaluate(`({ map: document.querySelector('.vam-read-map').textContent, select: document.querySelector('.vam-read-lang').value, chapter: document.querySelector('.vam-read-section[data-read-id="water"] h2').textContent, toc: document.querySelector('.vam-read-toc [data-read-id="heat"]').textContent, note: document.querySelector('.vam-read-section[data-read-id="heat"] .vam-read-note').textContent.slice(0, 40), kicker: document.querySelector('.vam-read-section[data-read-id="a1"] .vam-read-kicker').textContent, next: document.querySelector('.vam-read-onto-label').textContent, count: document.querySelector('.vam-read-count').textContent, translation: document.querySelector('.vam-read-translation')?.textContent ?? '', lang: document.documentElement.lang })`);
    await shot('1-ja');
    return result;
  });
  if (!report) return;
  assert.deepEqual(report.select.values.slice().sort(), ['en', 'ja', 'zh-TW']);
  assert.equal(report.select.hidden, false);
  assert.ok(report.select.size[1] >= 44, 'the language menu is at least 44px tall');
  assert.equal(report.before.id, 'water');
  assert.equal(report.after.id, 'water', 'the same chapter stays current');
  assert.ok(report.after.sectionTop >= 0 && report.after.sectionTop <= 4, `and stays at the top: ${report.after.sectionTop}`);
  assert.equal(report.after.title, `[ja] ${BOOK_TITLES.water}`);
  assert.equal(report.texts.map, ja.mindMap);
  assert.equal(report.texts.select, 'ja');
  assert.equal(report.texts.chapter, `[ja] ${BOOK_TITLES.water}`);
  assert.equal(report.texts.toc, `1[ja] ${BOOK_TITLES.heat}`);
  assert.match(report.texts.note, /^\[ja\] translated note/);
  assert.equal(report.texts.kicker, `${ja.chapterLabel.replace('{0}', '2')} · [ja] ${BOOK_TITLES.water}`);
  assert.equal(report.texts.next, ja.nextChapter);
  assert.equal(report.texts.count, ja.chapterCount.replace('{0}', '3'));
  assert.ok(report.texts.translation.length > 0, 'the translation notice stays under the cover');
  assert.equal(report.texts.lang, 'ja');
});
test('sharing viewer reading page: edge books (only a root, very long titles, an empty chapter, an image that loads late) stay readable at 320px (headless Chrome)', async t => {
  const rootOnly = variantFile('root', data => { data.nodes = data.nodes.filter(node => node.id === 'root'); data.edges = []; });
  const longTitle = 'A very long chapter title that keeps going and going '.repeat(4) + 'Supercalifragilisticexpialidocious'.repeat(3);
  const edgeCase = variantFile('edge', data => {
    data.title = longTitle;
    const heat = data.nodes.find(node => node.id === 'heat');
    heat.title = longTitle; heat.summary = ''; heat.detailHtml = '';
  });
  try {
    const state = `(() => { const s = document.querySelector('.vam-read-scroll'); const bar = document.querySelector('.vam-read-bar').getBoundingClientRect(); return { shown: !document.querySelector('.vam-read').hidden, barHeight: Math.round(bar.height), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, scrollOverflow: s.scrollWidth - s.clientWidth, sections: document.querySelectorAll('.vam-read-section').length, nexts: document.querySelectorAll('.vam-read-onto').length, count: document.querySelector('.vam-read-count')?.textContent ?? null, tocItems: document.querySelectorAll('.vam-read-toc-item').length, bodyChars: s.textContent.length }; })()`;
    const rootReport = await bookPage(t, 'book-root', ['--book', 'read'], 320, 640, async ({ evaluate, shot }) => { const r = await evaluate(state); await shot('1-root-only'); return r; }, rootOnly);
    if (!rootReport) return;
    assert.equal(rootReport.shown, true);
    assert.equal(rootReport.sections, 1, 'a book with only a root is just the cover');
    assert.equal(rootReport.nexts, 0, 'no next-chapter link without a next chapter');
    assert.ok(rootReport.barHeight <= 56 && rootReport.overflow <= 0 && rootReport.scrollOverflow <= 0, JSON.stringify(rootReport));
    const edgeReport = await bookPage(t, 'book-edge', ['--book', 'read'], 320, 640, async ({ evaluate, click, shot }) => {
      const result = { start: await evaluate(state) };
      await shot('1-long-title');
      await click('.vam-read-menu');
      await click('.vam-read-toc.is-open [data-read-id="heat"]');
      result.heat = await evaluate(`Object.assign(${state}, { top: Math.round(document.querySelector('.vam-read-section[data-read-id="heat"]').getBoundingClientRect().top - document.querySelector('.vam-read-bar').getBoundingClientRect().bottom), titleBox: (() => { const r = document.querySelector('.vam-read-section[data-read-id="heat"] h2').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; })() })`);
      await shot('2-empty-chapter');
      // A late image above the current chapter must not push it out of place.
      await click('.vam-read-menu');
      await evaluate(`document.querySelector('.vam-read-toc.is-open [data-read-id="water"]').scrollIntoView({ block: 'center' })`); // the long title pushes it below the drawer's fold
      await click('.vam-read-toc.is-open [data-read-id="water"]');
      await new Promise(resolve => setTimeout(resolve, 800)); // the jump may scroll smoothly
      const before = await evaluate(`Math.round(document.querySelector('.vam-read-section[data-read-id="water"]').getBoundingClientRect().top)`);
      await evaluate(`(() => { const i = document.createElement('img'); i.width = 200; i.height = 900; i.style.display = 'block'; i.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="900"/>'); document.querySelector('.vam-read-section[data-read-id="maillard"] .vam-read-note').append(i); })()`);
      await new Promise(resolve => setTimeout(resolve, 300));
      result.lateImage = { before, after: await evaluate(`Math.round(document.querySelector('.vam-read-section[data-read-id="water"]').getBoundingClientRect().top)`) };
      return result;
    }, edgeCase);
    assert.ok(edgeReport.start.barHeight <= 56, `a very long book title stays on one bar row: ${edgeReport.start.barHeight}`);
    assert.ok(edgeReport.start.overflow <= 0 && edgeReport.start.scrollOverflow <= 0, `no sideways scroll with a long title: ${JSON.stringify(edgeReport.start)}`);
    assert.ok(edgeReport.heat.barHeight <= 56 && edgeReport.heat.overflow <= 0 && edgeReport.heat.scrollOverflow <= 0, JSON.stringify(edgeReport.heat));
    assert.ok(edgeReport.heat.titleBox[0] >= 0 && edgeReport.heat.titleBox[1] <= 320, `the long heading fits the screen: ${edgeReport.heat.titleBox}`);
    assert.ok(edgeReport.heat.top >= 0 && edgeReport.heat.top <= 4, 'an empty chapter can still be jumped to');
    assert.ok(Math.abs(edgeReport.lateImage.after - edgeReport.lateImage.before) <= 4, `a late image above does not move the chapter being read: ${JSON.stringify(edgeReport.lateImage)}`);
  } finally {
    for (const file of [rootOnly, edgeCase]) fs.rmSync(file, { force: true });
  }
});
test('sharing viewer narrow bar: a multi-language book switched from reading to the map, and a map page with notes open, stay one row without overflow at 320px in es', async t => {
  const book = await bookPage(t, 'book-narrow-es', ['--book', 'read', '--translate', 'en,ja,es', '--content-language', 'en'], 320, 640, async ({ evaluate, click, shot }) => {
    await evaluate(`(() => { const s = document.querySelector('.vam-read-lang'); s.value = 'es'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await new Promise(resolve => setTimeout(resolve, 300));
    await click('.vam-read-map');
    await new Promise(resolve => setTimeout(resolve, 300));
    const bar = await evaluate(NARROW_BAR);
    await shot('map-from-reading-es');
    return bar;
  });
  if (book) assertNarrowBar(book, 'book map from reading (es)');
  const plain = await bookPage(t, 'map-narrow-es', ['--translate', 'en,ja,es', '--content-language', 'en'], 320, 640, async ({ evaluate, click, shot }) => {
    await evaluate(`(() => { const s = document.querySelector('.vam-language'); s.value = 'es'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await new Promise(resolve => setTimeout(resolve, 300));
    await click('[data-node-id="heat"]');
    await new Promise(resolve => setTimeout(resolve, 300));
    const bar = await evaluate(NARROW_BAR);
    await shot('note-open-es');
    return bar;
  });
  if (plain) assertNarrowBar(plain, 'map with note open (es)');
});
for (const [width, height] of [[375, 640], [320, 640], [1280, 800]]) {
  const phone = width < 700;
  test(`sharing viewer reading page: the chapter goes into the address, a reopened page returns to it, a bad address or blocked storage changes nothing (headless Chrome, ${width}x${height})`, async t => {
    const report = await bookPage(t, 'book-place', ['--book', 'read'], width, height, async ({ evaluate, click, reload, send, shot }) => {
      const result = {};
      const jump = async id => {
        if (phone) { await click('.vam-read-menu'); await click(`.vam-read-toc.is-open [data-read-id="${id}"]`); } else await click(`.vam-read-toc [data-read-id="${id}"]`);
        await new Promise(resolve => setTimeout(resolve, 250));
      };
      result.fresh = await evaluate(READ_POSITION);
      result.freshState = await evaluate(READING_STATE);
      await jump('maillard');
      result.afterJump = await evaluate(READ_POSITION);
      await evaluate(`document.scrollingElement.scrollTop += 40`); // scrolling within the chapter keeps it
      await jump('water');
      result.water = await evaluate(READ_POSITION);
      await reload();
      result.reloaded = { state: await evaluate(READING_STATE), position: await evaluate(READ_POSITION) };
      await shot('1-reloaded');
      // A hash for a chapter that does not exist is ignored; the stored place then offers itself on the cover.
      const reopenFromTop = async hash => { // a new visit (no scroll position to put back) to the same file with this hash
        const url = (await evaluate(`location.href`)).split('#')[0];
        let loaded = send.waitEvent('Page.loadEventFired');
        await send('Page.navigate', { url: 'about:blank' });
        await loaded;
        loaded = send.waitEvent('Page.loadEventFired');
        await send('Page.navigate', { url: url + hash });
        await Promise.race([loaded, new Promise(resolve => setTimeout(resolve, 1800))]);
        await settled(send, 1800);
      };
      await reopenFromTop('#not-a-chapter');
      result.bad = { state: await evaluate(READING_STATE), position: await evaluate(READ_POSITION) };
      await shot('2-resume-cover');
      await click('.vam-read-resume');
      await new Promise(resolve => setTimeout(resolve, 250));
      result.resumed = { state: await evaluate(READING_STATE), position: await evaluate(READ_POSITION) };
      // The hash wins over the stored place.
      await reopenFromTop('#caramel');
      result.hashFirst = await evaluate(READING_STATE);
      // The cover is a place too, but it is not "read part of it": the hash goes and the stored chapter stays.
      await evaluate(`document.scrollingElement.scrollTop = 0`);
      await new Promise(resolve => setTimeout(resolve, 250));
      result.toCover = await evaluate(READ_POSITION);
      // Blocked storage: the page still opens, jumps and writes the hash.
      await send('Page.addScriptToEvaluateOnNewDocument', { source: BROKEN_STORAGE });
      await reopenFromTop('#heat');
      result.broken = { state: await evaluate(READING_STATE), error: await evaluate(`(() => { try { localStorage.getItem('x'); return null; } catch (error) { return error.name; } })()`) };
      await jump('water');
      result.brokenJump = { state: await evaluate(READING_STATE), hash: await evaluate(`location.hash`) };
      return result;
    });
    if (!report) return;
    assert.equal(report.fresh.hash, '', 'a first visit has no hash');
    assert.equal(report.fresh.resume, null, 'a first visit has no "continue" line');
    assert.equal(report.freshState.id, 'root');
    assert.equal(report.afterJump.hash, '#maillard', 'a jump writes the chapter into the address');
    assert.equal(report.water.hash, '#water');
    assert.equal(report.water.history, report.fresh.history, 'the address is replaced, not added to the history');
    assert.equal(report.water.keys.length, 1, 'one storage key');
    assert.match(report.water.keys[0], /^vam-read-pos:[0-9a-f]{6,}$/, `the key holds only a hash: ${report.water.keys[0]}`);
    assert.ok(!/viewer-demo|\.json|\/Users|vault/i.test(report.water.keys[0] + JSON.stringify(report.water.stored)), 'no map id, name or path in the stored data');
    assert.equal(Object.values(report.water.stored)[0], 'water');
    assert.equal(report.reloaded.state.id, 'water', 'after a reload the page is back on that chapter');
    assert.ok(report.reloaded.state.sectionTop >= 0 && report.reloaded.state.sectionTop <= 4, `at the top of the chapter: ${report.reloaded.state.sectionTop}`);
    assert.equal(report.bad.state.id, 'root', 'a bad hash opens the cover');
    assert.ok(report.bad.position.resume, 'the cover offers to continue');
    assert.ok(report.bad.position.resume.text.includes(BOOK_TITLES.water), `the line names the chapter: ${report.bad.position.resume.text}`);
    assert.ok(report.bad.position.resume.h >= 44, 'and is a 44px target');
    assert.equal(report.resumed.state.id, 'water', 'continue goes to the stored chapter');
    assert.equal(report.resumed.position.hash, '#water');
    assert.equal(report.hashFirst.id, 'caramel', 'the hash is read before the stored place');
    assert.equal(report.toCover.hash, '', 'the cover has no hash');
    assert.equal(Object.values(report.toCover.stored)[0], 'caramel', 'the last chapter read is kept when the reader goes back to the cover');
    assert.equal(report.broken.error, 'SecurityError', 'the test really blocked storage');
    assert.equal(report.broken.state.id, 'heat', 'blocked storage: the page opens on the hash chapter');
    assert.equal(report.brokenJump.state.id, 'water', 'and a jump still works');
    assert.equal(report.brokenJump.hash, '#water');
  });
}
for (const [width, height] of [[375, 640], [320, 640], [1280, 800]]) {
  const phone = width < 700;
  test(`sharing viewer reading page: the Aa menu sets four text sizes from the keyboard or the mouse, keeps the bar on one row and the page free of sideways scroll, and remembers the choice (headless Chrome, ${width}x${height})`, async t => {
    const report = await bookPage(t, 'book-scale', ['--book', 'read'], width, height, async ({ evaluate, click, key, reload, send, shot }) => {
      const result = { sizes: {} };
      result.start = await evaluate(SCALE_STATE);
      await click('.vam-read-scale');
      result.open = await evaluate(SCALE_STATE);
      await shot('1-menu');
      await key('Escape');
      result.escaped = await evaluate(SCALE_STATE);
      // Keyboard: open, move down to 1.15x, Enter.
      await evaluate(`document.querySelector('.vam-read-scale').focus()`);
      await key('Enter');
      result.keyOpen = await evaluate(SCALE_STATE);
      await key('ArrowDown');
      await key('Enter');
      result.keyChosen = await evaluate(SCALE_STATE);
      // Mouse: every size in turn.
      for (const scale of ['0.9', '1', '1.15', '1.3']) {
        await click('.vam-read-scale');
        await click(`.vam-read-scale-menu [data-scale="${scale}"]`);
        result.sizes[scale] = await evaluate(SCALE_STATE);
        if (scale === '1.3') await shot('2-xlarge');
      }
      // Outside click closes.
      await click('.vam-read-scale');
      await click('.vam-read-current');
      result.outside = await evaluate(SCALE_STATE);
      await reload();
      result.reloaded = await evaluate(SCALE_STATE);
      await evaluate(`localStorage.setItem('vam-read-scale', 'huge')`);
      await reload();
      result.garbage = await evaluate(SCALE_STATE);
      await send('Page.addScriptToEvaluateOnNewDocument', { source: BROKEN_STORAGE });
      await reload();
      result.blocked = await evaluate(SCALE_STATE);
      await click('.vam-read-scale');
      await click('.vam-read-scale-menu [data-scale="1.3"]');
      result.blockedChosen = await evaluate(SCALE_STATE);
      return result;
    });
    if (!report) return;
    const base = report.sizes['1'];
    assert.ok(report.start.button, 'the bar has an Aa button');
    assert.ok(report.start.button.w >= 44 && report.start.button.h >= 44, `44px target: ${JSON.stringify(report.start.button)}`);
    assert.ok(report.start.button.inBar, `inside the bar and the screen: ${JSON.stringify(report.start.button)}`);
    assert.equal(report.start.button.expanded, 'false');
    assert.ok(report.start.button.label && report.start.button.label !== 'Aa', 'an accessible name');
    assert.equal(report.start.items.length, 4);
    assert.equal(report.open.menuOpen, true);
    assert.equal(report.open.button.expanded, 'true');
    assert.deepEqual(report.open.items.map(item => item.scale), ['0.9', '1', '1.15', '1.3']);
    assert.deepEqual(report.open.items.map(item => item.checked), ['false', 'true', 'false', 'false'], 'standard is the default');
    assert.ok(report.open.items.every(item => item.h >= 44 && item.w >= 44), `44px items: ${JSON.stringify(report.open.items)}`);
    assert.equal(report.open.focus, '1', 'focus goes to the current size');
    assert.equal(report.escaped.menuOpen, false, 'Esc closes');
    assert.equal(report.escaped.focus, 'button', 'and the focus goes back to Aa');
    assert.equal(report.escaped.button.expanded, 'false');
    assert.equal(report.keyOpen.menuOpen, true);
    assert.equal(report.keyOpen.focus, '1');
    assert.equal(report.keyChosen.menuOpen, false, 'a choice closes the menu');
    assert.equal(report.keyChosen.focus, 'button');
    assert.equal(report.keyChosen.stored, '1.15', 'ArrowDown then Enter picks 1.15');
    assert.ok(Math.abs(report.keyChosen.font - (phone ? 17 : 18) * 1.15) < 0.2, `the keyboard choice applies: ${report.keyChosen.font}`);
    const baseFont = phone ? 17 : 18;
    assert.equal(base.font, baseFont, 'standard is 17px on a phone and 18px wide');
    for (const [scale, state] of Object.entries(report.sizes)) {
      assert.ok(Math.abs(state.font - baseFont * Number(scale)) < 0.2, `body ${scale}x: ${state.font}`);
      assert.equal(state.lineRatio, base.lineRatio, `the line height ratio does not change at ${scale}x`);
      assert.ok(Math.abs(state.chapterTitle - base.chapterTitle * Number(scale)) < 0.4, `chapter title ${scale}x: ${state.chapterTitle}`);
      if (base.noteHeading !== null) assert.ok(Math.abs(state.noteHeading - base.noteHeading * Number(scale)) < 0.4, `heading in the chapter ${scale}x`);
      assert.equal(state.stored, scale);
      assert.ok(state.barHeight <= 56, `the bar stays one row at ${scale}x: ${state.barHeight}`);
      assert.ok(state.pageOverflow <= 0, `no sideways scroll at ${scale}x: ${state.pageOverflow}`);
      assert.ok(state.button.inBar, `Aa stays whole at ${scale}x`);
      assert.deepEqual(state.items.map(item => item.checked), ['0.9', '1', '1.15', '1.3'].map(item => String(item === scale)));
      assert.equal(state.menuOpen, false);
    }
    if (!phone) {
      for (const scale of ['0.9', '1.15', '1.3']) assert.ok(Math.abs(report.sizes[scale].columnWidth / base.columnWidth - Number(scale)) < 0.02, `the column follows the size at ${scale}x: ${report.sizes[scale].columnWidth} vs ${base.columnWidth}`);
      assert.ok(report.sizes['1.3'].columnWidth <= 34 * 18 * 1.3 + 1, 'at most 34em');
    } else assert.ok(report.sizes['1.3'].columnWidth <= width, 'on a phone the column is never wider than the screen');
    assert.equal(report.outside.menuOpen, false, 'a click elsewhere closes');
    assert.equal(report.reloaded.stored, '1.3');
    assert.ok(Math.abs(report.reloaded.font - baseFont * 1.3) < 0.2, 'the choice comes back after a reload');
    assert.equal(report.garbage.font, baseFont, 'an unknown stored value means standard');
    assert.equal(report.blocked.stored, 'blocked');
    assert.equal(report.blocked.font, baseFont, 'blocked storage: standard');
    assert.ok(Math.abs(report.blockedChosen.font - baseFont * 1.3) < 0.2, 'blocked storage: a choice still applies for this visit');
  });
}
test('sharing viewer: the reading page and the note panel share one text size within a visit (headless Chrome, 1280x800)', async t => {
  const scaleOf = sel => `getComputedStyle(document.querySelector('${sel}')).getPropertyValue('--vam-read-scale').trim() || '1'`;
  const checked = id => `document.querySelector('#${id} [aria-checked="true"]')?.dataset.scale ?? null`;
  const report = await bookPage(t, 'book-scale-shared', ['--book', 'map'], 1280, 800, async ({ evaluate, click }) => {
    const result = {};
    await evaluate(`document.querySelector('.vam-node[data-node-id="water"]').click()`);
    await click('.vam-inspector .vam-read-scale');
    await click('#vam-inspector-scale-menu [data-scale="1.3"]');
    await click('.vam-read-button');
    result.reading = await evaluate(scaleOf('.vam-read'));
    result.readingChecked = await evaluate(checked('vam-read-scale-menu'));
    await click('.vam-read .vam-read-scale');
    await click('#vam-read-scale-menu [data-scale="0.9"]');
    await click('.vam-read-map');
    result.panelOpen = await evaluate(`!document.querySelector('.vam-inspector').hidden`);
    result.panel = await evaluate(scaleOf('.vam-inspector'));
    result.panelChecked = await evaluate(checked('vam-inspector-scale-menu'));
    return result;
  });
  if (!report) return;
  assert.equal(report.reading, '1.3', 'a size picked in the panel is the reading size after switching to the book');
  assert.equal(report.readingChecked, '1.3', 'and the reading menu marks it');
  assert.equal(report.panelOpen, true, 'the panel is still open on the map');
  assert.equal(report.panel, '0.9', 'a size picked on the reading page is the panel size after switching back');
  assert.equal(report.panelChecked, '0.9');
});

test('sharing pages: every language menu says "Language" (a globe on narrow screens), is read once, and the bar stays one row (headless Chrome)', async t => {
  const translate = ['--translate', 'en,ja', '--content-language', 'zh-TW'];
  const state = sel => `(() => { const s = Array.from(document.querySelectorAll('${sel}')).pop(); const box = s.closest('.vam-lang-label');
    if (!box) return { word: 'no mark before the menu' };
    const shown = q => getComputedStyle(box.querySelector(q)).display !== 'none'; const bar = s.closest('.vam-toolbar, .vam-read-bar');
    return { font: getComputedStyle(s).fontSize, word: shown('.vam-lang-word') && box.querySelector('.vam-lang-word').textContent, globe: shown('.vam-lang-globe'),
      hidden: Array.from(box.children).filter(el => el !== s).every(el => el.getAttribute('aria-hidden') === 'true'),
      bar: bar ? Math.round(bar.getBoundingClientRect().height) : 0, overflow: document.documentElement.scrollWidth - innerWidth }; })()`;
  for (const [name, args, sel] of [['map', [], '.vam-language'], ['read', ['--book', 'read'], '.vam-read-lang'], ['atlas', ['--ebook', '--kind', 'atlas'], '.at-language'], ['ebook', ['--ebook'], '.eb-lang']])
    for (const [width, wide] of [[1280, true], [601, false], [320, false]]) {
      const report = await bookPage(t, `language-word-${name}-${width}`, [...args, ...translate], width, 700, async ({ evaluate }) => evaluate(state(sel)));
      if (!report) return;
      const seen = `${name} ${width}: ${JSON.stringify(report)}`;
      // The picture book's and the atlas's bars have the room for the word down to 361px; the map's and the reading page's down to 761px.
      const word = wide || (width > 360 && (name === 'ebook' || name === 'atlas'));
      assert.equal(report.word, word ? 'Language' : false, seen);
      assert.equal(report.globe, !word, seen);
      // The menu's own letters stay the size they had before the word came.
      assert.equal(report.font, { map: '13px', read: '13px', ebook: '15px', atlas: width > 700 ? '21px' : '18px' }[name], seen);
      assert.ok(report.hidden, `the menu alone has a name for a screen reader, ${seen}`);
      assert.ok(report.bar <= 58 && report.overflow <= 0, `one row, ${seen}`);
    }
});
