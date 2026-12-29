// The exported page in a phone's browser: the basics every phone page has to have, walked through in every view and in both looks of 「閱讀」.
// Kevin 2026-12-28: 「你要先用基本手機UI/UX 功能盤點一次吧 / 怎麼會是我當你測試原」. Measured, not looked at: what is new on the page is
// measured too. Where the numbers come from: Apple, "Designing Websites for iPhone X" and the Human Interface Guidelines (44 pt, text of 11 pt
// and more), WCAG 2.2 (1.4.3 contrast, 1.4.10 reflow at 320 px, 2.5.5 target size), Baymard on the browser's back button.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { payload, withChrome, pageOf, dumpDomLight, pageTools, pngDataUri } = require('./support-sharing-viewer.cjs');

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const PHONES = {
  upright: { width: 390, height: 664, safe: { bottom: 34 } },
  small: { width: 320, height: 568, safe: {} },
  sideways: { width: 750, height: 342, safe: { left: 47, right: 47, bottom: 21 } }
};
const LONG = Array.from({ length: 25 }, (_, i) => `<p>Paragraph ${i} of a long note, with words enough for two lines on a phone.</p>`).join('');
const TABLE = `<table><tr>${Array.from({ length: 9 }, (_, i) => `<th>Column ${i}</th>`).join('')}</tr><tr>${'<td>a-long-value</td>'.repeat(9)}</tr></table>`;
const DIAGRAM = `<svg class="pele pele-flowchart" viewBox="0 0 900 200" width="900" height="200" style="max-width: 880px; height: auto; touch-action: pan-y"><rect width="900" height="200" fill="none" stroke="currentColor"></rect></svg>`;
const CALLOUTS = ['failure', 'success', 'warning'].map(kind => `<div class="callout" data-callout="${kind}"><div class="callout-title"><div class="callout-title-inner">Said ${kind}</div></div><div class="callout-content"><p>It is so.</p></div></div>`).join('');
const PICTURE = '<p><img src="vam-asset:wide" alt="A wide picture"></p>';

/** Opens the page on that phone, with a finger: `swipe`, `tap`, what is read and where it is scrolled to. */
const onPhone = (t, phone, levels, drive, more = {}) =>
  withChrome(t, 'vam-share-phone-', async (chrome, directory) => {
    const data = { ...payload(), ...more, treeAreas: true, levels, assets: { wide: pngDataUri(1600, 500, [60, 60, 180]) } };
    data.nodes = data.nodes.map(item => {
      const body = item.id === 'heat' ? `<h2>First</h2>${TABLE}${PICTURE}${CALLOUTS}${DIAGRAM}${LONG}<h2>Second</h2>${LONG}<p>The last words.</p>` : `<p>What ${item.id} is about.</p>${LONG}`;
      return { ...item, detailHtml: body, reading: { ...item.reading, text: true, ...(item.id === 'heat' ? { parts: ['First', 'Second'] } : {}) } };
    });
    await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const page = pageTools(send), { evaluate } = page;
      await send('Emulation.setDeviceMetricsOverride', { width: phone.width, height: phone.height, deviceScaleFactor: 1, mobile: true });
      await send('Emulation.setTouchEmulationEnabled', { enabled: true });
      await send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, left: 0, right: 0, bottom: 0, ...phone.safe } });
      await page.reload();
      /** `at`: when the finger did it (seconds since 1970), for what depends on its speed; without it, whenever this machine gets to it. */
      const touch = (type, touchPoints, at) => send('Input.dispatchTouchEvent', { type, touchPoints, ...(at ? { timestamp: at } : {}) });
      const swipe = async (x, y, by, rest = 0, across = 0) => {
        await touch('touchStart', [{ x, y }]);
        await pause(rest);
        for (let i = 1; i <= 6; i++) {
          await touch('touchMove', [{ x: x + (across * i) / 6, y: y + (by * i) / 6 }]);
          await pause(8);
        }
        // The finger stops before it leaves: let go at speed, the browser takes the next tap for stopping the glide.
        await pause(120);
        await touch('touchEnd', []);
        await pause(150);
      };
      const tap = async expression => {
        const at = await evaluate(`(() => { const el = ${expression}; if (!el.closest('.vam-stage, .vam-page-bar, .vam-toolbar')) el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        await touch('touchStart', [at]);
        await touch('touchEnd', []);
        await pause(500);
      };
      const at = () => evaluate(`({ title: document.querySelector('html.vam-card-page .vam-read-title')?.textContent ?? null, y: Math.round(scrollY), end: document.documentElement.scrollHeight - innerHeight })`);
      const bar = name => `document.querySelector('.vam-page-bar .is-${name}')`;
      const card = id => `document.querySelector('.vam-node[data-level-id="${id}"]')`;
      const words = text => `[...document.querySelectorAll('button')].find(el => el.getClientRects().length && el.textContent.includes(${JSON.stringify(text)}))`;
      const back = async () => { await evaluate('window.history.back()'); await pause(500); };
      /** Two fingers apart (or together) around this point. */
      const pinch = async (x, y, from, to) => {
        const both = gap => [{ x: x - gap, y, id: 0 }, { x: x + gap, y, id: 1 }];
        await touch('touchStart', both(from));
        for (let i = 1; i <= 8; i++) {
          await touch('touchMove', both(from + ((to - from) * i) / 8));
          await pause(16);
        }
        await touch('touchEnd', []);
        await pause(300);
        return evaluate('visualViewport.scale');
      };
      await drive({ evaluate, send, touch, pinch, swipe, tap, at, bar, card, words, back });
    });
  });

/** What is wrong with this screen, whatever it shows. Cards on the map are a picture of the map: they grow with it. */
const WRONG = safe => `(() => {
  const wrong = [], safe = ${JSON.stringify({ left: 0, right: 0, bottom: 0, ...safe })}, name = el => (el.getAttribute('aria-label') || el.textContent || el.className).trim().slice(0, 40);
  const shown = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && +s.opacity > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; };
  if (document.documentElement.scrollWidth > innerWidth) wrong.push('wider than the screen: ' + document.documentElement.scrollWidth);
  const menu = document.querySelector('.vam-outline'), over = !menu.hidden;
  const reach = (el, x, y, dx, dy) => { let n = 0; while (n < 60) { const hit = document.elementFromPoint(x + dx * (n + 1), y + dy * (n + 1)); if (!hit || !(el.contains(hit) || hit === el)) break; n++; } return n; };
  for (const el of document.querySelectorAll('button, select, a[href], summary, [role=treeitem]')) {
    if (!shown(el) || el.closest('.vam-stage :not(.vam-node button, .vam-level-pick button), .vam-read-body, .vam-read-paper') || el.disabled) continue;
    if (over && !el.closest('.vam-outline, .vam-toolbar')) continue;
    if (el.closest('.vam-outline') && el.getBoundingClientRect().top < document.querySelector('.vam-toolbar').getBoundingClientRect().bottom) continue;
    const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, top = document.elementFromPoint(x, y);
    if (!top || !el.contains(top)) continue;
    const high = 1 + reach(el, x, y, 0, 1) + reach(el, x, y, 0, -1), wide = 1 + reach(el, x, y, 1, 0) + reach(el, x, y, -1, 0);
    if (Math.min(high, wide) < 43) wrong.push('too small to press: ' + name(el) + ' ' + wide + ' x ' + high);
    if (r.left < safe.left || r.right > innerWidth - safe.right || (el.closest('.vam-canvas-overlay') && r.bottom > innerHeight - safe.bottom)) wrong.push('under the notch or the line at the foot: ' + name(el));
  }
  const rgb = text => { const [r, g, b, a = 1] = (text.match(/[\\d.]+/g) || [0, 0, 0, 0]).map(Number); return text.startsWith('color(') ? [r * 255, g * 255, b * 255, a] : [r, g, b, a]; };
  const light = ([r, g, b]) => { const [x, y, z] = [r, g, b].map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * x + 0.7152 * y + 0.0722 * z; };
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const el = texts.currentNode.parentElement;
    if (!texts.currentNode.data.trim() || !shown(el) || el.closest('.vam-stage, script, style, option, :disabled')) continue;
    const s = getComputedStyle(el), size = parseFloat(s.fontSize);
    if (size < 11) wrong.push('too small to read: ' + name(el) + ' ' + size);
    let under = el; while (under && rgb(getComputedStyle(under).backgroundColor)[3] < 0.95) under = under.parentElement;
    const a = light(rgb(s.color)), b = light(under ? rgb(getComputedStyle(under).backgroundColor) : [255, 255, 255]), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (ratio < (size >= 24 || (size >= 18.6 && s.fontWeight >= 700) ? 3 : 4.5)) wrong.push('too pale: ' + name(el) + ' ' + ratio.toFixed(1));
  }
  return [...new Set(wrong)];
})()`;

for (const [name, phone] of Object.entries(PHONES))
  test(`${name}: every view fits the screen, and what is pressed or read is large and clear enough (headless Chrome)`, t =>
    onPhone(t, phone, { shown: true, tabs: true }, async ({ evaluate, send, swipe, tap, at, bar, card, back }) => {
      const clear = async view => assert.deepEqual(await evaluate(WRONG(phone.safe)), [], `${name}, ${view}`);
      for (const scheme of ['light', 'dark']) {
        await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
        await clear(`the whole map, ${scheme}`);
        await tap(card('heat'));
        await clear(`a card, ${scheme}`);
        await tap(`document.querySelector('.vam-map-legend button')`);
        await clear(`the legend over it, ${scheme}`);
        await tap(`document.querySelector('.vam-legend-close')`);
        await tap(`document.querySelectorAll('.vam-read-pick button')[1]`);
        await clear(`its text with a wide table and a wide picture, ${scheme}`);
        const wide = await evaluate(`[...document.querySelectorAll('.vam-read-paper table, .vam-read-paper svg.pele')].map(el => { const box = el.closest('.vam-wide') ?? el, page = document.querySelector('.vam-read-paper').getBoundingClientRect(); return [box.getBoundingClientRect().right <= page.right, box.scrollWidth > box.clientWidth, ['auto', 'scroll'].includes(getComputedStyle(box).overflowX)]; })`);
        assert.ok(wide.length > 1 && wide.every(([inside, more, slides]) => inside && (!more || slides)), `${name}: what is wider than the page slides in a box of its own: ${JSON.stringify(wide)}`);
        await evaluate(`document.querySelector('.vam-wide').scrollIntoView({ block: 'center' })`);
        const slid = await evaluate(`(() => { const r = document.querySelector('.vam-wide').getBoundingClientRect(); return { x: r.left + r.width * 0.7, y: r.top + r.height / 2 }; })()`);
        await swipe(slid.x, slid.y, 0, 0, -120);
        assert.ok((await evaluate(`document.querySelector('.vam-wide').scrollLeft`)) > 60, `${name}: a finger slides the diagram`);
        const above = (await at()).y;
        await swipe(slid.x, slid.y, -60);
        assert.ok((await at()).y > above + 15, `${name}: and the page under it`);
        await evaluate(`document.querySelectorAll('.callout')[1].scrollIntoView({ block: 'center' })`);
        await clear(`its marked paragraphs, ${scheme}`);
        await tap(`document.querySelector('.vam-toolbar button')`);
        assert.ok(await evaluate(`(() => { const row = [...document.querySelectorAll('.vam-outline [role=treeitem]')].find(el => el.getBoundingClientRect().top > 70), r = row.getBoundingClientRect(); return row.contains(document.elementFromPoint(r.left + 90, r.top + 20)); })()`), `${name}: the contents lie over the page`);
        await back();
        assert.deepEqual([await evaluate(`document.querySelector('.vam-outline').hidden`), !!(await at()).title], [true, true], `${name}: back closes the contents and nothing else`);
        await evaluate('scrollTo(0, 1e6)');
        await clear(`the end of it, ${scheme}`);
        while ((await at()).title) await tap(bar('up'));
        await tap(`document.querySelector('.vam-toolbar button')`);
        await clear(`the contents, ${scheme}`);
        await evaluate(`document.querySelector('.vam-outline').scrollTo(0, 1e6)`);
        await clear(`the foot of the contents, ${scheme}`);
        await back();
      }
      await tap(`document.querySelectorAll('.vam-level-pick button')[1]`);
      await clear('all cards');
      await evaluate(`document.querySelector('.vam-node[data-node-id="heat"] .vam-collapse-button').click()`);
      await pause(400);
      await clear('all cards, one folded');
      await evaluate(`document.querySelector('.vam-node[data-node-id="heat"] .vam-collapse-button').click()`);
      await pause(400);
      await evaluate(`document.querySelector('.vam-node[data-node-id="heat"]').click()`);
      await pause(400);
      await clear('a note over the map');
      await back();
      assert.deepEqual(await evaluate(`[document.querySelector('.vam-inspector').hidden, document.querySelectorAll('.vam-level-pick button')[1].getAttribute('aria-pressed')]`), [true, 'true'], `${name}: back closes the note and nothing else`);
    }));

for (const levels of [{ shown: true }, { shown: true, tabs: true }])
  test(`${levels.tabs ? 'tabs' : 'flow'}: a finger scrolls wherever it lands; the page before and the next open at the top, and with one up are always in reach (headless Chrome)`, t =>
    onPhone(t, PHONES.upright, levels, async ({ evaluate, swipe, tap, at, bar, card, words, back }) => {
      const reached = names => evaluate(`${JSON.stringify(names)}.filter(name => { const el = document.querySelector('.vam-page-bar .is-' + name), r = el.getBoundingClientRect(); return r.top < innerHeight / 2 || !el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })`);
      const all = ['before', 'up', 'after'];
      assert.equal(await evaluate(`getComputedStyle(document.querySelector('.vam-page-bar')).display`), 'none', 'the map has no pages to turn');
      await tap(card('heat'));
      const { title } = await at();
      for (const [y, by] of [[90, -60], [200, -60], [320, -60], [440, -60], [560, -60]])
        for (const x of [12, 195, 370]) {
          await evaluate('scrollTo(0, 0)');
          await pause(60);
          if ((await at()).end < 40) break;
          await swipe(x, y, by);
          const now = await at();
          assert.ok(now.title === title && now.y > 15, `a finger at ${x}, ${y} scrolls: ${JSON.stringify(now)}`);
        }
      await tap(words(levels.tabs ? 'Text' : 'Read text'));
      const open = await at();
      for (const y of [0, open.end / 2, open.end]) {
        await evaluate(`scrollTo(0, ${y})`);
        await pause(80);
        assert.deepEqual(await reached(all), [], `out of reach at ${y}`);
      }
      assert.ok(await evaluate(`[...document.querySelectorAll('.vam-level-read p')].at(-1).getBoundingClientRect().bottom < document.querySelector('.vam-page-bar').getBoundingClientRect().top`), 'the last words stand above the bar');
      const seen = [open.title];
      while (!(await evaluate(`${bar('after')}.disabled`)) && seen.length < 4) {
        await evaluate('scrollTo(0, 1e6)');
        await tap(bar('after'));
        const now = await at();
        assert.equal(now.y, 0, `${now.title} opens at its top`);
        seen.push(now.title);
      }
      assert.ok(seen.length > 2 && new Set(seen).size === seen.length, `other pages: ${seen}`);
      for (const title of seen.slice(0, -1).reverse()) {
        await evaluate('scrollTo(0, 1e6)');
        await tap(bar('before'));
        assert.deepEqual([(await at()).title, (await at()).y], [title, 0], 'the page before, at its top too');
      }
      for (let i = 0; i < 6 && (await at()).title; i++) await tap(bar('up'));
      assert.equal((await at()).title, null, 'up and up: the whole map');
      // The browser's own back is a step back, not a way out.
      await tap(card('heat'));
      await tap(bar('after'));
      assert.notEqual((await at()).title, title);
      await back();
      assert.equal((await at()).title, title, 'back to the card before');
      await back();
      assert.equal((await at()).title, null, 'and to the map');
      await tap(`document.querySelector('.vam-toolbar button')`);
      assert.equal(await evaluate(`document.querySelector('.vam-outline').hidden`), false);
      await back();
      assert.equal(await evaluate(`document.querySelector('.vam-outline').hidden`), true, 'back closes the contents');
    }));

for (const [name, phone] of [['upright', PHONES.upright], ['sideways', PHONES.sideways]])
  for (const levels of [{ shown: true }, { shown: true, tabs: true }])
    test(`${name}, ${levels.tabs ? 'tabs' : 'flow'}: a finger to the left brings the next page, to the right the one before; what slides itself, a finger that scrolls and the edges keep theirs (headless Chrome)`, t =>
      onPhone(t, phone, levels, async ({ evaluate, touch, swipe, tap, at, bar, card, words, back }) => {
        const middle = { x: Math.round(phone.width * 0.6), y: Math.round(phone.height * 0.6) };
        const across = (by, from = middle) => swipe(from.x, from.y, 0, 0, by).then(() => pause(250));
        const still = () => evaluate(`(main => [main.style.transform, main.style.clipPath])(document.querySelector('.vam-level-main'))`);
        const title = async () => (await at()).title;
        await across(-150);
        assert.equal(await title(), null, 'the map only moves');
        await tap(card('heat'));
        await tap(words(levels.tabs ? 'Text' : 'Read text'));
        const first = await title();
        await tap(bar('after'));
        const second = await title();
        assert.notEqual(second, first);
        await evaluate('scrollTo(0, 200)');
        await across(150);
        assert.deepEqual([await title(), (await at()).y, await still()], [first, 0, ['', '']], 'to the right: the page before, at its top');
        // Its first lines are a wide table, which would slide itself.
        await evaluate('scrollTo(0, 1200)');
        await across(-150);
        assert.deepEqual([await title(), (await at()).y, await still()], [second, 0, ['', '']], 'to the left: the next page');
        await back();
        assert.equal(await title(), first, 'the way back of the browser goes through it as after a button');
        for (const [what, x, y, dx, dy] of [['too short', middle.x, middle.y, -30, 0], ['slanting', middle.x, middle.y, -90, -80], ['from the left edge', 8, middle.y, 150, 0], ['from the right edge', phone.width - 8, middle.y, -150, 0]]) {
          await swipe(x, y, dy, 0, dx);
          await pause(250);
          assert.deepEqual([await title(), await still()], [first, ['', '']], what);
        }
        await swipe(middle.x, middle.y, 0, 600, -150);
        assert.deepEqual([await title(), await still()], [first, ['', '']], 'a finger that rested first marks words');
        const drag = async (by, end) => {
          // A flick is told by its speed: a busy machine may take longer over it than a finger does.
          const began = Date.now() / 1000;
          await touch('touchStart', [{ ...middle, id: 0 }], began);
          for (let i = 1; i <= 3; i++) {
            await touch('touchMove', [{ x: middle.x + (by * i) / 3, y: middle.y, id: 0 }], began + i / 100);
            await pause(10);
          }
          await end(began + 0.04);
          await pause(500);
        };
        await drag(-120, async () => {
          assert.match((await still())[0], /translateX/, 'the page goes along with the finger');
          await touch('touchStart', [{ x: middle.x - 120, y: middle.y, id: 0 }, { x: middle.x - 60, y: middle.y - 60, id: 1 }]);
          await touch('touchEnd', []);
        });
        assert.deepEqual([await title(), await still()], [first, ['', '']], 'a second finger ends it');
        await drag(-120, () => touch('touchCancel', []));
        assert.deepEqual([await title(), await still()], [first, ['', '']], 'the app around the page took the finger');
        await drag(-60, left => touch('touchEnd', [], left));
        assert.equal(await title(), second, 'a short quick flick turns too');
        await back();
        await evaluate('scrollTo(0, 0)');
        let slid = 0;
        for (const what of ['table', '.vam-wide']) {
          const box = await evaluate(`(el => { el.scrollIntoView({ block: 'center' }); scrollBy(0, -50); const r = el.getBoundingClientRect(); return el.scrollWidth > el.clientWidth + 1 && { x: Math.round(r.left + r.width * 0.8), y: Math.round(r.top + r.height / 2) }; })(document.querySelector('.vam-level-read ${what}'))`);
          // On its side a phone may be wide enough for it.
          if (!box) continue;
          for (let i = 0; i < 6; i++) await across(-150, box);
          assert.equal(await title(), first, `${what}: at its end too it only slides itself`);
          assert.ok((await evaluate(`document.querySelector('.vam-level-read ${what}').scrollLeft`)) > 20, `${what} slides`);
          slid++;
        }
        assert.ok(slid, 'something wide was tried');
        await evaluate('scrollTo(0, 1200)');
        await evaluate(`getSelection().selectAllChildren(document.querySelector('.vam-level-read p'))`);
        await across(-150);
        assert.equal(await title(), first, 'marked words: the finger is for them');
        await evaluate('getSelection().removeAllRanges()');
        // The ends of the map: it gives a little and comes back.
        for (let i = 0; i < 40 && !(await evaluate(`${bar('before')}.disabled`)); i++) await evaluate(`${bar('before')}.click()`);
        const start = await title();
        await pause(300);
        await across(150);
        assert.deepEqual([await title(), await still()], [start, ['', '']], 'nothing before the first page');
        for (let i = 0; i < 40 && !(await evaluate(`${bar('after')}.disabled`)); i++) await evaluate(`${bar('after')}.click()`);
        const last = await title();
        await pause(300);
        await across(-150);
        assert.deepEqual([await title(), await still()], [last, ['', '']], 'nothing after the last one');
      }));

test('all cards: a finger on a card moves the map, resting on it first moves the card; back closes its note (headless Chrome)', t =>
  onPhone(t, PHONES.upright, { shown: true }, async ({ evaluate, swipe, tap, back }) => {
    await tap(`document.querySelectorAll('.vam-level-pick button')[1]`);
    const NODE = `[...document.querySelectorAll('.vam-stage .vam-node')].find(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.left < 200 && r.top > 120 && r.bottom < innerHeight - 120; })`;
    await evaluate(`(window.held = ${NODE}, 1)`);
    const spot = () => evaluate(`(() => { const r = held.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), own: held.style.left + held.style.top + held.style.transform }; })()`);
    const first = await spot();
    await swipe(first.x + 20, first.y + 12, -40);
    const second = await spot();
    assert.deepEqual([second.own, second.y - first.y], [first.own, -40], 'the map went along, the card kept its place on it');
    await swipe(second.x + 20, second.y + 12, 40, 550);
    const third = await spot();
    assert.ok(third.own !== second.own && Math.abs(third.y - second.y - 40) <= 2, `the card itself moved: ${JSON.stringify([second, third])}`);
    await tap('held');
    for (let i = 0; i < 30 && (await evaluate(`document.querySelector('.vam-inspector').hidden`)); i++) await pause(100);
    assert.equal(await evaluate(`document.querySelector('.vam-inspector').hidden`), false, 'a tap opens its note');
    await back();
    assert.equal(await evaluate(`document.querySelector('.vam-inspector').hidden`), true, 'back closes it');
  }));

test('two fingers make a text larger, also on a card, and small again on the map; a turned phone keeps the page and the place on it (headless Chrome)', t =>
  onPhone(t, PHONES.upright, { shown: true, tabs: true }, async ({ evaluate, send, pinch, tap, at, bar, card }) => {
    await tap(card('heat'));
    const large = await pinch(195, 330, 15, 100);
    assert.ok(large > 1.5, `larger: ${large}`);
    // Pressed from the program: enlarged, the button stands somewhere else under the finger.
    await evaluate(`${bar('up')}.click()`);
    await pause(400);
    assert.equal((await at()).title, null);
    assert.ok((await pinch(60, 100, 100, 5)) < 1.05, 'the map lets go of it');
    await tap(card('heat'));
    await tap(bar('after'));
    await tap(`document.querySelectorAll('.vam-read-pick button')[1]`);
    const { title, end } = await at();
    await evaluate(`scrollTo(0, ${end / 2})`);
    await pause(200);
    await send('Emulation.setDeviceMetricsOverride', { width: 750, height: 342, deviceScaleFactor: 1, mobile: true });
    await pause(500);
    const side = await at();
    assert.equal(side.title, title, 'on its side: the same page');
    assert.ok(Math.abs(side.y / side.end - 0.5) < 0.1, `where it was being read: ${JSON.stringify(side)}`);
  }));

test('on a wide screen nothing of this shows, and back leaves the page as on any other (headless Chrome)', t =>
  onPhone(t, { width: 1280, height: 800, safe: {} }, { shown: true, tabs: true }, async ({ evaluate, tap, card }) => {
    const entries = await evaluate('window.history.length');
    await tap(card('heat'));
    assert.deepEqual(await evaluate(`[getComputedStyle(document.querySelector('.vam-page-bar')).display, document.documentElement.classList.contains('vam-card-page')]`), ['none', false]);
    await tap(card('water'));
    assert.equal(await evaluate('window.history.length'), entries, 'reading leaves no entries: one press of back leaves, as before');
  }));

test('a phone on its side keeps the cards beside the open one, each in reach, while the page scrolls (headless Chrome)', t =>
  onPhone(t, PHONES.sideways, { shown: true, tabs: true }, async ({ evaluate, swipe, tap, at, card }) => {
    await tap(card('heat'));
    const list = () => evaluate(`(() => { const list = document.querySelector('.vam-level-menu').getBoundingClientRect(), here = document.querySelector('.vam-level-menu .is-here').getBoundingClientRect(), title = document.querySelector('.vam-read-title').getBoundingClientRect();
      return { shown: list.height > 100, free: list.right <= title.left && here.top >= list.top && here.bottom <= innerHeight - document.querySelector('.vam-page-bar').offsetHeight, top: Math.round(list.top) }; })()`);
    const first = await list();
    assert.deepEqual([first.shown, first.free], [true, true], JSON.stringify(first));
    await swipe(500, 250, -100);
    assert.ok((await at()).y > 50);
    assert.equal((await list()).top, first.top, 'it stays while the page scrolls');
    const listed = `document.querySelector('.vam-level-menu').scrollTop`;
    if (await evaluate(`(list => list.scrollHeight > list.clientHeight + 20 && list.scrollTop < 5)(document.querySelector('.vam-level-menu'))`)) {
      await swipe(100, 200, -60);
      assert.ok((await evaluate(listed)) > 5, 'a finger on it goes along it');
      await swipe(100, 120, 80);
    }
    const { title } = await at();
    await tap(`[...document.querySelectorAll('.vam-level-menu .vam-level-card')].find(el => !el.matches('.is-here, .is-way') && el.getBoundingClientRect().top > 60)`);
    assert.notEqual((await at()).title, title, 'and opens another card');
  }));

test('all cards: closing a note that was reached from another goes to the map at once, also after a look at the contents (headless Chrome)', t =>
  onPhone(t, PHONES.upright, { shown: true }, async ({ evaluate, tap, back }) => {
    await tap(`document.querySelectorAll('.vam-level-pick button')[1]`);
    const press = async code => { await evaluate(`(() => { ${code} })()`); await pause(400); };
    const contents = `document.querySelector('.vam-toolbar button').click()`, shut = `document.querySelector('.vam-bar-close').click()`;
    const state = () => evaluate(`[document.querySelector('.vam-inspector').hidden, document.querySelector('.vam-outline').hidden]`);
    const entry = () => evaluate('window.history.state.vamPlace');
    const start = await entry();
    await press(`document.querySelector('.vam-node[data-node-id="heat"]').click()`);
    const note = await entry();
    await press(contents);
    await press(contents);
    assert.deepEqual([await state(), await entry()], [[false, true], note], 'the note again');
    await press(`document.querySelector('.vam-subtopics button').click()`);
    assert.notEqual(await entry(), note, 'another note');
    await press(shut);
    assert.deepEqual([await state(), await entry()], [[true, true], start], 'closed: the map');
    await press(`document.querySelector('.vam-node[data-node-id="heat"]').click()`);
    await press(`document.querySelector('.vam-subtopics button').click()`);
    await back();
    assert.deepEqual([await state(), await entry()], [[false, true], note], 'back: the note before');
    await back();
    assert.deepEqual([await state(), await entry()], [[true, true], start]);
  }));

test('a picture book opened from the map: back goes from its page to the map, and from there on as it came (headless Chrome)', t =>
  onPhone(t, PHONES.upright, { shown: true }, async ({ evaluate, tap, at, card, back }) => {
    const book = () => evaluate(`document.documentElement.classList.contains('vam-reading-page')`);
    await tap(card('heat'));
    const { title } = await at();
    await evaluate(`document.querySelector('.vam-read-button').click()`);
    await pause(400);
    assert.equal(await book(), true);
    await back();
    assert.deepEqual([await book(), (await at()).title], [false, title], 'the card it was opened over');
    await back();
    assert.equal((await at()).title, null, 'the map');
  }, { book: { open: 'map' } }));

test('a picture book that opens on its reading page adds no step before back leaves it (headless Chrome)', t =>
  onPhone(t, PHONES.upright, { shown: true }, async ({ evaluate, back }) => {
    const state = () => evaluate(`[document.documentElement.classList.contains('vam-reading-page'), window.history.length, window.history.state.vamPlace]`);
    const [reads, entries, place] = await state();
    assert.deepEqual([reads, place], [true, 'book']);
    // Opened again: the page goes on in the same entry.
    await evaluate('window.location.reload()');
    await pause(900);
    assert.deepEqual(await state(), [true, entries, 'book']);
    await evaluate(`[...document.querySelectorAll('.vam-read button')].find(el => /map/i.test(el.textContent)).click()`);
    await pause(400);
    assert.deepEqual((await state()).slice(0, 2), [false, entries + 1]);
    await back();
    assert.equal((await state())[0], true, 'the book again');
  }, { book: { open: 'read' } }));
