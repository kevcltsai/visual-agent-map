// Sharing viewer suite, part 5 of 5 (fixtures and helpers: tests/support-sharing-viewer.cjs; parts cut by measured time).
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
const { PROBE } = require('../support-diagram-probe.cjs');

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
test('sharing viewer: a language switch draws the lines once and measures all cards together, not card by card (headless Chrome, 1280x800)', async t => {
  const report = await bookPage(t, 'viewer-switch', ['--translate', 'ja', '--content-language', 'en', '--default-language', 'en'], 1280, 800, async ({ evaluate }) => {
    await evaluate(`(() => {
      window.__log = [];
      const replace = Element.prototype.replaceChildren;
      Element.prototype.replaceChildren = function (...args) { if (this.classList.contains('vam-edges')) window.__log.push('edges'); return replace.apply(this, args); };
      const remove = DOMTokenList.prototype.remove;
      DOMTokenList.prototype.remove = function (...names) { if (names.includes('is-clipped')) window.__log.push('write'); return remove.apply(this, names); };
      const scroll = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight');
      Object.defineProperty(Element.prototype, 'scrollHeight', { configurable: true, get() { if (this.classList.contains('vam-node') || this.dataset?.nodeId) window.__log.push('read'); return scroll.get.call(this); } });
      const s = document.querySelector('.vam-language'); s.value = 'ja'; s.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await EB_PAUSE(500);
    return await evaluate('window.__log');
  }, variantFile('viewer-switch', data => { for (const node of data.nodes) node.height = 120; }));
  if (!report) return;
  assert.equal(report.filter(each => each === 'edges').length, 1, JSON.stringify(report));
  const measured = report.filter(each => each !== 'edges');
  assert.ok(measured.filter(each => each === 'read').length > 2, JSON.stringify(report));
  assert.ok(measured.lastIndexOf('write') < measured.indexOf('read'), `all cards are written before the first is read: ${JSON.stringify(report)}`);
});
test('sharing ebook reader: no web picture keeps an automatic site-only source line in the text, in a 圖解書 or a book without a kind; the site is listed once in the sources at the end (headless Chrome)', async t => {
  const src = 'https://upload.example.test/a.jpg';
  const file = variantFile('ebook-kind-credit', data => {
    data.nodes.find(node => node.id === 'heat').detailHtml = `<p>Opening.</p><p class="vam-picture-paragraph"><img src="${src}" alt="one"><br>A hall<br>來源：<a href="https://commons.example.test/a">Ann, CC BY 4.0</a></p><p>Text one.</p><p><img src="${src}" alt="two"></p><p>Source: Ben, CC BY 4.0</p><p>Text two.</p><p class="vam-picture-paragraph"><img src="${src}" alt="three"><br>A hall with no credit</p><p>Text three.</p><p><img src="${src}" alt="four"></p><p><img src="${src}" alt="five"></p><p><img src="${src}" alt="six"><br>來源：Cat, CC BY 4.0</p><p class="vam-picture-paragraph"><img src="${src}" alt="seven"><br>來源：Dan, CC BY 4.0<br><img src="${src}" alt="eight"></p><p>Last text.</p>`;
  });
  const look = async kind => bookPage(t, `ebook-credit-${kind}`, kind === 'none' ? ['--ebook'] : ['--ebook', '--kind', kind], 1280, 800, async ({ evaluate }) => evaluate(`(() => { const all = Array.from(document.querySelectorAll('.eb-book .eb-prose :is(img, .vam-image-source)')); const rows = all.flatMap((el, i) => el.tagName === 'IMG' ? [[el.alt, all[i + 1]?.classList.contains('vam-image-source') ? 1 : 0]] : []); const sites = Array.from(document.querySelectorAll('.eb-notes a'), a => [a.textContent, a.getAttribute('href')]).filter(([text]) => text === 'upload.example.test'); return { rows, sites }; })()`), file);
  const figures = await look('figures');
  if (!figures) return;
  // The automatic line only names the site, so no picture keeps it; the site is listed once at the end, still linked.
  const none = await look('none');
  if (!none) return;
  for (const found of [figures, none]) {
    assert.deepEqual(found.rows, [['one', 0], ['two', 0], ['three', 0], ['four', 0], ['five', 0], ['six', 0], ['seven', 0], ['eight', 0]]);
    assert.deepEqual(found.sites, [['upload.example.test', 'https://upload.example.test']], 'the end notes list the pictures\' site once, as a link');
  }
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
    assert.equal(report.plate, 'rgb(242, 242, 242)', `a diagram with fixed dark lines lies on a light plate, also in a section that is dark on a light screen: ${seen}`);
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
test('sharing ebook reader: in a 圖集 a section with one picture shows the cover its owner chose, and not one the book found (headless Chrome, 1280x800)', async t => {
  // A card with nothing under it: its cover and one picture in its text.
  const file = variantFile('atlas-own-cover', data => {
    Object.assign(data, JSON.parse(fs.readFileSync(atlasPictureFile(), 'utf8')));
    const leaf = data.nodes.find(node => node.id === 'a1');
    leaf.cover = { asset: 'cover' };
    leaf.detailHtml = data.nodes.find(node => node.id === 'water').detailHtml;
  });
  const images = own =>
    bookPage(t, `atlas-own-cover-${own}`, ['--ebook', '--kind', 'atlas', ...(own ? ['--own-covers', 'a1'] : [])], 1280, 800, async ({ evaluate }) => { await atlasSettle(evaluate); return evaluate(`(() => { const all = Array.from(document.querySelectorAll('main.at > section')); const at = all.findIndex(s => s.id === 'a1'); return all.slice(at, at + 2).map(s => Array.from(s.querySelectorAll('img'), i => i.naturalWidth)); })()`); }, file);
  const found = await images(false);
  if (!found) return;
  assert.deepEqual(found[0], [180], 'the picture of the text alone');
  assert.deepEqual(await images(true), [[160], [180]], 'the cover first, then the picture of the text');
});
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
test('sharing viewer: resting on a card opens its preview, as on the map; the wheel, a press and leaving take it away', async t => {
  await withChrome(t, 'vam-viewer-preview-', async (chrome, directory) => {
    const node = { collapsed: false, status: 'completed' };
    const data = { ...payload(), nodes: [
      { ...node, id: 'root', parentId: null, x: 0, y: 0, title: 'Root', summary: 'One.\n\n- first\n- second', previewHtml: '<div class="vam-hover-summary"><p>One.</p><ul><li>first</li><li>second</li></ul></div><p>Own <strong>preview</strong></p>', previewCover: { asset: 'pic', credit: 'Ann', source: 'https://commons.wikimedia.org/wiki/File:P.png' } },
      { ...node, id: 'bare', parentId: 'root', x: 360, y: 0, title: 'Bare', summary: 'Two.' }
    ], assets: { pic: pngDataUri(40, 20, [40, 90, 160]) } };
    for (const key of ['textNodes', 'summaries', 'refs', 'images', 'relations', 'boundaries', 'attachments', 'book']) delete data[key];
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const { evaluate } = pageTools(send);
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const at = title => evaluate(`(() => { const r = [...document.querySelectorAll('.vam-node')].find(n => n.querySelector('.vam-card-title').textContent === '${title}').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      const move = point => send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      const open = () => evaluate(`(() => { const e = document.querySelector('.vam-hover-card'); if (!e) return null; const p = e.getBoundingClientRect(), c = document.querySelector('.vam-node').getBoundingClientRect(); return { parts: [...e.children].map(n => n.textContent), items: e.querySelectorAll('li').length, img: e.querySelector('img')?.src.slice(0, 11), href: e.querySelector('a')?.href, clear: p.left >= c.right || p.right <= c.left || p.top >= c.bottom || p.bottom <= c.top }; })()`);
      const away = { x: 3, y: 300 };
      const root = await at('Root');
      const rest = async point => { await move(away); await wait(350); await move(point); await wait(1100); };
      const r = {};
      await move(root); await wait(200); r.early = await open();
      await rest(root); r.shown = await open();
      await move(away); await wait(500); r.left = await open();
      await rest(root); r.again = !!(await open());
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...root, deltaX: 0, deltaY: 10 }); await wait(150); r.wheel = await open();
      await rest(root); await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...root, button: 'left', buttons: 1, clickCount: 1 }); await wait(100); r.pressed = await open();
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...root, button: 'left', clickCount: 1 });
      await rest(await at('Bare')); r.bare = await open();
      return r;
    });
    const seen = JSON.stringify(report);
    assert.equal(report.early, null, seen);
    assert.deepEqual(report.shown.parts, ['Root', 'One.firstsecond', 'Ann · Wikimedia Commons', 'Own preview'], seen);
    assert.equal(report.shown.items, 2, seen);
    assert.equal(report.shown.img, 'data:image/', seen);
    assert.equal(report.shown.href, 'https://commons.wikimedia.org/wiki/File:P.png', seen);
    assert.equal(report.shown.clear, true, `beside the card, not over it: ${seen}`);
    assert.equal(report.left, null, seen);
    assert.equal(report.again, true, seen);
    assert.equal(report.wheel, null, seen);
    assert.equal(report.pressed, null, seen);
    assert.equal(report.bare, null, `nothing more to say, no box: ${seen}`);
  });
});

test('sharing viewer: the tone tabs beside a tree change its texts and its places, and the original puts everything back', async t => {
  await withChrome(t, 'vam-viewer-tones-', async (chrome, directory) => {
    const node = { collapsed: false, status: 'completed' };
    const long = 'A longer text that takes more lines on the card. '.repeat(8);
    const data = { ...payload(), treeAreas: true, tones: [{ root: 'root', id: 'p1', name: 'Long' }, { root: 'root', id: 'p2', name: 'Short', shown: true, folds: { b: true } }, { root: 'nowhere', id: 'p3', name: 'No' }], nodes: [
      { ...node, id: 'root', parentId: null, x: 0, y: 0, title: 'Root', summary: 'Root said.', detailHtml: '<p>note of root</p>', tones: { p1: { summary: 'Long root', detailHtml: '<p>long content</p>' } } },
      { ...node, id: 'a', parentId: 'root', x: 360, y: 0, title: 'A', summary: 'A said.', tones: { p1: { summary: long }, p2: { summary: 'a' } } },
      { ...node, id: 'b', parentId: 'root', x: 360, y: 130, title: 'B', summary: 'B said.', tones: { p2: { summary: 'b' } } },
      { ...node, id: 'c', parentId: 'b', x: 720, y: 130, title: 'C', summary: 'C said.' }
    ], assets: {} };
    for (const key of ['textNodes', 'summaries', 'refs', 'images', 'relations', 'boundaries', 'attachments', 'book', 'layout']) delete data[key];
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const { evaluate } = pageTools(send);
      const state = () => evaluate(`(() => ({ cards: Object.fromEntries([...document.querySelectorAll('.vam-node')].map(n => [n.dataset.nodeId, { x: n.offsetLeft, y: n.offsetTop, h: n.offsetHeight, text: n.querySelector('.vam-card-summary')?.textContent ?? null }])), tabs: [...document.querySelectorAll('.vam-plain-bar')].map(bar => [...bar.children].map(b => b.textContent + (b.getAttribute('aria-selected') === 'true' ? '*' : '')).join()), note: document.querySelector('.vam-inspector').hidden ? null : document.querySelector('.vam-sample-detail').textContent }))()`);
      const press = at => evaluate(`document.querySelectorAll('.vam-plain-bar button')[${at}].click()`);
      const r = { open: await state() };
      await press(0); r.original = await state();
      await press(1); r.long = await state();
      await evaluate(`document.querySelector('.vam-node').click()`); r.panel = (await state()).note;
      await press(2); r.panelShort = (await state()).note;
      await evaluate(`document.querySelector('.vam-plain-bar .is-active').focus()`);
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
      r.key = await state(); r.focus = await evaluate('document.activeElement.textContent');
      return r;
    });
    const seen = JSON.stringify(report);
    assert.deepEqual(report.open.tabs, ['Original,Long,Short*'], `one column, for the tree that has tabs: ${seen}`);
    assert.deepEqual(Object.keys(report.open.cards), ['root', 'a', 'b'], `what was folded in the tab is folded: ${seen}`);
    assert.deepEqual([report.open.cards.root.text, report.open.cards.a.text], [null, 'a'], seen);
    const { root, a, b, c } = report.original.cards;
    assert.deepEqual([root.text, a.text, [a.x, a.y], [b.x, b.y], [c.x, c.y]], ['Root said.', 'A said.', [360, 0], [360, 130], [720, 130]], seen);
    const grown = report.long.cards;
    assert.ok(grown.a.h > 130 && grown.b.y >= grown.a.h, `the taller card pushes the next one on: ${seen}`);
    assert.equal(grown.a.y, 0, seen);
    assert.equal(grown.b.text, null, `no text in this tab: the title only: ${seen}`);
    assert.deepEqual([report.panel, report.panelShort], ['long content', 'note of root'], seen);
    assert.deepEqual(report.key.cards, report.original.cards, `back on the original everything stands as saved: ${seen}`);
    assert.equal(report.focus, 'Original', seen);
  });
});

test('sharing viewer: while one tree shows a tab, the tree next to it folds, moves with its picture and is tidied as if no tab showed', async t => {
  await withChrome(t, 'vam-viewer-two-trees-', async (chrome, directory) => {
    const long = 'A longer text that takes more lines on the card. '.repeat(8);
    const said = 'What this card found, in a sentence that needs a few lines to be read.';
    const node = { collapsed: false, status: 'completed', detailHtml: '<p>n</p>' };
    const data = { ...payload(), treeAreas: true, tones: [{ root: 'root', id: 'p1', name: 'Long' }], nodes: [
      { ...node, id: 'root', parentId: null, x: 0, y: 0, title: 'Root', summary: 'Root said.', tones: { p1: { summary: long } } },
      { ...node, id: 'a', parentId: 'root', x: 360, y: 0, title: 'A', summary: 'A said.', tones: { p1: { summary: long } } },
      { ...node, id: 'b', parentId: 'root', x: 360, y: 130, title: 'B', summary: 'B said.', tones: { p1: { summary: long } } },
      { ...node, id: 'other', parentId: null, x: 0, y: 420, title: 'Other', summary: said },
      { ...node, id: 'o1', parentId: 'other', x: 360, y: 420, title: 'O1', summary: said, collapsed: true },
      ...[1, 2, 3].map(i => ({ ...node, id: `p${i}`, parentId: 'o1', x: 720, y: 420 + i * 20, title: `P${i}`, summary: said })),
      { ...node, id: 'pic', parentId: null, x: 0, y: 1300, title: 'Picture' },
      { ...node, id: 'part', parentId: 'pic', x: 500, y: 1500, title: 'Part', summary: said }
    ], images: [{ id: 'img', x: 0, y: 1344, w: 400, h: 260, topic: 'pic', anchors: [], links: [] }], assets: {} };
    for (const key of ['textNodes', 'summaries', 'refs', 'relations', 'boundaries', 'attachments', 'book', 'layout']) delete data[key];
    const visit = tab => async send => {
      const { evaluate } = pageTools(send);
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const state = () => evaluate(`(() => ({ ...Object.fromEntries([...document.querySelectorAll('.vam-node')].map(n => [n.dataset.nodeId, { x: Math.round(n.offsetLeft), y: Math.round(n.offsetTop), w: n.offsetWidth, h: n.offsetHeight }])), img: (e => ({ x: Math.round(e.offsetLeft), y: Math.round(e.offsetTop) }))(document.querySelector('.vam-canvas-image')) }))()`);
      const show = at => tab && evaluate(`document.querySelectorAll('.vam-plain-bar button')[${at}].click()`);
      const r = {};
      await show(1);
      await evaluate(`document.querySelector('[data-node-id="o1"] .vam-collapse-button').click()`); await wait(100);
      r.unfolded = await state();
      const grip = await evaluate(`(() => { const r = document.querySelector('[data-node-id="pic"] .vam-card-title').getBoundingClientRect(); return { x: r.left + 10, y: r.top + r.height / 2, zoom: document.querySelector('.vam-stage').getBoundingClientRect().width / document.querySelector('.vam-stage').offsetWidth || 1 }; })()`);
      // Pointer events on the card itself: the bar may stand outside the window at this zoom.
      await evaluate(`(() => { const el = document.querySelector('[data-node-id="pic"]'); el.setPointerCapture = () => {}; const fire = (type, dx) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, button: 0, pointerId: 1, clientX: ${grip.x} + dx, clientY: ${grip.y} + dx })); fire('pointerdown', 0); fire('pointermove', 30); fire('pointermove', 60); fire('pointerup', 60); })()`);
      await wait(100); r.dragged = await state();
      if (tab) {
        await evaluate(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent === 'Auto layout')?.click() ?? document.querySelector('[aria-haspopup]').click()`);
        await evaluate(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent === 'Auto layout').click()`); await wait(100);
        r.tidied = await state();
      }
      await show(0); await wait(100); r.original = await state();
      return r;
    };
    const page = await pageOf(directory, data);
    const plainMap = await dumpDomLight(chrome, directory, page, 60000, visit(false));
    const seen = await dumpDomLight(chrome, directory, page, 60000, visit(true));
    const covered = cards => { const ids = Object.keys(cards).filter(id => id !== 'img'); return ids.flatMap((one, i) => ids.slice(i + 1).filter(two => { const p = cards[one], q = cards[two]; return p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h; }).map(two => `${one}+${two}`)); };
    const all = JSON.stringify({ plainMap, seen });
    assert.ok(seen.unfolded.a.h > plainMap.unfolded.a.h && seen.unfolded.p3, all);
    for (const step of ['unfolded', 'tidied', 'original']) assert.deepEqual(covered(seen[step]), [], `${step}: no card stands on another: ${all}`);
    const shift = (state, id) => [state[id].x - state.img.x, state[id].y - state.img.y];
    assert.notDeepEqual(plainMap.dragged.img, plainMap.unfolded.img, `the picture was dragged: ${all}`);
    for (const id of ['pic', 'part']) for (const step of ['dragged', 'original']) assert.deepEqual(shift(seen[step], id), shift(plainMap.dragged, id), `${id} keeps to its picture (${step}): ${all}`);
    for (const id of ['other', 'o1', 'p1', 'p2', 'p3']) {
      assert.deepEqual(seen.original[id], plainMap.dragged[id], `back on the original ${id} stands where it would have without a tab: ${all}`);
      assert.deepEqual([seen.tidied[id].x, seen.tidied[id].y], [seen.original[id].x, seen.original[id].y], `Auto layout leaves the tree on its original alone: ${id}: ${all}`);
    }
  });
});

test('sharing viewer: folding moves no card where the map is not tidied at a fold; unfolding moves only what the cards that come back cover', async t => {
  await withChrome(t, 'vam-viewer-fold-place-', async (chrome, directory) => {
    const node = { collapsed: false, status: 'completed', detailHtml: '<p>n</p>', summary: 'What this card found, in a sentence that needs a few lines to be read.' };
    const data = { ...payload(), nodes: [
      { ...node, id: 'root', parentId: null, x: 0, y: 0, title: 'Root' },
      { ...node, id: 'a', parentId: 'root', x: 420, y: 15, title: 'A' },
      { ...node, id: 'a1', parentId: 'a', x: 840, y: 25, title: 'A1' },
      // Folded in the file, and the card below stands where its cards come back.
      { ...node, id: 'b', parentId: 'root', x: 420, y: 300, title: 'B', collapsed: true },
      { ...node, id: 'b1', parentId: 'b', x: 840, y: 300, title: 'B1' },
      { ...node, id: 'b2', parentId: 'b', x: 840, y: 470, title: 'B2' },
      { ...node, id: 'c', parentId: 'root', x: 420, y: 440, title: 'C' },
      { ...node, id: 'c1', parentId: 'c', x: 840, y: 440, title: 'C1' }
    ], assets: {} };
    for (const key of ['textNodes', 'summaries', 'refs', 'images', 'relations', 'boundaries', 'attachments', 'book', 'layout']) delete data[key];
    const visit = async send => {
      const { evaluate } = pageTools(send);
      const state = () => evaluate(`Object.fromEntries([...document.querySelectorAll('.vam-node')].map(n => [n.dataset.nodeId, [Math.round(n.offsetLeft), Math.round(n.offsetTop), n.offsetHeight]]))`);
      const fold = id => evaluate(`document.querySelector('[data-node-id="${id}"] .vam-collapse-button').click()`);
      const r = { open: await state() };
      await fold('a'); r.folded = await state();
      await fold('a'); r.back = await state();
      await fold('b'); r.revealed = await state();
      const menu = async name => { await evaluate(`document.querySelector('.vam-toolbar [aria-haspopup]').click()`); await evaluate(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent.startsWith(${JSON.stringify(name)})).click()`); };
      // A whole arrangement moves the folded cards far: what they hide comes back beside them.
      await menu('Expand all'); await menu('Expand to level 1'); await fold('c'); r.beside = await state();
      await menu('Expand all'); await fold('c'); await fold('b'); await menu('Auto layout'); await fold('c'); r.tidied = await state();
      return r;
    };
    const run = async viewport => dumpDomLight(chrome, directory, await pageOf(directory, { ...data, viewport: { x: 0, y: 0, zoom: 1, ...viewport } }), 60000, visit);
    const kept = await run({ foldsInPlace: true });
    const all = JSON.stringify(kept);
    const { a1, ...rest } = kept.open;
    assert.deepEqual(kept.folded, { ...rest, a: kept.folded.a }, `only the folded branch goes: ${all}`);
    assert.deepEqual(kept.folded.a.slice(0, 2), kept.open.a.slice(0, 2), all);
    assert.deepEqual(kept.back, kept.open, `and it comes back where it stood: ${all}`);
    for (const id of ['root', 'a', 'a1']) assert.deepEqual(kept.revealed[id], kept.open[id], `${id} is in nobody's way: ${all}`);
    const cards = Object.values(kept.revealed);
    assert.ok(kept.revealed.c1[1] > kept.open.c1[1], `what is covered is pushed on: ${all}`);
    assert.ok(cards.every((p, i) => cards.every((q, k) => k <= i || Math.abs(p[0] - q[0]) >= 280 || p[1] >= q[1] + q[2] || q[1] >= p[1] + p[2])), `no card stands on another: ${all}`);
    for (const step of ['beside', 'tidied']) {
      const { c, c1 } = kept[step];
      assert.ok(c1 && c1[0] > c[0] && Math.abs(c1[1] - c[1]) < 150, `${step}: C1 comes back beside C: ${all}`);
    }
    const tidied = await run({});
    assert.notDeepEqual(tidied.folded.root, tidied.open.root, 'a file that does not say so arranges the whole map, as before');
  });
});

test('sharing viewer: a translation longer than its original covers no card, and the original comes back as it stood', async t => {
  await withChrome(t, 'vam-viewer-translation-place-', async (chrome, directory) => {
    const long = 'A much longer translated conclusion that needs many more lines than the original did. '.repeat(4);
    const node = (id, parentId, x, y) => ({ id, parentId, x, y, title: id, summary: id === 'c' ? 'Ein langer Schluss, der im Original mehr Platz braucht als in der Übersetzung. '.repeat(3) : 'Kurz.', collapsed: false, status: 'completed', detailHtml: '<p>n</p>', translations: { fr: { title: id, summary: id === 'a' || id === 'b' ? long : 'Court.' }, es: { title: id, summary: 'Corto.' } } });
    const data = { ...payload(), contentLanguage: 'de', languages: ['de', 'fr', 'es'], defaultLanguage: 'de', translations: { fr: { title: 'Carte' }, es: { title: 'Mapa' } },
      nodes: [node('root', null, 0, 0), node('a', 'root', 420, 0), node('b', 'root', 420, 130), node('c', 'root', 420, 260), node('d', 'root', 420, 500)], assets: {} };
    for (const key of ['textNodes', 'summaries', 'refs', 'images', 'relations', 'boundaries', 'attachments', 'book', 'layout']) delete data[key];
    const visit = async send => {
      const { evaluate } = pageTools(send);
      const state = () => evaluate(`Object.fromEntries([...document.querySelectorAll('.vam-node')].map(n => [n.dataset.nodeId, [Math.round(n.offsetLeft), Math.round(n.offsetTop), n.offsetHeight]]))`);
      const language = code => evaluate(`(() => { const s = [...document.querySelectorAll('select')].find(one => [...one.options].some(o => o.value === 'fr')); s.value = '${code}'; s.dispatchEvent(new Event('change')); })()`);
      const r = {};
      await language('de'); r.open = await state();
      await language('fr'); r.translated = await state();
      await language('de'); r.back = await state();
      // Folded in the translation: the original has no old places to go back to, and still covers nothing.
      await language('fr'); await evaluate(`document.querySelector('[data-node-id="root"] .vam-collapse-button').click()`); await evaluate(`document.querySelector('[data-node-id="root"] .vam-collapse-button').click()`);
      await language('es'); await language('de'); r.folded = await state();
      return r;
    };
    const free = ({ a, b, c, d }) => a[1] + a[2] <= b[1] && b[1] + b[2] <= c[1] && c[1] + c[2] <= d[1];
    const r = await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, visit);
    const all = JSON.stringify(r);
    assert.ok(r.translated.a[2] > 130, `the translation is taller than its place: ${all}`);
    assert.ok(free(r.open) && free(r.translated) && free(r.folded), `no card stands on another: ${all}`);
    assert.deepEqual(r.translated.root.slice(0, 2), r.open.root.slice(0, 2), `a card in nobody's way stays: ${all}`);
    assert.deepEqual(r.back, r.open, `the original is as it was: ${all}`);
    // The card in the middle of the screen stays there while the ones above it grow.
    const column = { ...data, nodes: [node('root', null, 0, 0), ...Array.from({ length: 17 }, (_, i) => node(`n${i}`, 'root', 420, i * 130))] };
    for (const one of column.nodes) one.translations.fr.summary = long;
    const middle = await dumpDomLight(chrome, directory, await pageOf(directory, column), 60000, async send => {
      const { evaluate } = pageTools(send);
      const top = () => evaluate(`Math.round(document.querySelector('[data-node-id="n8"]').getBoundingClientRect().top)`);
      const language = code => evaluate(`(() => { const s = document.querySelector('.vam-language'); s.value = '${code}'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await evaluate(`document.querySelector('[data-node-id="n8"]').click()`);
      const before = await top(); await language('fr'); const after = await top();
      // The selected card is out of sight: the one the reader looks at stays.
      await language('de');
      const drawn = () => evaluate(`Object.fromEntries([...document.querySelectorAll('.vam-node')].map(n => [n.dataset.nodeId, Math.round(n.getBoundingClientRect().top)]))`);
      await evaluate(`document.querySelector('[data-node-id="n0"]').click()`);
      await evaluate(`(() => { const v = document.querySelector('.vam-viewport'); for (let i = 0; i < 12; i++) v.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100, clientX: 640, clientY: 400 })); })()`);
      await evaluate(`(() => { const v = document.querySelector('.vam-viewport'); v.setPointerCapture = () => {}; const at = (type, y) => v.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, buttons: 1, pointerId: 1, isPrimary: true, clientX: 5, clientY: y })); const down = document.querySelector('[data-node-id="n9"]').getBoundingClientRect().top - 350; at('pointerdown', 0); at('pointermove', -20); at('pointermove', -down); at('pointerup', -down); })()`);
      const away = await drawn(); await language('fr'); const still = await drawn();
      await language('de'); await evaluate(`document.querySelector('[data-node-id="n8"]').click()`); await language('fr');
      // A card the reader drags in the translation stays there.
      const place = () => evaluate(`(() => { const n = document.querySelector('[data-node-id="n8"]'); return [n.offsetLeft, n.offsetTop].map(Math.round); })()`);
      const stood = await place();
      await evaluate(`(() => { const n = document.querySelector('[data-node-id="n8"]'), r = n.getBoundingClientRect(); n.setPointerCapture = () => {}; const at = (type, d) => n.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, buttons: 1, pointerId: 1, isPrimary: true, clientX: r.left + 20 + d, clientY: r.top + 8 })); at('pointerdown', 0); at('pointermove', 40); at('pointermove', 900); at('pointerup', 900); })()`);
      const dragged = await place(); await language('es');
      return { before, after, away, still, stood, dragged, kept: await place() };
    });
    assert.ok(Math.abs(middle.before - middle.after) <= 2, JSON.stringify(middle));
    assert.ok(middle.away.n0 < -300, `the selected card is out of sight: ${JSON.stringify(middle)}`);
    assert.ok(['n8', 'n9', 'n10'].some(id => Math.abs(middle.away[id] - middle.still[id]) <= 2), `what the reader looks at stays: ${JSON.stringify(middle)}`);
    assert.ok(middle.dragged[0] > middle.stood[0] + 300, `it was dragged: ${JSON.stringify(middle)}`);
    assert.deepEqual(middle.kept, middle.dragged, JSON.stringify(middle));
    // Opened in the translation: the same.
    const direct = await dumpDomLight(chrome, directory, await pageOf(directory, { ...data, defaultLanguage: 'fr' }), 60000, async send => {
      const { evaluate } = pageTools(send);
      return evaluate(`Object.fromEntries([...document.querySelectorAll('.vam-node')].map(n => [n.dataset.nodeId, [Math.round(n.offsetLeft), Math.round(n.offsetTop), n.offsetHeight]]))`);
    });
    assert.ok(direct.a[2] > 130 && free(direct), JSON.stringify(direct));
  });
});

test('sharing viewer: a click on a picture\'s point hides the cards it links to, as on the map, and every way back shows them', async t => {
  await withChrome(t, 'vam-viewer-points-', async (chrome, directory) => {
    const node = (id, parentId, x, y) => ({ id, parentId, x, y, title: id, summary: 'One line.', collapsed: false, status: 'completed', detailHtml: '<p>n</p>' });
    const data = { ...payload(), nodes: [node('root', null, 0, 0), node('a', 'root', 420, 0), node('a1', 'a', 840, 0), node('b', 'root', 420, 260)], assets: {},
      images: [{ id: 'pic', x: 0, y: 500, w: 300, h: 200, note: 'Picture', anchors: [{ id: 'p', x: 0.3, y: 0.3, note: 'Point' }, { id: 'q', x: 0.7, y: 0.7 }, { id: 'none', x: 0.9, y: 0.1 }], links: [{ anchor: 'p', topic: 'a' }, { anchor: 'q', topic: 'b' }] }] };
    for (const key of ['textNodes', 'summaries', 'refs', 'relations', 'boundaries', 'attachments', 'book', 'layout']) delete data[key];
    const r = await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const { evaluate } = pageTools(send);
      const state = () => evaluate(`({ cards: Object.fromEntries([...document.querySelectorAll('.vam-node')].map(n => [n.dataset.nodeId, [n.offsetLeft, n.offsetTop]])), lines: document.querySelectorAll('.vam-relation').length, all: document.querySelector('.vam-annotated-showall')?.textContent ?? null, points: [...document.querySelectorAll('.vam-anchor')].map(a => [a.getAttribute('aria-pressed'), a.classList.contains('is-topics-hidden'), a.querySelector('.vam-anchor-tip-links')?.textContent ?? null]), focus: document.activeElement?.dataset.anchorId ?? null })`);
      const point = id => evaluate(`(() => { const a = document.querySelector('.vam-anchor[data-anchor-id="${id}"]'); a.focus(); a.click(); })()`);
      const out = { open: await state() };
      await point('p'); out.hidden = await state();
      out.lit = await evaluate(`({ off: document.querySelectorAll('.vam-relation.is-related').length, q: (() => { document.querySelector('.vam-anchor[data-anchor-id="q"]').dispatchEvent(new PointerEvent('pointerenter')); return [document.querySelectorAll('.vam-relation.is-related').length, document.querySelector('.vam-anchor[data-anchor-id="q"]').classList.contains('is-related')]; })() })`);
      await point('none'); out.none = await state();
      await point('p'); out.back = await state();
      await point('p'); await point('q'); out.both = await state();
      await evaluate(`document.querySelector('.vam-annotated-showall').click()`); out.all = await state();
      await point('p'); await evaluate(`[...document.querySelectorAll('.vam-outline [role=treeitem], .vam-outline button')].find(e => e.textContent.trim() === 'a1').click()`); out.reached = await state();
      // From the parent's details, a hidden card comes back too.
      await point('p'); await evaluate(`document.querySelector('[data-node-id="root"]').click()`); await evaluate(`[...document.querySelectorAll('.vam-subtopics button')].find(e => e.textContent === 'a').click()`); out.listed = await state();
      return out;
    });
    const all = JSON.stringify(r);
    assert.deepEqual(Object.keys(r.hidden.cards).sort(), ['b', 'root'], `the card and what hangs under it are hidden: ${all}`);
    for (const id of ['b', 'root']) assert.deepEqual(r.hidden.cards[id], r.open.cards[id], `${id} does not move: ${all}`);
    assert.equal(r.hidden.lines, r.open.lines - 1, all);
    assert.equal(r.hidden.focus, 'p', 'the point keeps the keyboard');
    assert.deepEqual(r.lit, { off: 0, q: [1, true] }, 'the lines of the point under the pointer stand out');
    assert.match(r.open.points[0][2], /1.*click to hide/);
    assert.deepEqual(r.hidden.points[0], ['true', true, '2 card(s) hidden · click to show']);
    assert.deepEqual(r.open.points[2], [null, false, null], 'a point with no link is no switch');
    assert.equal(r.hidden.all, 'Show all (2 hidden)');
    assert.deepEqual(r.none.cards, r.hidden.cards);
    assert.deepEqual({ ...r.back, focus: null }, { ...r.open, focus: null }, all);
    assert.equal(r.both.all, 'Show all (3 hidden)');
    assert.deepEqual({ ...r.all, focus: null }, { ...r.open, focus: null }, all);
    assert.deepEqual(r.listed.cards, r.open.cards, `so does the list of subtopics: ${all}`);
    assert.deepEqual(r.reached.cards, r.open.cards, `the outline leads to a hidden card: ${all}`);
    // Arranged while tall cards are hidden: they still cover nothing when they come back.
    const tall = 'A conclusion that takes many lines on its card and so needs much more room than the others. '.repeat(5);
    data.nodes = [node('root', null, 0, 0), node('a', 'root', 420, 0), node('a1', 'a', 840, 0), node('a2', 'a', 840, 400), node('b', 'root', 420, 800), node('b1', 'b', 840, 800), node('b2', 'b', 840, 1000), node('b3', 'b', 840, 1200)];
    for (const one of data.nodes) if (['a', 'a1', 'a2'].includes(one.id)) one.summary = tall;
    data.images[0].y = 2000;
    const boxes = await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const { evaluate } = pageTools(send);
      const point = () => evaluate(`document.querySelector('.vam-anchor[data-anchor-id="p"]').click()`);
      await point(); await evaluate(`document.querySelector('.vam-toolbar [aria-haspopup]').click()`); await evaluate(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent.startsWith('Auto layout')).click()`); await point();
      return evaluate(`[...document.querySelectorAll('.vam-node')].map(n => [n.dataset.nodeId, n.offsetLeft, n.offsetTop, n.offsetWidth, n.offsetHeight])`);
    });
    assert.equal(boxes.length, 8);
    for (const p of boxes) for (const q of boxes) assert.ok(p === q || p[1] >= q[1] + q[3] || q[1] >= p[1] + p[3] || p[2] >= q[2] + q[4] || q[2] >= p[2] + p[4], `${p[0]} and ${q[0]} do not cover each other: ${JSON.stringify(boxes)}`);
  });
});

test('sharing viewer: a card the picture book leaves out is faded and says so, on the card and to a screen reader', async t => {
  await withChrome(t, 'vam-viewer-out-', async (chrome, directory) => {
    const data = payload();
    data.nodes[1].outOfBook = 'Merged into <b>Heat</b>';
    const [, out] = data.nodes;
    const r = await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const { evaluate } = pageTools(send);
      return evaluate(`(() => { const all = [...document.querySelectorAll('.vam-node')], card = document.querySelector('[data-node-id="${out.id}"]'), tag = card.querySelector('.vam-node-header .vam-book-leftout'); return { faded: all.filter(n => getComputedStyle(n).opacity === '0.55').map(n => n.dataset.nodeId), text: tag.textContent, border: getComputedStyle(tag).borderStyle, tags: document.querySelectorAll('.vam-book-leftout').length, label: card.getAttribute('aria-label') }; })()`);
    });
    assert.deepEqual(r.faded, [out.id]);
    assert.deepEqual([r.text, r.border, r.tags], ['Merged into <b>Heat</b>', 'dashed', 1]);
    assert.match(r.label, /Merged into/);
  });
});

// Kevin 2026-12-28: a page he wanted to share showed no lines in his diagrams on a dark screen. The diagrams are real output: every type
// Obsidian 1.16.2 draws (colours come from the page's --pele-* values), and five of 1.14.5 (colours fixed in the drawing).
const diagramPage = () => {
  const drawn = JSON.parse(read('tests/fixtures/sharing/obsidian-diagrams.json'));
  const old = ['architecture', 'gantt', 'gitGraph', 'mindmap', 'xychart'];
  const all = { ...drawn, ...Object.fromEntries(old.map(name => [`old-${name}`, read(`tests/fixtures/color/mermaid/${name}.svg`)])) };
  const detailHtml = Object.entries(all).map(([name, svg]) => `<div data-diagram="${name}">${svg}</div>`).join('');
  return { drawn: Object.keys(drawn), old: old.map(name => `old-${name}`), detailHtml };
};
/** Every text and line of every diagram, on one open page that goes dark, light and dark again. */
async function diagramContrast(send, evaluate, names) {
  const seen = [];
  for (const value of ['dark', 'light', 'dark']) {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
    seen.push(await evaluate(`(() => { const probe = ${PROBE}; return Object.fromEntries(${JSON.stringify(names)}.map(name => [name, [...probe.texts(name), ...probe.strokes(name)].map(row => [row.text ?? row.cls, row.ratio, 'text' in row])])); })()`));
  }
  return seen;
}
function assertDiagramContrast([dark, light, again], { drawn, old }) {
  assert.deepEqual(again, dark, 'going light and back to dark gives the same page');
  for (const name of drawn) {
    assert.ok(dark[name].some(row => row[2]), `${name} has text`);
    for (const [what, ratio, text] of dark[name]) if (what !== 'pele-grid') assert.ok(ratio >= (text ? 3.8 : 3), `dark, ${name}, ${text ? 'text' : 'line'} "${what}": ${ratio.toFixed(2)}`);
    // On a light page the weakest is Obsidian's own orange (letters on it, lines of it); everything else is well above.
    for (const [what, ratio] of light[name]) if (what !== 'pele-grid') assert.ok(ratio >= 2.3, `light, ${name}, "${what}": ${ratio.toFixed(2)}`);
  }
  // A drawing with fixed colours reads in dark as it was drawn: as in light.
  for (const name of old) dark[name].forEach(([what, ratio], i) => assert.ok(ratio >= Math.min(3, light[name][i][1]) * 0.85, `dark, ${name}, "${what}": ${ratio.toFixed(2)}, in light ${light[name][i][1].toFixed(2)}`));
}

test('sharing viewer: lines and words of every type of diagram read on a dark and on a light screen', async t => {
  await withChrome(t, 'vam-viewer-diagrams-', async (chrome, directory) => {
    const page = diagramPage();
    const data = payload();
    data.nodes.find(node => node.id === 'heat').detailHtml = page.detailHtml;
    assertDiagramContrast(await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const { evaluate, click } = pageTools(send);
      await click('.vam-node[data-node-id="heat"]');
      await settled(send, 1500);
      return diagramContrast(send, evaluate, [...page.drawn, ...page.old]);
    }), page);
  });
});

test('sharing ebook reader: lines and words of every type of diagram read on a dark and on a light screen', async t => {
  const page = diagramPage();
  const report = await ebookPage(t, 'ebook-diagrams', 1280, 800, ({ send, evaluate }) => diagramContrast(send, evaluate, [...page.drawn, ...page.old]), variantFile('ebook-diagrams', data => {
    data.nodes.find(node => node.id === 'heat').detailHtml = page.detailHtml;
  }));
  if (report) assertDiagramContrast(report, page);
});
