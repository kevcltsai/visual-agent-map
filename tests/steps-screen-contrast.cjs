// Everything can be read in the light and in the dark theme: texts at least 4.5 (large ones 3), lines, arrows and the bars of a chart at least 3
// against what is behind them. The owner, 2026-12-28: 「深淺色問題以後你要確保不會再發生」. Measured in Chrome on every screen, on the exported
// page and on every page of the illustrated book, with the diagrams the newest Obsidian draws (tests/fixtures/sharing/obsidian-diagrams.json; a new Obsidian needs new ones).
// NOT measured: a diagram inside Obsidian, whose colours Obsidian's own page gives, themes from the community, the slices and bars of a
// diagram (their words are), what the code of a figure draws, the hint in an empty field
// (Obsidian's colour), text smaller than 7 pixels, what has to be scrolled to, and the windows in
// tests/fixtures/color/not-opened.json. A new window or a new way to export must be added: the program finds them in the code.
const { fs, path, test, assert, root, findChrome, bookPage, variantFile, ebSettle, ebWalk, load, execFileSync } = require('./support-sharing-viewer.cjs');
const { inventoryVault } = require('./support-inventory-map.cjs');
const { drawBlocks, tooFaint } = require('./support-contrast.cjs');

const KNOWN = path.join(root, 'tests/fixtures/color/too-faint.json');
const diagrams = () => JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/sharing/obsidian-diagrams.json'), 'utf8'));
const THEMES = { light: '淺色', dark: '深色' };

/** Collects the worst place of every kind of thing: `淺色 | 地圖 | 字 .vam-hint` → its ratio. */
function collector() {
  const worst = {}, seen = {};
  return {
    worst, seen,
    add(theme, place, { count, kinds, faint }) {
      const key = `${THEMES[theme]} | ${place}`;
      const had = seen[key] ??= { count: 0, kinds: new Set() };
      had.count += count; kinds.forEach(kind => had.kinds.add(kind));
      for (const { kind, name, ratio, needs } of faint) {
        const line = `${key} | ${kind} ${name.replace(/「.*$/, '')}`, one = worst[line] ??= { ratio: 99, names: new Set(), clearly: new Set() };
        if (ratio < one.ratio) Object.assign(one, { ratio, needs, example: name });
        one.names.add(name.replace(/\d+/g, '#'));
        // The edge of a letter is drawn a little differently on another machine: 4.4 is not yet a fault.
        if (ratio < needs - 0.1) one.clearly.add(name.replace(/\d+/g, '#'));
      }
    }
  };
}
/** Compares with the list of what was too faint when this check was made: kind of thing → [its worst ratio, how many different ones]. Nothing may be added to it; what was repaired leaves it. */
function verdict(now, place) {
  const all = fs.existsSync(KNOWN) ? JSON.parse(fs.readFileSync(KNOWN, 'utf8')) : {}, known = Object.fromEntries(Object.entries(all).filter(([line]) => line.split(' | ')[1] === place));
  if (process.env.VAM_CONTRAST_FOUND) fs.appendFileSync(process.env.VAM_CONTRAST_FOUND, Object.entries(now).filter(([, { clearly }]) => clearly.size).map(([line, { ratio, clearly }]) => `${JSON.stringify([line, [ratio, clearly.size]])}\n`).join(''));
  const bad = Object.entries(now).filter(([line, { ratio, clearly }]) => clearly.size && (!known[line] || ratio < known[line][0] - 0.25 || clearly.size > known[line][1]))
    .map(([line, { ratio, needs, example, clearly }]) => `${ratio} (needs ${needs}) ${line}: ${example}${known[line] ? `, it was ${known[line][0]}` : ''}; ${clearly.size} of them${known[line] ? `, there were ${known[line][1]}` : ''}: ${[...clearly].slice(0, 6).join(' ')}`);
  assert.deepEqual(bad, [], 'too faint to read. Give it a colour that follows the theme (Light and dark in CLAUDE.md); tests/fixtures/color/too-faint.json takes no new lines');
  if (process.env.VAM_CONTRAST_SHRINK) {
    const kept = Object.entries(all).filter(([line]) => !known[line] || now[line]).map(([line, was]) => [line, known[line] ? [Math.max(was[0], now[line].ratio), Math.min(was[1], now[line].names.size)] : was]);
    fs.writeFileSync(KNOWN, `{\n${kept.map(([line, value]) => `  ${JSON.stringify(line)}: [${value.join(', ')}]`).join(',\n')}\n}\n`);
    return;
  }
  assert.deepEqual(Object.keys(known).filter(line => !now[line]), [], 'these can be read now: take them off the list with VAM_CONTRAST_SHRINK=1 and this test');
}
function chromeOr(t) {
  const chrome = findChrome();
  assert.ok(chrome || !process.env.CI, 'CI has no Chrome to look at the screens with');
  if (!chrome) t.skip('no Chrome on this machine; CI has one');
  return chrome;
}

const NOT_OPENED = path.join(root, 'tests/fixtures/color/not-opened.json');
/** The windows and views of the program, and the files that write a page of their own: found in the code, so a new one cannot be forgotten. */
function surfaces() {
  const windows = new Set(), pages = [];
  for (const file of execFileSync('git', ['ls-files', '-co', '--exclude-standard', '*.ts', '*.css'], { cwd: root, encoding: 'utf8' }).split('\n')) {
    if (!file || /^(tests|scripts)\/|\.generated\.ts$|\.d\.ts$/.test(file) || !fs.existsSync(path.join(root, file))) continue;
    if (file.endsWith('.css')) { pages.push(file); continue; }
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    // LevelView draws on the map itself; it is no view of Obsidian's.
    for (const [, name] of text.matchAll(/(?<!abstract )\bclass (\w+) extends (?:\w*Modal|(?!LevelView\b)\w*View|\w*Window|\w*Dialog)\b/g)) windows.add(name);
    for (const [, kind] of text.matchAll(/\(class extends (\w*Modal|\w*View)\b/g)) windows.add(`${kind} without a name in ${file}`);
    for (let count = (text.match(/<!doctype html/gi) ?? []).length; count; count--) pages.push(file);
  }
  return { windows: [...windows].sort(), pages: pages.sort() };
}
test('every way to export a page is measured here', () => {
  // The map page and the illustrated book (its three kinds, below); each brings its own colours. A figure that can be tried (frame.ts) is
  // an empty sheet with one picture on it, drawn by its own code: what VAM puts around it is on the screen 閱讀：動手試一張圖, which is only there while LIVE_FIGURES is on; the picture is not measured here.
  assert.deepEqual(surfaces().pages, ['experiences/live-figure/frame.ts', 'experiences/sharing/ebook/ebook.css', 'experiences/sharing/share-html.ts', 'experiences/sharing/share-html.ts', 'experiences/sharing/viewer/viewer.css', 'styles.css'],
    'a new page or stylesheet: measure it in this file in both themes, then write it here');
});

test('every screen can be read in the light and in the dark theme', { timeout: 900000 }, async t => {
  const chrome = chromeOr(t); if (!chrome) return;
  const { listScreens } = await import('../scripts/screens.mjs'), all = collector(), opened = new Set();
  // One theme after the other: both at once are too much for a CI machine.
  for (const theme of Object.keys(THEMES)) await listScreens({
    chrome, theme, sharp: 2, limit: 400000, before: drawBlocks,
    look: async page => { for (const name of (await page.evaluate('window.OPENED')) ?? []) opened.add(name); all.add(theme, '畫面', await tooFaint(page)); }
  });
  for (const theme of Object.values(THEMES)) assert.ok(all.seen[`${theme} | 畫面`].count > 1500, `${theme}: only ${all.seen[`${theme} | 畫面`].count} things were measured`);
  for (const theme of Object.values(THEMES)) for (const kind of ['字', '線']) assert.ok(all.seen[`${theme} | 畫面`].kinds.has(kind), `${theme}: no ${kind} was measured on the screens`);
  const later = JSON.parse(fs.readFileSync(NOT_OPENED, 'utf8')), never = surfaces().windows.filter(name => !opened.has(name));
  assert.deepEqual(never.filter(name => !later.includes(name)), [], 'nobody opens these windows here, so nothing says whether they can be read: give each its step in scripts/screens.mjs');
  assert.deepEqual(later.filter(name => !never.includes(name)), [], 'these are opened now or gone: take them off tests/fixtures/color/not-opened.json');
  verdict(all.worst, '畫面');
});

test('every kind of diagram can be read on the exported page in both themes', { timeout: 900000 }, async t => {
  const chrome = chromeOr(t); if (!chrome) return;
  const { listScreens } = await import('../scripts/screens.mjs'), all = collector(), given = diagrams(), { files } = await inventoryVault();
  const note = Object.keys(files).find(name => name.includes('〔末端卡的標題〕'));
  files[note] = files[note].replace('〔末端卡的開頭〕', `〔末端卡的開頭〕\n\n${Object.keys(given).map(name => `### ${name}\n\n\`\`\`mermaid\n${name}\n\`\`\``).join('\n\n')}`);
  for (const theme of Object.keys(THEMES)) {
    let drawn = 0;
    await listScreens({
      chrome, theme, sharp: 2, limit: 400000, before: drawBlocks, height: 9000, only: '匯出的網頁', files, diagrams: given,
      look: async page => {
        const count = await page.evaluate("document.querySelectorAll('svg.pele').length");
        if (!count) return;
        drawn = Math.max(drawn, count);
        all.add(theme, '匯出的網頁的圖解', await tooFaint(page));
      }
    });
    assert.equal(drawn, Object.keys(given).length, 'every diagram is on the page');
    assert.deepEqual([...all.seen[`${THEMES[theme]} | 匯出的網頁的圖解`].kinds].sort(), ['字', '線', '箭頭'].sort());
  }
  verdict(all.worst, '匯出的網頁的圖解');
});

/** The four kinds of charts as the plugin draws them, as text for a page. */
function charts() {
  const { parseFigure } = load('core/book-pipeline/figure-spec.ts'), { layoutFigure } = load('core/book-pipeline/figure-layout.ts');
  const draw = ({ tag, attrs, text = '', children }) => `<${tag}${Object.entries(attrs).map(([name, value]) => ` ${name}="${value}"`).join('')}>${text}${children.map(draw).join('')}</${tag}>`;
  return [
    { type: 'bar', unit: '%', stacked: false, groups: ['甲', '乙'].map(label => ({ label, values: [{ series: '一', value: '25' }, { series: '二', value: '40' }, { series: '三', value: '35' }] })) },
    { type: 'bar', stacked: true, groups: ['甲', '乙'].map(label => ({ label, values: [{ series: '一', value: '25' }, { series: '二', value: '40' }, { series: '三', value: '35' }] })) },
    { type: 'scale', min: '0', max: '10', marks: [{ label: '一點', at: '3' }, { label: '一段', from: '5', to: '8' }] },
    { type: 'graph', directed: true, layout: 'circle', nodes: [{ id: 'a', label: '甲' }, { id: 'b', label: '乙' }, { id: 'c', label: '丙' }], edges: [{ from: 'a', to: 'b', label: '到' }, { from: 'b', to: 'c' }] },
    { type: 'board', rows: '4', cols: '4', shade: 'checker', cells: [{ row: 1, col: 1, label: '王' }, { row: 4, col: 4, cut: true }], pairs: [{ a: [2, 1], b: [2, 2], label: '一對' }] }
  ].map(spec => { const parsed = parseFigure(JSON.stringify(spec)); assert.ok(parsed.ok, JSON.stringify(parsed)); return `<div class="vam-figure">${draw(layoutFigure(parsed.spec))}</div>`; });
}
test('every page of the illustrated book can be read in both themes, with its charts and diagrams', { timeout: 900000 }, async t => {
  if (!chromeOr(t)) return;
  const all = collector(), given = Object.entries(diagrams()), book = variantFile('contrast', data => {
    const heat = data.nodes.find(node => node.id === 'heat');
    heat.detailHtml = `<p>一段字，<a href="https://example.com/">連結</a>，<mark>標記</mark>，<code>碼</code>。</p><blockquote><p>引文</p></blockquote><table><thead><tr><th>欄</th></tr></thead><tbody><tr><td>格</td></tr></tbody></table>${charts().join('<p>隔開</p>')}${given.map(([name, svg]) => `<h3>${name}</h3>${svg}`).join('')}`;
  });
  for (const kind of [null, 'figures', 'atlas']) await Promise.all(Object.keys(THEMES).map(theme => bookPage(t, `contrast-${kind}-${theme}`, ['--ebook', ...(kind ? ['--kind', kind] : [])], 900, 2400, async ({ evaluate, key, send, reload, shot }) => {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 2400, deviceScaleFactor: 2, mobile: false });
    await drawBlocks(send); await reload();
    // The picture atlas has a reader of its own.
    const start = kind === 'atlas' ? '.at .at-turn' : '.eb-book', next = "document.querySelectorAll('.at .at-turn')[1]";
    for (let i = 0; i < 300 && !(await evaluate(`!!document.querySelector('${start}')`)); i++) await new Promise(done => setTimeout(done, 100));
    let page = 0;
    const look = async () => { all.add(theme, '圖文書', await tooFaint({ send })); await shot(`p${++page}`); };
    if (kind === 'atlas') for (;;) {
      await look();
      if (await evaluate(`${next}.getAttribute('aria-disabled') === 'true'`)) break;
      assert.ok(page < 60, 'the atlas has an end');
      await evaluate(`${next}.click()`); await new Promise(done => setTimeout(done, 400));
    } else {
      await ebSettle(evaluate);
      assert.equal(await evaluate("document.querySelectorAll('svg.pele').length"), given.length, 'every diagram is in the book');
      await ebWalk(ask => ask === 'look' ? look() : evaluate(ask), key, 'look');
    }
    assert.ok(page > 5, `only ${page} pages were looked at`);
  }, book)));
  for (const theme of Object.values(THEMES)) assert.deepEqual([...all.seen[`${theme} | 圖文書`].kinds].sort(), ['圖形', '字', '箭頭', '線'].sort());
  verdict(all.worst, '圖文書');
});

test('the measure itself sees a line, an arrow and a word that went dark on dark, and lets good ones pass', { timeout: 60000 }, async t => {
  if (!chromeOr(t)) return;
  const svg = diagrams().flowchart;
  const look = style => bookPage(t, 'contrast-self', ['--ebook'], 900, 900, async ({ send, reload }) => { await drawBlocks(send); await reload(); return tooFaint({ send }); }, undefined, () => `<!doctype html><meta charset="utf-8"><body style="background:#1e1e1e;color:#ddd;${style}"><p style="color:#222">暗的字</p><p>亮的字</p>${svg}</body>`);
  const bad = await look(''), good = await look('--pele-bg:#1e1e1e;--pele-fg:#ddd;--pele-line:#ddd;--pele-accent:#ddd;--pele-muted:#ddd;--pele-surface:#1e1e1e;--pele-border:#ddd');
  for (const kind of ['字', '線', '箭頭']) assert.ok(bad.faint.some(one => one.kind === kind && one.ratio < 1.3), `${kind}: ${JSON.stringify(bad.faint)}`);
  assert.deepEqual(good.faint.map(({ name }) => name), ['p「暗的字」']);
});

test('a bar is measured without the number written on it: a clear one passes, a faint one is found', { timeout: 60000 }, async t => {
  if (!chromeOr(t)) return;
  // The number is white, and its two letters meet a little beside the middle of the bar, as they do on a Mac.
  const bar = (fill, x) => `<rect class="fig-bar-1" x="${x}" y="20" width="80" height="60" style="fill:${fill}"></rect><text x="${x + 40.25}" y="55" text-anchor="middle" style="fill:#fff;font-size:13px">40</text>`;
  const { faint } = await bookPage(t, 'contrast-bars', ['--ebook'], 900, 900, async ({ send, reload }) => { await drawBlocks(send); await reload(); return tooFaint({ send }); }, undefined, () => `<!doctype html><meta charset="utf-8"><body style="background:#fcfaf7"><svg width="300" height="100">${bar('#a35f00', 20)}${bar('#eee4d6', 140)}</svg></body>`);
  assert.deepEqual(faint.filter(({ kind }) => kind === '圖形').map(({ ratio }) => ratio < 1.3), [true], JSON.stringify(faint));
});

test('merge gate: the list of what is too faint only gets shorter', async () => {
  const { faintRefusal } = await import('../scripts/merge-pr.mjs'), was = JSON.stringify({ a: [2.3, 2], b: [4, 1] });
  for (const now of [{ a: [2.3, 2], b: [4, 1] }, { a: [2.3, 1] }, { a: [2.5, 2] }, {}]) assert.equal(faintRefusal(was, JSON.stringify(now)), '', JSON.stringify(now));
  assert.match(faintRefusal(was, JSON.stringify({ a: [2.3, 2], c: [4, 1] })), /1 line\(s\).*c: 4,1/s);
  assert.match(faintRefusal(was, JSON.stringify({ a: [1.1, 2], b: [4, 2], c: null })), /3 line/);
  assert.match(faintRefusal(was, null), /removes/);
  assert.equal(faintRefusal(null, was), '', 'the change that made the list');
});
