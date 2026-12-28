// A map with a picture explained by cards, for the plugin on a page (support-app-page.cjs): a new one with its topic, or an older one without.
const { fixture, core } = require('./support.cjs');
const SETTINGS = { language: 'zh-TW', migrated: true, structureVersion: 2, workspaceInitialized: true, mapView: 'levels' };
/** A drawing with lines that show whether it is stretched or cut. */
const drawing = (w, h) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#d9d2c6"/><circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) * 0.3}" fill="#7a94b8"/><rect x="3" y="3" width="${w - 6}" height="${h - 6}" fill="none" stroke="#b33" stroke-width="4"/><text x="${w * 0.1}" y="${h * 0.12}" font-size="${h * 0.045}" fill="#222">圖上的小字 225 大卡</text></svg>`)}`;
/**
 * Read from top to bottom, left to right: 領子, 皮帶 (two dots, cards below), 手部 (shares a dot with 錶), 錶, 褲子 (says nothing), 外套 (no dot).
 * `a9` is a dot of nothing.
 */
async function pictureMap({ old = false, wide = false, extra = async () => {}, viewport = { x: 420, y: 160, zoom: 0.6 }, settings = {} } = {}) {
  const { repo, contents, app } = fixture('zh-TW'), folder = 'Agent Workspace/Topics/men', MAP = `${folder}/Map.md`;
  const map = { id: 'men', title: '男生時尚', version: 1, nodes: [], viewport };
  await repo.ensureTopicFolders(folder);
  const card = async (id, parentId, title, x, y, more = {}) => {
    const node = await repo.createNote(title, 'gpt-6-luna', map, MAP, 'workspace', { nodeId: id });
    Object.assign(node, { parentId, x, y });
    map.nodes.push(node);
    await repo.updateNote(node.path, { summary: `${title}的一句結論。`, status: 'completed', autoPreview: `- ${title}的重點一\n- ${title}的重點二`, detail: `### ${title}怎麼選\n\n${title}的內文第一段。\n\n### 常見的錯\n\n${`${title}的內文第二段，說得比較長。`.repeat(12)}`, ...more });
    return node;
  };
  const root = old ? null : 'root';
  if (!old) await card('root', null, '穿搭', 0, -44);
  await card('belt', root, '皮帶', -360, 200); await card('collar', root, '領子', -360, 0);
  await card('hand', root, '手部', 420, 200); await card('watch', root, '錶', 420, 380);
  await card('trousers', root, '褲子', 420, 0, { summary: '', autoPreview: '', detail: '', status: 'idle' });
  if (!old) await card('coat', root, '外套', 0, 640);
  await card('kinds', 'belt', '不同款式', -700, 100); await card('tips', 'belt', '穿搭技巧', -700, 300);
  await card('formal', 'kinds', '正裝皮帶', -1040, 40); await card('casual', 'kinds', '休閒皮帶', -1040, 180);
  const at = (x, y) => ({ kind: 'image-2d', x, y }), joined = (from, to) => ({ kind: 'related', from, to, ring: true });
  const [w, h] = wide ? [600, 380] : [300, 454];
  map.canvasItems = [{ id: 'g1', kind: 'annotated-image', path: `${folder}/man.png`, x: 0, y: 0, w, h, ...(old ? {} : { topicId: 'root' }), note: '男生穿搭',
    anchors: [{ id: 'a1', at: at(0.3, 0.5), note: '皮帶' }, { id: 'a2', at: at(0.45, 0.2), note: '領子' }, { id: 'a3', at: at(0.7, 0.51), note: '手' }, { id: 'a4', at: at(0.5, 0.8), note: '褲子' }, { id: 'a5', at: at(0.42, 0.53) }, { id: 'a9', at: at(0.8, 0.9), note: '背景' }],
    relations: [joined('a1', 'belt'), joined('a5', 'belt'), joined('a2', 'collar'), joined('a3', 'hand'), joined('a3', 'watch'), joined('a4', 'trousers')] }];
  await extra({ card, map, repo, folder });
  await app.vault.create(MAP, core.serializeMap(map));
  await repo.rebuildDerivedData('all');
  const files = Object.fromEntries([...contents].filter(([, text]) => typeof text === 'string'));
  files[`${folder}/man.png`] = 'x';
  return { files, map: MAP, settings: { ...SETTINGS, ...settings }, picture: drawing(w * 2, h * 2), doc: map, repo };
}
/** What a user does on a page, with the real mouse and keyboard. */
function pageHelpers(page) {
  const resize = async (width, height) => { await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await page.quiet(); };
  const place = selector => page.evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(each => each.getClientRects().length); if (!el) return null; const { x, y, width, height } = el.getBoundingClientRect(); return { x, y, w: width, h: height }; })()`);
  /** A real press in the middle of it (or at a place in it). */
  const click = async (selector, at) => {
    await page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.closest('.vam-read-flow') && document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'nearest' })`);
    const box = await place(selector);
    if (!box) throw new Error(`Not on the screen: ${selector}`);
    await page.press(box.x + (at?.x ?? box.w / 2), box.y + (at?.y ?? box.h / 2));
  };
  const hover = async selector => { await page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.closest('.vam-read-flow') && document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'nearest' })`); const box = await place(selector); await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x + box.w / 2, y: box.y + box.h / 2, button: 'none' }); await new Promise(done => setTimeout(done, 80)); };
  const key = async (name, code = name, more = {}) => { for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: name, code, windowsVirtualKeyCode: { Enter: 13, Escape: 27, Tab: 9, ArrowRight: 39, ArrowLeft: 37, ArrowUp: 38, ArrowDown: 40 }[name] ?? 0, ...(name === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}), ...more }); await page.quiet(); };
  const shot = async file => require('node:fs').writeFileSync(file, Buffer.from((await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 })).data, 'base64'));
  const texts = selector => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(el => el.textContent)`);
  return { ...page, resize, place, click, hover, key, shot, texts };
}
/** Opens it on a page; `size`: of the window. */
async function onPictureMap(chrome, directory, given, drive, size = [1440, 900]) {
  const { onAppPage } = require('./support-app-page.cjs');
  return onAppPage(chrome, directory, given, async page => {
    const tools = pageHelpers(page);
    await page.evaluate(`window.PICTURE = ${JSON.stringify(given.picture)}; void 0`);
    await tools.resize(...size);
    await page.evaluate("window.view = app.workspace.getLeavesOfType('visual-agent-map')[0]?.view ?? plugin.views()[0]; view.render()");
    await page.quiet();
    return drive(tools);
  });
}
/** The same map as an exported page: its text, for `withChrome`. `tabs`: the stored tones; `texts`: card -> tab -> what it says there. */
async function sharedPicture(given, { tabs, texts = {}, withPicture = true, levels = { shown: true, tabs: false, two: false, card: null }, language = 'zh-TW' } = {}) {
  const { load, obsidian } = require('./support.cjs');
  const { buildSharePayload } = load('experiences/sharing/share-format.ts', { obsidian });
  const { withLevels } = load('experiences/sharing/share-levels.ts', { obsidian });
  const html = load('experiences/sharing/share-html.ts'), ui = load('experiences/sharing/share-viewer-text.ts');
  const draw = text => (text ?? '').split(/\n\n+/).filter(Boolean).map(block => block.startsWith('### ') ? `<h3>${block.slice(4)}</h3>` : block.startsWith('- ') ? `<ul>${block.split('\n').map(line => `<li>${line.slice(2)}</li>`).join('')}</ul>` : `<p>${block}</p>`).join('');
  const { doc: map, repo } = given, notes = new Map();
  for (const node of map.nodes) notes.set(node.id, await repo.readNote(node.path));
  if (tabs) map.plainTabs = tabs;
  const own = Object.fromEntries([...notes].map(([id, note]) => [id, { title: note.title, summary: note.summary, status: note.status, detailHtml: draw(note.detail), previewHtml: draw(note.preview),
    tones: texts[id] && Object.fromEntries(Object.entries(texts[id]).map(([tab, { summary, preview, detail }]) => [tab, { summary, previewHtml: draw(preview), detailHtml: draw(detail) }])) }]));
  const base = buildSharePayload(map, own, { includeDetail: true, includeImages: withPicture, language, vamVersion: '1', exportedAt: '2026-12-28T00:00:00.000Z', assets: { 'man.svg': given.picture }, imageAssets: { g1: 'man.svg' }, treeAreas: true });
  const tones = { texts: new Map(Object.entries(texts)), shown: new Map(), folds: new Map() };
  const payload = JSON.parse(JSON.stringify(withLevels(base, { map, notes, levels, tones }, true)));
  return { payload, html: html.renderShareHtml(payload, ui.shareViewerUiFor(language)) };
}
/** Real presses and keys on an exported page. */
async function onSharedPicture(chrome, directory, page, drive, size = [1440, 900]) {
  const fs = require('node:fs'), path = require('node:path'), { pathToFileURL } = require('node:url');
  const { dumpDomLight } = require('./support-sharing-viewer.cjs');
  const file = path.join(directory, 'page.html');
  fs.writeFileSync(file, page.html);
  return dumpDomLight(chrome, directory, pathToFileURL(file).href, 60000, async send => {
    const evaluate = async expression => { const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text); return result.value; };
    const quiet = () => evaluate("new Promise(done => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => done())), 60))");
    const press = async (x, y) => { for (const [type, more] of [['mouseMoved', {}], ['mousePressed', { button: 'left', clickCount: 1 }], ['mouseReleased', { button: 'left', clickCount: 1 }]]) await send('Input.dispatchMouseEvent', { type, x, y, ...more }); await quiet(); };
    const tools = pageHelpers({ send, evaluate, quiet, press });
    await tools.resize(...size);
    return drive(tools);
  });
}
const READ = '.vam-picture-switch button:last-child', CARD = id => `.is-picture .vam-read-card[data-level-id="${id}"]`;
module.exports = { pictureMap, onPictureMap, sharedPicture, onSharedPicture, READ, CARD };
