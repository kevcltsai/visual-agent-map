// Sharing viewer suite, part 4 of 5 (fixtures and helpers: tests/support-sharing-viewer.cjs; parts cut by measured time).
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
    const storage = await guardStorage({ evaluate, send });
    await storage.keep();
    await go('about:blank');
    await go(url);
    await storage.note('new visit');
    result.storage = storage.report();
    result.start = await evaluate(`document.querySelector('.eb-start').textContent`);
    return result;
  }, book);
  if (!report) return;
  assert.deepEqual([report.link.anchors, report.link.gotoRoot, report.link.text], [0, 0, true], 'a link to a root without a note keeps its text and is not an <a>');
  assert.deepEqual(report.stored, ['eb-end'], 'the end matter is stored as the place');
  assertStorageKept(t, report.storage);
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
    const storage = await guardStorage({ evaluate, send });
    await storage.keep();
    await go('about:blank');
    await go(url);
    await storage.note('new visit');
    result.storage = storage.report();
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
  assertStorageKept(t, report.storage);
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
/**
 * Chrome itself now and then gives a file:// page an empty localStorage (5 of 2,082 visits on 2027-01-01; keys the book does not know are gone too, and mostly back at the next visit).
 * `keep()` notes what is stored now. When the book's own first read in the next document finds nothing at all, not even the test's mark, it gets that back first, so the book is still asked for the page.
 * Not checked any earlier: a script that only looks at localStorage when the document starts makes Chrome lose it in about 1 visit of 5.
 * A page that empties the storage itself is told apart by Chrome's DOMStorage events, which that loss does not send: `report()` gives both.
 */
async function guardStorage({ evaluate, send }) {
  let script = null;
  let emptied = false;
  const lost = [];
  await send('DOMStorage.enable');
  await evaluate(`localStorage.setItem('test-storage-mark', '1')`);
  for (const event of ['DOMStorage.domStorageItemsCleared', 'DOMStorage.domStorageItemRemoved']) send.waitEvent(event).then(() => { emptied = true; });
  return {
    keep: async () => {
      if (script) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: script });
      const stored = await evaluate('JSON.stringify(Object.entries(localStorage))');
      const source = `if (window === top) {
        const read = Storage.prototype.getItem;
        Storage.prototype.getItem = function (wanted) {
          Storage.prototype.getItem = read;
          if (this.length === 0) { window.__storageLost = true; for (const [key, value] of ${stored}) this.setItem(key, value); }
          return read.call(this, wanted);
        };
      }`;
      script = (await send('Page.addScriptToEvaluateOnNewDocument', { source })).identifier;
    },
    note: async step => { if (await evaluate('window.__storageLost === true')) lost.push(step); },
    report: () => ({ lost, emptied })
  };
}
/** Says what Chrome lost; fails when the page did it. */
function assertStorageKept(t, { lost, emptied }) {
  if (lost.length) t.diagnostic(`Chrome lost the localStorage at: ${lost.join(', ')}; the test put it back before the book started`);
  assert.ok(!(lost.length && emptied), `the page itself emptied the storage that holds the reader's place: ${JSON.stringify({ lost, emptied })}`);
}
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
      const storage = await guardStorage({ evaluate, send });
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
      await storage.keep();
      await reload();
      await EB_PAUSE(300);
      await storage.note('reload');
      result.afterReload = await evaluate(EB_FOLIO);
      const url = (await evaluate('location.href')).split('#')[0];
      await storage.keep();
      const loaded = send.waitEvent('Page.loadEventFired');
      await send('Page.navigate', { url });
      await Promise.race([loaded, EB_PAUSE(2500)]);
      await settled(send, 1800);
      await EB_PAUSE(300);
      await storage.note('new visit');
      result.newVisit = await evaluate(EB_FOLIO);
      result.storage = storage.report();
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
    assertStorageKept(t, report.storage);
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
test('sharing ebook reader: the size watcher cuts the pages again only when the book has another size than at the last cut (headless Chrome, 375x640)', async t => {
  // Each cut sets --eb-page-h on the flow once; the watcher's own cuts are told apart by running inside its callback. `repeated`
  // counts the watcher's cuts at the size the pages were last cut at. While the book opens a watcher's cut need not be one: the first
  // cut can come before the pictures are in, and the browser may lay them out in a frame before it sends their load events.
  // The size of a cut is read when the reader shows the page right after it (--eb-win-top): fitting a picture group during the cut
  // changes the flow's height, and any later (a microtask) an embedded picture may already have loaded.
  const probe = `<script>window.__cuts = { all: 0, watched: 0, repeated: 0 }; (() => { let inside = false, cutting = false, cutAt = '';
    const size = () => { const box = document.querySelector('.eb-flow').getBoundingClientRect(); return [box.width, box.height, document.querySelector('.eb-pages').clientHeight].join(' '); };
    const set = CSSStyleDeclaration.prototype.setProperty;
    CSSStyleDeclaration.prototype.setProperty = function (name, ...rest) {
      if (name === '--eb-page-h') { window.__cuts.all++; if (inside) { window.__cuts.watched++; if (size() === cutAt) window.__cuts.repeated++; } cutting = true; }
      if (name === '--eb-win-top' && cutting) { cutting = false; cutAt = size(); }
      return set.call(this, name, ...rest);
    };
    const Real = window.ResizeObserver;
    window.ResizeObserver = class extends Real { constructor(run) { super((...args) => { inside = true; try { run(...args); } finally { inside = false; } }); } }; })();</script>`;
  const svg = i => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="${200 + i}"><rect width="300" height="200" fill="#888"/></svg>`)}`;
  const report = await bookPage(t, 'ebook-cuts', ['--ebook', '--kind', 'figures'], 375, 640, async ({ evaluate, send }) => {
    await ebSettle(evaluate);
    const opened = await evaluate('({ ...window.__cuts })');
    await send('Emulation.setDeviceMetricsOverride', { width: 430, height: 640, deviceScaleFactor: 1, mobile: true });
    await ebSettle(evaluate);
    const resized = await evaluate('({ ...window.__cuts })');
    const before = await evaluate(`document.querySelector('.eb-folio').textContent`);
    await evaluate(`(() => { const pad = document.createElement('div'); pad.style.height = '2000px'; document.querySelector('.eb-book .eb-prose').append(pad); })()`);
    await ebSettle(evaluate);
    return { opened, resized, grown: await evaluate('({ ...window.__cuts })'), before, after: await evaluate(`document.querySelector('.eb-folio').textContent`) };
  }, variantFile('ebook-cuts', data => { Object.assign(data.nodes.find(node => node.id === 'heat'), { detailHtml: Array.from({ length: 6 }, (_, i) => `<p>Text ${i}.</p><p><img src="${svg(i)}" alt="p${i}"></p>`).join('') }); }),
  htmlText => htmlText.replace('<head>', `<head>${probe}`));
  if (!report) return;
  assert.ok(report.opened.all > 0, JSON.stringify(report));
  assert.equal(report.opened.repeated, 0, `opening: the watcher repeats no cut: ${JSON.stringify(report)}`);
  assert.ok(report.resized.all > report.opened.all, `a new width cuts the pages again: ${JSON.stringify(report)}`);
  assert.equal(report.resized.watched - report.opened.watched, 0, `a resize is cut once, not twice: ${JSON.stringify(report)}`);
  assert.equal(report.grown.watched - report.resized.watched, 1, `a flow that grows by itself is still cut again: ${JSON.stringify(report)}`);
  assert.equal(report.grown.repeated, 0, `the watcher never cuts again at the size already cut: ${JSON.stringify(report)}`);
  assert.notEqual(report.after, report.before, JSON.stringify(report));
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

test('ebook opened in a frame that has no size yet (「讀這本書」 in a new tab): a book never read offers to start, not to go on at its last page', async t => {
  const framed = html => `<!doctype html><body style="margin:0"><iframe style="border:0;width:900px;height:700px;display:none" srcdoc="${html.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></iframe>`;
  await bookPage(t, 'ebook-late-size', ['--ebook'], 900, 700, async ({ evaluate }) => {
    await evaluate(`document.querySelector('iframe').style.display = 'block'; 1`);
    await new Promise(resolve => setTimeout(resolve, 600));
    const state = await evaluate(`(() => { const d = document.querySelector('iframe').contentDocument; const b = d.querySelector('.eb-start'); return { fresh: b.classList.contains('is-fresh'), front: d.querySelector('.eb').classList.contains('is-front'), pages: d.querySelector('.eb-folio').textContent }; })()`);
    assert.equal(state.fresh, true, JSON.stringify(state));
    assert.equal(state.front, true);
    assert.match(state.pages, /^1 \/ \d/);
  }, undefined, framed);
});
