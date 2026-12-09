// Sharing viewer suite, part 3 of 5 (fixtures and helpers: tests/support-sharing-viewer.cjs; parts cut by measured time).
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
