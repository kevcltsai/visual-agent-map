// The figure of a card's note in a real browser: where its button shows, which picture a dark page shows, and that it runs, one at a time,
// and stops by itself when it hangs. What needs Obsidian itself (the note, the editor, the memory watch) is looked at there.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { buildSync } = require('esbuild');
const { withChrome, dumpDomLight, pageTools, pngDataUri } = require('./support-sharing-viewer.cjs');

const root = path.join(__dirname, '..');
const LIGHT = pngDataUri(40, 20, [250, 250, 250]), DARK = pngDataUri(40, 20, [10, 10, 10]);
const PLACES = { reading: 'markdown-reading-view', editing: 'markdown-source-view', map: 'vam-read-page', card: 'vam-node', hover: 'vam-hover-card', popover: 'popover' };
const figure = run => `let n=0;figure={title:"光圈",width:320,height:160,controls:[{id:"size",label:"大小",min:0,max:10,step:1,value:3,unit:"格"},{id:"go",button:"跑"}],draw(ctx,v){${run};return "現在 "+v.size}}`;

/** A page with a figure in every place a card's text is drawn; `F` holds the code that runs one and the exported page's own drawing. */
function writePage(directory) {
  const code = buildSync({
    stdin: { contents: 'export { LiveFigure } from "./experiences/live-figure/player"; export { fillDetail } from "./experiences/sharing/viewer/detail";', resolveDir: root, loader: 'ts' },
    bundle: true, write: false, format: 'iife', globalName: 'F', platform: 'browser', target: 'es2018', logLevel: 'silent', loader: { '.md': 'text', '.txt': 'text' },
    external: ['obsidian'], banner: { js: 'window.require = name => name === "obsidian" ? { setIcon() {}, getLanguage: () => "zh-TW", moment: { locale: () => "zh-tw" } } : {};' }
  }).outputFiles[0].text.replaceAll('</script', '<\\/script');
  const embed = `<div class="internal-embed vam-live-figure has-dark" style='--vam-live-figure-dark:url(${DARK})'><img src="${LIGHT}"><button class="vam-live-figure-play">動手試</button></div>`;
  const page = path.join(directory, 'figure.html');
  fs.writeFileSync(page, `<!doctype html><meta charset="utf-8"><style>${fs.readFileSync(path.join(root, 'styles.css'), 'utf8')}</style><body class="theme-light">
${Object.entries(PLACES).map(([name, cls]) => `<div data-place="${name}"><div class="${cls}" style="position:static;opacity:1">${embed}</div></div>`).join('\n')}
<div data-place="under"><div class="vam-read-page"><div class="vam-node vam-read-card" style="position:static;opacity:1">${embed}</div></div></div>
<div id="a"></div><div id="b"></div><div id="shared"></div>
<script>${fs.readFileSync(path.join(__dirname, 'app-page/obsidian.js'), 'utf8').replaceAll('</script', '<\\/script')}</script><script>${code}</script></body>`);
  return pathToFileURL(page).href;
}

test('a figure can be tried where a card is read, not on the map or in a preview; it runs one at a time and stops when it hangs', async t => {
  await withChrome(t, 'vam-live-figure-', async (chrome, directory) => {
    const seen = await dumpDomLight(chrome, directory, writePage(directory), 60000, async send => {
      const { evaluate } = pageTools(send);
      const until = async expression => { for (let i = 0; i < 100; i++) { const value = await evaluate(expression); if (value) return value; await new Promise(done => setTimeout(done, 100)); } return null; };
      const pictures = () => evaluate(`[...document.querySelectorAll('[data-place] img')].map(i => getComputedStyle(i).content.includes(${JSON.stringify(DARK)}))`);
      const r = {};
      r.buttons = await evaluate(`[...document.querySelectorAll('[data-place]')].filter(p => p.querySelector('button').getBoundingClientRect().width).map(p => p.dataset.place)`);
      r.light = await pictures();
      await evaluate(`document.body.className = 'theme-dark'`);
      r.dark = await pictures();
      await evaluate(`F.fillDetail(document, document.querySelector('#shared'), '<p><img src="vam-asset:x"></p>', { x: ${JSON.stringify(LIGHT)}, 'x-dark': ${JSON.stringify(DARK)} }, {})`);
      r.shared = [];
      for (const value of ['dark', 'light']) {
        await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
        r.shared.push(await until(`document.querySelector('#shared img').src === ${JSON.stringify(value === 'dark' ? DARK : LIGHT)}`));
      }
      await evaluate(`window.ended = {}; window.run = (id, code) => { document.getElementById(id).scrollIntoView(); new F.LiveFigure(document.getElementById(id), code, 'x', fault => { ended[id] = fault ?? 'by hand'; }); }`);
      await evaluate(`run('a', ${JSON.stringify(figure(''))})`);
      r.said = await until(`document.querySelector('#a .vam-live-figure-said')?.textContent`);
      r.slider = await evaluate(`(() => { const i = document.querySelector('#a input'); return [i.getAttribute('aria-label'), i.getAttribute('aria-valuetext'), document.activeElement === i]; })()`);
      await evaluate(`(() => { const i = document.querySelector('#a input'); i.value = 7; i.dispatchEvent(new Event('input')); })()`);
      r.moved = await until(`document.querySelector('#a .vam-live-figure-said').textContent === '現在 7' && document.querySelector('#a input').getAttribute('aria-valuetext')`);
      // What a page of this browser could have, and what only Obsidian could: none of it is there for the code of a figure.
      await evaluate(`run('b', ${JSON.stringify(figure('return ["fetch","WebSocket","navigator","indexedDB","webkitRequestFileSystem","webkitRequestFileSystemSync","webkitResolveLocalFileSystemURL","require","process","Buffer"].filter(name=>self[name]!==undefined).join()||"nothing"'))})`);
      r.reached = await until(`document.querySelector('#b .vam-live-figure-said')?.textContent`);
      await evaluate(`ended = {}; document.querySelector('#a').replaceChildren(); document.querySelector('#b').replaceChildren(); run('a', ${JSON.stringify(figure(''))})`);
      await until(`document.querySelector('#a .vam-live-figure-said')?.textContent`);
      r.sandbox = await evaluate(`document.querySelector('#a iframe').getAttribute('sandbox')`);
      // After a drag the keyboard is inside the figure: Escape still leaves it.
      const box = await evaluate(`(() => { const b = document.querySelector('#a iframe').getBoundingClientRect(); return [b.x + 20, b.y + 20]; })()`);
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box[0], y: box[1], button: 'left', clickCount: 1 });
      r.inside = await evaluate(`document.activeElement.tagName`);
      // Not waited for: the key closes the frame it is pressed in, and then Chrome never answers. `ended.a` below says whether it worked.
      for (const type of ['keyDown', 'keyUp']) send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }).catch(() => {});
      r.escaped = await until('ended.a');
      await evaluate(`ended = {}; document.querySelector('#a').replaceChildren(); run('a', ${JSON.stringify(figure(''))})`);
      await until(`document.querySelector('#a .vam-live-figure-said')?.textContent`);
      await evaluate(`run('b', ${JSON.stringify(figure('if(++n>1)while(true);'))})`);
      r.first = await evaluate('ended.a');
      // Its second drawing hangs, so the first has to be done: moved before that, both are one.
      await until(`document.querySelector('#b .vam-live-figure-said')?.textContent`);
      await evaluate(`(() => { const i = document.querySelector('#b input'); i.value = 7; i.dispatchEvent(new Event('input')); })()`);
      r.hung = await until('ended.b');
      r.left = await evaluate(`document.querySelectorAll('iframe').length`);
      return r;
    });
    const all = value => [...Object.keys(PLACES), 'under'].map(() => value);
    assert.deepEqual(seen.buttons, ['reading', 'editing', 'map']);
    assert.deepEqual([seen.light, seen.dark], [all(false), all(true)], 'every place shows the picture of its theme');
    assert.deepEqual(seen.shared, [true, true], 'so does the exported page, also when the theme changes');
    assert.deepEqual([seen.said, seen.slider, seen.sandbox], ['現在 3', ['大小', '3 格', true], 'allow-scripts']);
    assert.equal(seen.moved, '7 格');
    assert.equal(seen.reached, 'nothing');
    assert.deepEqual([seen.inside, seen.escaped], ['IFRAME', 'by hand']);
    assert.equal(seen.first, 'by hand', 'the second one ends the first');
    assert.match(seen.hung, /這張圖跑不動|This figure/);
    assert.equal(seen.left, 0);
  });
});
