// Sharing viewer suite, part 2 of 3 (fixtures and helpers: tests/support-sharing-viewer.cjs).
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


// topic-links P3: the viewer has its own http(s) check (no plugin import); it must agree with the plugin on the shared cases.
test('sharing viewer links: viewerLinkHref and normalizeTopicLink accept and refuse the same cases', () => {
  const cases = JSON.parse(read('tests/fixtures/topic-link-cases.json'));
  for (const bad of [...cases.rejected, 3, null, undefined, {}, [], ['https://example.com'], true]) {
    assert.equal(viewerDetail.viewerLinkHref(bad), null, `viewer refuses ${JSON.stringify(bad)?.slice(0, 40)}`);
    assert.equal(topicLinks.normalizeTopicLink(bad), null);
  }
  for (const [input, href] of cases.accepted) {
    assert.equal(viewerDetail.viewerLinkHref(input), href);
    assert.equal(topicLinks.normalizeTopicLink(input), href);
  }
  assert.deepEqual(plain(viewerDetail.viewerLinksOf(['javascript:x', 'https://a.example/p', 'HTTPS://A.example/p', 'https://b.example:81/'])), [{ href: 'https://a.example/p', host: 'a.example' }, { href: 'https://b.example:81/', host: 'b.example:81' }]);
  assert.deepEqual(plain(viewerDetail.viewerLinksOf('https://a.example/')), [], 'a non-list reads as nothing');
  assert.equal(viewerDetail.viewerLinksOf(Array.from({ length: 30 }, (_, i) => `https://e${i}.example/`)).length, 20);
});

test('sharing viewer links: linkRow builds anchors with rel/referrer, host as text, and nothing for tampered values', () => {
  const makeEl = tag => ({ tag, attrs: {}, children: [], className: '', textContent: '', setAttribute(k, v) { this.attrs[k] = v; }, append(...c) { this.children.push(...c); } });
  const doc = { createElement: makeEl };
  const ui = { linksLabel: 'Links: {0}', linkOpen: 'Open link: {0}' };
  assert.equal(viewerDetail.linkRow(doc, ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' \tjavascript:x', 'data:text/html,x', 3, null, 'https://u:p@h.example/', 'https://x.example/' + 'a'.repeat(2100)], ui), null);
  assert.equal(viewerDetail.linkRow(doc, undefined, ui), null);
  const row = viewerDetail.linkRow(doc, ['javascript:x', 'https://a.example/p?q=1', 'http://b.example:8080/'], ui);
  assert.equal(row.children.length, 2);
  const [first, second] = row.children;
  assert.equal(first.tag, 'a');
  assert.equal(first.attrs.href, 'https://a.example/p?q=1');
  assert.equal(first.attrs.target, '_blank');
  assert.equal(first.attrs.rel, 'noopener noreferrer');
  assert.equal(first.attrs.referrerpolicy, 'no-referrer');
  assert.equal(first.textContent, 'a.example');
  assert.equal(second.textContent, 'b.example:8080');
  assert.equal(row.attrs['aria-label'], 'Links: a.example, b.example:8080');
  assert.equal(first.attrs['aria-label'], 'Open link: a.example');
});

test('sharing viewer links: link text exists in every language and the viewer imports no new module', () => {
  for (const lang of ['en', 'zh-TW', 'zh-CN', 'ja', 'ko', 'es']) {
    const ui = text.shareViewerUiFor(lang) ?? dictionaries.SHARE_VIEWER_UI_EXTRA[lang];
    assert.match(ui.linksLabel, /\{0\}/, `${lang}.linksLabel`);
    assert.match(ui.linkOpen, /\{0\}/, `${lang}.linkOpen`);
  }
  assert.equal(text.shareViewerUiFor('zh-TW').linksLabel, '網址：{0}');
  assert.equal(/from\s+["'][^"']*topic-links["']/.test(read('experiences/sharing/viewer/detail.ts') + read('experiences/sharing/viewer/main.ts')), false, 'the viewer sources do not import topic-links');
});

test('sharing viewer card-height: a short card keeps its title and loses the summary first, with a cover in between (headless Chrome, flex shrink order)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-card-height-'));
  try {
    const data = payload();
    data.nodes[0].height = 80;
    data.nodes[0].title = 'Short title';
    data.nodes[0].summary = 'A long summary that needs several lines of the card to be shown completely, one two three four five six seven eight nine ten eleven twelve.';
    const out = path.join(directory, 'height.html');
    fs.writeFileSync(out, html.renderShareHtml(data, text.shareViewerUiFor('en')));
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      return evaluate(`(() => {
        const card = document.querySelector('[data-node-id="${data.nodes[0].id}"]');
        const size = el => ({ h: el.offsetHeight, scroll: el.scrollHeight });
        const before = { title: size(card.querySelector('h3')), summary: size(card.querySelector('p')) };
        // The plugin draws a cover frame between title and summary; the viewer has none, so stand one in to check the order.
        const cover = document.createElement('div');
        cover.className = 'vam-card-cover';
        cover.style.height = '96px';
        card.querySelector('h3').after(cover);
        return { clipped: card.classList.contains('is-clipped'), cardHeight: card.offsetHeight, before, title: size(card.querySelector('h3')), summary: size(card.querySelector('p')), cover: size(cover), fade: getComputedStyle(card.querySelector('.vam-card-fade')).display, more: getComputedStyle(card.querySelector('.vam-card-more')).display };
      })()`);
    });
    assert.equal(report.clipped, true);
    assert.equal(report.cardHeight, 80);
    assert.equal(report.before.summary.h, 0, 'the summary is the first to shrink, down to nothing');
    console.log(JSON.stringify(report)); // At the 80px minimum the header and padding leave about one line, so the title may be partly cut, but it is the last thing to go.
    assert.ok(report.before.title.h > 0, 'the title is still visible');
    // A real cover frame is 96px: at 80px the header and the title leave no room for it, so the cover goes to nothing before the title gives up anything.
    assert.equal(report.cover.h, 0, 'the cover shrinks before the title');
    assert.ok(report.title.h > 0, 'the title is still visible with a cover present');
    assert.equal(report.summary.h, 0);
    assert.notEqual(report.fade, 'none');
    assert.notEqual(report.more, 'none');
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

test('sharing viewer text-then-topic: topics after a text block hang from it, clear of it on open, fold and Auto layout (headless Chrome)', async t => {
  const candidates = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].filter(Boolean);
  const chrome = candidates.find(file => fs.existsSync(file));
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-after-'));
  try {
    const data = levelOnePayload();
    // heat has a text block with two topics after it (and a child of the first), plus its two ordinary children.
    const base = { x: 0, y: 0, collapsed: false, status: 'idea', summary: '' };
    // A second block on the same topic has no topic after it, but must not be left for the followers to land on.
    data.textNodes = [
      { id: 'lead', parentId: 'heat', text: 'A lead-in note that is fairly long for a block', x: 600, y: 80 },
      { id: 'aside', parentId: 'heat', text: 'An aside that follows no topic', x: 600, y: 140 }
    ];
    data.nodes.push(
      // Folded as saved (the viewer used to fold it by opening at level 1): the test opens it by hand.
      { ...base, id: 'after1', parentId: 'heat', afterTextId: 'lead', title: 'After one', collapsed: true },
      { ...base, id: 'after2', parentId: 'heat', afterTextId: 'lead', title: 'After two' },
      { ...base, id: 'after1kid', parentId: 'after1', title: 'After one child' },
      // A link to a block on another parent is ignored: this one stays an ordinary child of heat.
      { ...base, id: 'stray', parentId: 'heat', afterTextId: 'lead-on-water', title: 'Stray' }
    );
    const source = path.join(directory, 'payload.json');
    fs.writeFileSync(source, JSON.stringify(data));
    const out = path.join(directory, 'after.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en', '--payload', source], { cwd: root });
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const snapshot = `(() => {
        const box = e => ({ x: e.offsetLeft, y: e.offsetTop, w: e.offsetWidth, h: e.offsetHeight });
        const cards = Object.fromEntries([...document.querySelectorAll('.vam-node')].map(c => [c.dataset.nodeId, box(c)]));
        const texts = [...document.querySelectorAll('.vam-text-node')].map(box);
        const rects = [...Object.entries(cards).map(([id, r]) => ({ id, ...r })), ...texts.map((r, i) => ({ id: 'text' + i, ...r }))];
        const hits = [];
        rects.forEach((a, i) => rects.slice(i + 1).forEach(b => { if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) hits.push(a.id + '/' + b.id); }));
        const edges = [...document.querySelectorAll('.vam-edge')].map(p => p.getAttribute('d'));
        return { cards, texts, hits, edges };
      })()`;
      await wait(600);
      await evaluate(`document.querySelector('[data-node-id="heat"] .vam-collapse-button')?.click()`);
      await wait(300);
      await evaluate(`document.querySelector('[data-node-id="after1"] .vam-collapse-button')?.click()`);
      await wait(300);
      const opened = await evaluate(snapshot);
      await evaluate(`document.querySelector('.vam-layout-button').click()`);
      await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(b => b.textContent === 'Auto layout')?.click()`);
      await wait(300);
      const auto = await evaluate(snapshot);
      await evaluate(`document.querySelector('[data-node-id="heat"] .vam-collapse-button')?.click()`);
      await wait(300);
      const folded = await evaluate(snapshot);
      return { opened, auto, folded };
    });
    for (const [name, shot] of [['open', report.opened], ['Auto layout', report.auto]]) {
      assert.equal(shot.texts.length, 2, `${name}: both blocks are drawn`);
      const text = shot.texts[0];
      assert.deepEqual(shot.hits, [], `${name}: nothing overlaps`);
      for (const id of ['after1', 'after2']) {
        assert.ok(shot.cards[id].x >= text.x + text.w, `${name}: ${id} sits after the block (x ${shot.cards[id].x} vs block end ${text.x + text.w})`);
        assert.ok(shot.edges.some(d => d.startsWith(`M ${text.x + text.w} `)), `${name}: a line leaves the block`);
      }
      assert.ok(shot.cards.after1kid.x > shot.cards.after1.x, `${name}: the child of a follower is further right`);
      assert.ok(Math.abs(shot.cards.stray.x - shot.cards.maillard.x) < 1, `${name}: the stray is in the column of heat's other children`);
    }
    assert.equal(report.folded.texts.length, 0, 'folding heat hides the block');
    assert.equal(report.folded.cards.after1, undefined, 'and the topics after it');
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

test('sharing viewer images: image-data keeps only what a viewer may draw (assets, frame, size, position, anchors, links)', () => {
  const good = pngDataUri(2, 1, [1, 2, 3]);
  const assets = { ok: good, web: 'https://example.com/x.png', script: 'javascript:alert(1)', text: 'data:text/html,<b>x</b>', number: 5 };
  assert.equal(imageData.assetSource(assets, 'ok'), good);
  for (const key of ['web', 'script', 'text', 'number', 'absent', '__proto__', 'toString', null, 7]) assert.equal(imageData.assetSource(assets, key), undefined, String(key));
  // Cover: asset must be a data:image entry; a look that is not valid becomes the default look (frame -> whole picture).
  assert.equal(imageData.readCover({ asset: 'web' }, assets), undefined);
  assert.equal(imageData.readCover(null, assets), undefined);
  assert.deepEqual(plain(imageData.readCover({ asset: 'ok' }, assets)), { asset: 'ok', src: good, frame: null, size: 1, position: 'top' });
  assert.deepEqual(plain(imageData.readCover({ asset: 'ok', frame: [0.1, 0.2, 0.5, 0.6], size: 0.5, position: 'left' }, assets)), { asset: 'ok', src: good, frame: { x: 0.1, y: 0.2, w: 0.5, h: 0.6 }, size: 0.5, position: 'left' });
  for (const frame of [[2, 2, 5, 5], [0, 0, 0, 1], [0.6, 0, 0.6, 1], [-0.1, 0, 0.5, 0.5], [0, 0, 1], ['0', 0, 1, 1], [null, 0, 1, 1], [NaN, 0, 1, 1], 'x', {}]) assert.equal(imageData.readCover({ asset: 'ok', frame }, assets).frame, null, JSON.stringify(frame));
  for (const size of [0.1, 1.5, NaN, '0.5', null]) assert.equal(imageData.readCover({ asset: 'ok', size }, assets).size, 1, String(size));
  for (const position of ['top', 'weird', 5, null]) assert.equal(imageData.readCover({ asset: 'ok', position }, assets).position, 'top', String(position));
  // Images: bad numbers drop the picture or the anchor, positions are clamped, links need both ends.
  const topics = new Set(['t1', 't2']);
  const read = raw => plain(imageData.readImages(raw, topics, assets));
  assert.deepEqual(read(undefined), []);
  assert.deepEqual(read({}), []);
  const base = { id: 'p', x: 1, y: 2, w: 100, h: 50, anchors: [] };
  assert.equal(read([{ ...base, x: null }, { ...base, w: 0 }, { ...base, h: -5 }, { ...base, y: '2' }, { ...base, id: '' }, { ...base, x: 1e9 }, null, 'x']).length, 0);
  assert.equal(read([base, base]).length, 1, 'a repeated id is drawn once');
  const [image] = read([{ ...base, asset: 'web', note: '  <img src=x onerror=1>\n two ', anchors: [
    { id: 'a1', x: 0.25, y: 0.75, note: 'N' }, { id: 'a2', x: 5, y: -3 }, { id: 'a3', x: null, y: 0.5 }, { id: 'a4', x: 'x', y: 1 }, { id: 'a1', x: 0.1, y: 0.1 }, { id: '', x: 0, y: 0 }
  ], links: [
    { anchor: 'a1', topic: 't1', ring: true }, { anchor: 'a1', topic: 't1' }, { anchor: 'a2', topic: 'gone' }, { anchor: 'gone', topic: 't2' }, { anchor: 'a3', topic: 't2' }, { anchor: 'a2', topic: 't2', ring: 'yes' }, 'x'
  ] }]);
  assert.equal(image.src, undefined, 'a web address is not a picture');
  assert.equal(image.note, '<img src=x onerror=1> two', 'the note stays a plain string');
  assert.deepEqual(image.anchors.map(a => [a.id, a.x, a.y, a.linked]), [['a1', 0.25, 0.75, true], ['a2', 1, 0, true]]);
  assert.deepEqual(image.links, [{ anchor: 'a1', topic: 't1', ring: true, description: '' }, { anchor: 'a2', topic: 't2', ring: false, description: '' }]);
  assert.equal(image.free, false, 'an image the file does not mark free is annotated, whatever it holds');
  assert.equal(read([{ ...base, free: true }])[0].free, true);
  for (const free of [1, 'true', {}, null]) assert.equal(read([{ ...base, free }])[0].free, false, `free must be exactly true: ${JSON.stringify(free)}`);
  assert.equal(read([{ ...base, asset: 'web' }])[0].free, false, 'an old picture with no anchors, links or note stays annotated');
});

test('sharing viewer images: a root topic is kept only when it is a topic of the file, not free, and not already a picture\'s; anything else leaves an ordinary picture', () => {
  const topics = new Set(['t1', 't2', 'root']);
  const read = raw => plain(imageData.readImages(raw, topics, {}));
  const base = { id: 'p', x: 1, y: 2, w: 100, h: 50, anchors: [] };
  assert.equal(read([{ ...base, topic: 'root' }])[0].topic, 'root', 'a valid root is kept');
  assert.equal(read([base])[0].topic, undefined, 'an old payload without topic reads as before');
  for (const topic of ['ghost', '', 7, null, {}, ['root'], true, '__proto__', 'toString']) {
    const [image] = read([{ ...base, topic }]);
    assert.equal(image.topic, undefined, `dropped: ${JSON.stringify(topic)}`);
    assert.equal(image.free, false, 'the picture is shown as an ordinary annotated one (the old bar)');
    assert.equal(image.id, 'p');
  }
  assert.deepEqual(read([{ ...base, id: 'a', topic: 'root' }, { ...base, id: 'b', topic: 'root' }, { ...base, id: 'c', topic: 't1' }]).map(i => [i.id, i.topic]), [['a', 'root'], ['b', undefined], ['c', 't1']], 'a topic names one picture: the first');
  assert.equal(read([{ ...base, free: true, topic: 'root' }])[0].topic, undefined, 'a free picture has no root');
  assert.deepEqual(read([{ ...base, id: 'f', free: true, topic: 'root' }, { ...base, id: 'g', topic: 'root' }]).map(i => i.topic), [undefined, 'root'], 'a dropped claim does not take the topic from a later picture');
  assert.deepEqual(read([{ ...base, id: 'a', topic: 'root' }, { ...base, id: 'a', topic: 't1' }]).map(i => i.topic), ['root'], 'a repeated picture id does not take another topic');
});

test('sharing viewer image root: the bar is as wide as the picture and stands on its edge; no old bar; lines; fold; note; drag; both colour schemes (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-imgroot-', async (chrome, directory) => {
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, rootedPayload()), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const mouse = async (type, x, y) => send('Input.dispatchMouseEvent', type === 'mouseMoved' ? { type, x, y } : { type, x, y, button: 'left', clickCount: 1 });
      const result = {};
      await wait(600);
      result.opened = await evaluate(ROOTED_STATE);
      result.light = await evaluate(ROOTED_COLOURS);
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
      await wait(200);
      result.dark = await evaluate(ROOTED_COLOURS);
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
      // Selecting the root opens its note in the side panel (a press that does not move).
      const centre = await evaluate(`(() => { const r = document.querySelector('[data-node-id="rt"] .vam-card-title').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
      await mouse('mouseMoved', centre.x, centre.y); await mouse('mousePressed', centre.x, centre.y); await mouse('mouseReleased', centre.x, centre.y);
      await wait(300);
      result.panel = await evaluate(`({ hidden: document.querySelector('.vam-inspector').hidden, title: document.querySelector('.vam-inspector h3')?.textContent ?? null, selected: document.querySelector('[data-node-id="rt"]').classList.contains('is-selected') })`);
      // Dragging the bar moves the picture and the parts with it (the panel opening may have moved the view: find the bar again).
      const grip = await evaluate(`(() => { const r = document.querySelector('[data-node-id="rt"] .vam-card-title').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
      await mouse('mouseMoved', grip.x, grip.y); await mouse('mousePressed', grip.x, grip.y);
      // The first steps stay inside the bar (the card takes the pointer once the press has moved a few pixels), then it goes down.
      for (const [x, y] of [[10, 0], [30, 0], [60, 0], [60, 30], [60, 60]]) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: grip.x + x, y: grip.y + y, button: 'left' });
      await mouse('mouseReleased', grip.x + 60, grip.y + 60);
      await wait(300);
      result.dragged = await evaluate(ROOTED_STATE);
      // Folding the root hides the parts and their lines and keeps the picture.
      await evaluate(`document.querySelector('[data-node-id="rt"] .vam-collapse-button').click()`);
      await wait(400);
      result.folded = await evaluate(`({ nodes: [...document.querySelectorAll('.vam-node')].map(n => n.dataset.nodeId).sort(), picture: !!document.querySelector('.vam-canvas-image'), bar: !!document.querySelector('[data-node-id="rt"]'), dashed: document.querySelectorAll('.vam-image-part-line').length, edges: document.querySelectorAll('.vam-edges path.vam-edge').length, anchorLines: document.querySelectorAll('.vam-anchor-line').length })`);
      return result;
    });
    const { opened } = report;
    // The bar: as wide as the 720 px picture, 44 px high, flush on its top edge; no old bar.
    assert.deepEqual(plain({ x: opened.bar.x, w: opened.bar.w, h: opened.bar.h, bottom: opened.bar.y + opened.bar.h }), { x: 500, w: 720, h: 44, bottom: 400 });
    assert.deepEqual(plain({ x: opened.picture.x, y: opened.picture.y, w: opened.picture.w, h: opened.picture.h }), { x: 500, y: 400, w: 720, h: 480 });
    assert.match(opened.barClass, /is-image-root/);
    assert.equal(opened.title, 'Chart root');
    assert.equal(opened.oldBar, 0, 'the picture has no annotation bar of its own');
    // Lines: one dashed line (the part without an anchor) from the middle of the lower edge; two anchor lines; one tree line (the root's parent); none for the anchored parts.
    assert.equal(opened.dashed.length, 1);
    assert.ok(Math.abs(opened.dashed[0][0] - (500 + 360)) <= 0.5 && Math.abs(opened.dashed[0][1] - (400 + 480)) <= 0.5, `the dashed line starts at the middle of the lower edge: ${opened.dashed[0].slice(0, 2)}`);
    assert.equal(opened.anchorLines, 2);
    assert.equal(opened.edges, 2, 'the root\'s parent line and the one dashed line; no tree line to a part that has an anchor');
    // Both colour schemes keep the bar readable.
    assert.equal(report.light.dark, false);
    assert.equal(report.dark.dark, true);
    for (const scheme of ['light', 'dark']) for (const name of ['title', 'count']) assert.ok(report[scheme][name] >= 4.5, `${scheme} ${name} contrast ${report[scheme][name]} (card ${report[scheme].bg})`);
    // Selecting the root opens its note.
    assert.equal(report.panel.hidden, false);
    assert.equal(report.panel.title, 'Chart root');
    assert.equal(report.panel.selected, true);
    // Dragging the bar: the picture and the parts move by the same distance, the bar stays on the picture.
    const { dragged } = report;
    const dx = dragged.picture.x - opened.picture.x, dy = dragged.picture.y - opened.picture.y;
    assert.ok(dx > 20 && dy > 10, `the picture moved (${dx}, ${dy})`);
    assert.deepEqual(plain([dragged.bar.x - opened.bar.x, dragged.bar.y - opened.bar.y]), [dx, dy], 'the bar moves with the picture');
    assert.deepEqual(plain([dragged.bar.w, dragged.bar.h, dragged.bar.y + dragged.bar.h]), [720, 44, dragged.picture.y], 'and stays flush on its top edge');
    for (const id of ['p1', 'p2', 'p3']) assert.deepEqual(plain([dragged.parts[id].x - opened.parts[id].x, dragged.parts[id].y - opened.parts[id].y]), [dx, dy], `${id} moves with the picture`);
    assert.equal(dragged.dashed.length, 1);
    assert.ok(Math.abs(dragged.dashed[0][0] - (dragged.picture.x + 360)) <= 0.5, 'the dashed line follows the picture');
    // Folding the root: parts and their lines go, the picture, the bar and the root's own parent line stay.
    assert.deepEqual(report.folded.nodes, ['rt', 'up']);
    assert.equal(report.folded.picture, true);
    assert.deepEqual(plain([report.folded.dashed, report.folded.anchorLines, report.folded.edges]), [0, 0, 1]);
  });
});

test('sharing viewer nested pictures: dragging the outer bar takes the inner picture, its root and parts; a card with the inner root below it moves alone (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-nested-', async (chrome, directory) => {
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, nestedPayload()), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const result = {};
      const drag = async selector => {
        const grip = await evaluate(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: grip.x, y: grip.y });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: grip.x, y: grip.y, button: 'left', clickCount: 1 });
        for (const [x, y] of [[10, 0], [30, 0], [60, 0], [60, 30], [60, 60]]) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: grip.x + x, y: grip.y + y, button: 'left' });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: grip.x + 60, y: grip.y + 60, button: 'left', clickCount: 1 });
        await wait(300);
      };
      await wait(600);
      result.opened = await evaluate(NESTED_STATE);
      await drag('[data-node-id="rt"] .vam-card-title');
      result.afterBar = await evaluate(NESTED_STATE);
      await drag('[data-node-id="p3"] .vam-card-title');
      result.afterCard = await evaluate(NESTED_STATE);
      return result;
    });
    const { opened, afterBar, afterCard } = report;
    assert.equal(opened.pics.length, 2);
    const shift = (a, b) => plain([b[0] - a[0], b[1] - a[1]]);
    const [dx, dy] = shift(opened.nodes.rt, afterBar.nodes.rt);
    assert.ok(dx > 20 && dy > 10, `the outer bar moved (${dx}, ${dy})`);
    for (const id of ['p1', 'p2', 'p3', 'ir', 'q1', 'q2']) assert.deepEqual(shift(opened.nodes[id], afterBar.nodes[id]), [dx, dy], `${id} moves with the outer picture`);
    for (const i of [0, 1]) assert.deepEqual(shift(opened.pics[i], afterBar.pics[i]), [dx, dy], `picture ${i} moves`);
    for (const id of ['up', 'side']) assert.deepEqual(afterBar.nodes[id], opened.nodes[id], `${id} stays`);
    assert.equal(afterBar.dashed.length, opened.dashed.length);
    assert.equal(afterBar.nan, 0);
    // A card with the inner root below it moves alone: neither the inner picture nor its root follows.
    const [cx, cy] = shift(afterBar.nodes.p3, afterCard.nodes.p3);
    assert.ok(cx > 20 && cy > 10, `the part moved (${cx}, ${cy})`);
    assert.deepEqual(afterCard.pics, afterBar.pics, 'no picture moves with a plain card');
    for (const id of ['rt', 'p1', 'p2', 'ir', 'q1', 'q2', 'side', 'up']) assert.deepEqual(afterCard.nodes[id], afterBar.nodes[id], `${id} stays`);
  });
});

test('image root bar: the title is not clipped (viewer and map stylesheet, 100% / 63% / 30%), a folded root shows its Expand button, the edge entry stands in the ring margin above the bar (headless Chrome)', async t => {
  await withChrome(t, 'vam-imgroot-title-', async (chrome, directory) => {
    const viewer = await dumpDomLight(chrome, directory, await pageOf(directory, rootedPayload()), 60000, async send => {
      await new Promise(resolve => setTimeout(resolve, 600));
      return (await send('Runtime.evaluate', { returnByValue: true, expression: TITLE_FIT })).result.value;
    });
    // The map's own rules (styles.css) around a card built like the view builds it: .vam-view > .vam-node.is-image-root > h3.vam-card-title.
    const page = scale => `<!doctype html><meta charset="utf-8"><style>${read('styles.css')}</style><body style="font:15px sans-serif"><div class="vam-view"><div class="vam-viewport ${scale < 0.6 || scale === 0.63 ? 'is-zoom-overview' : ''}" style="--vam-zoom:${scale}"><div class="vam-stage" style="position:absolute;left:0;top:0;transform-origin:0 0;transform:scale(${scale})"><div class="vam-node is-image-root has-fold" data-topic-kind="atomic" style="left:20px;top:60px;width:720px;height:44px"><h3 class="vam-card-title">背部肌肉 gypsy Ägypten</h3><div class="vam-node-header"><button class="vam-collapse-button is-collapsed">Expand 12</button></div><div class="vam-card-edge is-edge-up"><button class="vam-card-edge-button vam-card-edge-add">＋ Topic card</button></div></div></div></div></div>`;
    const reports = {};
    for (const scale of [1, 0.63, 0.3]) {
      const file = path.join(directory, `map-${scale}.html`);
      fs.writeFileSync(file, page(scale));
      reports[scale] = await dumpDomLight(chrome, directory, pathToFileURL(file).href, 60000, async send => {
        await new Promise(resolve => setTimeout(resolve, 300));
        const evaluate = async expression => (await send('Runtime.evaluate', { returnByValue: true, expression })).result.value;
        return { ...(await evaluate(TITLE_FIT)), ...(await evaluate(BAR_PARTS(scale))) };
      });
    }
    for (const [name, report] of [['viewer', viewer], ['map 100%', reports[1]], ['map 63% (zoomed-out tier)', reports[0.63]], ['map 30% (zoomed-out tier)', reports[0.3]]]) {
      assert.ok(report.client >= report.lineHeight, `${name}: ${TITLE_FIT_MESSAGE} (box ${report.client} px, line ${report.lineHeight} px)`);
      assert.ok(report.inside, `${name}: the title stays inside the bar`);
      assert.ok(report.scroll <= report.client, `${name}: ${TITLE_FIT_MESSAGE} (content ${report.scroll} px in a box of ${report.client} px)`);
      assert.equal(report.wrap, 'nowrap', `${name}: one line`);
      assert.equal(report.ellipsis, 'ellipsis', `${name}: a long title ends in an ellipsis`);
    }
    // A folded root keeps its "Expand n" button in the bar at every zoom, including the overview, and the title ends before it.
    for (const scale of [1, 0.63, 0.3]) {
      const report = reports[scale];
      assert.equal(report.foldVisible, 'visible', `zoom ${scale}: the folded sign is shown`);
      assert.ok(report.foldInside, `zoom ${scale}: the folded sign is inside the bar`);
      assert.ok(report.titleEndsBeforeFold, `zoom ${scale}: the title does not run under the folded sign`);
    }
    // The edge entry stands above the bar, inside the 64 px ring margin (20 px free above the 44 px bar; it reaches 2 px into the bar's top border), centred on the bar (at 100%).
    const pill = reports[1];
    assert.ok(pill.pillAbove <= 20.5 && pill.pillIntoBar <= 2.5, `the entry stays inside the margin above the bar (${pill.pillAbove} px above, ${pill.pillIntoBar} px into it, ${pill.pillHeight} px high)`);
    assert.ok(Math.abs(pill.pillMiddle) <= 1, 'and is centred on the bar');
    // It keeps its own size when the map is zoomed out (an ordinary entry grows by 1/zoom), so it stays inside the margin at 63% and 30% too.
    for (const scale of [0.63, 0.3]) assert.ok(reports[scale].pillAbove <= 20.5, `zoom ${scale}: the entry stays inside the margin above the bar (${reports[scale].pillAbove} px above, ${reports[scale].pillHeight} px high)`);
  });
});

test('sharing viewer image root: a payload with an unknown root, a missing root or missing parts draws no broken link (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-imgroot-bad-', async (chrome, directory) => {
    const variants = {
      unknown: data => { data.images[0].topic = 'ghost'; },
      noRoot: data => { data.nodes = data.nodes.filter(node => node.id !== 'rt').map(node => (node.parentId === 'rt' ? { ...node, parentId: null } : node)); },
      noParts: data => { data.nodes = data.nodes.filter(node => !['p1', 'p2', 'p3'].includes(node.id)); },
      oldFile: data => { delete data.images[0].topic; }
    };
    for (const [name, change] of Object.entries(variants)) {
      const data = rootedPayload();
      change(data);
      const report = await dumpDomLight(chrome, directory, await pageOf(directory, data, name), 60000, async send => {
        await new Promise(resolve => setTimeout(resolve, 600));
        return (await send('Runtime.evaluate', { returnByValue: true, expression: `({ oldBar: document.querySelectorAll('.vam-annotated-bar').length, roots: document.querySelectorAll('.is-image-root').length, dashed: document.querySelectorAll('.vam-image-part-line').length, anchorLines: document.querySelectorAll('.vam-anchor-line').length, pictures: document.querySelectorAll('.vam-canvas-image').length, nan: [...document.querySelectorAll('.vam-edges path')].filter(p => /NaN|undefined/.test(p.getAttribute('d'))).length })` })).result.value;
      });
      const expected = { unknown: [1, 0, 0, 2], noRoot: [1, 0, 0, 2], noParts: [0, 1, 0, 0], oldFile: [1, 0, 0, 2] }[name];
      assert.deepEqual([report.oldBar, report.roots, report.dashed, report.anchorLines], expected, name);
      assert.deepEqual([report.pictures, report.nan], [1, 0], `${name}: the picture is drawn and no line is broken`);
    }
  });
});

test('sharing viewer images: the --vam-* only exception does not let an ordinary .vam-view declaration through', () => {
  assert.equal(onlyVamCustomProperties('.vam-view, .vam-stage { --vam-space-1: 4px; --vam-surface: var(--background-primary); }'), true);
  assert.equal(onlyVamCustomProperties('.vam-view, .vam-stage { --vam-space-1: 4px; color: red; }'), false);
  assert.equal(onlyVamCustomProperties('.vam-view { color: red; }'), false);
  assert.equal(onlyVamCustomProperties('.vam-view { --other-token: 1px; }'), false);
});

test('sharing viewer images: only the picture, bar and anchor rules of the map are taken from .vam-view; the viewer stylesheet lets a press pan', async () => {
  const tools = await cssTools;
  const styles = read('styles.css');
  const rules = tools.extractViewerRules(styles).flatMap(item => item.rules);
  const viewRules = rules.filter(rule => /^(?:\.theme-dark\s+)?\.vam-view\b/.test(rule));
  assert.ok(viewRules.length >= 10, 'the annotated image, bar and anchor rules are in');
  for (const rule of viewRules.filter(rule => !onlyVamCustomProperties(rule))) assert.match(rule, /^(?:\.theme-dark\s+)?\.vam-view\s+\.(?:vam-canvas-image|vam-annotated|vam-anchor)/, `an unrelated .vam-view rule was taken: ${rule.slice(0, 80)}`);
  for (const start of ['.vam-view .vam-canvas-image.is-annotated {', '.vam-view .vam-annotated-bar {', '.vam-view .vam-anchor {', '.vam-view .vam-anchor.is-linked {']) assert.ok(viewRules.some(rule => rule.startsWith(start)), `${start} must be taken`);
  // No rule that begins with another .vam-view descendant (placing mode, crosshair of the editor) is taken, and every card rule is still the same text.
  assert.ok(!rules.some(rule => /\.vam-view\s+\.is-placing/.test(rule)));
  // The one other .vam-view rule is the design-token rule (V3.3 P1.1): its .vam-stage selector is how the viewer gets the tokens.
  const css = read('experiences/sharing/viewer/viewer.css');
  assert.match(css, /\.vam-view \.vam-canvas-image \{[^}]*cursor: inherit/);
  assert.match(css, /\.vam-view \.vam-canvas-image img \{ pointer-events: none/);
  assert.equal(bundle.SHARE_VIEWER_CSS.includes('vam-anchor-line'), true);
});

test('sharing viewer images: new interface text exists in every language and the line rules are shared with the map view', () => {
  for (const lang of ['en', 'zh-TW', 'zh-CN', 'ja', 'ko', 'es']) {
    const ui = text.shareViewerUiFor(lang) ?? dictionaries.SHARE_VIEWER_UI_EXTRA[lang];
    const extra = dictionaries.SHARE_VIEWER_UI_EXTRA[lang] ?? ui;
    for (const source of [ui, extra]) {
      for (const key of ['annotatedImage', 'annotatedAnchors', 'anchorNamed', 'anchorUnnamed']) assert.ok(typeof source[key] === 'string' && source[key].trim(), `${lang}.${key}`);
      assert.match(source.annotatedAnchors, /\{0\}/, `${lang}.annotatedAnchors`);
      assert.match(source.anchorNamed, /\{0\}/, `${lang}.anchorNamed`);
    }
  }
  assert.equal(text.shareViewerUiFor('zh-TW').annotatedImage, '標註圖');
  // The tree-line rules (direction per branch, line kind, depth) live in one module that the map view imports, so the two cannot drift.
  const view = read('experiences/visual-map/view.ts');
  assert.match(view, /from "\.\/tree-edge-rules"/);
  for (const name of ['branchDirectionResolver', 'lineKind', 'depthOf']) {
    assert.equal(new RegExp(`^function ${name}\\b`, 'm').test(view), false, `${name} is no longer defined in view.ts`);
    assert.match(read('experiences/visual-map/tree-edge-rules.ts'), new RegExp(`export function ${name}\\b`));
  }
});

test('tree edge depth resolver shares a lazy index and preserves missing, text and cyclic parent rules', () => {
  const { depthOf, treeDepthResolver } = load('experiences/visual-map/tree-edge-rules.ts');
  const nodes = [
    { id: 'root', parentId: null },
    { id: 'child', parentId: 'root' },
    { id: 'text-child', parentId: 'child', afterTextId: 'text' },
    { id: 'orphan', parentId: 'missing' },
    { id: 'cycle-a', parentId: 'cycle-b' },
    { id: 'cycle-b', parentId: 'cycle-a', afterTextId: 'text' }
  ];
  const ids = [...nodes.map(n => n.id), 'missing'];
  const expected = ids.map(id => depthOf(nodes, id));
  const map = nodes.map.bind(nodes);
  let scans = 0;
  nodes.map = (...args) => { scans++; return map(...args); };
  const resolve = treeDepthResolver(nodes);
  assert.equal(scans, 0);
  for (let pass = 0; pass < 2; pass++) assert.deepEqual(ids.map(resolve), expected);
  assert.equal(scans, 1);
  const indexed = treeDepthResolver(nodes, new Map(nodes.map(n => [n.id, n])));
  const before = scans;
  assert.deepEqual(ids.map(indexed), expected);
  assert.equal(scans, before, 'viewer can reuse its existing node index');
});

test('sharing viewer images: a file with no pictures, covers or layout draws none of them (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-noimg-', async (chrome, directory) => {
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, payload()), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      return evaluate(`({ images: document.querySelectorAll('.vam-canvas-image').length, layer: document.querySelectorAll('.vam-canvas-items').length, covers: document.querySelectorAll('.vam-card-cover, .vam-card-side').length, lines: document.querySelectorAll('.vam-anchor-line').length, anchors: document.querySelectorAll('.vam-anchor').length, stage: document.querySelector('.vam-stage').className })`);
    });
    assert.deepEqual(report, { images: 0, layer: 0, covers: 0, lines: 0, anchors: 0, stage: 'vam-stage vam-view' });
  });
});

test('sharing viewer images: opening keeps every saved place and fold, draws the picture and anchors where the map does, and expanding does not stack cards (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-ring-', async (chrome, directory) => {
    const data = ringPayload();
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const result = {};
      await wait(500);
      result.opened = await evaluate(BOXES);
      result.t1 = await evaluate(`document.querySelector('[data-node-id="t1"]').getAttribute('aria-expanded')`);
      result.picture = await evaluate(`(() => { const el = document.querySelector('.vam-canvas-image'); const v = document.querySelector('.vam-viewport').getBoundingClientRect(); const r = el.getBoundingClientRect(); const bar = el.querySelector('.vam-annotated-bar').getBoundingClientRect(); const img = el.querySelector('img'); return { classes: el.className, role: el.getAttribute('role'), label: el.getAttribute('aria-label'), pill: el.querySelector('.vam-annotated-pill').textContent, note: el.querySelector('.vam-annotated-note').textContent, count: el.querySelector('.vam-annotated-count').textContent, src: img?.src.slice(0, 22), missing: el.classList.contains('is-missing'), inView: r.left >= v.left - 1 && r.right <= v.right + 1 && r.top >= v.top - 1 && r.bottom <= v.bottom + 1, barInView: bar.top >= v.top - 1, overStage: !!el.closest('.vam-stage.vam-view'), layerZ: getComputedStyle(el.parentElement).zIndex }; })()`);
      result.anchors = await evaluate(`[...document.querySelectorAll('.vam-anchor')].map(a => ({ id: a.dataset.anchorId, left: a.style.left, top: a.style.top, linked: a.classList.contains('is-linked'), label: a.getAttribute('aria-label'), tip: a.querySelector('.vam-anchor-tip-note')?.textContent ?? null, tipChildren: a.querySelector('.vam-anchor-tip-note')?.children.length ?? null, tag: a.tagName }))`);
      result.lines = await evaluate(`[...document.querySelectorAll('.vam-anchor-line')].map(p => p.getAttribute('d'))`);
      // A press on the picture pans the canvas (it is not an obstacle); a press on an anchor does not; the picture never moves.
      const centre = await evaluate(`(() => { const r = document.querySelector('.vam-canvas-image').getBoundingClientRect(); return { x: r.left + r.width * 0.35, y: r.top + r.height * 0.3 }; })()`);
      const drag = async from => {
        const before = await evaluate('document.querySelector(".vam-stage").style.transform');
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...from });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...from, button: 'left', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + 40, y: from.y + 25, button: 'left' });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: from.x + 40, y: from.y + 25, button: 'left', clickCount: 1 });
        return (await evaluate('document.querySelector(".vam-stage").style.transform')) !== before;
      };
      result.panFromPicture = await drag(centre);
      result.pictureAfterPan = await evaluate(`(() => { const e = document.querySelector('.vam-canvas-image'); return [e.offsetLeft, e.offsetTop]; })()`);
      const dot = await evaluate(`(() => { const r = document.querySelector('.vam-anchor[data-anchor-id="a4"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      result.panFromAnchor = await drag(dot);
      // Expand the folded topic: the arrangement of the map runs; nothing lands on anything else.
      await evaluate(`document.querySelector('[data-node-id="t1"] .vam-collapse-button').click()`);
      await wait(400);
      result.expanded = await evaluate(BOXES);
      result.lineCountAfter = await evaluate(`document.querySelectorAll('.vam-anchor-line').length`);
      return result;
    });
    // Opening: nothing was arranged or folded; offsetLeft/Top are the saved x/y.
    for (const node of data.nodes.filter(node => !['c1', 'c2'].includes(node.id))) assert.deepEqual(plain({ x: report.opened.cards[node.id].x, y: report.opened.cards[node.id].y }), { x: node.x, y: node.y }, `${node.id} stays where it was saved`);
    assert.deepEqual(Object.keys(report.opened.cards).sort(), ['t1', 't2', 't3'], 'the folded topic keeps its children hidden');
    assert.equal(report.t1, 'false', 'the saved fold is kept (no expand-to-level-1)');
    assert.deepEqual(plain({ x: report.opened.pictures.img1.x, y: report.opened.pictures.img1.y, w: report.opened.pictures.img1.w, h: report.opened.pictures.img1.h }), { x: 500, y: 400, w: 400, h: 300 });
    assert.equal(report.picture.classes, 'vam-canvas-image is-annotated');
    assert.equal(report.picture.role, 'group');
    assert.equal(report.picture.label, 'Annotated image: Beef chart');
    assert.deepEqual([report.picture.pill, report.picture.note, report.picture.count], ['Annotated image', 'Beef chart', '4 anchors']);
    assert.equal(report.picture.src, 'data:image/png;base64,', 'the picture comes from assets');
    assert.equal(report.picture.missing, false);
    assert.equal(report.picture.inView, true, 'the first view includes the picture');
    assert.equal(report.picture.barInView, true, 'and the bar above it');
    assert.equal(report.picture.overStage, true);
    assert.equal(report.picture.layerZ, '-1', 'the picture paints behind the cards');
    assert.deepEqual(report.anchors.map(a => [a.id, a.left, a.top, a.linked, a.tag]), [['a1', '20%', '50%', true, 'BUTTON'], ['a2', '80%', '50%', true, 'BUTTON'], ['a3', '50%', '10%', true, 'BUTTON'], ['a4', '50%', '90%', false, 'BUTTON']]);
    assert.equal(report.anchors[3].tip, 'Fat <b>x</b>', 'an anchor note is shown as text');
    assert.equal(report.anchors[3].tipChildren, 0, 'and creates no element');
    assert.equal(report.anchors[3].label, 'Anchor: Fat <b>x</b>');
    assert.equal(report.anchors[0].label, 'Anchor (no note)');
    // A line per link, straight into the middle of the card's edge that faces the picture (ring card), starting on the picture.
    assert.equal(report.lines.length, 3);
    const edgeOf = (id, side) => { const c = report.opened.cards[id]; return side === 'right' ? [c.x + c.w, c.y + c.h / 2] : side === 'left' ? [c.x, c.y + c.h / 2] : [c.x + c.w / 2, c.y + c.h]; };
    const wanted = [edgeOf('t1', 'right'), edgeOf('t2', 'left'), edgeOf('t3', 'bottom')];
    report.lines.forEach((d, index) => {
      const m = d.match(/^M (\S+) (\S+) L (\S+) (\S+)$/);
      assert.ok(m, `a straight line: ${d}`);
      assert.deepEqual([Number(m[3]), Number(m[4])], wanted[index], `line ${index} ends on the facing edge`);
      const img = report.opened.pictures.img1;
      assert.ok(Number(m[1]) >= img.x - 1 && Number(m[1]) <= img.x + img.w + 1 && Number(m[2]) >= img.y - 1 && Number(m[2]) <= img.y + img.h + 1, `line ${index} starts on the picture`);
    });
    assert.equal(report.panFromPicture, true, 'a press on the picture pans the canvas');
    assert.deepEqual(report.pictureAfterPan, [500, 400], 'the picture cannot be dragged');
    assert.equal(report.panFromAnchor, false, 'a press on an anchor does not pan');
    // Expanding: the children are there, and no card stands on another card or on the picture.
    assert.deepEqual(Object.keys(report.expanded.cards).sort(), ['c1', 'c2', 't1', 't2', 't3']);
    assert.deepEqual(report.expanded.hits, [], 'expanding does not stack cards');
    assert.equal(report.lineCountAfter, 3);
  });
});

test('sharing viewer layout: the map\'s direction decides the tree lines and "Auto layout", and opening does not arrange (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-direction-', async (chrome, directory) => {
    const data = payload();
    data.layout = { direction: 'down', spacing: 'compact' };
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      await wait(500);
      const result = {};
      result.opened = await evaluate(`(() => { const r = ${BOXES}; return { cards: r.cards, edges: [...document.querySelectorAll('.vam-edge')].map(p => p.getAttribute('d')) }; })()`);
      await evaluate(`document.querySelector('.vam-layout-button').click()`);
      await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(b => b.textContent === 'Auto layout')?.click()`);
      await wait(300);
      result.auto = await evaluate(`(() => { const r = ${BOXES}; return { cards: r.cards, hits: r.hits, edges: [...document.querySelectorAll('.vam-edge')].map(p => p.getAttribute('d')) }; })()`);
      return result;
    });
    for (const node of data.nodes) assert.deepEqual(plain({ x: report.opened.cards[node.id].x, y: report.opened.cards[node.id].y }), { x: node.x, y: node.y }, `${node.id} is where it was saved`);
    // The first line runs from the bottom edge of the root to the top edge of its child (a "down" map), not the right-to-left curve of a "right" map.
    const root = report.opened.cards.root, heat = report.opened.cards.heat;
    assert.ok(report.opened.edges[0].startsWith(`M ${root.x + root.w / 2} ${root.y + root.h} `), report.opened.edges[0]);
    assert.ok(report.opened.edges[0].endsWith(`${heat.x + heat.w / 2} ${heat.y}`), report.opened.edges[0]);
    // Auto layout puts every child below its parent and nothing on anything else.
    for (const node of data.nodes.filter(node => node.parentId)) {
      const parent = report.auto.cards[node.parentId], child = report.auto.cards[node.id];
      assert.ok(child.y >= parent.y + parent.h, `${node.id} is below ${node.parentId} after Auto layout`);
    }
    assert.deepEqual(report.auto.hits, []);
    const rootAfter = report.auto.cards.root, heatAfter = report.auto.cards.heat;
    assert.ok(report.auto.edges[0].startsWith(`M ${rootAfter.x + rootAfter.w / 2} ${rootAfter.y + rootAfter.h} `));
    assert.ok(report.auto.edges[0].endsWith(`${heatAfter.x + heatAfter.w / 2} ${heatAfter.y}`));
  });
});

test('sharing viewer images: a picture that is not in the file is a grey placeholder with the note, hostile pictures, notes and numbers draw nothing unsafe (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-hostile-', async (chrome, directory) => {
    const data = payload();
    data.assets = { web: 'https://evil.example/x.png', js: 'javascript:window.__pwn=1', ok: pngDataUri(4, 3, [10, 20, 30]) };
    data.nodes = data.nodes.slice(0, 3);
    data.images = [
      { id: 'hostile', x: 300, y: 600, w: 300, h: 200, asset: 'web', note: '<img src=x onerror="window.__pwn=1"> secret/Vault/Path.png', anchors: [
        { id: 'in', x: 0.5, y: 0.5, note: '<script>window.__pwn=1</script>' }, { id: 'far', x: 5, y: -3 }, { id: 'nan', x: null, y: 0.5 }, { id: 'str', x: '0.2', y: 0.2 }
      ], links: [{ anchor: 'in', topic: 'heat' }, { anchor: 'in', topic: 'no-such-topic' }, { anchor: 'no-such-anchor', topic: 'heat' }, { anchor: 'nan', topic: 'heat' }] },
      { id: 'absent', x: 700, y: 600, w: 200, h: 100, asset: 'missing-key', anchors: [] },
      { id: 'proto', x: 1000, y: 600, w: 200, h: 100, asset: '__proto__', note: 'Proto', anchors: [] },
      { id: 'script', x: 1300, y: 600, w: 200, h: 100, asset: 'js', anchors: [] },
      { id: 'noasset', x: 1600, y: 600, w: 200, h: 100, note: 'Not included', anchors: [{ id: 'z', x: 0.1, y: 0.1 }] },
      { id: 'badbox', x: null, y: 0, w: 100, h: 100, asset: 'ok', anchors: [] }
    ];
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      await new Promise(resolve => setTimeout(resolve, 500));
      return evaluate(`({
        pictures: [...document.querySelectorAll('.vam-canvas-image')].map(e => ({ id: e.dataset.itemId, missing: e.classList.contains('is-missing'), img: e.querySelectorAll('img').length, name: e.querySelector('.vam-canvas-image-name')?.textContent ?? null, kids: [...e.querySelectorAll('*')].map(k => k.tagName.toLowerCase()).filter(tag => !['div', 'span', 'button', 'svg', 'path', 'circle'].includes(tag)) })),
        hostileAnchors: [...document.querySelectorAll('[data-item-id="hostile"] .vam-anchor')].map(a => [a.dataset.anchorId, a.style.left, a.style.top, a.querySelector('.vam-anchor-tip-note')?.textContent ?? null]),
        lines: document.querySelectorAll('.vam-anchor-line').length,
        injected: [typeof window.__pwn, document.querySelectorAll('script').length, document.querySelectorAll('.vam-canvas-items img, .vam-canvas-items script').length],
        requested: performance.getEntriesByType('resource').map(e => e.name).filter(name => /evil\.example/.test(name)),
        offsets: [...document.querySelectorAll('.vam-canvas-image')].map(e => [e.dataset.itemId, e.offsetLeft, e.offsetTop])
      })`);
    });
    assert.deepEqual(report.pictures.map(p => p.id), ['hostile', 'absent', 'proto', 'script', 'noasset'], 'the picture with a non-number place is dropped');
    for (const picture of report.pictures) {
      assert.equal(picture.missing, true, `${picture.id} is a placeholder`);
      assert.equal(picture.img, 0, `${picture.id} loads no image`);
      assert.deepEqual(picture.kids, [], `${picture.id} holds no unexpected element`);
    }
    const names = Object.fromEntries(report.pictures.map(p => [p.id, p.name]));
    assert.equal(names.hostile, '<img src=x onerror="window.__pwn=1"> secret/Vault/Path.png', 'the note is shown as text, exactly');
    assert.equal(names.absent, '[image not included]', 'no note: the "image not included" text, never a file name');
    assert.equal(names.proto, 'Proto');
    assert.equal(names.script, '[image not included]');
    assert.equal(names.noasset, 'Not included');
    assert.deepEqual(report.hostileAnchors, [['in', '50%', '50%', '<script>window.__pwn=1</script>'], ['far', '100%', '0%', null]], 'out-of-range numbers are clamped, non-numbers dropped, notes are text');
    assert.equal(report.lines, 1, 'only the link whose anchor and topic both exist is drawn');
    assert.deepEqual(report.injected, ['undefined', 3, 0], 'nothing ran, and the page has only its own three script blocks');
    assert.deepEqual(report.requested, [], 'a web address in assets is never requested');
    assert.deepEqual(report.offsets.slice(0, 2), [['hostile', 300, 600], ['absent', 700, 600]]);
  });
});

test('sharing viewer images: covers follow the map card (position, mask window, size), a bad look becomes the whole picture, an undecodable picture is dropped (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-cover-', async (chrome, directory) => {
    const data = payload();
    data.assets = { wide: pngDataUri(8, 4, [200, 50, 50]), tall: pngDataUri(2, 6, [50, 50, 200]), web: 'https://evil.example/x.png', broken: 'data:image/png;base64,AAAA' };
    const sum = 'A summary line';
    const ratio = value => Number(String(value).split('/')[0]);
    data.nodes = [
      { ...NODE_BASE, id: 'top', parentId: null, x: 80, y: 80, title: 'Top', summary: sum, cover: { asset: 'wide' } },
      { ...NODE_BASE, id: 'bottom', parentId: null, x: 440, y: 80, title: 'Bottom', summary: sum, cover: { asset: 'wide', position: 'bottom' } },
      { ...NODE_BASE, id: 'left', parentId: null, x: 800, y: 80, title: 'Left', summary: sum, cover: { asset: 'wide', position: 'left', size: 0.5 } },
      { ...NODE_BASE, id: 'right', parentId: null, x: 1160, y: 80, title: 'Right', summary: sum, cover: { asset: 'wide', position: 'right' } },
      { ...NODE_BASE, id: 'framed', parentId: null, x: 80, y: 500, title: 'Framed', summary: sum, cover: { asset: 'tall', frame: [0.5, 0, 0.5, 0.5] } },
      { ...NODE_BASE, id: 'badframe', parentId: null, x: 440, y: 500, title: 'Bad frame', summary: sum, cover: { asset: 'wide', frame: [2, 2, 5, 5], size: 7, position: 'diagonal' } },
      { ...NODE_BASE, id: 'web', parentId: null, x: 800, y: 500, title: 'Web', summary: sum, cover: { asset: 'web' } },
      { ...NODE_BASE, id: 'broken', parentId: null, x: 1160, y: 500, title: 'Broken', summary: sum, cover: { asset: 'broken', position: 'left' } },
      { ...NODE_BASE, id: 'plain', parentId: null, x: 1520, y: 500, title: 'Plain', summary: sum }
    ];
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      await new Promise(resolve => setTimeout(resolve, 800));
      return evaluate(`Object.fromEntries([...document.querySelectorAll('.vam-node')].map(card => {
        const frame = card.querySelector('.vam-card-cover'), win = card.querySelector('.vam-card-cover-window'), row = card.querySelector('.vam-card-side');
        const order = [...card.children].map(c => c.classList.contains('vam-card-cover') ? 'cover' : c.classList.contains('vam-card-side') ? 'side' : c.tagName === 'H3' ? 'title' : c.tagName === 'P' ? 'summary' : null).filter(Boolean);
        return [card.dataset.nodeId, {
          order, cls: card.className, frame: frame ? { cls: frame.className, aspect: frame.style.aspectRatio, width: frame.style.width, img: !!frame.querySelector('img') } : null,
          window: win ? { left: win.style.left, width: win.style.width, aspect: win.style.aspectRatio, img: ['width', 'height', 'left', 'top'].map(k => win.querySelector('img').style[k]) } : null,
          side: row ? [...row.children].map(c => c.className) : null, sideText: row ? [...row.querySelector('.vam-card-side-text').children].map(c => c.tagName) : null,
          rect: card.getBoundingClientRect().height > 0
        }];
      }))`);
    });
    assert.deepEqual(report.top.order, ['cover', 'title', 'summary']);
    assert.equal(report.top.frame.cls, 'vam-card-cover is-sized');
    assert.equal(ratio(report.top.frame.aspect), 2, 'the box takes the picture\'s shape (8 x 4)');
    assert.equal(report.top.window, null);
    assert.deepEqual(report.bottom.order, ['title', 'summary', 'cover']);
    assert.match(report.bottom.cls, /has-cover-bottom/);
    assert.deepEqual(report.left.order, ['side']);
    assert.match(report.left.cls, /has-cover-left/);
    assert.deepEqual(report.left.side, ['vam-card-cover is-sized', 'vam-card-side-text']);
    assert.deepEqual(report.left.sideText, ['H3', 'P']);
    assert.equal(report.left.frame.width, '50%', 'size 0.5 is the picture column width');
    assert.match(report.right.cls, /has-cover-right/);
    assert.deepEqual(report.right.side, ['vam-card-cover is-sized', 'vam-card-side-text']);
    // A mask: the picture sits in a window; the window and the picture are placed by percentages of the frame (same numbers as the map).
    assert.match(report.framed.frame.cls, /is-framed/);
    assert.deepEqual({ ...report.framed.window, aspect: undefined }, { left: '50%', width: '50%', aspect: undefined, img: ['200%', '200%', '-100%', '0%'] });
    assert.ok(Math.abs(ratio(report.framed.window.aspect) - 0.5 / (0.5 * 3)) < 1e-3, 'the window is as tall as the masked region of a 2 x 6 picture');
    // A look that does not hold up is the whole picture, at full size, on top.
    assert.deepEqual(report.badframe.order, ['cover', 'title', 'summary']);
    assert.doesNotMatch(report.badframe.frame.cls, /is-framed|is-resized/);
    assert.equal(report.badframe.window, null);
    // Not a data:image picture: no cover; a picture that cannot be decoded is taken out again, side row and class included.
    assert.equal(report.web.frame, null);
    assert.deepEqual(report.web.order, ['title', 'summary']);
    assert.equal(report.broken.frame, null);
    assert.deepEqual(report.broken.order, ['title', 'summary']);
    assert.doesNotMatch(report.broken.cls, /has-cover/);
    assert.equal(report.plain.frame, null);
  });
});

test('sharing viewer ring: the payload carries the map\'s card height for ring members only, and a map without a ring is unchanged', () => {
  const { ids, map, format, options, ringHeights } = ringFixture();
  const withHeights = format.buildSharePayload(map, {}, options(ringHeights));
  for (const node of withHeights.nodes) assert.equal(node.ringHeight, ids.includes(node.id) ? ringHeights[node.id] : undefined, node.id);
  const without = format.buildSharePayload(map, {}, options());
  assert.ok(without.nodes.every(node => !('ringHeight' in node)), 'no heights given: no key written');
  const plain = { ...map, canvasItems: undefined };
  delete plain.canvasItems;
  assert.equal(format.serializeShareJson(format.buildSharePayload(plain, {}, options())), format.serializeShareJson(format.buildSharePayload(plain, {}, options({}))));
  const bad = format.buildSharePayload(map, {}, options({ a: Number.NaN, b: -3, c: 1e9, d: 400.4 }));
  assert.deepEqual(bad.nodes.filter(node => 'ringHeight' in node).map(node => [node.id, node.ringHeight]), [['d', 400]]);
});

test('sharing viewer ring: expanding a ring root and Auto layout land the ring where the map puts it (headless Chrome)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const { ids, map, format, options, ringHeights, mapAfter } = ringFixture();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-ring-'));
  try {
    const payloadFile = path.join(directory, 'ring.json');
    fs.writeFileSync(payloadFile, JSON.stringify(format.buildSharePayload(map, {}, options(ringHeights))));
    const out = path.join(directory, 'ring.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en', '--payload', payloadFile], { cwd: root });
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => {
      const page = pageTools(send);
      const ringCards = () => page.evaluate(`Object.fromEntries(${JSON.stringify(ids)}.map(id => { const c = document.querySelector('[data-node-id="' + id + '"]'); return [id, c && [c.offsetLeft, c.offsetTop]]; }))`);
      const result = {};
      result.opened = await ringCards();
      await page.click('[data-node-id="a"] .vam-collapse-button');
      await settled(send, 400);
      result.expanded = await ringCards();
      result.childrenShown = await page.evaluate(`['a1', 'a2'].map(id => !!document.querySelector('[data-node-id="' + id + '"]'))`);
      // Auto layout from the menu, on the state the map would have after the same fold change.
      await page.click('.vam-layout-button');
      await page.evaluate(`Array.from(document.querySelectorAll('.vam-layout-menu button')).at(-1).click()`);
      await settled(send, 400);
      result.autoLaid = await ringCards();
      return result;
    });
    const positions = list => Object.fromEntries(ids.map(id => [id, (() => { const node = list.find(item => item.id === id); return [node.x, node.y]; })()]));
    assert.deepEqual(report.opened, positions(map.nodes), 'opening keeps the saved places');
    assert.deepEqual(report.childrenShown, [true, true]);
    assert.deepEqual(report.expanded, positions(mapAfter('a')), 'after expanding one root every ring card stays where the map leaves it');
    assert.deepEqual(report.autoLaid, positions(mapAfter('a')), 'Auto layout lands the ring where the map does');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('sharing viewer ring (real sample): expanding keeps the ring, the shape and the child row; level 1 uses the median row gap (headless Chrome)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const data = ringSample();
  assert.deepEqual([...new Set(data.nodes.map(node => node.ringHeight).filter(Boolean))].sort(), [353, 414, 425, 500]);
  assertRingSample(data, await runRingSample(data, driveRingSample));
});

test('sharing viewer ring (real sample): with the placeholder heights (271) the same checks fail (headless Chrome)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const data = ringSample(271);
  const report = await runRingSample(data, driveRingSample);
  assert.throws(() => assertRingSample(data, report), /expanded .* did not move/, 'a ring solved at 271 moves the ring');
});

test('sharing viewer fold R1: the first expand of covered children ends with no overlap once the covers load, and opening does not move cards (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-r1-', async (chrome, directory) => {
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, coverFoldPayload()), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      await wait(1000);
      const open = await evaluate(OVERLAPS);
      const sync = await evaluate(`(() => { document.querySelector('[data-node-id="a"] .vam-collapse-button').click(); return ${OVERLAPS}; })()`);
      await wait(1500);
      const settled = await evaluate(OVERLAPS);
      const sized = await evaluate(`[...document.querySelectorAll('.vam-card-cover')].map(c => c.classList.contains('is-sized'))`);
      return { open, sync, settled, sized };
    });
    const at = (shot, id) => shot.rects.find(r => r.id === id);
    assert.deepEqual([at(report.open, 'b').x, at(report.open, 'b').y, at(report.open, 'a').x, at(report.open, 'a').y], [320, 200, 320, 0], 'opening keeps the saved places');
    assert.equal(report.sized.length, 3);
    assert.ok(report.sized.every(Boolean), 'the covers are sized');
    assert.deepEqual(report.settled.hits, [], 'R1: nothing overlaps after the covers are sized');
  });
});

test('sharing viewer fold R3: after the reader folds or unfolds, a cover load does not fit the view away (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-r3-', async (chrome, directory) => {
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, coverFoldPayload()), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      await wait(1000);
      const before = await evaluate(ACT_THEN_SNAPSHOT('', ['a']));
      const sync = await evaluate(ACT_THEN_SNAPSHOT(`document.querySelector('[data-node-id="a"] .vam-collapse-button').click();`, ['a']));
      await wait(1500);
      return { before, sync, settled: await evaluate(ACT_THEN_SNAPSHOT('', ['a'])) };
    });
    assert.equal(report.sync.covers, 3, 'the click drew the three covers');
    assert.equal(report.sync.sized, 0, 'the snapshot is taken before any cover is sized, so the later load is what is tested');
    assert.equal(report.settled.sized, 3, 'the covers are sized afterwards');
    // The view may be shifted to keep the clicked card in place (R2-F1), but never refitted: a fit changes the scale.
    assert.equal(scaleOf(report.sync.transform), scaleOf(report.before.transform), 'the fold itself does not change the scale');
    assert.equal(scaleOf(report.settled.transform), scaleOf(report.sync.transform), 'a cover load does not change the scale (no fit)');
    const moved = Math.max(Math.abs(report.sync.rects.a.left - report.settled.rects.a.left), Math.abs(report.sync.rects.a.top - report.settled.rects.a.top));
    assert.ok(moved <= 1, `the clicked card keeps its place on screen: ${JSON.stringify(report)}`);
  });
});
