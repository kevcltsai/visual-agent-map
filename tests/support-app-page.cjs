// The shipped plugin (main.js and styles.css) in a headless Chrome over a vault in memory: the real screens with real sizes, no Obsidian
// needed, so CI can look at them and an old commit can be looked at the same way. The page itself is in tests/app-page/.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { buildSync } = require('esbuild');
const { dumpDomLight } = require('./support-sharing-viewer.cjs');

const root = path.join(__dirname, '..');
const inline = text => text.replaceAll('</script', '<\\/script');
/** `from`: the checkout whose main.ts and styles.css are looked at; its main.ts is bundled here, so an old main.js can't stand in for it. */
function writePage(directory, { files, settings, map, from = root, theme = 'light', diagrams }) {
  const main = buildSync({ entryPoints: [path.join(from, 'main.ts')], bundle: true, write: false, format: 'cjs', target: 'es2018', minify: true, keepNames: true, logLevel: 'silent', absWorkingDir: from, define: { __VAM_RELEASE_BUILD__: 'false' }, loader: { '.md': 'text', '.txt': 'text' }, external: ['obsidian', 'electron', '@codemirror/state', '@codemirror/view', 'node:*'] }).outputFiles[0].text;
  const start = buildSync({ entryPoints: [path.join(__dirname, 'app-page/start.js')], bundle: true, write: false, format: 'iife', platform: 'browser', absWorkingDir: root, minify: true }).outputFiles[0].text;
  const colors = Object.entries(JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/color/obsidian-default-tokens.json'), 'utf8'))[theme]).map(([name, value]) => `${name}:${value}`).join(';');
  const css = `body{${colors};background:var(--background-primary);color:var(--text-normal);--font-text-size:16px;margin:0;font-family:sans-serif;font-size:16px} *{box-sizing:border-box} input,select,textarea{color:var(--text-normal);background:var(--background-primary)} button:not(.clickable-icon){color:var(--text-normal);background-color:var(--interactive-normal,var(--background-secondary))} .clickable-icon{color:var(--text-muted);background:none} a{color:var(--text-accent)} .workspace,.workspace-leaf,.workspace-leaf-content{position:absolute;inset:0} .view-content{position:absolute;inset:0;overflow:auto} .modal-container{position:fixed;inset:0;z-index:50} .modal{margin:20px auto;width:700px;background:var(--background-primary)} .menu{z-index:60;background:var(--background-primary)} .is-hidden{display:none} .image-embed img{min-width:300px;min-height:200px}`;
  const page = path.join(directory, 'app.html');
  fs.writeFileSync(page, `<!doctype html><meta charset="utf-8"><style>${css}</style><style>${fs.readFileSync(path.join(from, 'styles.css'), 'utf8')}</style><body class="theme-${theme}"><script>${inline(fs.readFileSync(path.join(__dirname, 'app-page/obsidian.js'), 'utf8'))}</script><script>${inline(start)}</script><script>window.MAIN=${inline(JSON.stringify(main))};window.GIVEN=${inline(JSON.stringify({ files, settings, map, diagrams }))}</script></body>`);
  return pathToFileURL(page).href;
}
/** `given.before(send)`: what the page needs before it loads, `given.limit`: how long it may take, `given.theme`: light or dark, `given.height`: of the window, `given.sharp`: pixels of the screen for one of the page. `given.noMouse`: a machine without a mouse, where what waits for the pointer stands there all the time. Opens the map in the plugin and gives `drive` the page: `evaluate`, real mouse and keys, and `quiet`, which waits until nothing changes any more. */
async function onAppPage(chrome, directory, given, drive) {
  return dumpDomLight(chrome, directory, writePage(directory, given), given.limit ?? 120000, async send => {
    const evaluate = async expression => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    };
    const quiet = () => evaluate(`new Promise(done => { let last = Date.now(); const start = last, watch = new MutationObserver(() => { last = Date.now(); }); watch.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true }); const look = setInterval(() => { if (Date.now() - last > 400 || Date.now() - start > 8000) { clearInterval(look); watch.disconnect(); done(); } }, 50); })`);
    const press = async (x, y, { button = 'left', count = 1, modifiers = 0 } = {}) => {
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, modifiers, button: type === 'mouseMoved' ? 'none' : button, clickCount: type === 'mouseMoved' ? 0 : count });
      // Away from what was pressed, so that what only shows under the mouse does not come and go.
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 3, y: 600, button: 'none' }); await quiet();
    };
    // Wide enough that no bar folds its buttons away.
    await send('Emulation.setDeviceMetricsOverride', { width: 1700, height: given.height ?? 1200, deviceScaleFactor: given.sharp ?? 1, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: given.theme ?? 'light' }] });
    if (given.before) { await given.before(send); await send('Page.reload'); }
    /** `settings`: what this start has different from `given`. */
    const start = async (settings = {}) => { while (!(await evaluate('typeof startApp === "function" && !!window.GIVEN && !window.app').catch(() => false))) await new Promise(done => setTimeout(done, 50)); await evaluate(`startApp({ ...GIVEN, settings: { ...GIVEN.settings, ...${JSON.stringify(settings)} } })`); await quiet(); };
    /** The page a user saves of the open map. */
    const savedHtml = async () => {
      await evaluate('window.saved = []; window.showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async blob => void saved.push(blob), close: async () => {}, abort: async () => {} }) }); 0');
      const soon = (code, what) => evaluate(`(async () => { for (let i = 0; i < 100; i++) { const got = await (${code})(); if (got) return got; await new Promise(done => setTimeout(done, 100)); } throw new Error(${JSON.stringify(`the way to the exported page stops at ${what}`)}); })()`);
      for (const name of ['匯出或分享心智圖', '網頁（HTML）', '存成檔案'])
        await soon(`() => { const at = [...document.querySelectorAll('button,a,[role=menuitem],.menu-item')].find(one => [one.getAttribute('aria-label'), one.textContent.trim()].includes('${name}') && !one.disabled); at?.click(); return !!at; }`, name);
      return soon('() => window.saved.find(blob => /html/.test(blob.type))?.text()', 'the file');
    };
    /** Leaves the app for a page made by it, as a file of its own. */
    const openHtml = async html => {
      const file = path.join(directory, 'exported.html'); fs.writeFileSync(file, html);
      await send('Page.navigate', { url: pathToFileURL(file).href });
      while (!(await evaluate("document.readyState === 'complete' && location.href.endsWith('exported.html')").catch(() => false))) await new Promise(done => setTimeout(done, 50));
      await quiet();
    };
    await start();
    return drive({ send, evaluate, quiet, press, start, savedHtml, openHtml });
  }, given.noMouse ? ['--blink-settings=primaryHoverType=1,availableHoverTypes=1'] : []);
}
module.exports = { onAppPage };
