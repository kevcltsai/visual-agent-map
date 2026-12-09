// Sharing viewer suite, part 3 of 3 (fixtures and helpers: tests/support-sharing-viewer.cjs).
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
      result.cover = await evaluate(`({ title: document.querySelector('.vam-read-title').textContent, count: document.querySelector('.vam-read-count').textContent, summary: document.querySelector('.vam-read-cover .vam-read-summary')?.textContent ?? null, inlineToc: getComputedStyle(document.querySelector('.vam-read-intoc')).display, inlineTocAtTop: document.querySelector('.vam-read-intoc').getBoundingClientRect().top < window.innerHeight, mapHidden: getComputedStyle(document.querySelector('.vam-workspace')).visibility, mapInert: document.querySelector('.vam-workspace').hasAttribute('inert'), cards: document.querySelectorAll('.vam-node').length })`);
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
      await evaluate(`document.querySelector('.vam-read-section[data-read-id="heat"] .vam-read-next').scrollIntoView({ block: 'center' })`); // a real click only lands on what is on screen
      await click('.vam-read-section[data-read-id="heat"] .vam-read-next');
      result.afterNext = await evaluate(READING_STATE);
      result.lastNext = await evaluate(`document.querySelectorAll('.vam-read-section[data-read-id="s1"] .vam-read-next').length`);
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
    result.texts = await evaluate(`({ map: document.querySelector('.vam-read-map').textContent, select: document.querySelector('.vam-read-lang').value, chapter: document.querySelector('.vam-read-section[data-read-id="water"] h2').textContent, toc: document.querySelector('.vam-read-toc [data-read-id="heat"]').textContent, note: document.querySelector('.vam-read-section[data-read-id="heat"] .vam-read-note').textContent.slice(0, 40), kicker: document.querySelector('.vam-read-section[data-read-id="a1"] .vam-read-kicker').textContent, next: document.querySelector('.vam-read-next-label').textContent, count: document.querySelector('.vam-read-count').textContent, translation: document.querySelector('.vam-read-translation')?.textContent ?? '', lang: document.documentElement.lang })`);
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
    const state = `(() => { const s = document.querySelector('.vam-read-scroll'); const bar = document.querySelector('.vam-read-bar').getBoundingClientRect(); return { shown: !document.querySelector('.vam-read').hidden, barHeight: Math.round(bar.height), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, scrollOverflow: s.scrollWidth - s.clientWidth, sections: document.querySelectorAll('.vam-read-section').length, nexts: document.querySelectorAll('.vam-read-next').length, count: document.querySelector('.vam-read-count')?.textContent ?? null, tocItems: document.querySelectorAll('.vam-read-toc-item').length, bodyChars: s.textContent.length }; })()`;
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

for (const [width, height] of [[1280, 800], [375, 640], [320, 640]]) {
  const phone = width < 700;
  test(`sharing viewer map page: the note panel reads like the book (centred column, 17px text, capped pictures) and has the Aa size menu ${phone ? 'beside the bar Close' : 'before the panel Close'}, shared with the reading page's stored key (headless Chrome, ${width}x${height})`, async t => {
    const report = await bookPage(t, 'panel-scale', ['--book', 'map'], width, height, async ({ evaluate, click, key, reload, shot }) => {
      const result = {};
      const open = async () => { await click('[data-node-id="heat"]'); await new Promise(resolve => setTimeout(resolve, 300)); };
      await open();
      result.start = await evaluate(PANEL_SCALE);
      await click('.vam-read-scale');
      result.menu = await evaluate(PANEL_SCALE);
      await key('Escape');
      result.escaped = await evaluate(PANEL_SCALE);
      await click('.vam-read-scale');
      await click('.vam-read-scale-menu [data-scale="1.3"]');
      result.big = await evaluate(PANEL_SCALE);
      await shot('xlarge');
      await reload();
      await open();
      result.reloaded = await evaluate(PANEL_SCALE);
      await evaluate(`localStorage.setItem('vam-read-scale', 'huge')`);
      await reload();
      await open();
      result.garbage = await evaluate(PANEL_SCALE);
      return result;
    });
    if (!report) return;
    const { start, menu, escaped, big, reloaded, garbage } = report;
    assert.equal(start.has, true, 'the note panel has an Aa button');
    assert.equal(start.inToolbar, phone, 'on a phone it sits in the toolbar, otherwise in the panel heading');
    assert.equal(start.inHeading, !phone);
    assert.equal(start.nextIsClose, true, 'right before Close');
    assert.equal(start.closeButtons, 1, 'exactly one visible Close: the bar one on a phone, the panel one on a wide screen');
    assert.ok(start.label && start.label !== 'Aa', 'an accessible name');
    if (phone) assert.ok(start.w >= 44 && start.h >= 44, `44px target: ${start.w}x${start.h}`);
    assert.equal(menu.menuOpen, true);
    assert.deepEqual(menu.items, ['false', 'true', 'false', 'false']);
    assert.equal(escaped.menuOpen, false, 'Esc closes the menu but not the panel');
    assert.equal(escaped.has, true);
    assert.equal(start.scale, '1');
    assert.equal(start.detail, 17);
    assert.equal(start.title, 22);
    assert.ok(start.imgMax.endsWith('px'), `the picture cap is in px: ${start.imgMax}`);
    assert.equal(big.scale, '1.3');
    assert.ok(Math.abs(big.detail - 17 * 1.3) < 0.2 && Math.abs(big.title - 22 * 1.3) < 0.2, JSON.stringify(big));
    assert.equal(big.stored, '1.3');
    assert.ok(big.overflow <= 0 && big.panelOverflow <= 0, `no sideways scroll at 1.3x: ${big.overflow}/${big.panelOverflow}`);
    assert.equal(reloaded.scale, '1.3', 'the saved size is restored');
    assert.equal(garbage.scale, '1', 'an unknown stored value means 1');
    assert.equal(garbage.detail, 17);
  });
}

test('sharing viewer reading page: the longest bar (es, Aa, map button) stays on one row at 320px with the largest text and no sideways scroll (headless Chrome)', async t => {
  const report = await bookPage(t, 'book-scale-es', ['--book', 'read', '--translate', 'en,ja,es', '--content-language', 'en'], 320, 640, async ({ evaluate, click, shot }) => {
    await evaluate(`(() => { const s = document.querySelector('.vam-read-lang'); s.value = 'es'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await new Promise(resolve => setTimeout(resolve, 300));
    await click('.vam-read-scale');
    await click('.vam-read-scale-menu [data-scale="1.3"]');
    const state = await evaluate(SCALE_STATE);
    state.controls = await evaluate(`Array.from(document.querySelectorAll('.vam-read-bar > *')).filter(el => el.getClientRects().length).map(el => { const r = el.getBoundingClientRect(); return { cls: el.className, l: Math.round(r.left), r: Math.round(r.right), h: Math.round(r.height) }; })`);
    state.items = await evaluate(`document.querySelector('.vam-read-scale').getAttribute('aria-label')`);
    await shot('es-xlarge');
    return state;
  });
  if (!report) return;
  assert.ok(report.barHeight <= 56 && report.pageOverflow <= 0, JSON.stringify(report));
  assert.ok(report.controls.every(c => c.l >= 0 && c.r <= 320), `every bar control stays on screen: ${JSON.stringify(report.controls)}`);
  assert.ok(report.controls.some(c => /vam-read-scale/.test(c.cls)));
});

for (const [width, height] of [[375, 640], [320, 640], [1280, 800]]) {
  const phone = width < 700;
  test(`sharing viewer reading page: a chapter picture opens full screen (black, whole picture, caption, 44px Close, Esc or backdrop closes, focus and scroll come back, pinch not blocked) and sits at most 70vh tall on a wide screen (headless Chrome, ${width}x${height})`, async t => {
    const report = await bookPage(t, 'book-images', ['--book', 'read'], width, height, async ({ evaluate, click, key, send, shot }) => {
      const result = {};
      await evaluate(`(() => { const note = document.querySelector('${NOTE('amino')}'); note.scrollIntoView(); })()`);
      await new Promise(resolve => setTimeout(resolve, 300));
      result.imgs = await evaluate(`Array.from(document.querySelectorAll('${NOTE('amino')} img')).map(img => { const r = img.getBoundingClientRect(); return { role: img.getAttribute('role'), tab: img.tabIndex, label: img.getAttribute('aria-label'), w: r.width, h: r.height, alt: img.alt }; })`);
      result.column = await evaluate(`document.querySelector('.vam-read-column').getBoundingClientRect().width`);
      result.caption = await evaluate(`(() => { const c = document.querySelector('${NOTE('amino')} figcaption'); const s = getComputedStyle(c); const p = getComputedStyle(document.querySelector('${NOTE('amino')} p')); return c ? { size: parseFloat(s.fontSize), base: parseFloat(p.fontSize), align: s.textAlign, color: s.color, normal: p.color } : null; })()`);
      result.heatClickable = await evaluate(`Array.from(document.querySelectorAll('${NOTE('heat')} img')).map(img => img.getAttribute('role'))`);
      result.mapImages = await evaluate(`document.querySelectorAll('.vam-app [role="button"][data-lb], .vam-inspector img[role="button"]').length`);
      const marks = await evaluate(`(() => { document.querySelectorAll('${NOTE('amino')} img').forEach((img, i) => img.setAttribute('data-lb', 'img' + i)); return 1; })()`);
      await evaluate(`document.querySelector('${NOTE('amino')} img').scrollIntoView({ block: 'center' })`);
      const before = await evaluate(`Math.round(document.scrollingElement.scrollTop)`);
      result.before = before;
      await click(`${NOTE('amino')} img[data-lb="img0"]`);
      await new Promise(resolve => setTimeout(resolve, 250));
      result.opened = await evaluate(LIGHTBOX);
      await shot('1-open');
      // Wheel over the open overlay does not move the page behind it.
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: width / 2, y: height / 2, deltaX: 0, deltaY: 300 });
      await new Promise(resolve => setTimeout(resolve, 200));
      result.afterWheel = await evaluate(LIGHTBOX);
      await key('Escape');
      await new Promise(resolve => setTimeout(resolve, 150));
      result.escaped = await evaluate(LIGHTBOX);
      result.stillReading = await evaluate(`!document.querySelector('.vam-read').hidden`);
      // Keyboard: focus the wide picture (alt only), Enter opens, the Close button closes.
      await evaluate(`document.querySelector('${NOTE('amino')} img[data-lb="img1"]').focus({ preventScroll: true })`);
      await key('Enter');
      await new Promise(resolve => setTimeout(resolve, 200));
      result.keyOpened = await evaluate(LIGHTBOX);
      await shot('2-wide');
      await click('.vam-read-lightbox button');
      await new Promise(resolve => setTimeout(resolve, 150));
      result.closedByButton = await evaluate(LIGHTBOX);
      // Backdrop click closes.
      await click(`${NOTE('amino')} img[data-lb="img0"]`);
      await new Promise(resolve => setTimeout(resolve, 200));
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 3, y: height - 3 });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 3, y: height - 3, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 3, y: height - 3, button: 'left', clickCount: 1 });
      await new Promise(resolve => setTimeout(resolve, 150));
      result.closedByBackdrop = await evaluate(LIGHTBOX);
      return result;
    }, round2Book());
    if (!report) return;
    const [tall, wide] = report.imgs;
    for (const img of report.imgs) {
      assert.equal(img.role, 'button', 'a chapter picture is a button');
      assert.equal(img.tab, 0, 'and can take focus');
      assert.ok(img.label && img.label.includes(img.alt), `with a name that carries the alt text: ${img.label}`);
      assert.ok(img.w <= report.column + 0.5, 'never wider than the column');
    }
    assert.ok(report.heatClickable.every(role => role === 'button'), 'pictures of other chapters too');
    if (!phone) assert.ok(tall.h <= height * 0.7 + 0.5, `a wide screen limits the picture to 70vh: ${tall.h} of ${height}`);
    assert.ok(report.caption.size <= report.caption.base * 0.85 + 0.2 && report.caption.size >= report.caption.base * 0.85 - 0.2, `caption is 0.85em: ${JSON.stringify(report.caption)}`);
    assert.equal(report.caption.align, 'center');
    assert.notEqual(report.caption.color, report.caption.normal, 'caption is muted');
    const o = report.opened;
    assert.equal(o.open, true, 'a click opens the overlay');
    assert.equal(o.position, 'fixed');
    assert.deepEqual([Math.round(o.box.l), Math.round(o.box.t), Math.round(o.box.r), Math.round(o.box.b)], [0, 0, width, height], 'it covers the whole screen');
    assert.equal(o.bg, 'rgb(0, 0, 0)', 'on black');
    assert.ok(o.img.l >= -0.5 && o.img.r <= width + 0.5 && o.img.t >= -0.5 && o.img.b <= height + 0.5, `the whole picture is on screen: ${JSON.stringify(o.img)}`);
    assert.ok(Math.abs(o.img.w / o.img.h - o.natural[0] / o.natural[1]) < 0.02, `ratio kept: ${JSON.stringify([o.img, o.natural])}`);
    assert.ok(Math.abs((o.img.l + o.img.r) / 2 - width / 2) <= 1.5, 'centred');
    assert.equal(o.caption, 'Figure caption text', 'the figure caption is shown');
    assert.ok(o.close.w >= 44 && o.close.h >= 44, `Close is at least 44px: ${JSON.stringify(o.close)}`);
    assert.ok(o.close.l >= 0 && o.close.r <= width && o.close.t >= 0, 'and on screen');
    assert.deepEqual(o.touch, [], 'nothing in the overlay sets touch-action none');
    assert.ok(!/user-scalable|maximum-scale/i.test(o.viewportMeta), `pinch zoom stays on: ${o.viewportMeta}`);
    assert.ok(o.boxOverflow <= 0 && o.pageOverflow <= 0, `no sideways scroll: ${o.boxOverflow}/${o.pageOverflow}`);
    assert.equal(o.focus, 'lightbox', 'focus moves into the overlay');
    assert.equal(report.afterWheel.top, o.top, 'the page behind does not scroll');
    assert.equal(report.escaped.open, false, 'Esc closes');
    assert.equal(report.stillReading, true, 'and stays on the reading page');
    assert.equal(report.escaped.focusAlt, 'Tall alt', 'focus goes back to the picture');
    assert.equal(report.escaped.top, report.before, 'the scroll position is unchanged');
    assert.equal(report.keyOpened.open, true, 'Enter opens');
    assert.equal(report.keyOpened.caption, 'Wide alt', 'with no figure the alt text is the caption');
    assert.equal(report.closedByButton.open, false);
    assert.equal(report.closedByButton.focusAlt, 'Wide alt');
    assert.equal(report.closedByBackdrop.open, false, 'a click on the backdrop closes');
    assert.equal(report.closedByBackdrop.focusAlt, 'Tall alt');
    assert.equal(report.closedByBackdrop.top, report.before);
  });

  test(`sharing viewer reading page: a chapter's Sources section folds into a "Sources (N)" disclosure; a section it cannot recognise is left whole (headless Chrome, ${width}x${height})`, async t => {
    const report = await bookPage(t, 'book-sources', ['--book', 'read'], width, height, async ({ evaluate, click, shot }) => {
      const result = {};
      const look = id => evaluate(`(() => { const note = document.querySelector('${NOTE(id)}'); const d = note.querySelector('details'); const s = d?.querySelector('summary'); if (!d) return { details: 0, text: note.textContent }; const r = s.getBoundingClientRect(); const noteFont = parseFloat(getComputedStyle(note.querySelector('p')).fontSize);
        return { details: note.querySelectorAll('details').length, open: d.open, summary: s.textContent, h: Math.round(r.height), w: Math.round(r.width), size: parseFloat(getComputedStyle(s).fontSize), noteFont, items: d.querySelectorAll('li').length, tailShown: Array.from(note.children).some(el => el.tagName === 'P' && /Trailing note/.test(el.textContent) && el.checkVisibility()), listShown: Array.from(d.querySelectorAll('li')).some(li => li.checkVisibility()), text: note.textContent, outside: Array.from(note.children).filter(el => el.tagName !== 'DETAILS').map(el => el.textContent), pageOverflow: document.documentElement.scrollWidth - innerWidth, boxSize: parseFloat(getComputedStyle(d).fontSize) }; })()`);
      result.aminoClosed = await look('amino');
      await evaluate(`document.querySelector('${NOTE('amino')} details').scrollIntoView({ block: 'center' })`);
      await shot('1-folded');
      await click(`${NOTE('amino')} summary`);
      result.aminoOpen = await look('amino');
      await shot('2-opened');
      result.a2 = await look('a2');
      result.caramel = await evaluate(`(() => { const note = document.querySelector('${NOTE('caramel')}'); return { details: note.querySelectorAll('details').length, heading: note.querySelector('h2')?.textContent, text: note.textContent }; })()`);
      result.heat = await evaluate(`document.querySelectorAll('${NOTE('heat')} details').length`);
      return result;
    }, round2Book());
    if (!report) return;
    const closed = report.aminoClosed;
    assert.equal(closed.details, 1, 'one disclosure around the whole Sources section');
    assert.equal(closed.open, false, 'folded by default');
    assert.equal(closed.summary, 'Sources (3)', 'N counts every entry, also in the list after the first one');
    assert.ok(closed.h >= 44, `the summary is a 44px target: ${closed.h}`);
    assert.ok(Math.abs(closed.size - closed.noteFont * 0.85) <= 0.3, `the summary text is 0.85em: ${closed.size} vs ${closed.noteFont}`);
    assert.equal(closed.listShown, false, 'the entries are hidden');
    assert.equal(closed.items, 3);
    assert.deepEqual(closed.outside.some(text => /One|Two|Three/.test(text)), false, 'nothing of the section is left outside');
    assert.ok(/One/.test(closed.text) && /Two/.test(closed.text) && /Three/.test(closed.text), 'no entry is lost');
    assert.ok(closed.outside.some(text => /Trailing note after sources/.test(text)) && closed.tailShown, 'a paragraph after the lists stays outside the disclosure and visible');
    assert.equal(report.aminoOpen.open, true, 'a click opens it');
    assert.equal(report.aminoOpen.listShown, true);
    assert.ok(report.aminoOpen.pageOverflow <= 0, 'no sideways scroll when open');
    assert.equal(report.a2.summary, 'Sources (1)', 'a colon in the heading and another language name are recognised');
    assert.ok(report.a2.outside.some(text => /After sources/.test(text)) && report.a2.outside.some(text => /tail text/.test(text)), 'a later heading ends the section and stays outside');
    assert.equal(report.caramel.details, 0, 'a heading with no list is not touched');
    assert.equal(report.caramel.heading, 'References');
    assert.ok(report.caramel.text.includes('Just prose without a list.'));
    assert.equal(report.heat, 0, 'a chapter with no sources has none');
  });
}

for (const [width, height] of [[375, 640], [320, 640], [1280, 800]]) {
  test(`sharing viewer reading page: an address naming the short second-to-last chapter keeps it as the current one until the reader scrolls (headless Chrome, ${width}x${height})`, async t => {
    const report = await bookPage(t, 'book-salt', ['--book', 'read'], width, height, async ({ evaluate, send, shot, reload, click }) => {
      const result = {};
      const open = async hash => {
        const url = (await evaluate(`location.href`)).split('#')[0];
        let loaded = send.waitEvent('Page.loadEventFired');
        await send('Page.navigate', { url: 'about:blank' });
        await loaded;
        loaded = send.waitEvent('Page.loadEventFired');
        await send('Page.navigate', { url: url + hash });
        await Promise.race([loaded, new Promise(resolve => setTimeout(resolve, 1800))]);
        await settled(send, 1800);
        await new Promise(resolve => setTimeout(resolve, 700));
      };
      const state = () => evaluate(`({ current: document.querySelector('.vam-read-toc [aria-current="true"]')?.dataset.readId ?? null, hash: location.hash, title: document.querySelector('.vam-read-current').textContent, stored: Object.values(Object.fromEntries(Object.keys(localStorage).filter(k => k.startsWith('vam-read-pos')).map(k => [k, localStorage.getItem(k)]))), scroll: [document.scrollingElement.scrollTop, document.scrollingElement.scrollHeight, innerHeight], tops: ['a2', 'salt', 's1'].map(id => Math.round(document.querySelector('.vam-read-section[data-read-id="' + id + '"]').getBoundingClientRect().top)) })`);
      await open('#salt');
      result.salt = await state();
      await shot('1-salt');
      // The same through the contents and a plain reload (the browser restores its own scroll position).
      await open('');
      if (width < 700) { await click('.vam-read-menu'); await click('.vam-read-toc.is-open [data-read-id="salt"]'); } else await click('.vam-read-toc [data-read-id="salt"]');
      await new Promise(resolve => setTimeout(resolve, 400));
      result.jumped = await state();
      await reload();
      await new Promise(resolve => setTimeout(resolve, 700));
      result.reloaded = await state();
      await open('#salt');
      // A real scroll up leaves it.
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: width / 2, y: height / 2, deltaX: 0, deltaY: -400 });
      await new Promise(resolve => setTimeout(resolve, 400));
      result.scrolled = await state();
      await open('#sugars');
      result.sugars = await state();
      return result;
    });
    if (!report) return;
    assert.equal(report.salt.current, 'salt', `the chapter in the address is the current one: ${JSON.stringify(report.salt)}`);
    assert.equal(report.salt.hash, '#salt', 'and the address is not rewritten');
    assert.equal(report.jumped.current, 'salt', `a jump from the contents lands on it: ${JSON.stringify(report.jumped)}`);
    assert.deepEqual([report.reloaded.current, report.reloaded.hash], ['salt', '#salt'], `a reload keeps it: ${JSON.stringify(report.reloaded)}`);
    assert.equal(report.salt.title, BOOK_TITLES.salt);
    assert.notEqual(report.scrolled.current, 'salt', 'a real scroll moves on');
    assert.equal(report.sugars.current, 'sugars');
  });
}

test('sharing viewer reading page: an address naming a node that is not on the chapter list is ignored (headless Chrome)', async t => {
  const orphanBook = variantFile('loop', data => { const water = data.nodes.find(node => node.id === 'water'); data.nodes.push({ ...water, id: 'loop-a', parentId: 'loop-b' }, { ...water, id: 'loop-b', parentId: 'loop-a' }); }); // a parent cycle: known nodes, but no path from the cover
  const report = await bookPage(t, 'book-loop-hash', ['--book', 'read'], 375, 640, async ({ evaluate, send }) => {
    const url = (await evaluate(`location.href`)).split('#')[0];
    let loaded = send.waitEvent('Page.loadEventFired');
    await send('Page.navigate', { url: 'about:blank' });
    await loaded;
    loaded = send.waitEvent('Page.loadEventFired');
    await send('Page.navigate', { url: url + '#loop-a' });
    await Promise.race([loaded, new Promise(resolve => setTimeout(resolve, 1800))]);
    await settled(send, 1800);
    return await evaluate(READING_STATE);
  }, orphanBook);
  if (!report) return;
  assert.equal(report.id, 'root', `a hash outside the chapter list opens the cover: ${JSON.stringify(report)}`);
});

for (const [width, height] of [[375, 640], [320, 640], [1280, 800]]) {
  const phone = width < 700;
  test(`sharing ebook reader: structure, no map, chapter content, imprint, invite and colophon (headless Chrome, ${width}x${height})`, async t => {
    const report = await ebookPage(t, 'ebook-structure', width, height, async ({ evaluate, click, key, send, shot }) => {
      const result = { cover: await evaluate(EB_STATE) };
      await shot('1-cover');
      result.s = await evaluate(EB_STRUCTURE);
      // The imprint sits on the cover, page 1, below the cover picture.
      result.imprintBox = await evaluate(`(() => { const r = document.querySelector('.eb-imprint').getBoundingClientRect(); const f = document.querySelector('.eb-folio').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, folioTop: f.top }; })()`);
      result.coverBottom = await evaluate(`document.querySelector('.eb-cover-img')?.getBoundingClientRect().bottom ?? 0`);
      result.coverFolio = await evaluate(EB_FOLIO);
      // A card link of this book jumps in the book: turn to the page with the link, then click it.
      await ebShow(evaluate, key, '.eb-chapter[data-eb-id="heat"] a[data-eb-goto="maillard"]');
      await EB_PAUSE(200);
      const linkPoint = await evaluate(`(() => { const r = document.querySelector('.eb-chapter[data-eb-id="heat"] a[data-eb-goto="maillard"]').getClientRects()[0]; return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...linkPoint, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...linkPoint, button: 'left', clickCount: 1 });
      await EB_PAUSE(300);
      result.afterLink = await evaluate(EB_STATE);
      result.hash = await evaluate('location.hash');
      await shot('2-after-link');
      result.maillardShown = await evaluate(EB_ON_PAGE('.eb-sub[data-eb-id="maillard"] > .eb-subtitle'));
      // A jump from the contents lands on the chapter opener, with number, label, title and summary visible.
      await ebShow(evaluate, key, '.eb-toc:not(.eb-drawer-toc) .eb-toc-item[data-eb-goto="water"]');
      await EB_PAUSE(200);
      result.titlePage = await evaluate(EB_STATE);
      await click('.eb-toc:not(.eb-drawer-toc) .eb-toc-item[data-eb-goto="water"]');
      await EB_PAUSE(400);
      result.opener = await evaluate(`(() => { ${EB_WIN_JS} const o = document.querySelector('.eb-chapter[data-eb-id="water"] .eb-opener'); const run = document.querySelector('.eb-run').getBoundingClientRect(); const top = document.querySelector('.eb-top').getBoundingClientRect();
        const box = sel => { const el = o.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return onWin(r); };
        const h = o.querySelector('.eb-chtitle'); return { rects: ['.eb-chno', '.eb-chsummary'].map(sel => { const r = o.querySelector(sel).getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; }), inner: innerHeight, st: document.scrollingElement.scrollTop, no: box('.eb-chno'), label: box('.eb-chlabel'), title: box('.eb-chtitle'), summary: box('.eb-chsummary'), titleOutline: getComputedStyle(h).outlineStyle + ' ' + getComputedStyle(h).outlineWidth, focused: document.activeElement === h, below: h.getBoundingClientRect().top >= (phone => phone ? run.bottom : 0)(${phone}), text: o.innerText.replace(/\\s+/g, ' ') }; })()`);
      await shot('3-opener');
      result.afterToc = await evaluate(EB_STATE);
      return result;
    }, ebookBook());
    if (!report) return;
    const s = report.s;
    assert.deepEqual(report.cover.overflow <= 0 && report.cover.cover, true, `cover open, no sideways scroll: ${JSON.stringify(report.cover)}`);
    assert.deepEqual(s.chapters, EB_TOP, 'one section per top-level chapter (prologue first)');
    assert.equal(s.subsInside, true, 'subsections sit inside their chapter section');
    assert.equal(s.subsAreTop, false, 'a top-level chapter is never a subsection');
    assert.ok(s.subIds.includes('maillard') && s.subIds.includes('amino'), JSON.stringify(s.subIds));
    assert.deepEqual(s.toc, [...EB_TOP, 'eb-end'], 'one contents row per top-level chapter (plus the end matter); sections nest below it');
    assert.deepEqual(s.drawerToc, s.toc);
    assert.deepEqual(s.nexts, [['root', 'heat'], ['heat', 'water'], ['water', 'salt'], ['salt', null]], 'next chapter is the next top-level chapter; the last has none');
    assert.equal(s.mapDom + s.mapButtons, 0, 'no map DOM and no map button');
    assert.deepEqual([s.installVisible, s.installCode, s.mapCode], [false, false, false], 'no Install VAM text or code, no map code');
    assert.deepEqual([s.mapData, s.nodeXY], [[], false], 'no map data in the payload');
    assert.equal(s.titleCount, 1, 'the chapter title shows once');
    assert.ok(s.dupHidden >= 1, 'the repeated bold title line is hidden, not removed');
    // An English book follows the Latin-script book rules: the first paragraph of a chapter is not indented, later ones
    // 1.5em; ragged right on a phone, justified (with hyphenation) from 601px. Chinese books indent every paragraph 2em,
    // justify everywhere and mark <em> with emphasis dots instead of italics.
    // Paragraphs keep their indent and are also set apart by about 0.7em (owner 2026-12-05: they ran together).
    assert.deepEqual([s.para.marginTop, s.para.align], ['0px', phone ? 'left' : 'justify'], JSON.stringify(s.para));
    assert.ok(Math.abs(parseFloat(s.para.marginBottom) / parseFloat(s.para.fontSize) - 0.7) < 0.05, `space between paragraphs: ${JSON.stringify(s.para)}`);
    assert.equal(s.para.indent, 0, 'English: the first paragraph after the (hidden) title line is not indented');
    assert.deepEqual([s.langRules.en.indent, s.langRules.en.align, s.langRules.en.emphasis], [1.5, phone ? 'left' : 'justify', 'none'], JSON.stringify(s.langRules));
    assert.deepEqual([s.langRules.zh.indent, s.langRules.zh.align, s.langRules.zh.emphasis !== 'none', s.langRules.zh.firstIndent > 0], [2, 'justify', true, true], JSON.stringify(s.langRules));
    assert.deepEqual(s.fignums.map(text => text.replace(/^\D+/, '')), ['1-1', '1-2'], `figures are numbered chapter-sequence: ${JSON.stringify(s.fignums)}`);
    assert.deepEqual(s.fignumsWater.map(text => text.replace(/^\D+/, '')), ['2-1']);
    assert.ok(s.captions.includes('pic one') && s.captions.every(text => text.trim()), `every figure caption has text: ${JSON.stringify(s.captions)}`);
    if (phone) assert.equal(report.titlePage.runVisible, false, 'phone: no running head over the title page and contents');
    assert.equal(s.groupCount, '3', JSON.stringify(s.groups));
    assert.equal(s.groupItems, 3, 'the end-matter group holds the sources of the chapter and of its subsections');
    assert.deepEqual((s.countLine.match(/\d+/g) ?? []), [s.groupCount], `the only number in the chapter-end notes link is the group size: ${s.countLine}`);
    assert.equal(s.groupCountWater, null, 'a chapter without sources has no group');
    assert.equal(s.stayed, true, 'an unrecognised source heading (no list) stays in place');
    assert.equal(s.sourcesGone, true, 'the recognised Sources section moved out');
    assert.deepEqual([s.imprint.count, s.imprint.inTitlePage, s.imprint.inCover], [1, false, true], 'the imprint is on the cover, not on the contents page');
    assert.ok(!['fixed', 'sticky'].includes(s.imprint.position), s.imprint.position);
    assert.deepEqual(report.coverFolio?.[0], 1, 'the book opens on page 1, the cover');
    const ib = report.imprintBox;
    assert.ok(ib.top >= report.coverBottom - 1 && ib.left >= 0 && ib.right <= width && ib.bottom <= ib.folioTop, `the imprint shows on the cover page, below the cover picture: ${JSON.stringify([ib, report.coverBottom])}`);
    assert.deepEqual([s.invite.count, s.invite.afterLast, s.invite.afterColophon], [1, true, true], 'one invite card, after the last chapter and after the colophon');
    assert.ok(s.invite.link?.startsWith('https://'), s.invite.link);
    assert.equal(s.colophon.title, s.bookTitle);
    assert.ok(s.colophon.made.trim().length > 0 && s.colophon.url?.startsWith('https://') && s.colophon.date.trim().length > 0, JSON.stringify(s.colophon));
    assert.deepEqual([s.colophon.license, s.colophon.licenseText], [true, true], 'the licence notice is in the colophon');
    assert.equal(s.links.goto, 'Maillard link', 'a card link of this book becomes an in-book link');
    assert.equal(s.links.stale, 0, 'no vam-node-link is left');
    assert.equal(s.links.ghostText, true, 'a card link outside the book keeps its text');
    assert.equal(s.links.ghostLink, false, 'and is not an <a>');
    assert.equal(report.afterLink.cover, false);
    assert.equal(report.hash, '#maillard');
    assert.equal(report.maillardShown, true, 'the in-book link turns to the page of the subsection');
    assert.ok(report.afterLink.run.includes('Chapter 1'), `the head names the chapter of the subsection: ${report.afterLink.run}`);
    const o = report.opener;
    assert.deepEqual([o.no, o.label, o.title, o.summary], [true, true, true, true], `the opener is fully visible after a contents jump: ${JSON.stringify(o)}`);
    assert.ok(o.below, 'and sits below the running head');
    assert.ok(/^none|^0px/.test(o.titleOutline) || o.titleOutline.startsWith('none'), `no focus ring on the chapter title: ${o.titleOutline}`);
    assert.ok(report.afterToc.overflow <= 0, JSON.stringify(report.afterToc));
    if (phone) assert.equal(report.afterToc.runVisible, true, 'phone: the running head shows once reading');
  });
}

for (const [width, height] of [[375, 640], [1280, 800]]) {
  test(`sharing ebook reader: a wide picture in a folded sources section does not widen the page (headless Chrome, ${width}x${height})`, async t => {
    const book = variantFile('ebook-wide', data => {
      data.assets.wide = pngDataUri(1600, 200, [60, 60, 180]);
      Object.assign(data.nodes.find(node => node.id === 'heat'), { detailHtml: '<p>Heat text.</p><h2>Sources</h2><ul><li>A</li></ul><p class="vam-picture-paragraph"><img src="vam-asset:wide"></p>' });
    });
    const report = await ebookPage(t, 'ebook-wide', width, height, async ({ evaluate }) => {
      await EB_PAUSE(300);
      for (let i = 0; i < 20 && !(await evaluate(`Array.from(document.images).every(img => img.complete)`)); i++) await EB_PAUSE(100);
      return evaluate(`(() => { const img = document.querySelector('.eb-notes-fold img'); const e = document.documentElement; return { inFold: !!img, wide: img ? img.naturalWidth : 0, imgWidth: img ? img.getBoundingClientRect().width : 0, scroll: e.scrollWidth, client: e.clientWidth }; })()`);
    }, book);
    if (!report) return;
    assert.ok(report.inFold && report.wide === 1600, JSON.stringify(report));
    assert.equal(report.scroll, report.client, `no horizontal scroll: ${JSON.stringify(report)}`);
  });
}

for (const [width, height] of [[375, 640], [320, 640]]) {
  test(`sharing ebook reader: phone chrome, taps, Tab and Esc, Aa and the picture box (headless Chrome, ${width}x${height})`, async t => {
    const report = await ebookPage(t, 'ebook-chrome', width, height, async ({ evaluate, click, key, send, shot }) => {
      const result = {};
      const tab = async () => {
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      };
      const esc = async () => {
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      };
      result.cover = await evaluate(EB_STATE);
      // Reading: tap the first paragraph of chapter 1 (not a link or a picture).
      await ebShow(evaluate, key, '.eb-toc:not(.eb-drawer-toc) .eb-toc-item[data-eb-goto="heat"]');
      await click('.eb-toc:not(.eb-drawer-toc) .eb-toc-item[data-eb-goto="heat"]');
      await EB_PAUSE(400);
      result.reading = await evaluate(EB_STATE);
      // A tap on the text in the middle third of the screen (the sides turn the page).
      const para = '.eb-chapter[data-eb-id="heat"] .eb-prose p:not(.eb-dup):not(:has(img))';
      const tap = async () => {
        await ebShow(evaluate, key, para);
        const y = await evaluate(`(() => { ${EB_WIN_JS} const r = Array.from(document.querySelector(${JSON.stringify(para)}).getClientRects()).find(onWin); return r.top + r.height / 2; })()`);
        const point = { x: Math.round(width / 2), y: Math.round(y) };
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
        await EB_PAUSE(350);
        return evaluate(EB_STATE);
      };
      result.shown = await tap();
      await shot('1-bars');
      result.boxes = await evaluate(`Array.from(document.querySelectorAll('.eb-top > button, .eb-top select, .eb-bottom button')).map(el => { const r = el.getBoundingClientRect(); return [el.className, Math.round(r.width), Math.round(r.height)]; })`);
      result.hidden = await tap();
      // A picture opens the box, and the bars stay as they were.
      await ebShow(evaluate, key, '.eb-chapter[data-eb-id="heat"] .eb-prose img');
      await click('.eb-chapter[data-eb-id="heat"] .eb-prose img');
      await EB_PAUSE(300);
      result.box = await evaluate(`(() => { const b = document.querySelector('.eb-lightbox'); const c = b.querySelector('.eb-lightbox-close').getBoundingClientRect(); return { open: !b.hidden, closeSize: [Math.round(c.width), Math.round(c.height)], tools: document.querySelector('.eb').classList.contains('tools-on'), focusClose: document.activeElement === b.querySelector('.eb-lightbox-close') }; })()`);
      await shot('2-box');
      await esc();
      await EB_PAUSE(200);
      result.boxClosed = await evaluate(`({ open: !document.querySelector('.eb-lightbox').hidden, focusImg: document.activeElement?.tagName === 'IMG', tools: document.querySelector('.eb').classList.contains('tools-on') })`);
      // Tab reaches the bars: from the last control of the page, one Tab lands on the menu button of the top bar.
      await evaluate(`(() => { const last = Array.from(document.querySelectorAll('.eb-book a, .eb-book button, .eb-book summary, .eb-book [tabindex="0"]')).pop(); last.focus({ preventScroll: true }); })()`);
      await tab();
      await EB_PAUSE(350);
      result.tabbed = await evaluate(EB_STATE);
      result.tabBox = await evaluate(`Math.round(document.querySelector('.eb-top').getBoundingClientRect().top)`);
      await esc();
      await EB_PAUSE(350);
      result.escaped = await evaluate(EB_STATE);
      // Esc also closes the bars a tap opened.
      result.tapped = await tap();
      await esc();
      await EB_PAUSE(350);
      result.tapEsc = await evaluate(EB_STATE);
      // Aa has four steps.
      await tap();
      await click('.vam-read-scale');
      await EB_PAUSE(200);
      result.aa = await evaluate(`({ items: Array.from(document.querySelectorAll('.vam-read-scale-item')).map(b => [b.textContent, Math.round(b.getBoundingClientRect().height)]), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth })`);
      await click('.vam-read-scale-item:last-child');
      await EB_PAUSE(250);
      // Pages: what lies on the shown page (boxes that start on it) must end inside the screen.
      result.largest = await evaluate(`(() => { ${EB_WIN_JS} return { scale: document.documentElement.dataset.ebScale, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, widest: Math.max(...Array.from(document.querySelectorAll('.eb *')).filter(e => !e.closest('.eb-top, .eb-bottom, .eb-drawer, .eb-scrim')).flatMap(e => Array.from(e.getClientRects())).filter(r => r.width > 0 && r.top >= W.top - 1 && r.top < W.bottom).map(r => r.right)) }; })()`);
      await shot('3-aa-largest');
      // The drawer works once the book is entered: bars on, menu, jump to a chapter.
      if (!(await evaluate(EB_STATE)).tools) await tap();
      await click('.eb-menu');
      await EB_PAUSE(300);
      await click('.eb-drawer-toc .eb-toc-item[data-eb-goto="salt"]');
      await EB_PAUSE(500);
      result.drawer = await evaluate(`({ hash: location.hash, shown: ${EB_ON_PAGE('.eb-chapter[data-eb-id="salt"] .eb-chtitle')}, run: document.querySelector('.eb-run').textContent, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth })`);
      return result;
    }, ebookBook());
    if (!report) return;
    assert.deepEqual([report.cover.cover, report.cover.runVisible], [true, false], 'the running head is hidden on the cover');
    assert.ok(report.drawer.hash === '#salt' && report.drawer.shown && report.drawer.overflow <= 0, `the drawer turns to the chapter's page once the book is entered: ${JSON.stringify(report.drawer)}`);
    assert.equal(report.cover.topOpacity, '0');
    assert.deepEqual([report.reading.cover, report.reading.runVisible], [false, true], `reading shows the running head: ${JSON.stringify(report.reading)}`);
    assert.ok(report.reading.runHeight <= 44, `one thin running head: ${report.reading.runHeight}`);
    assert.equal(report.reading.tools, false, 'no bars until a tap');
    assert.equal(report.shown.tools, true, `a tap on the text shows the bars: ${JSON.stringify(report.shown)}`);
    assert.equal(report.hidden.tools, false, 'and a second tap hides them');
    assert.ok(report.boxes.length >= 4 && report.boxes.every(([, w, h]) => w >= 44 && h >= 44), `every bar button is at least 44px: ${JSON.stringify(report.boxes)}`);
    assert.deepEqual([report.box.open, report.box.tools, report.box.focusClose], [true, false, true], `a tap on a picture opens the box and does not toggle the bars: ${JSON.stringify(report.box)}`);
    assert.ok(report.box.closeSize[0] >= 44 && report.box.closeSize[1] >= 44, JSON.stringify(report.box));
    assert.deepEqual([report.boxClosed.open, report.boxClosed.focusImg], [false, true], 'Esc closes the box and the focus goes back to the picture');
    assert.equal(report.tabbed.active, 'eb-menu', `Tab reaches the bar: ${JSON.stringify(report.tabbed)}`);
    assert.equal(report.tabbed.topOpacity, '1', 'and shows it');
    assert.equal(report.tabBox, 0);
    assert.equal(report.escaped.topOpacity, '0', `Esc hides the bar the focus showed: ${JSON.stringify(report.escaped)}`);
    assert.equal(report.tapped.tools, true);
    assert.deepEqual([report.tapEsc.tools, report.tapEsc.topOpacity], [false, '0'], 'Esc closes the bars a tap showed');
    assert.equal(report.aa.items.length, 4, 'Aa has four steps');
    assert.ok(report.aa.items.every(([, h]) => h >= 44), JSON.stringify(report.aa.items));
    assert.ok(report.aa.overflow <= 0 && report.largest.overflow <= 0, `no sideways scroll, also at the largest size: ${JSON.stringify([report.aa, report.largest])}`);
    assert.ok(report.largest.widest <= width + 1, `nothing on the page wider than the screen at the largest size: ${report.largest.widest}`);
    assert.notEqual(report.largest.scale, '1');
  });
}

for (const [width, height] of [[375, 640], [1280, 800]]) {
  test(`sharing ebook reader: the picture box on a ${width}px screen opens, closes and gives the focus back (headless Chrome)`, async t => {
    const report = await ebookPage(t, 'ebook-box', width, height, async ({ evaluate, click, key }) => {
      await ebShow(evaluate, key, '.eb-chapter[data-eb-id="heat"] .eb-prose img');
      const page = await evaluate(EB_FOLIO);
      await click('.eb-chapter[data-eb-id="heat"] .eb-prose img');
      await EB_PAUSE(300);
      const open = await evaluate(`(() => { const b = document.querySelector('.eb-lightbox'); const i = b.querySelector('img'); return { open: !b.hidden, src: i.src.slice(0, 20), caption: b.querySelector('.eb-lightbox-caption').textContent, scrollLocked: document.documentElement.classList.contains('eb-lightbox-open') }; })()`);
      await click('.eb-lightbox-close');
      await EB_PAUSE(200);
      const closed = await evaluate(`({ open: !document.querySelector('.eb-lightbox').hidden, focusImg: document.activeElement?.tagName === 'IMG', locked: document.documentElement.classList.contains('eb-lightbox-open'), folio: ${EB_FOLIO} })`);
      return { open, closed, page };
    }, ebookBook());
    if (!report) return;
    assert.deepEqual([report.open.open, report.open.scrollLocked], [true, true]);
    assert.ok(report.open.src.startsWith('data:image/'), report.open.src);
    assert.deepEqual([report.closed.open, report.closed.focusImg, report.closed.locked], [false, true, false]);
    assert.deepEqual(report.closed.folio, report.page, 'closing the box shows the page it was opened from');
  });
}

test('sharing ebook reader: a card link to a root with no note is plain text, and a reader who stops in the end matter resumes there (headless Chrome, 375x640)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const book = variantFile('ebook-noroot', data => {
    data.nodes.find(node => node.id === 'root').detailHtml = '';
    data.nodes.find(node => node.id === 'heat').detailHtml = '<p>Heat text with <a class="vam-node-link" href="#vam-node-root">Root link</a>.</p>';
  });
  const report = await ebookPage(t, 'ebook-noroot', 375, 640, async ({ evaluate, send }) => {
    const url = (await evaluate('location.href')).split('#')[0];
    const go = async target => {
      const loaded = send.waitEvent('Page.loadEventFired');
      await send('Page.navigate', { url: target });
      await Promise.race([loaded, EB_PAUSE(2500)]);
      await settled(send, 1800);
    };
    const result = {};
    result.link = await evaluate(`(() => { const heat = document.querySelector('.eb-chapter[data-eb-id="heat"]'); return { anchors: heat.querySelectorAll('.eb-prose a').length, gotoRoot: document.querySelectorAll('.eb-prose a[data-eb-goto="root"]').length, text: heat.querySelector('.eb-prose').textContent.includes('Root link') }; })()`);
    await evaluate('localStorage.clear()');
    await go(url + '#eb-end');
    result.stored = await evaluate(`Object.entries(localStorage).filter(([k]) => k.startsWith('vam-read-pos:')).map(([, v]) => v)`);
    await go('about:blank');
    await go(url);
    result.start = await evaluate(`document.querySelector('.eb-start').textContent`);
    return result;
  }, book);
  if (!report) return;
  assert.deepEqual([report.link.anchors, report.link.gotoRoot, report.link.text], [0, 0, true], 'a link to a root without a note keeps its text and is not an <a>');
  assert.deepEqual(report.stored, ['eb-end'], 'the end matter is stored as the place');
  assert.ok(/Continue/.test(report.start), `and the cover offers to continue: ${report.start}`);
});
test('sharing ebook reader: resume returns to a subsection with its chapter in the head, an unknown address opens the cover, a throwing localStorage does not break the page (headless Chrome, 375x640)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const report = await ebookPage(t, 'ebook-resume', 375, 640, async ({ evaluate, send, click, key }) => {
    const url = (await evaluate('location.href')).split('#')[0];
    const go = async target => {
      const loaded = send.waitEvent('Page.loadEventFired');
      await send('Page.navigate', { url: target });
      await Promise.race([loaded, EB_PAUSE(2500)]);
      await settled(send, 1800);
    };
    const result = {};
    await evaluate('localStorage.clear()');
    await go(url + '#amino');
    result.stored = await evaluate(`Object.entries(localStorage).filter(([k]) => k.startsWith('vam-read-pos:')).map(([, v]) => v)`);
    await go('about:blank');
    await go(url);
    result.resumeHash = await evaluate('location.hash');
    // A later visit opens on the page read last; the contents page still offers to continue there.
    result.later = await evaluate(EB_STATE);
    result.laterAmino = await evaluate(EB_ON_PAGE('.eb-sub[data-eb-id="amino"] > .eb-subtitle'));
    // Turning back to the contents page would move the place itself, so the button is pressed where it is.
    await evaluate(`document.querySelector('.eb-start').click()`);
    await EB_PAUSE(500);
    result.resumed = await evaluate(EB_STATE);
    result.aminoShown = await evaluate(EB_ON_PAGE('.eb-sub[data-eb-id="amino"] > .eb-subtitle'));
    await go('about:blank');
    await go(url + '#bogus');
    result.bogus = await evaluate(EB_STATE);
    result.bogusPage = await evaluate(EB_FOLIO);
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__errors = []; window.addEventListener('error', e => window.__errors.push(String(e.message))); ${BROKEN_STORAGE}` });
    await go('about:blank');
    await go(url);
    result.broken = await evaluate(`({ rendered: !!document.querySelector('.eb .eb-chapter'), errors: window.__errors })`);
    // Nothing is stored, so the phone shows no start button: enter through the contents on the title page.
    await ebShow(evaluate, key, '.eb-toc:not(.eb-drawer-toc) .eb-toc-item');
    await click('.eb-toc:not(.eb-drawer-toc) .eb-toc-item');
    await EB_PAUSE(400);
    result.brokenRead = await evaluate(EB_STATE);
    return result;
  }, ebookBook());
  if (!report) return;
  assert.deepEqual(report.stored, ['amino'], 'the place is stored by node id');
  assert.deepEqual([report.later.cover, report.laterAmino], [false, true], `a later visit opens on the page of the stored place: ${JSON.stringify(report.later)}`);
  assert.ok(report.later.run.includes('Chapter 1'), `the head shows the chapter of the subsection: ${report.later.run}`);
  assert.ok(/Continue/.test(report.later.start), `the contents page offers to continue: ${report.later.start}`);
  assert.equal(report.resumed.cover, false);
  assert.ok(report.resumed.run.includes('Chapter 1'), `the head shows the chapter of the subsection: ${report.resumed.run}`);
  assert.equal(report.aminoShown, true, 'continue turns back to the page of the subsection');
  assert.deepEqual([report.bogus.cover, report.bogusPage?.[0]], [true, 1], '#bogus opens the cover, page 1');
  assert.deepEqual([report.broken.rendered, report.broken.errors], [true, []], 'a throwing localStorage does not break the page');
  assert.equal(report.brokenRead.cover, false, 'and reading still works');
});

for (const [width, height] of [[375, 640], [1280, 800]]) {
  test(`sharing ebook reader: one page per screen, no vertical scroll, keys and edge clicks flip, page numbers, chapters open a page, figures fit a page (headless Chrome, ${width}x${height})`, async t => {
    const report = await ebookPage(t, 'ebook-pages', width, height, async ({ evaluate, key, send, shot }) => {
      const result = {};
      result.first = await evaluate(EB_FOLIO);
      result.scroll = await evaluate(`(() => { const d = document.scrollingElement; d.scrollTop = 400; window.scrollBy(0, 400); return { top: d.scrollTop, y: scrollY, h: d.scrollHeight, c: d.clientHeight }; })()`);
      await key('ArrowRight');
      await EB_PAUSE(250);
      result.right = await evaluate(EB_FOLIO);
      await key('ArrowLeft');
      await EB_PAUSE(250);
      result.left = await evaluate(EB_FOLIO);
      const tapAt = async (x, y) => {
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
        await EB_PAUSE(250);
      };
      await tapAt(width - 8, Math.round(height / 2));
      result.edgeRight = await evaluate(EB_FOLIO);
      await tapAt(8, Math.round(height / 2));
      result.edgeLeft = await evaluate(EB_FOLIO);
      // Walk the whole book forward, one page at a time.
      result.pages = [];
      for (let i = 0; i < 400; i++) {
        const audit = await evaluate(EB_PAGE_AUDIT);
        audit.matter = await evaluate(EB_MATTER);
        result.pages.push(audit);
        if (i === 6) await shot('page-7');
        if (!audit.folio || audit.folio[0] >= audit.folio[1]) break;
        await key('ArrowRight');
        await EB_PAUSE(60);
      }
      result.figureCount = await evaluate(`document.querySelectorAll('.eb-pages figure:not(.eb-dup)').length`);
      result.allLines = await evaluate(`(() => { ${EB_LINES_JS} return { lines: textLines(true), imgs: imgBoxes(true) }; })()`);
      return result;
    }, ebookPagesBook());
    if (!report) return;
    assert.ok(report.first && report.first[0] === 1 && report.first[1] > 5, `a page number "1 / N" shows: ${JSON.stringify(report.first)}`);
    assert.ok(report.scroll.top === 0 && report.scroll.y === 0 && report.scroll.h <= report.scroll.c + 1, `the page does not scroll up and down: ${JSON.stringify(report.scroll)}`);
    assert.deepEqual([report.right?.[0], report.left?.[0]], [2, 1], '→ turns to the next page and ← back');
    assert.deepEqual([report.edgeRight?.[0], report.edgeLeft?.[0]], [2, 1], 'a click on the right edge turns forward, on the left edge back');
    const last = report.pages[report.pages.length - 1];
    assert.equal(last.folio[0], last.folio[1], `the walk reaches the last page: ${JSON.stringify(last.folio)}`);
    report.pages.forEach((page, at) => {
      assert.equal(page.folio[0], at + 1, `each → shows the next page number: ${JSON.stringify(page.folio)} at step ${at}`);
      assert.ok(page.scroll[0] <= page.scroll[1] + 1 && page.scroll[2] <= page.scroll[3] + 1, `no scrolling page on page ${at + 1}: ${JSON.stringify(page.scroll)}`);
      assert.equal(page.textBelow, 0, `no text under the page number or the head on page ${at + 1}: ${JSON.stringify(page.box)}`);
      for (const opener of page.openers) assert.ok(opener.first <= opener.minTop + 1, `chapter ${opener.id} starts its page: ${JSON.stringify(opener)}`);
      for (const figure of page.figures) assert.ok(figure.inside, `figure "${figure.alt}" lies whole inside page ${at + 1}: ${JSON.stringify(figure)}`);
    });
    // Every line of text and every picture shows whole on exactly one page (lines) / some page (pictures): nothing lost, nothing twice.
    const lineCount = new Map();
    for (const page of report.pages) for (const k of page.lines) lineCount.set(k, (lineCount.get(k) ?? 0) + 1);
    const lostLines = report.allLines.lines.filter(k => !lineCount.has(k));
    const twiceLines = [...lineCount].filter(([, n]) => n > 1).map(([k]) => k);
    assert.ok(report.allLines.lines.length > 50, `the book has lines to check: ${report.allLines.lines.length}`);
    assert.deepEqual([lostLines.length, twiceLines.length], [0, 0], `every line of text shows whole on exactly one page: lost ${JSON.stringify(lostLines.slice(0, 10))}, twice ${JSON.stringify(twiceLines.slice(0, 10))}`);
    const imgSeen = new Set(report.pages.flatMap(page => page.imgs));
    assert.ok(report.allLines.imgs.length > 0 && report.allLines.imgs.every(i => imgSeen.has(i)), `every picture shows whole on some page: ${JSON.stringify([report.allLines.imgs, [...imgSeen]])}`);
    const openersSeen = new Set(report.pages.flatMap(page => page.openers.map(o => o.id)));
    assert.deepEqual([...openersSeen].sort(), [...EB_TOP].sort(), 'every chapter opener is seen on some page');
    const figuresSeen = new Set(report.pages.flatMap(page => page.figures.map(f => f.alt)));
    assert.ok(figuresSeen.size >= 4 && report.pages.flatMap(page => page.figures).length >= report.figureCount, `every figure appears on a page: ${JSON.stringify([...figuresSeen])}`);
    // Front matter: page 1 is the cover with the imprint (no second title page), page 2 the contents: heading, then the button, then the list.
    const [cover, contents] = report.pages.map(page => page.matter);
    assert.deepEqual([cover.title, cover.imprint, cover.bookTitles, cover.contents], [true, true, 0, [null, null, null]], `page 1 is the cover with the imprint and no contents: ${JSON.stringify(cover)}`);
    assert.equal(contents.title, false, 'the title is not repeated on the contents page');
    assert.ok(contents.contents.every(y => y !== null) && contents.contents[0] < contents.contents[1] && contents.contents[1] < contents.contents[2], `page 2: contents heading, then the button, then the list: ${JSON.stringify(contents.contents)}`);
    // The running head names the chapter, never the book.
    for (const [at, page] of report.pages.entries()) assert.ok(!page.matter.run.includes(page.matter.book), `the running head on page ${at + 1} leaves out the book title: ${page.matter.run}`);
    // End matter: the colophon page first (only the end-matter title and the colophon), then the invite, then the notes.
    const pageWith = key => report.pages.findIndex(page => page.matter[key]);
    const colophonPage = report.pages[pageWith('colophon')].matter;
    assert.deepEqual([colophonPage.endTitle, colophonPage.invite, colophonPage.notes, colophonPage.chapterText], [true, false, false, false], `the colophon has a page of its own: ${JSON.stringify(colophonPage)}`);
    assert.ok(pageWith('colophon') < pageWith('invite') && pageWith('invite') <= pageWith('notes'), `colophon, then invite, then notes: ${[pageWith('colophon'), pageWith('invite'), pageWith('notes')]}`);
  });

  test(`sharing ebook reader: the contents nest every section under its chapter, fold by chevron, and a section jump shows its page; Aa keeps the paragraph; a reload and a new visit come back to the page (headless Chrome, ${width}x${height})`, async t => {
    const report = await ebookPage(t, 'ebook-toc', width, height, async ({ evaluate, click, key, send, reload, shot }) => {
      const result = {};
      result.tree = await evaluate(`(() => {
        const subs = Array.from(document.querySelectorAll('.eb-sub')).map(s => [s.dataset.ebId, s.closest('.eb-chapter').dataset.ebId]);
        const toc = nav => ({
          chapters: Array.from(nav.querySelectorAll('.eb-toc-item')).map(a => a.dataset.ebGoto),
          nested: subs.every(([id, ch]) => { const a = nav.querySelector('.eb-toc-sec[data-eb-goto="' + id + '"]'); const li = a?.closest('li.eb-toc-ch'); return !!li && li.querySelector('.eb-toc-item').dataset.ebGoto === ch; }),
          chevrons: Array.from(nav.querySelectorAll('li.eb-toc-ch')).map(li => [li.querySelector('.eb-toc-item').dataset.ebGoto, !!li.querySelector('button.eb-toc-chev[aria-expanded]')]),
          weights: [getComputedStyle(nav.querySelector('.eb-toc-item .eb-toc-t')).fontWeight, getComputedStyle(nav.querySelector('.eb-toc-sec')).fontWeight]
        });
        return { subs: subs.map(s => s[0]), title: toc(document.querySelector('.eb-toc:not(.eb-drawer-toc)')), drawer: toc(document.querySelector('.eb-drawer-toc')) };
      })()`);
      // Into chapter 1 by the contents, then open the drawer.
      await evaluate(`document.querySelector('.eb-toc:not(.eb-drawer-toc) .eb-toc-item[data-eb-goto="heat"]').click()`);
      await EB_PAUSE(300);
      // A tap opens it: focus goes to the current item, marked by its tint, not an outline; a key brings the outline back.
      await evaluate(`document.dispatchEvent(new PointerEvent('pointerdown')); document.querySelector('.eb-menu').click()`);
      await EB_PAUSE(300);
      const quietState = `(() => { const a = document.activeElement; return { current: a.getAttribute('aria-current'), inDrawer: !!a.closest('.eb-drawer'), outline: getComputedStyle(a).outlineStyle, quiet: document.querySelector('.eb-drawer').hasAttribute('data-quiet') }; })()`;
      result.tapFocus = await evaluate(quietState);
      await key('ArrowDown');
      result.keyFocus = await evaluate(quietState);
      const openState = `Array.from(document.querySelectorAll('.eb-drawer-toc li.eb-toc-ch')).filter(li => li.querySelector('.eb-toc-chev')).map(li => [li.querySelector('.eb-toc-item').dataset.ebGoto, li.querySelector('.eb-toc-chev').getAttribute('aria-expanded'), Array.from(li.querySelectorAll('.eb-toc-sec')).some(a => a.getClientRects().length > 0)])`;
      result.defaultOpen = await evaluate(openState);
      await shot('drawer-open');
      await click('.eb-drawer-toc li.eb-toc-ch:has(.eb-toc-item[data-eb-goto="heat"]) .eb-toc-chev');
      await EB_PAUSE(150);
      result.folded = await evaluate(openState);
      await shot('drawer-folded');
      await click('.eb-drawer-toc li.eb-toc-ch:has(.eb-toc-item[data-eb-goto="heat"]) .eb-toc-chev');
      await EB_PAUSE(150);
      result.unfolded = await evaluate(openState);
      await click('.eb-drawer-toc .eb-toc-sec[data-eb-goto="amino"]');
      await EB_PAUSE(400);
      result.jump = await evaluate(`(() => { ${EB_WIN_JS} const h = document.querySelector('.eb-sub[data-eb-id="amino"] > .eb-subtitle'); const r = h.getBoundingClientRect(); const f = document.querySelector('.eb-folio').getBoundingClientRect();
        return { drawer: document.querySelector('.eb-drawer').classList.contains('is-open'), hash: location.hash, onPage: onWin(r), current: Array.from(document.querySelectorAll('.eb-toc-sec[aria-current="true"]')).map(a => a.dataset.ebGoto), folio: ${EB_FOLIO}, red: getComputedStyle(document.querySelector('.eb-drawer-toc .eb-toc-sec[aria-current="true"]')).color }; })()`);
      // Aa: the first paragraph on a page in the middle of chapter 2 stays on screen at the largest size.
      await evaluate(`document.querySelector('.eb-toc:not(.eb-drawer-toc) .eb-toc-item[data-eb-goto="water"]').click()`);
      await EB_PAUSE(300);
      for (let i = 0; i < 3; i++) { await key('ArrowRight'); await EB_PAUSE(80); }
      const firstPara = `(() => { ${EB_WIN_JS} const ps = Array.from(document.querySelectorAll('.eb-pages p')).filter(p => Array.from(p.getClientRects()).some(onWin)); return ps[0]?.textContent.slice(0, 40) ?? null; })()`;
      const isShown = text => `(() => { ${EB_WIN_JS} return Array.from(document.querySelectorAll('.eb-pages p')).filter(p => p.textContent.startsWith(${JSON.stringify(text ?? '')})).some(p => Array.from(p.getClientRects()).some(onWin)); })()`;
      result.aaText = await evaluate(firstPara);
      result.aaBefore = await evaluate(EB_FOLIO);
      await evaluate(`document.querySelector('.vam-read-scale').click()`);
      await EB_PAUSE(150);
      await evaluate(`document.querySelector('.vam-read-scale-item:last-child').click()`);
      await EB_PAUSE(400);
      result.aaAfter = { shown: await evaluate(isShown(result.aaText)), folio: await evaluate(EB_FOLIO), scale: await evaluate('document.documentElement.dataset.ebScale') };
      // Reload, and a new visit without the address, come back to the same page.
      result.beforeReload = await evaluate(EB_FOLIO);
      await reload();
      await EB_PAUSE(300);
      result.afterReload = await evaluate(EB_FOLIO);
      const url = (await evaluate('location.href')).split('#')[0];
      const loaded = send.waitEvent('Page.loadEventFired');
      await send('Page.navigate', { url });
      await Promise.race([loaded, EB_PAUSE(2500)]);
      await settled(send, 1800);
      await EB_PAUSE(300);
      result.newVisit = await evaluate(EB_FOLIO);
      return result;
    }, ebookPagesBook());
    if (!report) return;
    const tree = report.tree;
    for (const [name, toc] of [['title page', tree.title], ['drawer', tree.drawer]]) {
      assert.deepEqual(toc.chapters, [...EB_TOP, 'eb-end'], `${name}: one row per chapter plus the end matter`);
      assert.equal(toc.nested, true, `${name}: every section (deeper levels included) is listed under its chapter: ${JSON.stringify(tree.subs)}`);
      assert.deepEqual(toc.chevrons, [['root', false], ['heat', true], ['water', true], ['salt', true], ['eb-end', false]], `${name}: a chevron only on chapters with sections`);
      assert.ok(Number(toc.weights[0]) >= 600 && Number(toc.weights[1]) < 600, `${name}: chapters bold, sections normal: ${toc.weights}`);
    }
    assert.ok(tree.subs.includes('deep') && tree.subs.includes('amino'), JSON.stringify(tree.subs));
    assert.deepEqual(report.tapFocus, { current: 'true', inDrawer: true, outline: 'none', quiet: true }, 'a tap puts the focus on the current item without an outline');
    assert.equal(report.keyFocus.quiet, false, 'a key press lets the focus outline show again');
    assert.deepEqual(report.defaultOpen, [['heat', 'true', true], ['water', 'false', false], ['salt', 'false', false]], 'only the current chapter is unfolded');
    assert.deepEqual(report.folded[0], ['heat', 'false', false], 'the chevron folds the chapter');
    assert.deepEqual(report.unfolded[0], ['heat', 'true', true], 'and unfolds it again');
    assert.deepEqual([report.jump.drawer, report.jump.hash, report.jump.onPage, report.jump.current], [false, '#amino', true, ['amino', 'amino']], `a section in the contents closes the drawer and shows its page: ${JSON.stringify(report.jump)}`);
    assert.ok(/^rgb\(168, 50, 43\)$/.test(report.jump.red), `the current section is red: ${report.jump.red}`);
    assert.ok(report.aaText && /Water/.test(report.aaText), `a chapter 2 paragraph was on the page: ${report.aaText}`);
    assert.equal(report.aaAfter.shown, true, `Aa keeps the same paragraph on screen: ${JSON.stringify([report.aaText, report.aaBefore, report.aaAfter])}`);
    assert.notEqual(report.aaAfter.scale, '1');
    assert.deepEqual(report.afterReload, report.beforeReload, 'a reload shows the same page');
    assert.deepEqual(report.newVisit, report.beforeReload, 'a new visit opens on the page read last');
  });
}

for (const [width, height] of [[375, 640], [1280, 800]]) {
  test(`sharing ebook reader: a paragraph that splits across pages leaves at least two lines on each page (headless Chrome, ${width}x${height})`, async t => {
    const report = await ebookPage(t, 'ebook-split', width, height, async ({ evaluate, key }) => {
      const pages = await ebWalk(evaluate, key, EB_SPLITS);
      return { pages };
    }, variantFile('ebook-split', data => {
      const long = n => Array.from({ length: n }, (_, i) => `Sentence ${i + 1} of a long paragraph that runs on over more than one page.`).join(' ');
      const paras = Array.from({ length: 8 }, (_, k) => `<p>${long(70 + 11 * k)}</p><p>Short paragraph ${k}.</p>`).join('');
      Object.assign(data.nodes.find(node => node.id === 'heat'), { detailHtml: paras });
    }));
    if (!report) return;
    const splits = report.pages.flat();
    assert.ok(splits.length >= 2, `the long paragraphs split across pages: ${JSON.stringify(report.pages.length)} pages, ${splits.length} fragments`);
    for (const f of splits) assert.ok(f.shown >= 2, `a split paragraph leaves at least two lines on a page: ${JSON.stringify(f)}`);
    for (const f of splits) assert.ok(f.lines - f.shown >= 2, `and at least two lines on the other page(s): ${JSON.stringify(f)}`);
  });
}

test('sharing ebook reader: a blank paragraph is marked eb-blank and the paragraph after it keeps the 2em indent; copying a paragraph gives its own text (headless Chrome, 375x640)', async t => {
  const report = await ebookPage(t, 'ebook-blank', 375, 640, async ({ evaluate }) => evaluate(`(() => {
    ${EB_INDENT_JS}
    const ps = Array.from(document.querySelectorAll('.eb-chapter[data-eb-id="heat"] .eb-prose p:not(.eb-dup)'));
    const blank = ps.find(p => p.classList.contains('eb-blank'));
    const after = blank?.nextElementSibling;
    const copy = p => { const sel = getSelection(); sel.removeAllRanges(); sel.selectAllChildren(p); const out = sel.toString(); sel.removeAllRanges(); return [out.slice(0, 3), p.textContent.slice(0, 3)]; };
    return { lang: document.documentElement.lang, blankCount: ps.filter(p => !p.children.length && !p.textContent.trim()).length, blankMarked: ps.filter(p => p.classList.contains('eb-blank')).length, afterText: after?.textContent.slice(0, 20) ?? null, afterIndent: after ? indentOf(after) : null, beforeIndent: indentOf(ps[0]), copies: ps.filter(p => p.textContent.trim()).map(copy) };
  })()`), variantFile('ebook-blank', data => {
    data.contentLanguage = 'zh-TW';
    Object.assign(data.nodes.find(node => node.id === 'heat'), { detailHtml: '<p>第一段文字，用來當作前一段。</p><p>   </p><p>空白段之後的這一段，應該只縮排兩個字。</p><p>Copy me: a paragraph with <em>inline</em> parts.</p>' });
  }));
  if (!report) return;
  assert.equal(report.lang, 'zh-TW', JSON.stringify(report));
  assert.deepEqual([report.blankCount, report.blankMarked], [1, 1], `a paragraph with only whitespace gets eb-blank: ${JSON.stringify(report)}`);
  assert.equal(report.afterIndent, 2, `the paragraph after a blank one starts at exactly the 2em indent: ${JSON.stringify(report)}`);
  assert.equal(report.beforeIndent, 2, `an ordinary paragraph keeps the 2em indent: ${JSON.stringify(report)}`);
  assert.ok(report.copies.length >= 3 && report.copies.every(([copied, own]) => copied === own), `copying a paragraph starts with the paragraph's own first characters (no inserted spaces): ${JSON.stringify(report.copies)}`);
});

test('sharing ebook reader: turning a phone sideways keeps the paragraph the reader was on (headless Chrome, 375x640 -> 640x375)', async t => {
  // The paragraph that starts the shown page; after the resize the page shown must still contain it.
  const FIRST = `(() => { const box = document.querySelector('.eb-page').getBoundingClientRect();
    const el = Array.from(document.querySelectorAll('.eb-flow p, .eb-flow h2, .eb-flow h3')).find(e => Array.from(e.getClientRects()).some(r => r.width > 0 && r.bottom > box.top + 2 && r.top < box.bottom - 2));
    return el ? el.textContent.trim().slice(0, 40) : null; })()`;
  const SHOWN = text => `(() => { const box = document.querySelector('.eb-page').getBoundingClientRect();
    return Array.from(document.querySelectorAll('.eb-flow p, .eb-flow h2, .eb-flow h3')).some(e => e.textContent.trim().startsWith(${JSON.stringify(text)}) && Array.from(e.getClientRects()).some(r => r.width > 0 && r.bottom > box.top + 2 && r.top < box.bottom - 2)); })()`;
  const report = await ebookPage(t, 'ebook-resize', 375, 640, async ({ evaluate, key, send }) => {
    for (let i = 0; i < 6; i++) { await key('ArrowRight'); await EB_PAUSE(120); }
    const before = { folio: await evaluate(EB_FOLIO), first: await evaluate(FIRST) };
    await send('Emulation.setDeviceMetricsOverride', { width: 640, height: 375, deviceScaleFactor: 1, mobile: true });
    await EB_PAUSE(700);
    return { before, after: await evaluate(EB_FOLIO), shown: before.first ? await evaluate(SHOWN(before.first)) : null };
  }, ebookPagesBook());
  if (!report) return;
  assert.ok(report.before.first && report.before.folio[0] === 7, `six turns from the cover: ${JSON.stringify(report)}`);
  assert.equal(report.shown, true, `after turning the phone sideways the same paragraph is on the shown page: ${JSON.stringify(report)}`);
});

test('sharing ebook reader: closing the picture box on a page that starts mid-paragraph stays on that page (headless Chrome, 375x640)', async t => {
  // True when the shown page begins inside a paragraph that started on the page before.
  const MID = `(() => { const box = document.querySelector('.eb-page').getBoundingClientRect();
    for (const e of document.querySelectorAll('.eb-flow p, .eb-flow h2, .eb-flow h3, .eb-flow figure')) { const rs = Array.from(e.getClientRects()).filter(r => r.width > 0);
      if (rs.some(r => r.bottom > box.top + 2 && r.top < box.bottom - 2)) { if (!(rs[0].top < box.top - 2)) return false; break; } }
    const img = Array.from(document.querySelectorAll('.eb-flow .eb-prose img')).find(i => { const r = i.getBoundingClientRect(); const mid = r.top + r.height / 2; return r.width > 0 && mid > box.top && mid < box.bottom; });
    if (!img) return false; img.dataset.testPick = '1'; return true; })()`;
  const report = await ebookPage(t, 'ebook-box-mid', 375, 640, async ({ evaluate, key }) => {
    let found = false;
    for (let i = 0; i < 200 && !found; i++) { await key('ArrowRight'); await EB_PAUSE(100); found = await evaluate(MID); }
    const before = await evaluate(EB_FOLIO);
    await evaluate(`document.querySelector('img[data-test-pick]').click()`);
    await EB_PAUSE(250);
    const open = await evaluate(`!document.querySelector('.eb-lightbox').hidden`);
    await key('Escape');
    await EB_PAUSE(250);
    return { found, before, open, after: await evaluate(EB_FOLIO) };
  }, variantFile('ebook-box-mid', data => {
    // Long paragraphs of many lengths, each followed by a small picture: whatever the fonts, some page starts in the
    // middle of a paragraph and also shows a picture.
    data.assets.pic = pngDataUri(40, 30, [180, 60, 60]);
    const long = n => Array.from({ length: n }, (_, i) => `Sentence ${i + 1} of a long paragraph that runs on to the next page.`).join(' ');
    const parts = Array.from({ length: 14 }, (_, k) => `<p>${long(18 + 3 * k)}</p><p><img src="vam-asset:pic" alt="pic ${k}"></p>`).join('');
    Object.assign(data.nodes.find(node => node.id === 'heat'), { detailHtml: `${parts}<p>After the pictures.</p>` });
  }));
  if (!report) return;
  assert.deepEqual([report.found, report.open], [true, true], JSON.stringify(report));
  assert.deepEqual(report.after, report.before, `closing the picture box shows the page it was opened on: ${JSON.stringify(report)}`);
});

test('sharing ebook reader: every turn moves exactly one page, and a page that opens mid-paragraph stays when the flow above it grows (headless Chrome, 375x640)', async t => {
  const long = n => Array.from({ length: n }, (_, i) => `<p>${'Long paragraph text that runs over several lines of the page. '.repeat(9)}(${i})</p>`).join('');
  const report = await ebookPage(t, 'ebook-turns', 375, 640, async ({ evaluate }) => {
    await evaluate(`(async () => {
    const folio = () => Number(document.querySelector('.eb-folio b').textContent);
    const all = Number(document.querySelector('.eb-folio').textContent.split('/')[1]);
    const key = k => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const bad = [];
    for (let i = 1; i < all; i++) { const before = folio(); key('ArrowRight'); await frame(); if (folio() !== before + 1) bad.push(['next', before, folio()]); }
    for (let i = all; i > 1; i--) { const before = folio(); key('ArrowLeft'); await frame(); if (folio() !== before - 1) bad.push(['back', before, folio()]); }
    // A page that opens mid-paragraph stays put when the flow above it grows (the contents fold does that on a turn).
    key('Home');
    while (folio() > 1) { key('ArrowLeft'); await frame(); }
    let mid = null;
    for (let i = 1; i < all && !mid; i++) {
      key('ArrowRight'); await frame();
      const w = document.querySelector('.eb-page').getBoundingClientRect();
      const p = Array.from(document.querySelectorAll('.eb-book .eb-prose p')).find(e => { const r = e.getBoundingClientRect(); return r.top < w.top - 1 && r.bottom > w.top + 1; });
      if (p) mid = { page: folio(), p };
    }
    let grown = null;
    if (mid) {
      const pad = document.createElement('div'); pad.style.height = '3px';
      document.querySelector('.eb-titlepage').append(pad);
      await frame(); await frame();
      const w = document.querySelector('.eb-page').getBoundingClientRect(); const r = mid.p.getBoundingClientRect();
      grown = { before: mid.page, after: folio(), stillMid: r.top < w.top - 1 && r.bottom > w.top + 1 };
      pad.remove(); await frame();
    }
    window.__ebTurns = { all, bad, grown };
  })(), 0`);
    for (let i = 0; i < 300; i++) { const done = await evaluate('window.__ebTurns || null'); if (done) return done; await EB_PAUSE(100); }
    return { all: 0, bad: ['no result'] };
  }, variantFile('ebook-turns', data => {
    const set = (id, patch) => Object.assign(data.nodes.find(node => node.id === id), patch);
    set('heat', { detailHtml: long(6) });
    set('maillard', { detailHtml: long(4) });
    set('water', { detailHtml: long(5) });
    set('salt', { detailHtml: long(3) });
  }));
  if (!report) return;
  assert.ok(report.all > 8, JSON.stringify(report));
  assert.deepEqual(report.bad, [], `a turn that is not exactly one page: ${JSON.stringify(report.bad)}`);
  assert.ok(report.grown, `the book has a page that opens mid-paragraph: ${JSON.stringify(report)}`);
  assert.deepEqual([report.grown.after, report.grown.stillMid], [report.grown.before, true], `the flow above growing keeps the page that opens mid-paragraph: ${JSON.stringify(report.grown)}`);
});

test('sharing ebook reader: pictures are not lazy, so a picture arriving late never re-flows the pages being read (headless Chrome, 375x640)', async t => {
  const report = await ebookPage(t, 'ebook-eager', 375, 640, async ({ evaluate }) => evaluate(`({ lazy: document.querySelectorAll('.eb-flow img[loading="lazy"]').length, all: document.querySelectorAll('.eb-flow .eb-prose img[src^="https:"]').length })`),
    variantFile('ebook-eager', data => { Object.assign(data.nodes.find(node => node.id === 'heat'), { detailHtml: '<p>Text.</p><p><img src="https://example.invalid/a.png" alt="web picture"></p><p>More.</p>' }); }));
  if (!report) return;
  assert.ok(report.all > 0, JSON.stringify(report));
  assert.equal(report.lazy, 0, `no picture in the book loads lazily: ${JSON.stringify(report)}`);
});

test('sharing ebook reader: a tall picture set inside a paragraph with its caption fits whole on one page (headless Chrome, 1280x800)', async t => {
  const tall = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="1713"><rect width="1280" height="1713" fill="#888"/></svg>')}`;
  const report = await ebookPage(t, 'ebook-tall-pic', 1280, 800, async ({ evaluate, key }) => {
    await ebShow(evaluate, key, '.eb-chapter[data-eb-id="heat"] p.vam-picture-paragraph img');
    await EB_PAUSE(200);
    return evaluate(`(() => {
    const img = document.querySelector('.eb-chapter[data-eb-id="heat"] p.vam-picture-paragraph img');
    if (!img) return { missing: document.querySelector('.eb-chapter[data-eb-id="heat"] .eb-prose')?.innerHTML.slice(0, 300) };
    const frame = document.querySelector('.eb-page').getBoundingClientRect();
    const r = img.getBoundingClientRect();
    return { loaded: img.complete && img.naturalHeight, frameH: frame.height, h: r.height, top: r.top - frame.top, bottom: r.bottom - frame.top, rects: img.getClientRects().length, w: r.width, frameW: frame.width };
  })()`);
  }, variantFile('ebook-tall-pic', data => {
    Object.assign(data.nodes.find(node => node.id === 'heat'), { detailHtml: '<p>Text before the picture.</p><p class="vam-picture-paragraph"><img src="' + tall + '" alt="a tall statue"><br>A tall statue<br><span class="vam-image-source">Source: somewhere</span></p><p>Text after.</p>' });
  }));
  if (!report) return;
  assert.ok(report.loaded && report.h > 0, JSON.stringify(report));
  assert.ok(report.top >= -1 && report.bottom <= report.frameH + 1, `the picture lies whole inside the page: ${JSON.stringify(report)}`);
  assert.ok(report.h <= report.frameH - 60, `room is left on the page for the caption: ${JSON.stringify(report)}`);
});

for (const lang of ['zh-TW', 'en']) test(`sharing ebook reader: headings stand out from the text (a bold-only line is a heading; every level clearly larger than the body), paragraphs are spaced (${lang}, headless Chrome, 375x812)`, async t => {
  const report = await ebookPage(t, 'ebook-heads-' + lang, 375, 812, async ({ evaluate, key }) => {
   const result = await evaluate(`(() => {
    ${EB_INDENT_JS}
    const px = (el, prop) => parseFloat(getComputedStyle(el)[prop]);
    const body = document.querySelector('.eb-chapter[data-eb-id="heat"] .eb-prose p:not(.eb-dup):not(.eb-bold-head)');
    const head = document.querySelector('.eb-chapter[data-eb-id="heat"] .eb-prose p.eb-bold-head');
    const size = el => el ? Math.round(px(el, 'fontSize') / px(body, 'fontSize') * 100) / 100 : null;
    return { lang: document.documentElement.lang, head: head && { text: head.textContent, role: head.getAttribute('role'), indent: indentOf(head), size: size(head), above: px(head, 'marginTop') / px(head, 'fontSize'), below: px(head, 'marginBottom') / px(head, 'fontSize'), weight: getComputedStyle(head).fontWeight },
      chapter: size(document.querySelector('.eb-chapter[data-eb-id="heat"] .eb-chtitle')), section: size(document.querySelector('.eb-sub .eb-subtitle')), end: size(document.querySelector('.eb-end-title')),
      gap: px(body, 'marginBottom') / px(body, 'fontSize'), notHead: Array.from(document.querySelectorAll('.eb-prose p.eb-bold-head')).map(p => p.textContent) };
  })()`);
   // A heading stays with what follows: on no shown page is the last line of text a heading (the water chapter has headings after runs of lines of every length).
   result.lastBlocks = await ebWalk(evaluate, key, `(() => { ${EB_LINES_JS}
     let best = null; const w = document.createTreeWalker(document.querySelector('.eb-book'), NodeFilter.SHOW_TEXT); let n;
     while ((n = w.nextNode())) { if (!n.data.trim() || n.parentElement.closest('.eb-dup')) continue; const rg = document.createRange(); rg.selectNodeContents(n);
       for (const r of rg.getClientRects()) if (onWin(r) && (!best || r.bottom >= best.bottom - 1)) best = { bottom: r.bottom, el: n.parentElement }; }
     return best && { text: best.el.textContent.trim().slice(0, 40), head: !!best.el.closest('h1, h2, h3, h4, h5, h6, p.eb-bold-head, .eb-subtitle, .eb-chtitle, .eb-end-title') }; })()`);
   return result;
  }, variantFile('ebook-heads-' + lang, data => {
    data.contentLanguage = lang;
    const set = (id, patch) => Object.assign(data.nodes.find(node => node.id === id), patch);
    set('heat', { detailHtml: '<p>Opening paragraph of the chapter, long enough to wrap.</p><p><strong>A heading inside the section</strong></p><p>The paragraph after the heading.</p><p>Body with <strong>a bold phrase</strong> inside.</p><p><strong>This bold paragraph is far too long to be a heading because it goes on and on past forty characters</strong></p>' });
    const filler = n => Array.from({ length: n }, (_, i) => `<p>Filler line ${i + 1}.</p>`).join('');
    set('water', { detailHtml: Array.from({ length: 16 }, (_, k) => `${filler(2 + k)}<h4>Stress heading ${k + 1}</h4><p>Text after stress heading ${k + 1} that is long enough to wrap over a couple of lines on a phone screen.</p>`).join('') });
  }));
  if (!report) return;
  const h = report.head;
  assert.ok(h, JSON.stringify(report));
  assert.deepEqual([h.text, h.role, h.indent, h.weight], ['A heading inside the section', 'heading', 0, '700'], JSON.stringify(report));
  assert.ok(report.lastBlocks.filter(Boolean).length > 5 && report.lastBlocks.every(b => !b || !b.head), `no shown page ends with a heading: ${JSON.stringify(report.lastBlocks.filter(b => b && b.head))}`);
  assert.ok(h.size >= 1.3 && h.above > h.below && h.above >= 1.2, `a heading inside a section is larger, unindented, with more room above than below: ${JSON.stringify(report)}`);
  assert.deepEqual(report.notHead, ['A heading inside the section'], 'a bold phrase in a paragraph or a long bold paragraph is not a heading');
  assert.ok(report.section >= 1.45 && report.section > h.size, `section titles are a step larger: ${JSON.stringify(report)}`);
  assert.ok(report.chapter >= 1.9 && report.chapter > report.section, `chapter titles are a step larger again: ${JSON.stringify(report)}`);
  assert.ok(report.end >= 1.9, `the end-matter title is as large as a chapter title: ${JSON.stringify(report)}`);
  assert.ok(Math.abs(report.gap - 0.7) < 0.05, `space between paragraphs: ${JSON.stringify(report)}`);
});

test('sharing ebook reader: what is not the running text does not look like it: callout boxes, captions, source lines, chart colours (headless Chrome, 375x640)', async t => {
  const body = 'Body text that fills a few lines on a phone so that boxes land at every height of a page. '.repeat(3);
  const box = n => `<div class="callout" data-callout="warning"><div class="callout-title"><div class="callout-icon"><svg width="24" height="24"></svg></div><div class="callout-title-inner">Note ${n}</div></div><div class="callout-content"><p>${body}</p></div></div>`;
  const chart = '<svg class="pele pele-xychart" viewBox="0 0 700 100" width="700" height="100" style="--_fg:var(--pele-fg,#1f1f1f)" fill="var(--_fg)"><text class="pele-title" x="9" y="20">Chart</text></svg>';
  const report = await ebookPage(t, 'ebook-not-body', 375, 640, async ({ evaluate, key, send }) => {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    const result = await evaluate(`(() => {
      ${EB_INDENT_JS}
      const heat = document.querySelector('.eb-chapter[data-eb-id="heat"] .eb-prose');
      const look = el => { const c = getComputedStyle(el); return { size: parseFloat(c.fontSize), color: c.color, bg: c.backgroundColor, left: parseFloat(c.borderLeftWidth) }; };
      const lines = Array.from(heat.querySelectorAll('p.eb-note-line')).map(p => p.textContent);
      return { body: look(heat.querySelector('p')), page: getComputedStyle(document.body).backgroundColor, box: look(heat.querySelector('.callout')), title: getComputedStyle(heat.querySelector('.callout-title')).display, boxIndent: indentOf(heat.querySelector('.callout p')),
        folded: Array.from(heat.querySelectorAll('.callout.is-collapsed')).map(e => e.getBoundingClientRect().height), lines, line: look(heat.querySelector('p.eb-note-line')), caption: look(heat.querySelector('p.vam-picture-paragraph')), chartText: getComputedStyle(heat.querySelector('svg.pele text')).fill };
    })()`);
    result.split = (await ebWalk(evaluate, key, `(() => { const w = document.querySelector('.eb-page').getBoundingClientRect();
      return Array.from(document.querySelectorAll('.eb-prose .callout')).filter(e => { const r = e.getBoundingClientRect(); return r.height <= w.height && r.top < w.bottom - 1 && r.bottom > w.top + 1 && (r.top < w.top - 1 || r.bottom > w.bottom + 1); }).map(e => e.textContent.slice(0, 8)); })()`)).flat();
    return result;
  }, variantFile('ebook-not-body', data => {
    Object.assign(data.nodes.find(node => node.id === 'heat'), { detailHtml: `<p>${body}</p>${chart}<p>Diagram | A chart (drawn from this chapter's text, not a source image)</p><p>資料出處：PNAS 2025</p><p>（概念示意，依 <a href="https://example.com">Wikipedia</a> 繪製）</p><p>Source: this line is under a source line too</p><p>${body}</p><p>Source: this one follows running text and stays</p><p class="vam-picture-paragraph"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="x"><br>A caption</p>` + [1, 2, 3, 4, 5].map(n => `<p>${body}</p>${box(n)}`).join('') + box(6).replace('class="callout"', 'class="callout is-collapsible is-collapsed"').replace('class="callout-content"', 'class="callout-content" style="display: none;"') });
  }));
  if (!report) return;
  const seen = JSON.stringify(report);
  assert.ok(report.box.left >= 2 && report.box.bg !== 'rgba(0, 0, 0, 0)' && report.box.bg !== report.page, `a callout is a box: ${seen}`);
  assert.equal(report.title, 'flex', `icon and title share a line: ${seen}`);
  assert.deepEqual(report.folded, [0], `a folded box leaves no empty title: ${seen}`);
  assert.equal(report.boxIndent, 0, `no first-line indent in a box: ${seen}`);
  assert.equal(report.lines.length, 4, `only the lines right under the chart belong to it: ${seen}`);
  for (const part of [report.line, report.caption]) assert.ok(part.size < report.body.size && part.color !== report.body.color, `captions and source lines are smaller and quieter: ${seen}`);
  assert.equal(report.chartText, report.body.color, `chart text takes the page's colour in dark: ${seen}`);
  assert.deepEqual(report.split, [], `a box that fits a page is never split: ${seen}`);
});

test('sharing ebook reader: a callout taller than a page follows its heading and no page ends with a heading or a box title (headless Chrome, 375x640)', async t => {
  const body = 'Body text that fills a few lines on a phone so that boxes land at every height of a page. '.repeat(3);
  const tall = n => `<h3>Heading ${n}</h3><div class="callout" data-callout="note"><div class="callout-title"><div class="callout-title-inner">Box ${n}</div></div><div class="callout-content">${`<p>${body}</p>`.repeat(6)}</div></div>`;
  const report = await ebookPage(t, 'ebook-tall-box', 375, 640, async ({ evaluate, key }) => ({
    tall: await evaluate(`Array.from(document.querySelectorAll('.callout')).map(e => e.getBoundingClientRect().height > document.querySelector('.eb-pages').clientHeight)`),
    last: await ebWalk(evaluate, key, `(() => { ${EB_LINES_JS}
      let best = null; const w = document.createTreeWalker(document.querySelector('.eb-book'), NodeFilter.SHOW_TEXT); let n;
      while ((n = w.nextNode())) { if (!n.data.trim() || n.parentElement.closest('.eb-dup')) continue; const rg = document.createRange(); rg.selectNodeContents(n);
        for (const r of rg.getClientRects()) if (onWin(r) && (!best || r.bottom >= best.bottom - 1)) best = { bottom: r.bottom, el: n.parentElement }; }
      return best && best.el.closest('.eb-prose h3, .callout-title') ? best.el.textContent : null; })()`)
  }), variantFile('ebook-tall-box', data => {
    Object.assign(data.nodes.find(node => node.id === 'heat'), { detailHtml: [1, 2, 3, 4].map(n => `<p>${body.repeat(n)}</p>${tall(n)}`).join('') });
  }));
  if (!report) return;
  assert.deepEqual(report.tall, [true, true, true, true], JSON.stringify(report));
  assert.deepEqual(report.last.filter(Boolean), [], `a page ends with a heading or a box title: ${JSON.stringify(report)}`);
});

for (const [width, height] of [[375, 640], [1280, 800]]) {
  test(`sharing ebook reader: a book without the kind field, one that says 插圖書 and one with a value the reader does not know are laid out identically, in markup and in position, and have none of the kind markup (headless Chrome, ${width}x${height})`, async t => {
    const file = kindBookFile();
    const plain = await ebSnapshot(t, 'ebook-kind-none', width, height, [], file);
    if (!plain) return;
    // `--kind` with anything but figures/atlas writes no field (the exporter's rule); a file that was edited by hand to carry a value the reader does not know is patched in.
    const illustrated = await ebSnapshot(t, 'ebook-kind-illustrated', width, height, ['--kind', 'illustrated'], file);
    const edited = value => html => { assert.ok(html.includes('"bookKind":"figures"'), 'the demo file carries the field'); return html.replace('"bookKind":"figures"', `"bookKind":${value}`); };
    const unknown = await ebSnapshot(t, 'ebook-kind-unknown', width, height, ['--kind', 'figures'], file, edited('"poster"'));
    const number = await ebSnapshot(t, 'ebook-kind-number', width, height, ['--kind', 'figures'], file, edited('1'));
    const wrongCase = await ebSnapshot(t, 'ebook-kind-case', width, height, ['--kind', 'figures'], file, edited('"Atlas"'));
    assert.ok(plain.pages.length > 6, `the book has several pages: ${plain.pages.length}`);
    assert.ok(!/data-eb-kind|data-eb-group|data-eb-keep/.test(plain.dom), 'no kind markup in a book without a kind');
    for (const [name, other] of [['插圖書', illustrated], ['unknown string', unknown], ['number', number], ['wrong case', wrongCase]]) {
      assert.equal(other.dom, plain.dom, `${name}: the same markup`);
      assert.deepEqual(other.pages, plain.pages, `${name}: the same pages and positions`);
    }
  });
}

test('sharing ebook reader: a 圖解書 and a book without a kind keep the crop of their cover and next-chapter pictures (headless Chrome, 375x640)', async t => {
  const file = kindBookFile();
  const look = `(() => { const fit = sel => { const el = document.querySelector(sel); if (!el) return null; const c = getComputedStyle(el); const r = el.getBoundingClientRect(); return { fit: c.objectFit, w: Math.round(r.width), h: Math.round(r.height), ar: el.naturalHeight ? +(el.naturalWidth / el.naturalHeight).toFixed(2) : null }; };
    return { cover: fit('.eb-cover-img'), next: fit('.eb-next-img'), kind: document.querySelector('.eb').dataset.ebKind ?? null }; })()`;
  const run = async (kind) => bookPage(t, `ebook-crop-${kind}`, kind === 'none' ? ['--ebook'] : ['--ebook', '--kind', kind], 375, 640, async ({ evaluate, key }) => {
    await ebSettle(evaluate);
    const result = { cover: (await evaluate(look)).cover };
    result.kind = (await evaluate(look)).kind;
    result.next = null;
    for (let i = 0; i < 80 && !result.next; i++) { result.next = (await evaluate(look)).next; if (!result.next) { const f = await evaluate(EB_FOLIO); if (!f || f[0] >= f[1]) break; await key('ArrowRight'); await EB_PAUSE(40); } }
    return result;
  }, file);
  const figures = await run('figures');
  if (!figures) return;
  const none = await run('none');
  for (const [name, other] of [['figures', figures], ['none', none]]) {
    assert.equal(other.cover.fit, 'cover', `${name}: the cover keeps its crop: ${JSON.stringify(other)}`);
    assert.equal(other.next && other.next.fit, 'cover', `${name}: the next picture keeps its crop: ${JSON.stringify(other)}`);
  }
  assert.equal(figures.kind, 'figures');
  assert.equal(none.kind, null);
});
for (const [width, height, kind] of [[375, 640, 'figures'], [360, 640, 'figures'], [1280, 800, 'figures']]) {
  test(`sharing ebook reader: in a 圖解書 a picture, its caption and its text share a page when they fit one, a narrower picture makes them fit down to the floor, and a picture is never cut or squeezed (headless Chrome, ${width}x${height})`, async t => {
    const report = await ebGroups(t, `ebook-groups-${kind}-${width}`, width, height, kind);
    if (!report) return;
    const seen = JSON.stringify(report.groups.map(g => ({ ...g, pic: undefined })));
    assert.ok(report.groups.length >= 8, `every picture, figure and chart leads a group: ${seen}`);
    const fitting = report.groups.filter(g => g.extent <= report.pageH + 1);
    assert.ok(fitting.length >= 4, `several groups fit a page: ${seen}`);
    for (const g of fitting) assert.ok(g.together, `a group that fits a page is whole on one page (${g.label}): ${JSON.stringify(g)} pageH ${report.pageH}`);
    for (const g of report.groups) {
      assert.ok(g.leadWhole, `the picture and its caption lines are whole on one page (${g.label}): ${JSON.stringify(g)}`);
      const ratio = g.pic.nat.w / g.pic.nat.h;
      assert.ok(Math.abs(g.pic.w / g.pic.h - ratio) / ratio < 0.03, `a picture keeps its shape (${g.label}): ${JSON.stringify(g)}`);
    }
    // A group that did not fit at full size was narrowed only above the floor: 60% of the screen (a photo) or 80% (a figure or chart) on a phone.
    if (width < 700) for (const g of report.groups) {
      const floor = g.drawn ? 0.8 : 0.6;
      if (g.extent <= report.pageH + 1 && g.pic.nat.w > 0 && g.pic.w < Math.min(g.pic.nat.w, report.vw) - 2) assert.ok(g.pic.w >= floor * report.vw - 2, `a narrowed picture stays above its floor (${g.label}): ${JSON.stringify(g)}`);
    }
    // A picture alone (no text under it) is a group of its own and stays whole.
    assert.ok(report.groups.some(g => !g.text && g.leadWhole), `a picture with no text stays whole: ${seen}`);
  });
}

for (const [width, height] of [[375, 640], [360, 640]]) {
  test(`sharing ebook reader: on a phone a figure or chart of a 圖解書 takes the whole screen width, its words read at 10px or more, a halo is behind them; without a kind they stay as they were (headless Chrome, ${width}x${height})`, async t => {
    const probe = `(() => { const fig = document.querySelector('.eb-book .vam-figure svg'); const chart = document.querySelector('.eb-book #mmd-1'); const rect = el => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), left: Math.round(r.left) }; };
      const k = fig.getBoundingClientRect().width / fig.viewBox.baseVal.width; const texts = Array.from(fig.querySelectorAll('text')).map(x => { const c = getComputedStyle(x); return { cls: x.getAttribute('class'), px: +(parseFloat(c.fontSize) * k).toFixed(2), size: parseFloat(c.fontSize), stroke: c.stroke, order: c.paintOrder }; });
      return { vw: innerWidth, fig: rect(fig), chart: rect(chart), texts }; })()`;
    const run = async kind => bookPage(t, `ebook-figures-${kind}-${width}`, kind === 'none' ? ['--ebook'] : ['--ebook', '--kind', kind], width, height, async ({ evaluate }) => {
      await ebSettle(evaluate);
      return evaluate(probe);
    }, kindBookFile());
    const kinded = await run('figures');
    if (!kinded) return;
    const none = await run('none');
    const seen = JSON.stringify({ kinded, none });
    assert.ok(kinded.fig.w >= width - 1 && kinded.fig.left <= 1, `the figure takes the screen width: ${seen}`);
    assert.ok(kinded.chart.w >= width - 1 && kinded.chart.left <= 1, `a chart takes the screen width: ${seen}`);
    assert.equal(kinded.texts.length, 3);
    for (const x of kinded.texts) assert.ok(x.px >= 10, `a figure word is 10px or more as seen (${x.cls}): ${seen}`);
    for (const x of kinded.texts.filter(x => x.cls !== 'fig-text-inv')) assert.ok(x.stroke !== 'none' && x.order.startsWith('stroke'), `a halo behind the word (${x.cls}): ${seen}`);
    assert.equal(kinded.texts.find(x => x.cls === 'fig-text-inv').stroke, 'none', 'the number on a bar has no halo');
    assert.ok(none.fig.w < width - 20 && none.chart.w < width - 20, `without a kind the figure and the chart keep the reading column: ${seen}`);
    assert.deepEqual(none.texts.map(x => [x.size, x.stroke]), [[11, 'none'], [13, 'none'], [11, 'none']], `without a kind the words keep their size and have no halo: ${seen}`);
  });
}
for (const [width, height] of [[375, 640], [1280, 800]]) {
  test(`sharing ebook reader: a Mermaid chart in a kind book keeps its own width as a cap and sits in the middle, a wider one shrinks to the page, a label with a digit is as wide as it was measured; a book without a kind is as before (headless Chrome, ${width}x${height})`, async t => {
    const run = async kind => bookPage(t, `ebook-chart-${kind}-${width}`, kind === 'none' ? ['--ebook'] : ['--ebook', '--kind', kind], width, height, async ({ evaluate }) => {
      await ebSettle(evaluate);
      return evaluate(CHART_PROBE);
    }, kindChartFile());
    const kinded = await run('figures');
    if (!kinded) return;
    const none = await run('none');
    const seen = JSON.stringify({ kinded, none });
    assert.ok(Math.abs(kinded.narrow.w - 120) <= 1, `a narrow chart keeps its own width, not the page width: ${seen}`);
    assert.ok(Math.abs(kinded.narrow.mid) <= 1.5, `a narrow chart is centred in the column: ${seen}`);
    assert.ok(kinded.wide.w <= kinded.vw + 1 && kinded.wide.w >= Math.min(kinded.col, 900) - 1, `a wide chart shrinks to the page (screen on a phone, column on a desktop): ${seen}`);
    assert.ok(Math.abs(kinded.wide.mid) <= 1.5, `a wide chart is centred: ${seen}`);
    assert.deepEqual([kinded.peleNarrow, kinded.peleWide], [kinded.narrow, kinded.wide], `a chart Obsidian drew itself is sized like a Mermaid one: ${seen}`);
    // The label: the reader's first-line float and paragraph margin are off, and the text is as wide as the drawing measured it (no Chinese-Latin gap added by the book).
    assert.equal(kinded.label.margin, '0px/0px', seen);
    assert.equal(kinded.label.before, 'none', seen);
    assert.equal(kinded.label.autospace, 'no-autospace', `the book's text-autospace stops at the chart: ${seen}`);
    assert.ok(Math.abs(kinded.label.textW - kinded.label.plainW) < 0.05, `a label with a digit is as wide as measured: ${seen}`);
    // Without a kind nothing changes: the chart is stretched to the column as before, the book's own text rules apply.
    assert.ok(none.narrow.w > 150, `without a kind the chart is as wide as it was: ${seen}`);
    assert.notEqual(none.label.autospace, 'no-autospace', seen);
  });
}
for (const [width, height] of [[1280, 800], [1024, 768]]) {
  test(`sharing ebook reader: on a desktop a portrait photo of a 圖解書 is narrowed so its text shares its page, down to 60% of its own width (headless Chrome, ${width}x${height})`, async t => {
    const read = `(() => { const flow = document.querySelector('.eb-flow'); const pageH = parseFloat(flow.style.getPropertyValue('--eb-page-h'));
      return Array.from(document.querySelectorAll('.eb-book p.vam-picture-paragraph[data-eb-group]')).map(p => { const id = p.getAttribute('data-eb-group'); const els = Array.from(document.querySelectorAll('.eb-book [data-eb-group="' + id + '"]')); const img = p.querySelector('img'); const w = img.getBoundingClientRect().width; const narrowed = !!p.style.getPropertyValue('--eb-pic-w');
        const kept = p.style.getPropertyValue('--eb-pic-w'); p.style.removeProperty('--eb-pic-w'); const full = img.getBoundingClientRect().width; const extent = els[els.length - 1].getBoundingClientRect().bottom - p.getBoundingClientRect().top; if (kept) p.style.setProperty('--eb-pic-w', kept);
        const shown = els[els.length - 1].getBoundingClientRect().bottom - p.getBoundingClientRect().top; return { w, full, narrowed, over: extent - pageH, fits: shown <= pageH + 1, h: full * img.naturalHeight / img.naturalWidth, ratio: img.naturalWidth / img.naturalHeight }; }); })()`;
    const file = variantFile('ebook-kind-upright', data => {
      Object.assign(data.assets, { port: pngDataUri(800, 1200, [60, 120, 60]) });
      data.nodes.find(node => node.id === 'heat').detailHtml = `<p>Opening.</p>${Array.from({ length: 12 }, (_, n) => kindPicture('port', `Upright ${n + 1}`, KIND_SENTENCE.repeat(n + 1))).join('')}`;
    });
    const rows = await bookPage(t, `ebook-upright-${width}`, ['--ebook', '--kind', 'figures'], width, height, async ({ evaluate }) => { await ebSettle(evaluate); return evaluate(read); }, file);
    if (!rows) return;
    const seen = JSON.stringify(rows);
    const narrowed = rows.filter(row => row.narrowed);
    assert.ok(narrowed.length >= 2, `portraits are narrowed: ${seen}`);
    for (const row of narrowed) { assert.ok(row.fits, `a narrowed portrait shares its page with its text: ${seen}`); assert.ok(row.w >= 0.6 * row.full - 2, `never below 60% of its own width: ${seen}`); }
    for (const row of rows.filter(row => row.over > 2 && (row.h - row.over - 3) * row.ratio > 0.6 * row.full + 3)) assert.ok(row.narrowed, `a portrait that can make room does: ${seen}`);
  });
}

test('sharing ebook reader: a web picture its note credits has no second, automatic source line in a 圖解書; one without a credit keeps it, and a book without a kind is as before (headless Chrome)', async t => {
  const src = 'https://upload.example.test/a.jpg';
  const file = variantFile('ebook-kind-credit', data => {
    data.nodes.find(node => node.id === 'heat').detailHtml = `<p>Opening.</p><p class="vam-picture-paragraph"><img src="${src}" alt="one"><br>A hall<br>來源：<a href="https://commons.example.test/a">Ann, CC BY 4.0</a></p><p>Text one.</p><p><img src="${src}" alt="two"></p><p>Source: Ben, CC BY 4.0</p><p>Text two.</p><p class="vam-picture-paragraph"><img src="${src}" alt="three"><br>A hall with no credit</p><p>Text three.</p><p><img src="${src}" alt="four"></p><p><img src="${src}" alt="five"></p><p><img src="${src}" alt="six"><br>來源：Cat, CC BY 4.0</p><p class="vam-picture-paragraph"><img src="${src}" alt="seven"><br>來源：Dan, CC BY 4.0<br><img src="${src}" alt="eight"></p><p>Last text.</p>`;
  });
  const look = async kind => bookPage(t, `ebook-credit-${kind}`, kind === 'none' ? ['--ebook'] : ['--ebook', '--kind', kind], 1280, 800, async ({ evaluate }) => evaluate(`(() => { const all = Array.from(document.querySelectorAll('.eb-book .eb-prose :is(img, .vam-image-source)')); return all.flatMap((el, i) => el.tagName === 'IMG' ? [[el.alt, all[i + 1]?.classList.contains('vam-image-source') ? 1 : 0]] : []); })()`), file);
  const figures = await look('figures');
  if (!figures) return;
  // Four and five follow each other without a credit, six credits itself, seven and eight share a paragraph that credits only seven.
  assert.deepEqual(figures, [['one', 0], ['two', 0], ['three', 1], ['four', 1], ['five', 1], ['six', 0], ['seven', 0], ['eight', 1]]);
  assert.deepEqual((await look('none')).map(row => row[1]), [1, 1, 1, 1, 1, 1, 1, 1]);
});
for (const kind of ['figures']) {
  test(`sharing ebook reader: in a 圖解書 a portrait picture keeps its own ratio at 1280x800 and 844x390: opener, subsection cover, a picture alone, with a caption line, narrowed (headless Chrome)`, async t => {
    const seen = [];
    for (const [width, height] of [[1280, 800], [844, 390]]) {
      const rows = await bookPage(t, `ebook-portrait-${kind}-${width}`, ['--ebook', '--kind', kind], width, height, async ({ evaluate }) => {
        await ebSettle(evaluate);
        return evaluate(EB_PICTURE_RATIOS);
      }, kindPortraitFile());
      if (!rows) return;
      seen.push(`${width}x${height} ${JSON.stringify(rows)}`);
      assert.ok(rows.length >= 9, `the book shows its pictures: ${rows.length}`);
      assert.ok(rows.some(p => p.where.startsWith('opener')) && rows.some(p => p.where.startsWith('sub ')), 'an opener and a subsection cover are among them: ' + JSON.stringify(rows));
      for (const p of rows) assert.ok(Math.abs(p.box - p.own) / p.own < 0.03, `${p.where} keeps its own ratio at ${width}x${height} (own ${p.own}, shown ${p.box}): ${JSON.stringify(rows)}`);
      if (width === 1280) assert.ok(rows.some(p => p.narrowed), `at least one picture is narrowed by the reader: ${JSON.stringify(rows)}`);
    }
  });
}
test('sharing ebook reader: a picture under a heading of a 圖解書 is narrowed only when the heading, the picture and its text then fit one page (headless Chrome, 1280x800)', async t => {
  const report = await bookPage(t, 'ebook-headed', ['--ebook', '--kind', 'figures'], 1280, 800, async ({ evaluate }) => {
    await ebSettle(evaluate);
    return evaluate(EB_HEADED_GROUPS);
  }, kindHeadedFile());
  if (!report) return;
  const seen = JSON.stringify(report);
  const narrowed = report.groups.filter(g => g.narrowed);
  assert.ok(narrowed.length >= 1 && report.groups.some(g => !g.narrowed && g.withHead > report.pageH + 1), `the book has a narrowed picture and one that does not fit even narrowed: ${seen}`);
  assert.ok(report.groups.every(g => g.headed), `every group is under a heading: ${seen}`);
  for (const g of narrowed) assert.ok(g.withHead <= report.pageH + 1, `a narrowed group fits its page with its heading (${g.label}): ${seen}`);
});
test('sharing ebook reader: in a kind book a figure or chart taller than the page shrinks as a whole and stays whole on one page, centred; one that fits is not changed (headless Chrome, 844x390 and 375x640)', async t => {
  for (const [width, height] of [[844, 390], [375, 640]]) {
    const run = async kind => bookPage(t, `ebook-tall-${kind}-${width}`, kind === 'none' ? ['--ebook'] : ['--ebook', '--kind', kind], width, height, async ({ evaluate, key }) => {
      await ebSettle(evaluate);
      const sizes = await evaluate(EB_TALL);
      const pages = await ebWalk(evaluate, key, EB_TALL_PAGES);
      return { sizes, whole: ['#fig-tall', '#pele-tall', '#mmd-tall', '#pele-fits'].map(sel => pages.some(p => p[sel] && p[sel].whole)) };
    }, kindTallFile());
    const kinded = await run('figures');
    if (!kinded) return;
    const seen = JSON.stringify(kinded);
    for (const s of kinded.sizes.slice(0, 3)) {
      assert.ok(s.boxH <= s.pageH + 1, `${s.id} is at most as high as the page at ${width}x${height}: ${seen}`);
      assert.ok(Math.abs(s.drawnW / s.drawnH - s.ratio) / s.ratio < 0.02, `${s.id} keeps its ratio: ${seen}`);
      assert.ok(Math.abs(s.mid) <= 1.5, `${s.id} is centred: ${seen}`);
    }
    assert.deepEqual(kinded.whole, [true, true, true, true], `each one is whole on a page: ${seen}`);
    const fits = kinded.sizes[3];
    assert.ok(Math.abs(fits.boxH - 100) <= 1 && Math.abs(fits.drawnW - 120) <= 1, `a chart that fits keeps its size: ${seen}`);
  }
});
for (const [width, height] of [[375, 640], [1280, 800]]) {
  test(`sharing ebook reader: a 圖集 scrolls by default; every picture keeps its own ratio, is not cropped and does not widen the page; a web picture sends no referrer (headless Chrome, ${width}x${height})`, async t => {
    const report = await bookPage(t, `atlas-pictures-${width}`, ['--ebook', '--kind', 'atlas'], width, height, async ({ evaluate }) => { await atlasSettle(evaluate); return evaluate(ATLAS_PICTURES); }, atlasPictureFile());
    if (!report) return;
    const seen = JSON.stringify(report);
    assert.ok(report.at && !report.eb, `the atlas page, not the paged book: ${seen}`);
    assert.equal(report.paged, false, `a 圖集 scrolls by default: ${seen}`);
    const loaded = report.images.filter(image => image.nw > 0);
    assert.ok(loaded.length >= 6, `the pictures are shown: ${seen}`);
    for (const image of report.images) {
      assert.notEqual(image.fit, 'cover', `a picture is never cropped (${image.alt}): ${seen}`);
      if (image.web) assert.equal(image.policy, 'no-referrer', `a web picture sends no referrer: ${seen}`);
    }
    assert.ok(report.images.some(image => image.web), `a web picture is among them: ${seen}`);
    for (const image of loaded) {
      const ratio = image.nw / image.nh;
      // The box has the picture's ratio; only a picture taller than the screen is held at the screen's height, and is then drawn whole inside its box.
      const own = Math.abs(image.w / image.h - ratio) / ratio < 0.03 || (image.fit === 'contain' && Math.abs(image.h - report.vh) <= 4);
      assert.ok(own, `a picture keeps its own ratio (${image.alt}): ${seen}`);
      assert.ok(image.w <= report.vw + 1, `a picture is not wider than the screen (${image.alt}): ${seen}`);
    }
    assert.ok(report.scrollW <= report.vw, `no sideways scroll: ${seen}`);
    for (const right of report.charts) assert.ok(right <= report.vw + 1, `a chart stays on the screen: ${seen}`);
  });
}

test('sharing ebook reader: a flowchart in a 圖集 card has label text that stands clearly out from its box (headless Chrome, 1280x800)', async t => {
  const probe = `(() => { const pen = document.createElement('canvas').getContext('2d'); const rgb = value => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = '#000'; pen.fillStyle = value; pen.fillRect(0, 0, 1, 1); return Array.from(pen.getImageData(0, 0, 1, 1).data).slice(0, 3); };
    const lum = ([r, g, b]) => { const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const box = rgb(getComputedStyle(document.getElementById('pele-box')).fill), label = rgb(getComputedStyle(document.getElementById('pele-label')).fill);
    const [a, b] = [lum(box), lum(label)].sort((x, y) => y - x); return { box, label, contrast: (a + 0.05) / (b + 0.05) }; })()`;
  const report = await bookPage(t, 'atlas-chart-colour', ['--ebook', '--kind', 'atlas'], 1280, 800, async ({ evaluate }) => { await atlasSettle(evaluate); return evaluate(probe); }, atlasPictureFile());
  if (!report) return;
  assert.ok(report.contrast >= 4.5, `the label stands out from the box fill: ${JSON.stringify(report)}`);
});
test('sharing ebook reader: in a 圖集 every picture credit, source line and source link is on the last page and none before it; a question is asked again after the last section; a closing quotation stays; a title keeps its characters (headless Chrome, 1280x800)', async t => {
  const report = await bookPage(t, 'atlas-credits', ['--ebook', '--kind', 'atlas'], 1280, 800, async ({ evaluate }) => {
    await atlasSettle(evaluate);
    const result = await evaluate(ATLAS_CREDITS);
    result.hintBefore = await evaluate(`(() => { const asks = Array.from(document.querySelectorAll('.at-ask')); return asks.map(a => Array.from(a.querySelectorAll('.at-hint')).map(h => h.textContent)); })()`);
    // Choosing at the first question is remembered by the second.
    await evaluate(`document.querySelector('#heat ~ .at-ask .at-answers button:nth-child(2)').click()`);
    result.hintAfter = await evaluate(`(() => { const asks = Array.from(document.querySelectorAll('.at-ask')); return asks.map(a => Array.from(a.querySelectorAll('.at-hint')).map(h => h.textContent)); })()`);
    return result;
  }, atlasCreditsFile('en'));
  if (!report) return;
  assertAtlasCredits(report, ATLAS_SOURCE_WORDS.en, 'en');
  const seen = JSON.stringify(report);
  assert.ok(report.inside.links.includes('https://report.example.test/iota'), `a source link in the text is on the last page: ${seen}`);
  assert.ok(!report.before.text.includes('Iota') && !/來源/.test(report.before.text), `the bracket goes with the link: ${seen}`);
  assert.ok(report.before.text.includes('The sky is blue and the sentence stays.'), `the sentence reads on without the bracket: ${seen}`);
  // The chapter's question: first at its own section, again after the last of its sections and before the next chapter.
  const at = report.sections.findIndex(section => section.id === 'heat');
  const first = report.sections.findIndex((section, i) => i > at && section.kind === 'at-ask');
  const again = report.sections.findIndex(section => section.id === 'water') - 1;
  assert.ok(first > at && again > first && report.sections[again].kind === 'at-ask', `the question is asked again just before the next chapter: ${seen}`);
  assert.ok(report.sections.slice(first + 1, again).some(section => section.kind === 'at-idea'), `the sections of the chapter come between: ${seen}`);
  assert.deepEqual(report.sections[first].buttons, ['The crust', 'The juice'], seen);
  assert.deepEqual(report.sections[again].buttons, ['The crust', 'The juice'], seen);
  const nth = report.hintBefore.map(hints => hints.join('|'));
  assert.ok(nth.some(hints => hints.includes('You did not choose at the start.')), `before choosing, the second question says so: ${seen}`);
  assert.ok(report.hintAfter.flat().some(hint => hint.includes('At the start you chose: The juice')), `the second question names the first choice: ${seen}`);
  assert.ok(report.salt && report.salt.includes('Stay hungry, stay foolish.'), `a closing quotation without a question mark stays in the text: ${seen}`);
  assert.ok(!report.sections.some(section => section.kind === 'at-ask' && section.text.includes('Stay hungry')), `it is not turned into a question: ${seen}`);
  const title = '你會說「不要！」，還是沉默？';
  assert.equal(report.waterHeading, title, `the title keeps all its characters: ${seen}`);
  assert.ok(report.questions.includes(title), `a question keeps all its characters: ${seen}`);
});

test('sharing ebook reader: in a translated 圖集 (ja) the Sources heading, credit lines and question that are written in Japanese are found by their place in the original (headless Chrome, 1280x800)', async t => {
  const report = await bookPage(t, 'atlas-credits-ja', ['--ebook', '--kind', 'atlas'], 1280, 800, async ({ evaluate }) => {
    await evaluate(`(() => { const s = document.querySelector('.at-language'); s.value = 'ja'; s.dispatchEvent(new Event('change')); })()`);
    await atlasSettle(evaluate);
    const result = await evaluate(ATLAS_CREDITS);
    await evaluate(`document.querySelector('#heat ~ .at-ask .at-answers button:nth-child(2)').click()`);
    result.hintAfter = await evaluate(`Array.from(document.querySelectorAll('.at-ask .at-hint'), h => h.textContent)`);
    return result;
  }, atlasCreditsFile('ja'));
  if (!report) return;
  const seen = JSON.stringify(report);
  assert.equal(report.heading, ATLAS_SOURCE_WORDS.ja.title, `the Japanese text is the one shown: ${seen}`);
  assertAtlasCredits(report, ATLAS_SOURCE_WORDS.ja, 'ja');
  assert.ok(!report.before.text.includes('出典'), `the Japanese Sources heading is not before the last page: ${seen}`);
  const at = report.sections.findIndex(section => section.id === 'heat');
  const first = report.sections.findIndex((section, i) => i > at && section.kind === 'at-ask');
  const again = report.sections.findIndex(section => section.id === 'water') - 1;
  assert.ok(first > at && again > first && report.sections[again].kind === 'at-ask', `the question screen shows and is asked again: ${seen}`);
  assert.ok(report.sections[first].text.includes('どちらを残しますか'), `the Japanese question is shown: ${seen}`);
  assert.deepEqual(report.sections[first].buttons, ['皮', '汁'], seen);
  assert.deepEqual(report.sections[again].buttons, ['皮', '汁'], seen);
  assert.ok(report.hintAfter.some(hint => hint.includes('汁')), `the repeat names the first choice: ${seen}`);
});
test('sharing ebook reader: a 圖集 switches to pages: one section shows, the place is kept both ways, arrows and buttons turn, a contents link works again after going back, the mode survives a reload, Aa changes the text size (headless Chrome, 1280x800)', async t => {
  const report = await bookPage(t, 'atlas-pager', ['--ebook', '--kind', 'atlas'], 1280, 800, async ({ evaluate, click, key, reload }) => {
    const wait = () => EB_PAUSE(150);
    const r = {};
    await atlasSettle(evaluate);
    r.start = await evaluate(ATLAS_STATE);
    // Scrolling reads section 3; the switch to pages shows it.
    await evaluate(`Array.from(document.querySelector('main.at').children).filter(el => el.tagName === 'SECTION')[3].scrollIntoView()`);
    await wait();
    await evaluate(`document.querySelector('.at-mode').click()`);
    await wait();
    r.paged = await evaluate(ATLAS_STATE);
    await key('ArrowRight'); await wait();
    r.right = await evaluate(ATLAS_STATE);
    await click('.at-turn[aria-label="Next page"]'); await wait();
    r.next = await evaluate(ATLAS_STATE);
    await click('.at-turn[aria-label="Previous page"]'); await wait();
    r.previous = await evaluate(ATLAS_STATE);
    await key('ArrowLeft'); await wait();
    r.left = await evaluate(ATLAS_STATE);
    // The contents link, used, gone back from and used again.
    r.contents = [];
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 40; i++) {
        const state = await evaluate(ATLAS_STATE);
        if (state.shown[0] === state.contents) break;
        await key('ArrowLeft'); await wait();
      }
      await click('.at-contents a[href="#water"]'); await wait();
      r.contents.push(await evaluate(ATLAS_STATE));
    }
    // A reload keeps the mode; Aa makes the text larger.
    await reload();
    await EB_PAUSE(500);
    r.reloaded = await evaluate(ATLAS_STATE);
    await click('.vam-read-scale'); await wait();
    await click('.vam-read-scale-item[data-scale="1.3"]'); await wait();
    r.size = await evaluate(ATLAS_STATE);
    // Back to scrolling: the section that was shown is at the top.
    const shown = r.size.shown[0];
    await click('.at-mode'); await wait();
    r.scrolled = await evaluate(ATLAS_STATE);
    r.scrolledTop = await evaluate(ATLAS_TOP(shown));
    r.shownBefore = shown;
    await reload();
    await EB_PAUSE(500);
    r.reloadedScroll = await evaluate(ATLAS_STATE);
    return r;
  }, atlasCreditsFile('en'));
  if (!report) return;
  const seen = JSON.stringify(report);
  assert.equal(report.start.paged, false, `scrolling by default: ${seen}`);
  assert.equal(report.start.shown.length, report.start.n, `every section is on the page: ${seen}`);
  assert.equal(report.start.stored, null, seen);
  assert.equal(report.paged.paged, true, seen);
  assert.deepEqual(report.paged.shown, [3], `the section being read is the one shown: ${seen}`);
  assert.equal(report.paged.count, `4 / ${report.paged.n}`, seen);
  assert.equal(report.paged.stored, 'pages', seen);
  assert.deepEqual(report.right.shown, [4], `the right arrow turns: ${seen}`);
  assert.deepEqual(report.next.shown, [5], `the next button turns: ${seen}`);
  assert.deepEqual(report.previous.shown, [4], `the previous button turns: ${seen}`);
  assert.deepEqual(report.left.shown, [3], `the left arrow turns back: ${seen}`);
  assert.equal(report.left.count, `4 / ${report.left.n}`, seen);
  for (const state of report.contents) assert.deepEqual(state.shown, [state.water], `the contents link shows its section, also the second time: ${seen}`);
  assert.equal(report.reloaded.paged, true, `the mode survives a reload: ${seen}`);
  assert.equal(report.reloaded.shown.length, 1, seen);
  assert.ok(Math.abs(parseFloat(report.size.size) / parseFloat(report.reloaded.size) - 1.3) < 0.02, `Aa changes the text size: ${seen}`);
  assert.equal(report.scrolled.paged, false, seen);
  assert.equal(report.scrolled.shown.length, report.scrolled.n, seen);
  assert.ok(Math.abs(report.scrolledTop) <= 2, `switching back scrolls to the section that was shown (${report.shownBefore}): ${seen}`);
  assert.equal(report.reloadedScroll.paged, false, `the scrolling mode survives a reload: ${seen}`);
});
