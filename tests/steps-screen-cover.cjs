// Opens the real map in Chrome and clicks its cards at four sizes of the window: nothing may cover a button, float unknown to the program, or move the map.
const os = require('node:os');
const { fs, path, test, assert, root, findChrome } = require('./support-sharing-viewer.cjs');
const { clickCards, wordsByLayout } = require('./support-screen-cover.cjs');

test('nothing covers a button and the map stays where it is when a card is clicked', { timeout: 180000 }, async t => {
  const chrome = findChrome();
  assert.ok(chrome || !process.env.CI, 'CI has no Chrome to look at the screens with');
  if (!chrome) return t.skip('no Chrome on this machine; CI has one');
  const { onAppPage } = require('./support-app-page.cjs'), { inventoryVault } = require('./support-inventory-map.cjs');
  const given = await inventoryVault(), wrong = [];
  await Promise.all([[1700, 860], [1280, 700], [1100, 900], [800, 900]].map(async ([width, height]) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-cover-'));
    try {
      await onAppPage(chrome, directory, { ...given, settings: { ...given.settings, mapView: 'all' } }, async page => {
        const found = await clickCards(page, width, height);
        wrong.push(...found.wrong);
        assert.ok(found.clicked, `no card could be clicked at ${width}px, so nothing was looked at`);
      });
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  }));
  assert.deepEqual(wrong, [], 'a bar that floats over the cards belongs in floatingControlRects(); whether the map may move is up to canvas-hold.ts');
});

test('every arrangement of the map shows the same content', { timeout: 120000 }, async t => {
  // B27: three arrangements left the brackets and their words out, and nobody was told.
  const chrome = findChrome();
  assert.ok(chrome || !process.env.CI, 'CI has no Chrome to look at the screens with');
  if (!chrome) return t.skip('no Chrome on this machine; CI has one');
  const { onAppPage } = require('./support-app-page.cjs'), { inventoryVault } = require('./support-inventory-map.cjs');
  // The arrangements stand in the menu by these names, so a new one is looked at without a line here.
  const directions = [...fs.readFileSync(path.join(root, 'i18n/en.ts'), 'utf8').matchAll(/"ui\.layout_direction_(\w+)":/g)].map(([, name]) => name);
  assert.ok(directions.length >= 8, 'the names of the arrangements were not found');
  const given = await inventoryVault(), directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-layouts-'));
  try {
    await onAppPage(chrome, directory, { ...given, settings: { ...given.settings, mapView: 'all' } }, async page => {
      const shown = await wordsByLayout(page, directions), all = new Set(Object.values(shown).flat());
      assert.ok(all.has('〔括號的字〕') && all.has('〔外框的名字〕') && all.size > 15, `the map shows only ${[...all].join('')}`);
      const missing = directions.flatMap(direction => [...all].filter(word => !shown[direction].includes(word)).map(word => `${direction}: ${word}`));
      assert.deepEqual(missing, [], 'these stand on the map in one arrangement and are gone, without a word, in another');
    });
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('every point and every name of a section on the whole map can be pressed, also of a card without a text, and in the exported page', { timeout: 120000 }, async t => {
  // 2026-12-29: a press on a point of a card without a text opened its page again and again, and Obsidian stood still for good.
  const chrome = findChrome();
  assert.ok(chrome || !process.env.CI, 'CI has no Chrome to look at the screens with');
  if (!chrome) return t.skip('no Chrome on this machine; CI has one');
  const { onAppPage } = require('./support-app-page.cjs'), { inventoryVault } = require('./support-inventory-map.cjs');
  const given = await inventoryVault(), directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-points-'));
  const POINTS = '.vam-level-inside .vam-point-list button';
  const pressAll = async (page, where) => {
    const { evaluate } = page;
    /** A page that hangs never answers. */
    const answers = (code, what) => {
      let late;
      return Promise.race([evaluate(code), new Promise((_, no) => { late = setTimeout(() => no(new Error(`${where}: the page stands still after ${what}`)), 10000); })]).finally(() => clearTimeout(late));
    };
    const all = `[...document.querySelectorAll('${POINTS}')]`, count = await evaluate(`${all}.length`), said = [];
    for (let i = 0; i < count; i++) {
      const name = await evaluate(`${all}[${i}].textContent`);
      said.push(name);
      await evaluate(`setTimeout(() => ${all}[${i}].click())`);
      await new Promise(done => setTimeout(done, 100));
      assert.ok(await answers("!!document.querySelector('.vam-level-read')", `「${name}」`), `${where}: 「${name}」 opened nothing`);
      await evaluate("document.querySelector('.vam-read-whole').click()"); await page.quiet();
    }
    assert.ok(said.includes('〔沒有內文的重點〕') && said.length > 2, `${where}: pressed only ${said.join(' ')}`);
  };
  try {
    await onAppPage(chrome, directory, { ...given, settings: { ...given.settings, mapView: 'levels' } }, async page => {
      await page.evaluate(`(async () => { const { view } = app.workspace.activeLeaf, write = (id, patch) => view.plugin.repo.updateNote(view.map.nodes.find(one => one.id === id).path, patch);
        await write('guess', { summary: '〔假設卡的結論〕\\n\\n- 〔沒有內文的重點〕' });
        // Its page goes to the text of the topic; where that has none either, the page went to itself.
        await write('root', { detail: '', preview: '' });
        await write('empty', { detail: '### 〔第一段〕\\n\\n一。二。三。四。五。\\n\\n### 〔第二段〕\\n\\n六。七。八。九。十。' }); })()`);
      await page.quiet();
      await pressAll(page, 'the map');
      await page.openHtml(await page.savedHtml());
      await pressAll(page, 'the exported page');
    });
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('while the summary of a research is being written, 「閱讀」 goes on saying its step, stage and time, and that it is slow', { timeout: 120000 }, async t => {
  // 2026-12-30: the label 「預覽・尚未寫入」 of the map's card stood there alone, because it came first in the header behind.
  const chrome = findChrome();
  assert.ok(chrome || !process.env.CI, 'CI has no Chrome to look at the screens with');
  if (!chrome) return t.skip('no Chrome on this machine; CI has one');
  const { onAppPage } = require('./support-app-page.cjs'), { inventoryVault } = require('./support-inventory-map.cjs');
  const given = await inventoryVault(), directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-preview-'));
  try {
    await onAppPage(chrome, directory, { ...given, settings: { ...given.settings, language: 'zh-TW', mapView: 'levels' } }, async page => {
      const said = await page.evaluate(`(async () => {
        const { view } = app.workspace.activeLeaf, store = view.plugin.researchProgress, wait = ms => new Promise(done => setTimeout(done, ms));
        const { path } = view.map.nodes.find(node => node.id === 'guess'), said = {};
        await view.revealPath(path);
        const chips = () => [...document.querySelectorAll('.vam-level-status.vam-research-chip, .vam-level-status.vam-status-preview')].filter(chip => chip.offsetWidth).map(chip => chip.textContent.replace(/\\d+:\\d+/, 'time'));
        // A busy machine draws late: until the map's card shows the new state, and then until this screen, which follows it, has rested.
        const onMap = part => view.mapCanvas.cardEls.get('guess')?.querySelector(part);
        const see = async (when, drawn) => {
          for (let i = 0; i < 300 && !drawn(); i++) await wait(50);
          let last = '', still = 0;
          for (let i = 0; i < 300 && still < 14; i++) { await wait(50); const now = JSON.stringify(chips()); still = now === last ? still + 1 : 0; last = now; }
          said[when] = chips();
        };
        store.begin(path, 'x', Date.now() - 32000, 'claude:haiku', undefined, { list: ['lookup', 'write', 'image'] });
        store.stage(path, 'x', 'writing', Date.now()); await see('writing', () => onMap('.vam-research-chip') && chips().length);
        store.preview(path, 'x', { summary: '正在寫的摘要' }); await see('streaming', () => onMap('.vam-status-preview'));
        said.map = onMap('.vam-status-preview')?.textContent;
        store.markSlow(path, 'x', true, () => {}); await see('slow', () => onMap('.vam-research-slow'));
        store.end(path); await see('over', () => !onMap('.vam-research-chip') && !chips().length);
        return said;
      })()`);
      assert.ok(said.writing.length, 'the state of a research is on the screen');
      assert.match(said.writing[0], /1／3.*撰寫中.*time/);
      assert.deepEqual(said.streaming, said.writing);
      assert.equal(said.map, '預覽・尚未寫入', 'the card of the map still says that nothing is saved yet');
      assert.deepEqual(said.slow, said.writing.map(words => `${words} · 回應較慢，仍在等待`));
      assert.deepEqual(said.over, []);
    });
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('that the AI is slow is said whole wherever a card says it, in a narrow window and in the longest language too', { timeout: 120000 }, async t => {
  // 2026-12-29: the whole map said 「回應較慢…」 and left out 「仍在等待」; the topic showed not even the seconds.
  const chrome = findChrome();
  assert.ok(chrome || !process.env.CI, 'CI has no Chrome to look at the screens with');
  if (!chrome) return t.skip('no Chrome on this machine; CI has one');
  const { onAppPage } = require('./support-app-page.cjs'), { inventoryVault } = require('./support-inventory-map.cjs');
  const wrong = [], places = new Set();
  let least = Infinity;
  await Promise.all(['zh-TW', 'en'].map(async language => {
    const given = await inventoryVault(), directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-slow-'));
    try {
      await onAppPage(chrome, directory, { ...given, settings: { ...given.settings, language, mapView: 'levels' } }, async page => {
        // Small cards with long names leave the least room to the cards beside them.
        await page.evaluate(`(async () => { const { view } = app.workspace.activeLeaf; for (const id of ['under', 'leaf']) await view.plugin.repo.updateNote(view.map.nodes.find(one => one.id === id).path, { title: '〔名字很長而且長到一行放不下的那一種卡片的標題〕' }); })()`);
        await page.quiet();
        for (const at of ['whole', 'whole beside the chat', 'whole of a big map', 'page']) for (const width of [820, 900, 980, 1100, 1280, 1440]) {
          await page.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
          const found = await page.evaluate(`(async () => {
            const { view } = app.workspace.activeLeaf, store = view.plugin.researchProgress, wait = ms => new Promise(done => setTimeout(done, ms));
            view.chat.setOpen(${at.includes('chat')});
            // A map that is slow to draw is not drawn anew for a step (step-paint.ts).
            view.mapCanvas.pace.drew = function () { this.cost = ${at.includes('big') ? 1000 : 0}; this.rest = 0; }; view.render();
            await wait(200);
            if (view.chat.isOpen !== ${at.includes('chat')}) throw new Error('the chat did not open or close');
            if (${at === 'page'}) await view.revealPath(view.map.nodes.find(node => node.id === 'guess').path);
            for (const { path } of view.map.nodes) { store.end(path); store.begin(path, 'x', Date.now() - 32000, 'claude:sonnet', undefined, { list: ['lookup', 'write', 'image'] }); }
            // As in a real run: first on time, drawn and measured so, and slow only later.
            await wait(300);
            for (const { path } of view.map.nodes) store.markSlow(path, 'x', true, () => {});
            await wait(700);
            const said = [];
            let narrowest = Infinity;
            for (const chip of document.querySelectorAll('.vam-level-status.is-slow')) {
              if (!chip.offsetWidth) continue;
              // In a small card the state is a ring, and its words stand in the title.
              if (parseFloat(getComputedStyle(chip).fontSize) < 2) { said.push({ where: 'a ring', cut: chip.offsetWidth === 12 ? [] : [chip.offsetWidth + 'px wide, not 12'] }); continue; }
              const face = chip.closest('.vam-level-card, .vam-read-card, .vam-read-head'), where = chip.parentElement.tagName + '.' + (face.matches('.is-root') ? 'topic' : face.className.split(' ')[0]);
              const narrow = face.offsetWidth < 320;
              narrowest = Math.min(narrowest, face.offsetWidth);
              const cut = [...(narrow ? [] : ['.vam-research-step']), '.vam-research-elapsed', '.vam-research-slow'].filter(part => {
                const el = chip.querySelector(':scope > ' + part), box = el.getBoundingClientRect(), all = chip.getBoundingClientRect(), room = face.getBoundingClientRect();
                return el.scrollWidth > el.clientWidth + 1 || box.right > all.right + 1 || box.bottom > all.bottom + 2 || box.right > room.right + 1 || box.left < room.left - 1;
              });
              const mine = chip.getBoundingClientRect(), over = [...document.querySelectorAll('.is-whole .vam-level-title, .is-whole .vam-level-line')].find(el => {
                if (chip.parentElement.contains(el) && !face.matches('.is-whole:not(.is-root)')) return false;
                const words = document.createRange(); words.selectNodeContents(el);
                const box = words.getBoundingClientRect();
                return box.width && box.left < mine.right && box.right > mine.left && box.top + 3 < mine.bottom && box.bottom - 3 > mine.top;
              });
              if (over && face.matches('.is-whole')) cut.push('(lies over ' + over.textContent + ')');
              if (face.matches('.is-whole.is-root')) {
                const pad = getComputedStyle(face), short = Math.round(chip.parentElement.offsetHeight + parseFloat(pad.paddingTop) + parseFloat(pad.paddingBottom) - face.clientHeight);
                if (short > 1) cut.push('(the topic is ' + short + 'px too low for its words)');
              }
              said.push({ where, cut: cut.length ? [...cut, 'on ' + face.offsetWidth + 'px'] : cut });
            }
            for (const { path } of view.map.nodes) store.end(path);
            return { said, narrowest };
          })()`);
          least = Math.min(least, found.narrowest);
          for (const { where, cut } of found.said) { places.add(where); if (cut.length) wrong.push(`${language} ${at} ${width}px ${where}: ${cut.join(' ')}`); }
        }
      });
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  }));
  assert.ok(places.size >= 5 && least < 200, `the narrowest card was ${least}px; looked only at ${[...places].join(', ')}`);
  assert.deepEqual([...new Set(wrong)], [], 'the stage gives way, or the words go on over the next line, and on a card under 320px the step; the seconds and that the AI is slow stay whole');
});
