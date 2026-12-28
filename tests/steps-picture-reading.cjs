// A picture explained by cards, read: the shipped plugin in a headless Chrome, with the real mouse and keyboard, on a picture with a topic
// card and on an older one without. What the tones do is in steps-picture-tones.cjs.
const { fs, os, path, test, assert } = require('./support-sharing-viewer.cjs');
const { findChrome } = require('./support-sharing-viewer.cjs');
const { pictureMap, onPictureMap, sharedPicture, onSharedPicture, READ, CARD } = require('./support-picture-map.cjs');

const NEAR = { x: 60, y: 20 }, PAGE = '.vam-level-read.is-picture', RING = `${PAGE} .vam-level-pick button:first-child`;
const TREE = ['領子', '皮帶', '手部', '錶', '褲子'];
/** On the plugin, or on the page exported from the same map. */
function onPage(name, given, drive, { size, share } = {}) {
  test(name, { timeout: 180000 }, async t => {
    const chrome = findChrome();
    assert.ok(chrome || !process.env.CI, 'CI has no Chrome to look at the screens with');
    if (!chrome) return t.skip('no Chrome on this machine; CI has one');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-picture-'));
    try {
      const map = await pictureMap(given);
      const run = async page => { await drive({ ...page, ...looks(page) }); assert.deepEqual(await page.evaluate('window.wrong ?? []'), [], 'nothing went wrong'); };
      if (share) await onSharedPicture(chrome, dir, await sharedPicture(map, share), run, size);
      else await onPictureMap(chrome, dir, map, run, size);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
}
/** What a reader sees. */
function looks({ evaluate, quiet }) {
  const lit = () => evaluate(`(() => { const page = document.querySelector('${PAGE}'), box = el => el.getBoundingClientRect(), lines = [...page.querySelectorAll('.vam-picture-lines path')];
    const card = page.querySelector('.is-joined') ?? page.querySelector('.vam-read-head');
    return { dots: [...page.querySelectorAll('.vam-picture-dot.is-lit')].map(el => el.getAttribute('aria-label')), name: page.querySelector('.vam-picture-name.is-shown')?.textContent ?? '', dimmed: page.querySelector('.vam-picture-dim').classList.contains('is-on'),
      lines: lines.map(line => { const [, x, y] = /M (\\S+) (\\S+) L/.exec(line.getAttribute('d')).map(Number), end = line.getPointAtLength(line.getTotalLength()), at = box(page), on = box(card);
        const dot = [...page.querySelectorAll('.is-lit')].some(el => { const b = box(el); return Math.hypot(b.x + b.width / 2 - at.x - x, b.y + b.height / 2 - at.y - y) < 2; });
        return dot && Math.abs(end.x + at.x - on.x) < 2 && end.y + at.y >= on.y - 2 && end.y + at.y <= on.bottom + 2; }) }; })()`);
  const shown = () => evaluate(`document.querySelector('${PAGE}') !== null`);
  const top = () => evaluate(`Math.round(document.querySelector('${PAGE} .vam-read-flow').scrollTop)`);
  const names = () => evaluate(`[...document.querySelectorAll('${PAGE} .vam-read-card[data-level-id]')].filter(card => !card.parentElement.closest('.vam-read-card')).map(card => card.querySelector('h3 span:not(.vam-read-fold-mark)')?.textContent.trim())`);
  const open = () => evaluate(`[...document.querySelectorAll('${PAGE} [aria-expanded="true"]')].map(el => el.closest('[data-level-id]')?.dataset.levelId).filter(Boolean)`);
  const files = () => evaluate("Promise.all(app.vault.getFiles().map(async file => [file.path, await app.vault.adapter.read(file.path)])).then(all => JSON.stringify(all))");
  const camera = () => evaluate("JSON.stringify([view.map.viewport, document.querySelector('.vam-canvas-image')?.getBoundingClientRect()])");
  const until = async (expression, what) => { for (let n = 0; n < 60; n++) { if (await evaluate(expression)) return quiet(); await new Promise(done => setTimeout(done, 100)); } assert.fail(`never came: ${what}`); };
  /** Presses its 「閱讀」, wherever on the map the picture is. */
  const read = async id => { await evaluate(`document.querySelector('.vam-picture-switch[data-picture-id="${id}"] button:last-child').click()`); await quiet(); };
  return { read, lit, shown, top, names, open, files, camera, until };
}

for (const old of [false, true]) {
  const which = old ? 'an older picture' : 'a picture with its topic card';
  onPage(`${which}: the map opens on the ring, 「閱讀」 lists every part in the order of the picture, and leaving puts everything back`, { old }, async p => {
    assert.equal(await p.shown(), false);
    assert.deepEqual(await p.texts('.vam-picture-switch button'), ['圖片展開', '閱讀']);
    const files = await p.files(), camera = await p.camera();
    await p.click(READ);
    assert.deepEqual(await p.names(), old ? TREE : [...TREE, '外套'], 'top to bottom, left to right; what has no dot comes last');
    const head = (await p.texts(`${PAGE} .vam-read-head, ${PAGE} .vam-read-line`)).join();
    assert.ok(old ? head.includes('男生穿搭') && !head.includes('結論') : head.includes('穿搭的一句結論。') && head.includes('讀內文'), head);
    const card = (await p.texts(CARD('belt'))).join();
    for (const text of ['皮帶的一句結論。', '皮帶的重點一', '皮帶的重點二']) assert.ok(card.includes(text), text);
    await p.click(CARD('belt'), NEAR); assert.deepEqual([...new Set(await p.open())], ['belt']);
    await p.click(CARD('tips'), NEAR); assert.ok((await p.texts(PAGE)).join().includes('穿搭技巧的內文'));
    await p.key('Escape'); assert.equal(await p.shown(), true);
    await p.key('Escape'); assert.equal(await p.shown(), false, 'Esc on the first page goes to the ring');
    assert.equal(await p.camera(), camera, 'the camera is where it was');
    assert.equal(await p.files(), files, 'reading writes nothing');
    await p.click(READ); await p.click(RING); assert.equal(await p.shown(), false);
    assert.equal(await p.camera(), camera);
  });
  onPage(`${which}: the card one is at lights its dots and is joined to them, wherever it scrolls`, { old }, async p => {
    await p.click(READ);
    assert.deepEqual(await p.lit(), { dots: [], name: '', dimmed: false, lines: [] });
    await p.hover(CARD('belt')); assert.deepEqual(await p.lit(), { dots: ['皮帶', '皮帶'], name: '皮帶', dimmed: false, lines: [true, true] });
    await p.hover(CARD('hand')); assert.deepEqual(await p.lit(), { dots: ['手部、錶'], name: '手部', dimmed: false, lines: [true] });
    if (!old) { await p.hover(CARD('coat')); assert.deepEqual(await p.lit(), { dots: [], name: '', dimmed: false, lines: [] }); }
    await p.click(CARD('belt'), NEAR);
    assert.deepEqual(await p.lit(), { dots: ['皮帶', '皮帶'], name: '皮帶', dimmed: true, lines: [true, true] }, 'what is unfolded stays bright');
    await p.hover(CARD('formal')).catch(() => p.hover(CARD('kinds'))); assert.deepEqual((await p.lit()).dots, ['皮帶', '皮帶'], 'a card below lights the part it belongs to');
    await p.evaluate(`document.querySelector('${PAGE} .vam-read-flow').scrollTop += 40`); await p.quiet();
    assert.ok((await p.lit()).lines.every(Boolean), 'after scrolling');
    await p.resize(1200, 700); assert.ok((await p.lit()).lines.every(Boolean), 'after a new size');
  }, { size: [1440, 700] });
  onPage(`${which}: a dot opens its part, marks all it shares, or cannot be pressed`, { old }, async p => {
    const dot = n => `${PAGE} .vam-picture-dot[aria-label^="${n}"]`;
    await p.click(READ);
    await p.click(dot('皮帶')); assert.deepEqual([...new Set(await p.open())], ['belt']);
    const seen = await p.evaluate(`(() => { const f = document.querySelector('${PAGE} .vam-read-flow').getBoundingClientRect(), c = document.querySelector('${CARD('belt')}').getBoundingClientRect(); return c.top >= f.top - 2 && c.top < f.bottom; })()`);
    assert.ok(seen, 'its card came into sight');
    await p.click(dot('手部')); assert.deepEqual(await p.evaluate(`[...document.querySelectorAll('.is-marked')].map(el => el.dataset.levelId)`), ['hand', 'watch']); assert.deepEqual([...new Set(await p.open())], ['belt'], 'none of them opens by itself');
    await p.click(dot('領子')); assert.ok((await p.texts(PAGE)).join().includes('領子的內文')); assert.equal((await p.lit()).dimmed, true);
    await p.click(`${PAGE} .vam-picture-dot[aria-disabled="true"]`); assert.ok((await p.texts(PAGE)).join().includes('領子的內文'), 'a dot of nothing does nothing');
  });
}
onPage('going back from a text finds the same place, with the same cards unfolded', {}, async p => {
  await p.click(READ); await p.click(CARD('belt'), NEAR);
  await p.evaluate(`document.querySelector('${CARD('watch')}').scrollIntoView({ block: 'end' })`); await p.quiet();
  const top = await p.top(); assert.ok(top > 0, 'it scrolls');
  for (const back of [() => p.key('Escape'), () => p.click(`${PAGE} .vam-read-path button`)]) {
    await p.click(CARD('watch'), NEAR); assert.ok((await p.texts(PAGE)).join().includes('錶的內文'));
    await back(); assert.deepEqual([...new Set(await p.open())], ['belt']); assert.equal(await p.top(), top);
  }
}, { size: [1440, 600] });
onPage('the keyboard alone: in, along the dots, along the cards, back and out', {}, async p => {
  await p.evaluate(`document.querySelector('${READ}').focus()`); await p.key('Enter'); assert.equal(await p.shown(), true);
  await p.evaluate(`document.querySelector('${PAGE} .vam-picture-dot').focus()`); assert.deepEqual((await p.lit()).dots, ['領子']);
  await p.key('ArrowDown'); assert.deepEqual((await p.lit()).dots, ['皮帶', '皮帶']);
  const cards = await p.evaluate('view.map.nodes.length');
  for (let n = 0; n < 60; n++) { await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }); assert.equal(await p.evaluate("!!document.activeElement.closest('.vam-stage')"), false, 'the map behind is out of reach'); }
  assert.equal(await p.evaluate('view.map.nodes.length'), cards, 'Tab on a card of the map would add one');
  await p.evaluate(`document.querySelector('${PAGE} .vam-picture-dot').focus()`);
  await p.key('Escape'); assert.equal(await p.shown(), false);
  assert.equal(await p.evaluate('document.activeElement.textContent'), '閱讀', 'the keyboard is where the reading started');
});
onPage('on a small screen a card that is unfolded stays in sight, and no button lies over the title', { settings: { language: 'zh-TW' } }, async p => {
  await p.read('g1');
  const over = await p.evaluate(`(() => { const box = s => document.querySelector('${PAGE} ' + s).getBoundingClientRect(); return [box('.vam-plain-row').bottom, box('.vam-read-title').top]; })()`);
  assert.ok(over[0] <= over[1] + 1, `the tones end above the title: ${over}`);
  await p.click(CARD('belt'), NEAR);
  const at = await p.evaluate(`(() => { const top = el => el.getBoundingClientRect().top; return top(document.querySelector('${CARD('belt')}')) - top(document.querySelector('${PAGE} .vam-read-flow')); })()`);
  assert.ok(at >= -2, `its name is ${-at} px above the edge`);
}, { size: [420, 760] });
onPage('a card removed while it is read leaves no empty page, and an undo brings it back; so does the picture', {}, async p => {
  await p.click(READ); await p.click(CARD('collar'), NEAR); assert.ok((await p.texts(PAGE)).join().includes('領子的內文'));
  await p.evaluate("view.mapQueue.enqueue(() => view.topicRemoval.removeInQueue(view.map.nodes.find(n => n.id === 'collar'), false))"); await p.quiet();
  assert.deepEqual(await p.names(), ['皮帶', '手部', '錶', '褲子', '外套'], 'the first page, without it');
  await p.evaluate('view.historyTravel.travel(false)'); await p.quiet(); assert.ok((await p.texts(PAGE)).join().includes('領子'), 'it is back');
  await p.evaluate("view.mapQueue.enqueue(() => view.canvasItemEdits.removeCanvasItem('g1'))"); await p.quiet();
  assert.equal(await p.shown(), false); assert.ok(await p.place('.vam-node'), 'the map is there, no empty page');
  await p.evaluate('view.historyTravel.travel(false)'); await p.quiet(); assert.equal((await p.texts('.vam-canvas')).join().includes('領子'), true);
});
onPage('two pictures, one under a part of the other, beside an ordinary tree: each has its own switch and opens only itself', {
  extra: async ({ card, map, folder }) => {
    await card('inner', 'watch', '錶盤', 900, 400); await card('hour', 'inner', '時針', 1300, 400);
    await card('tree', null, '一般的樹', -400, 1400); await card('leaf', 'tree', '一般的卡', 0, 1400);
    map.canvasItems.push({ id: 'g2', kind: 'annotated-image', path: `${folder}/man.png`, x: 900, y: 440, w: 200, h: 200, topicId: 'inner', note: '錶盤', anchors: [{ id: 'b1', at: { kind: 'image-2d', x: 0.5, y: 0.5 }, note: '時針' }], relations: [{ kind: 'related', from: 'b1', to: 'hour', ring: true }] });
  }, viewport: { x: 420, y: 160, zoom: 0.4 }
}, async p => {
  assert.equal(await p.evaluate("document.querySelectorAll('.vam-picture-switch').length"), 2);
  assert.ok((await p.texts('.vam-level-switch:not(.vam-picture-switch) button')).length, 'the tree keeps its own');
  await p.read('g2'); assert.deepEqual(await p.names(), ['時針']); await p.key('Escape');
  await p.read('g1'); await p.click(CARD('watch'), NEAR); assert.ok((await p.texts(CARD('inner'))).join().includes('錶盤的一句結論。'), 'the inner topic is an ordinary card here');
});
onPage('a card is picked, renamed and asked about here as in 「閱讀」, and one elsewhere on the map leaves the picture', { extra: async ({ card }) => { await card('tree', null, '一般的樹', -400, 1400); await card('leaf', 'tree', '一般的卡', 0, 1400); } }, async p => {
  await p.read('g1');
  await p.click(CARD('belt'), NEAR); assert.equal(await p.evaluate("document.querySelector('.vam-map-chat-chip')?.dataset.topicId"), 'belt', 'the chat is about it');
  await p.click(CARD('hand'), NEAR); await p.key('Escape'); await p.key('F2'); await p.send('Input.insertText', { text: '手腕' }); await p.key('Enter');
  assert.ok((await p.texts(CARD('hand'))).join().startsWith('手腕'), 'renamed where it stands');
  for (const id of ['watch', 'belt']) { const { x, y } = await p.place(CARD(id)); for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: x + 60, y: y + 20, button: 'left', clickCount: 1, modifiers: 2 }); await p.quiet(); }
  assert.equal(await p.shown(), true, 'picking never leaves the page'); assert.ok((await p.texts('.vam-view')).join().includes('已選 2 張'));
  await p.key('Escape'); assert.equal(await p.shown(), true, 'Esc ends the picking first');
  const at = await p.place(CARD('hand')); await p.press(at.x + 60, at.y + 20, { button: 'right' });
  const menu = await p.texts('.menu .menu-item, .menu-item'); assert.ok(menu.some(text => text.startsWith('開啟筆記')) && menu.some(text => text.startsWith('從圖中移除')), `the menu of the card: ${menu}`);
  await p.evaluate("view.levels.open('leaf')"); await p.quiet(); assert.equal(await p.shown(), false);
});
onPage('it reads in the look of before and on a map that shows everything', { settings: { mapView: 'all', readingLook: 'tabs' } }, async p => { await p.click(READ); assert.equal((await p.names()).length, 6); await p.key('Escape'); assert.equal(await p.shown(), false); });
onPage('exported: the same page, without anything to write', {}, async p => {
  assert.equal(await p.shown(), false); await p.click(READ);
  assert.deepEqual(await p.names(), [...TREE, '外套']);
  assert.deepEqual(await p.texts('.vam-plain-row button'), ['原版', '白話'], 'only what can be chosen');
  await p.hover(CARD('belt')); assert.deepEqual(await p.lit(), { dots: ['皮帶', '皮帶'], name: '皮帶', dimmed: false, lines: [true, true] });
  await p.click('.vam-plain-row button:nth-of-type(2)'); assert.ok((await p.texts(CARD('belt'))).join().includes('皮帶，白話說'));
  await p.key('Escape'); assert.equal(await p.shown(), false);
  assert.equal(await p.evaluate("document.querySelector('.vam-canvas').classList.contains('is-level-reading')"), false, 'its tools are back');
  await p.click(READ); assert.ok((await p.texts(CARD('belt'))).join().includes('皮帶，白話說'), 'the tone is kept while it is open');
}, { share: { tabs: { root: [{ id: 't1', name: '白話', instruction: '用白話說' }] }, texts: { belt: { t1: { summary: '皮帶，白話說', preview: '- 白話重點', detail: '白話內文' } } } } });
onPage('exported, on a phone: the whole page scrolls to the last card, also from the picture, which stays in sight at one size', {}, async ({ click, evaluate, quiet, send }) => {
  const at = () => evaluate("(() => { const box = document.querySelector('.vam-picture-figure').getBoundingClientRect(); return { y: Math.round(scrollY), end: document.documentElement.scrollHeight - innerHeight, top: Math.round(box.top), h: Math.round(box.height) }; })()");
  await evaluate(`document.querySelector('${READ}').click()`); await quiet();
  const opened = await at();
  assert.ok(opened.y === 0 && opened.end > 300, JSON.stringify(opened));
  const swipe = async (y, by) => {
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 195, y }] });
    for (let i = 1; i <= 8; i++) await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 195, y: y + (by * i) / 8 }] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await new Promise(done => setTimeout(done, 250));
  };
  await swipe(200, -120);
  assert.ok((await at()).y > 40, 'a finger on the picture');
  for (let i = 0; i < 20 && (await at()).y < opened.end - 1; i++) await swipe(600, -300);
  const last = await at();
  assert.deepEqual([last.y >= last.end - 1, last.h, last.top >= 0 && last.top < 80], [true, opened.h, true], JSON.stringify(last));
  await evaluate("document.querySelector('.vam-read-card[data-level-id=\"belt\"]').click()"); await quiet();
  assert.equal((await at()).h, opened.h, 'drawn again while the page scrolls: no larger');
}, { size: [390, 664], share: {} });
onPage('exported, on a phone: the bar turns the pages beside the picture, and the way back of the browser finds each of them', {}, async p => {
  const { evaluate, quiet, until } = p, has = words => evaluate(`!!document.querySelector('${PAGE}')?.textContent.includes('${words}')`);
  const bar = n => evaluate(`document.querySelectorAll('.vam-page-bar button')[${n}].click()`).then(quiet);
  await evaluate(`document.querySelector('${READ}').click()`); await quiet();
  const cards = await p.names();
  await evaluate(`document.querySelector('${CARD('watch')}').click()`); await quiet();
  assert.ok(await has('錶的內文'));
  await bar(1); assert.deepEqual(await p.names(), cards, 'one level up');
  await evaluate(`document.querySelector('${CARD('watch')}').click()`); await quiet();
  await evaluate('history.back()'); await until(`document.querySelectorAll('${PAGE} .vam-read-card').length > 3`, 'the cards beside the picture');
  assert.deepEqual(await p.names(), cards);
  await evaluate('history.forward()'); await until(`document.querySelector('${PAGE}')?.textContent.includes('錶的內文')`, 'the text again');
  for (let n = 0; n < 6 && await p.shown(); n++) { await evaluate('history.back()'); await new Promise(done => setTimeout(done, 150)); await quiet(); }
  assert.equal(await p.shown(), false, 'and at last the map');
}, { size: [390, 664], share: {} });
onPage('exported without its picture: the place says so, and the cards are read all the same', { old: true }, async p => {
  await p.click(READ); assert.ok((await p.texts('.vam-picture-missing')).join().length > 0); assert.deepEqual(await p.names(), TREE);
}, { share: { withPicture: false } });
const another = ({ card }) => card('other', null, '另一棵樹', 1400, 0).then(() => card('leaf', 'other', '另一張卡', 1700, 0));
onPage('the picture goes while it is read: the tree beside it on the map keeps the look and the bars of 「閱讀」', { extra: another }, async ({ evaluate, quiet }) => {
  const looks = "(() => { view.render(); return ['is-levels-shown', 'is-calm'].map(cls => view.mapCanvas.viewportEl.parentElement.classList.contains(cls)); })()";
  const before = await evaluate(looks);
  // The camera stands at the tree beside it: its switch is out of the screen.
  await evaluate(`document.querySelector('${READ}').click()`);
  await evaluate("view.map.canvasItems = []; view.render()"); await quiet();
  assert.equal(await evaluate('view.levels.reader.isOpen'), true, 'an undo would bring the page back');
  assert.deepEqual(before, [true, true]);
  assert.deepEqual(await evaluate(looks), before);
  assert.equal(await evaluate("!!document.querySelector('.is-picture')"), false);
});
onPage('an older picture is read while a card elsewhere is the selected one: the chat lets go of it; a card of the picture stays', { old: true, extra: another }, async ({ evaluate, click }) => {
  const chosen = 'view.selection.state.selected', choose = id => evaluate(`view.selectionState.selectMapNode(view.map.nodes.find(node => node.id === '${id}'))`);
  const read = () => evaluate(`document.querySelector('${READ}').click()`);
  await choose('leaf'); await read();
  assert.equal(await evaluate(chosen), null);
  await click(RING); await choose('hand'); await read();
  assert.equal(await evaluate(chosen), 'hand');
});
for (const share of [undefined, {}]) onPage(`the two buttons lie over the lines that leave the picture, and go where it is dragged${share ? ', on the exported page' : ''}`, {}, async ({ evaluate, quiet, place }) => {
  assert.equal(await evaluate("(() => { const lines = document.querySelector('.vam-stage > .vam-edges'), bar = document.querySelector('.vam-picture-switch'); return !!(lines.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING) && getComputedStyle(lines).zIndex === 'auto'; })()"), true);
  const gap = async () => { const [bar, picture] = [await place('.vam-picture-switch'), await place('.vam-canvas-image')]; return [Math.round(bar.x - picture.x), Math.round(bar.y - picture.y - picture.h)]; };
  const before = await gap();
  assert.ok(Math.abs(before[0]) < 4 && before[1] > 0 && before[1] < 14, `just under it: ${before}`);
  await evaluate("(() => { const { style } = document.querySelector('.vam-canvas-image'); style.left = '55px'; style.top = '70px'; style.height = '300px'; })()"); await quiet();
  assert.deepEqual(await gap(), before);
}, { share });
onPage('加摘要 on a card that says nothing: the field is on the map, so the page makes way and the field is there to type in', {}, async ({ evaluate, click, quiet }) => {
  await click(READ);
  await evaluate("const card = view.map.nodes.find(node => node.id === 'trousers'), actions = view.cardActionContext(card); if (!actions.summaryFieldOffered()) throw new Error(`not offered`); actions.host.addSummaryField(card); void 0"); await quiet();
  assert.equal(await evaluate("!!document.querySelector('.is-picture')"), false);
  assert.equal(await evaluate("document.querySelector('.vam-card-summary-input').checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true })"), true);
});
