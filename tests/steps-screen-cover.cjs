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
