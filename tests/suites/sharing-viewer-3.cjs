// Sharing viewer suite, part 3 of 4 (fixtures and helpers: tests/support-sharing-viewer.cjs; parts cut by measured time).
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
