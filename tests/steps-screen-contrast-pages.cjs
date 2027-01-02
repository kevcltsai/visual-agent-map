// The second half of the check that everything can be read in the light and in the dark theme: the diagrams on the exported page, every page
// of the illustrated book, and the measure itself. The screens, and what is NOT measured, stand in steps-screen-contrast.cjs; they are two
// files so that CI can run them on two machines at the same time.
const { fs, path, test, assert, root, bookPage, variantFile, ebSettle, ebWalk, load } = require('./support-sharing-viewer.cjs');
const { inventoryVault } = require('./support-inventory-map.cjs');
const { drawBlocks, tooFaint, THEMES, collector, verdict, chromeOr } = require('./support-contrast.cjs');

const diagrams = () => JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/sharing/obsidian-diagrams.json'), 'utf8'));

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
