// Sharing viewer suite, part 2 of 4 (fixtures and helpers: tests/support-sharing-viewer.cjs; parts cut by measured time).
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
test('sharing viewer fold R2: the first click on a folded topic with text blocks leaves no overlap (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-r2-', async (chrome, directory) => {
    const data = levelOnePayload();
    data.textNodes = [
      { id: 'lead', parentId: 'heat', text: 'A lead-in note that is fairly long for a block', x: 600, y: 80 },
      { id: 'aside', parentId: 'heat', text: 'An aside that follows no topic', x: 600, y: 140 }
    ];
    data.nodes.push(
      { ...NODE_BASE, id: 'after1', parentId: 'heat', afterTextId: 'lead', title: 'After one' },
      { ...NODE_BASE, id: 'after2', parentId: 'heat', afterTextId: 'lead', title: 'After two' }
    );
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      await new Promise(resolve => setTimeout(resolve, 600));
      await evaluate(`document.querySelector('[data-node-id="heat"] .vam-collapse-button').click()`);
      return evaluate(OVERLAPS);
    });
    assert.equal(report.rects.filter(r => r.id.startsWith('text')).length, 2, 'both blocks are drawn');
    assert.deepEqual(report.hits, [], 'nothing overlaps right after the first click');
    const block = report.rects.find(r => r.id.startsWith('text'));
    for (const id of ['after1', 'after2']) assert.ok(report.rects.find(r => r.id === id).x >= block.x + block.w, `${id} sits after the block`);
  });
});
test('sharing viewer fold R2-F1: the clicked card and the selected card keep their place on screen when the covers load (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-f1-', async (chrome, directory) => {
    const run = async script => dumpDomLight(chrome, directory, await pageOf(directory, coverFoldPayload()), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      await wait(1000);
      return script(evaluate, wait);
    });
    const clicked = await run(async (evaluate, wait) => {
      const sync = await evaluate(`(() => { document.querySelector('[data-node-id="a"] .vam-collapse-button').click(); return ${SCREEN_RECT('a')}; })()`);
      await wait(1500);
      return { sync, settled: await evaluate(SCREEN_RECT('a')), sized: await evaluate(`[...document.querySelectorAll('.vam-card-cover')].every(c => c.classList.contains('is-sized'))`) };
    });
    assert.ok(clicked.sized, 'the covers are sized');
    assert.ok(drift(clicked.sync, clicked.settled) <= 1, `the clicked card stays put: ${JSON.stringify(clicked)}`);
    const selected = await run(async (evaluate, wait) => {
      const sync = await evaluate(`(() => { document.querySelector('[data-node-id="a"]').click(); [...document.querySelectorAll('.vam-subtopics button')].find(b => /A3/.test(b.textContent)).click(); return ${SCREEN_RECT('a3')}; })()`);
      await wait(1500);
      return { sync, settled: await evaluate(SCREEN_RECT('a3')), sel: await evaluate(`document.querySelector('.vam-node.is-selected')?.dataset.nodeId`) };
    });
    assert.equal(selected.sel, 'a3');
    assert.ok(drift(selected.sync, selected.settled) <= 1, `the selected card stays put: ${JSON.stringify(selected)}`);
  });
});
test('sharing viewer fold R2-F2: "Expand all" and "Level 3" still show every card after the covers load (headless Chrome; one card unfolded stays with R3)', async t => {
  await withChrome(t, 'vam-share-f2-', async (chrome, directory) => {
    for (const [label, item] of [['expand all', 1], ['level 3', 4]]) {
      const report = await dumpDomLight(chrome, directory, await pageOf(directory, coverFoldPayload(), label.replace(' ', '-')), 60000, async send => {
        const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
        await new Promise(resolve => setTimeout(resolve, 1000));
        await evaluate(MENU_ITEM(item));
        await new Promise(resolve => setTimeout(resolve, 1500));
        return evaluate(`(() => { const v = document.querySelector('.vam-viewport').getBoundingClientRect(); return { sized: [...document.querySelectorAll('.vam-card-cover')].every(c => c.classList.contains('is-sized')), cards: [...document.querySelectorAll('.vam-node')].map(c => { const b = c.getBoundingClientRect(); return { id: c.dataset.nodeId, inside: b.left >= v.left - 1 && b.top >= v.top - 1 && b.right <= v.right + 1 && b.bottom <= v.bottom + 1 }; }) }; })()`);
      });
      assert.ok(report.sized, `${label}: covers sized`);
      assert.equal(report.cards.length, 6, `${label}: every card is drawn`);
      assert.deepEqual(report.cards.filter(c => !c.inside).map(c => c.id), [], `${label}: every card is inside the viewport`);
    }
  });
});
test('sharing viewer fold R2-F3: opening a file whose expanded covered cards overlap does not arrange them when the covers load (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-f3-', async (chrome, directory) => {
    const data = coverFoldPayload();
    data.nodes.find(n => n.id === 'a').collapsed = false;
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      await wait(300);
      const first = await evaluate(OVERLAPS);
      await wait(1500);
      return { first, settled: await evaluate(OVERLAPS), sized: await evaluate(`[...document.querySelectorAll('.vam-card-cover')].every(c => c.classList.contains('is-sized'))`) };
    });
    assert.ok(report.sized, 'the covers are sized');
    const places = shot => JSON.stringify(shot.rects.map(r => [r.id, r.x, r.y]));
    assert.ok(report.settled.hits.length > 0, 'the saved places overlap, so there is something an arrangement would move');
    assert.equal(places(report.settled), places(report.first), 'no card moved when the covers loaded');
  });
});
// share-complete P2: types, frames and free pictures in the viewer.
test('sharing viewer shapes: the copied shape drawing, padding and table equal the map\'s topic-kind-shape.ts for every type', () => {
  const copy = load('experiences/sharing/viewer/topic-shapes.ts');
  // A tiny element that records what the two drawings do (the map's version binds to Obsidian's createSvg / addClass).
  const make = tag => { const el = { tag, attrs: {}, children: [] }; el.setAttribute = (k, v) => { el.attrs[k] = v; }; el.addClass = c => { el.attrs.class = c; }; el.appendChild = child => { el.children.push(child); return child; }; return el; };
  const strip = el => ({ tag: el.tag, attrs: el.attrs, children: el.children.map(strip) });
  const doc = { createElementNS: (_ns, tag) => make(tag) };
  const original = load('experiences/visual-map/topic-kind-shape.ts', {}, { createSvg: tag => make(tag) });
  {
    const kinds = Object.keys(original.TOPIC_KIND_SHAPES);
    assert.deepEqual(plain(Object.fromEntries(kinds.map(kind => [kind, original.TOPIC_KIND_SHAPES[kind].shape]))), plain(copy.TOPIC_KIND_SHAPES), 'kind -> shape table');
    assert.deepEqual(plain(copy.VIEWER_KINDS), kinds.filter(kind => kind !== 'topic'));
    for (const kind of kinds) {
      const shape = original.TOPIC_KIND_SHAPES[kind].shape;
      const cardA = make('div'), cardB = make('div');
      const drawn = original.renderShapeBackground(cardA, kind);
      if (shape === 'rounded') { assert.equal(copy.readViewerShape(shape), undefined, 'rounded is never a viewer shape'); assert.ok(!drawn); continue; }
      const mine = copy.renderShapeBackground(doc, cardB, shape);
      assert.deepEqual(plain(strip(cardB)), plain(strip(cardA)), `${kind} drawing`);
      assert.equal(Boolean(mine), Boolean(drawn), kind);
      for (const width of [120, 280, 400]) for (const height of [0, 30, 90, 200]) assert.deepEqual(plain(copy.shapeInsets(shape, { width, height })), plain(original.shapeInsets(kind, { width, height })), `${kind} ${width}x${height}`);
    }
  }
});
test('sharing viewer shapes: only whitelisted words are read; relation and frame readers keep ids that exist and plain text', () => {
  const copy = load('experiences/sharing/viewer/topic-shapes.ts');
  for (const bad of ['topic', 'Atomic', '<b>', 'evil" onclick="x', '', 5, null, {}, ['atomic']]) assert.equal(copy.readViewerKind(bad), undefined, String(bad));
  for (const bad of ['rounded', 'circle', 'RECT', '', 5, null, ['rect']]) assert.equal(copy.readViewerShape(bad), undefined, String(bad));
  const data = load('experiences/sharing/viewer/relation-data.ts');
  const ids = new Set(['a', 'b']);
  assert.deepEqual(plain(data.readFrames([{ id: 'f', members: ['a', 'gone', 5, 'a'], label: ' <b>x</b>\n y ' }, { id: 'g', members: ['gone'] }, { id: 'f', members: ['b'] }, { members: ['a'] }, 'x'], ids)), [{ id: 'f', members: ['a'], label: '<b>x</b> y' }]);
  assert.deepEqual(plain(data.readFrames({}, ids)), []);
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
          cards: ${JSON.stringify(ids)}.map(id => { const c = card(id); return { kind: c.dataset.shareKind ?? null, shape: c.dataset.shareShape ?? null, svg: c.querySelectorAll('svg.vam-kind-shape').length, polygons: c.querySelectorAll('svg.vam-kind-shape polygon').length, label: c.getAttribute('aria-label'), kindText: c.querySelector('.vam-card-kind')?.textContent ?? null, padding: c.style.padding }; }),
          frames: [...document.querySelectorAll('.vam-share-frame')].map(f => f.dataset.frameId),
          frameLabel: f1 && f1.querySelector('.vam-share-frame-label')?.textContent,
          frameChildren: f1 ? f1.querySelectorAll('*').length : -1,
          frameAria: f1 && f1.getAttribute('aria-label'),
          frameRole: f1 && f1.getAttribute('role'),
          frameContains: f1 ? members.every(m => { const r = rect(f1); return r.l <= m.l && r.t <= m.t && r.r >= m.r && r.b >= m.b; }) : false,
          frameBehind: !!document.querySelector('.vam-share-frames') && !!(document.querySelector('.vam-share-frames').compareDocumentPosition(card(${JSON.stringify(ids[0])})) & Node.DOCUMENT_POSITION_FOLLOWING),
          pics: ['freeok', 'freegone', 'oldplain'].map(id => { const e = document.querySelector('[data-item-id="' + id + '"]'); return { annotated: e.classList.contains('is-annotated'), bar: !!e.querySelector('.vam-annotated-bar'), missing: e.classList.contains('is-missing'), name: e.querySelector('.vam-canvas-image-name')?.textContent ?? null, img: !!e.querySelector('img') }; }),
          title: document.title, injected: document.querySelectorAll('img[src="x"]').length
        };
      })()`);
    });
    const [hyp, con, forged, plainTopic, rectOnly, listKind] = report.cards;
    assert.equal(hyp.kind, 'hypothesis'); assert.equal(hyp.shape, 'diamond'); assert.equal(hyp.svg, 1); assert.equal(hyp.polygons, 1);
    assert.match(hyp.label, /Type: Hypothesis/); assert.equal(hyp.kindText, 'Hypothesis');
    assert.ok(hyp.padding, 'the text is fitted inside the shape');
    assert.equal(con.kind, 'conclusion'); assert.equal(con.shape, 'hexagon', 'a kind without a shape takes the map\'s shape for it'); assert.equal(con.svg, 1);
    for (const card of [forged, plainTopic, listKind]) { assert.equal(card.kind, null); assert.equal(card.shape, null); assert.equal(card.svg, 0); assert.equal(card.kindText, null); assert.ok(!/Type:/.test(card.label ?? ''), 'no type text'); }
    assert.equal(rectOnly.shape, 'rect'); assert.equal(rectOnly.kind, null); assert.equal(rectOnly.svg, 0, 'a rectangle is the card\'s own frame');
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
    data.nodes.find(node => node.id === 'root').detailHtml = '<p><a class="vam-node-link" href="#vam-node-ghost">G</a> <a class="vam-node-link" href="#vam-node-water">W</a></p>';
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
      const lines = await evaluate(`(() => ({ paths: [...document.querySelectorAll('.vam-edges path.vam-relation')].map(e => e.getAttribute('class')), polygons: document.querySelectorAll('.vam-edges polygon').length, gaps: document.querySelectorAll('.vam-edges .vam-relation-gap').length, labels: [...document.querySelectorAll('.vam-edges text.vam-relation-label')].map(e => e.textContent), evil: !!document.querySelector('[class*="evil"]'), pwned: !!window.__pwned }))()`);
      await evaluate(`document.querySelector('[data-node-id="water"]').click()`);
      await wait(200);
      const panel = await evaluate(`(() => ({ rows: [...document.querySelectorAll('.vam-relation-item')].map(e => e.textContent), imgs: document.querySelectorAll('.vam-relations img').length, pwned: !!window.__pwned }))()`);
      await evaluate(`document.querySelector('[data-node-id="root"]').click()`);
      await wait(200);
      await evaluate(`document.querySelector('a.vam-node-link[href="#vam-node-ghost"]').click()`);
      const afterGhost = await evaluate(`document.querySelector('.vam-node.is-selected')?.dataset.nodeId`);
      await evaluate(`document.querySelector('a.vam-node-link[href="#vam-node-water"]').click()`);
      await wait(200);
      return { lines, panel, afterGhost, afterWater: await evaluate(`document.querySelector('.vam-node.is-selected')?.dataset.nodeId`), hash: await evaluate('location.hash') };
    });
    assert.deepEqual(report.lines.paths.sort(), ['vam-relation vam-relation-contradicts', 'vam-relation vam-relation-derives_from', 'vam-relation vam-relation-related', 'vam-relation vam-relation-supports'], 'forged kind, folded end and unknown end draw nothing');
    assert.equal(report.lines.polygons, 4, 'supports 1, contradicts head and bar 2, derives 1, related 0');
    assert.equal(report.lines.gaps, 1);
    assert.deepEqual(report.lines.labels.sort(), ['Contradicts', 'Derives from', 'Related', 'Supports']);
    assert.equal(report.lines.evil, false);
    assert.equal(report.lines.pwned, false);
    assert.equal(report.panel.rows.length, 3, 'water: supports out, contradicts in, derives_from out');
    assert.ok(report.panel.rows.some(row => row.includes('hostile') && row.includes('<img')), 'the description is shown as text');
    assert.equal(report.panel.imgs, 0);
    assert.equal(report.panel.pwned, false);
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
        result.drawerState = await evaluate(`(() => { const o = document.querySelector('.vam-outline'); const f = document.querySelector('.vam-outline-footer').getBoundingClientRect(); const r = o.getBoundingClientRect(); return { hidden: o.hidden, footerInside: f.top >= r.top - 1 && f.bottom <= r.bottom + 1, install: document.querySelector('.vam-outline-footer .vam-install').getAttribute('href') }; })()`);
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
      assert.ok(report.bar.items.includes('vam-language'), 'the language select stays in the bar');
      assert.equal(report.bar.installVisible, false, 'install is not in the shut drawer');
      assert.equal(report.drawerState.hidden, false);
      assert.equal(report.drawerState.footerInside, true, 'the foot is inside the drawer');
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
