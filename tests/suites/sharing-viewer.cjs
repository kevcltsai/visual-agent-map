// Sharing P1 (Worker B): the share viewer, its stylesheet, and the pure HTML assembly. No Obsidian and no browser needed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { test, load, root, plain } = require('../support.cjs');
const { reapIfOrphaned } = require('../support-chrome.cjs');
const { buildSync, releaseBuild } = require('../build.cjs');

const html = load('experiences/sharing/share-html.ts');
const bundle = load('experiences/sharing/viewer-bundle.generated.ts');
const text = load('experiences/sharing/share-viewer-text.ts');
const uiModule = load('experiences/sharing/share-viewer-ui.ts');
const scan = load('experiences/sharing/share-leak-scan.ts');
const edge = load('experiences/sharing/viewer/edge-path.ts');
const { parseMap } = load('map-model.ts');
const language = load('experiences/sharing/viewer/language.ts');
const viewerDetail = load('experiences/sharing/viewer/detail.ts');
const topicLinks = load('topic-links.ts');
const dictionaries = load('experiences/sharing/share-viewer-dictionaries.ts');
const build = load('experiences/sharing/share-build.ts');
const cssTools = import(pathToFileURL(path.join(root, 'scripts', 'viewer-css.mjs')).href);

const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const payload = () => JSON.parse(read('tests/fixtures/sharing/viewer-payload.json'));
/** The folds the viewer used to apply on open ("expand to level 1"), now stored in the file: opening keeps the saved folds (owner-approved change, share-match-map). */
const levelOnePayload = () => {
  const data = payload();
  for (const id of ['heat', 'water', 'salt', 'maillard', 'amino']) data.nodes.find(node => node.id === id).collapsed = true;
  return data;
};
const writeLevelOne = directory => {
  const file = path.join(directory, 'level-one.json');
  fs.writeFileSync(file, JSON.stringify(levelOnePayload()));
  return file;
};
const LANGUAGES = ['en', 'zh-TW', 'zh-CN'];
const INSTALL_URL = 'https://github.com/kevcltsai/visual-agent-map?ref=share';
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const forbiddenFor = () => {
  const map = parseMap(read('tests/fixtures/sharing/Map.md'));
  return scan.forbiddenStringsFor({ vaultPath: '/Users/someone/Vault One', vaultName: 'Vault One', mapFolder: 'Private Vault Folder/Share Map' }, map, [{ model: 'claude:sonnet-secret' }, { model: 'gpt-5.5' }]);
};

test('sharing viewer: stylesheet rules are copied from styles.css unchanged and the generated file is current', async () => {
  const tools = await cssTools;
  const styles = read('styles.css');
  const rules = tools.extractViewerRules(styles);
  const known = tools.allRuleTexts(styles);
  assert.ok(rules.length > 40, 'the extraction keeps the card, canvas and panel rules');
  for (const item of rules) for (const rule of item.rules) assert.ok(known.has(rule), `not a rule of styles.css: ${rule.slice(0, 80)}`);
  const wanted = ['.vam-view, .vam-stage, .vam-tokens {', '.vam-node {', '.vam-node:hover {', '.vam-node.is-selected {', '.vam-edge {', '.vam-status {', '.vam-card-title {', '.vam-card-summary {', '.vam-inspector {', '.vam-toolbar {', '.vam-zoom {', '.vam-viewport {', '.vam-stage {', '.vam-map-tools, .vam-zoom-controls {'];
  const flat = rules.flatMap(item => item.rules);
  for (const start of wanted) assert.ok(flat.some(rule => rule.startsWith(start)), `${start} must be taken from styles.css`);
  // The rules appear in the shipped stylesheet byte for byte.
  for (const rule of flat) assert.ok(bundle.SHARE_VIEWER_CSS.includes(rule), `missing in the viewer stylesheet: ${rule.slice(0, 80)}`);
  assert.equal(bundle.SHARE_VIEWER_CSS, tools.composeViewerCss(read('experiences/sharing/viewer/viewer.css'), styles), 'run npm run build: viewer-bundle.generated.ts is stale');
  // Rules about fields the viewer must not carry are not extracted.
  assert.doesNotMatch(bundle.SHARE_VIEWER_CSS, /data-aim-kind="|vam-aim|marquee|relevance-goal/);
  // P1.10b: the relevance tag, the side tier and the removed markers have no rule left.
  assert.doesNotMatch(bundle.SHARE_VIEWER_CSS, /vam-relevance-tag|data-relevance|vam-edge-side|flag-red|is-segmented/);
});

test('sharing viewer: every CSS variable the stylesheet uses is defined', () => {
  const css = bundle.SHARE_VIEWER_CSS;
  const defined = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map(match => match[1]));
  const used = new Set([...css.matchAll(/var\((--[a-z0-9-]+)/g)].map(match => match[1]));
  const missing = [...used].filter(name => !defined.has(name));
  assert.deepEqual(missing, []);
  assert.match(css, /@media \(prefers-color-scheme: dark\)/);
  assert.match(css, /\.theme-dark \.vam-node/);
});

test('sharing viewer: the edge curve is the plugin\'s edgePathData', () => {
  const view = require('../support-view-source.cjs').viewSource();
  const plugin = view.match(/function edgePathData\([^)]*\): string \{([\s\S]*?)\n\}/)[1].trim();
  const copy = read('experiences/sharing/viewer/edge-path.ts').match(/function edgePathData\([^)]*\): string \{([\s\S]*?)\n\}/)[1].trim();
  assert.equal(copy, plugin);
  const original = new Function(`return function (x1, y1, x2, y2) {${plugin.replace(/: number/g, '')}}`)();
  for (const [x1, y1, x2, y2] of [[0, 0, 360, 100], [280, 40, 300, 40], [500, 20, 80, 400], [10.5, 2.25, 700, -90]]) assert.equal(edge.edgePathData(x1, y1, x2, y2), original(x1, y1, x2, y2));
});

test('sharing viewer: the bundle is built from the plugin\'s own layout and nothing from Obsidian', () => {
  const result = buildSync({ entryPoints: [path.join(root, 'experiences/sharing/viewer/index.ts')], platform: 'browser', format: 'iife', metafile: true, external: [] });
  const inputs = Object.keys(result.metafile.inputs).map(file => path.relative(root, path.resolve(process.cwd(), file)).split(path.sep).join('/')).sort();
  assert.deepEqual(inputs, ['core/social-video.ts', 'experiences/sharing/share-translate-compact.ts', 'experiences/sharing/share-translate-plan.ts', 'experiences/sharing/share-translate-segments.ts', 'experiences/sharing/share-viewer-ui.ts', 'experiences/sharing/viewer/cover-dom.ts', 'experiences/sharing/viewer/detail.ts', 'experiences/sharing/viewer/dom.ts', 'experiences/sharing/viewer/edge-path.ts', 'experiences/sharing/viewer/image-data.ts', 'experiences/sharing/viewer/index.ts', 'experiences/sharing/viewer/language.ts', 'experiences/sharing/viewer/main.ts', 'experiences/sharing/viewer/math.ts', 'experiences/sharing/viewer/reading.ts', 'experiences/sharing/viewer/relation-data.ts', 'experiences/sharing/viewer/scale-control.ts', 'experiences/sharing/viewer/topic-shapes.ts', 'experiences/sharing/viewer/video.ts', 'experiences/visual-map/canvas-items.ts', 'experiences/visual-map/cover-layout.ts', 'experiences/visual-map/image-ring.ts', 'experiences/visual-map/image-root.ts', 'experiences/visual-map/relation-geometry.ts', 'experiences/visual-map/tree-edge-rules.ts', 'experiences/visual-map/viewport-inset.ts', 'layouts/balanced.ts', 'layouts/compose.ts', 'layouts/fishbone.ts', 'layouts/push.ts', 'layouts/radial.ts', 'layouts/timeline.ts', 'layouts/vertical.ts', 'map-graph.ts', 'map-layout-text.ts', 'map-layout.ts', 'topic-colors.ts', 'topic-markers.ts']);
  // share-match-map: the map's own pure layout, ring, line and cover geometry joined the bundle; the view itself (which binds to Obsidian) never does.
  assert.ok(!inputs.some(file => /obsidian|visual-map\/view\.ts|share-exporter|share-format\.ts/.test(file)), 'no Obsidian-bound module is in the viewer bundle');
  const graph = load('map-graph.ts');
  const model = load('map-model.ts');
  const node = { id: 'a', path: 'a', parentId: 'p', x: 0, y: 0, collapsed: false, aimKind: 'answer', aimConvergesFromNodeIds: ['p', 'q'] };
  assert.deepEqual(plain(graph.parentIdsForNode(node)), plain(model.parentIdsForNode(node)));
  assert.deepEqual(plain(graph.parentIdsForNode(node)), ['p', 'q']);
  const nodes = [{ id: 'r', parentId: null, path: 'r', x: 0, y: 0, collapsed: false }, { id: 'k', parentId: 'r', path: 'k', x: 0, y: 0, collapsed: false }, { id: 'g', parentId: 'k', path: 'g', x: 0, y: 0, collapsed: false }];
  const viaGraph = plain(graph.visibleNodes(plain(nodes)).map(n => n.id));
  assert.deepEqual(viaGraph, plain(model.visibleNodes(plain(nodes)).map(n => n.id)));
  const a = plain(nodes), b = plain(nodes);
  graph.applyCollapseLevel(a, 1);
  model.applyCollapseLevel(b, 1);
  assert.deepEqual(a, b);
  assert.equal(a[1].collapsed, true);
});

test('sharing viewer: the shell loads nothing from the network and links only from its visible source notice', () => {
  const version = JSON.parse(read('manifest.json')).version;
  for (const lang of LANGUAGES) {
    const shell = html.renderShareShell(text.shareViewerUiFor(lang));
    const urls = [...shell.replace(/<pre>[\s\S]*?<\/pre>/g, '').matchAll(/https?:\/\/[^\s"'<>)\\]*/g)].map(match => match[0]);
    // P6: the only other addresses are YouTube's no-cookie player (the frame-src entry and the viewer's player address, used only
    // after a click) and the watch page a click opens in a new tab when the file is opened from disk.
    assert.deepEqual([...new Set(urls)].sort(), [INSTALL_URL, SVG_NAMESPACE, `https://github.com/kevcltsai/visual-agent-map/releases/download/${version}/visual-agent-map-${version}-source.tar.gz`, 'https://www.youtube-nocookie.com', 'https://www.youtube-nocookie.com/embed/', 'https://www.youtube.com/watch',
      // Facebook and Instagram players (frame-src) and the bases the viewer builds their embed and watch addresses from.
      'https://www.facebook.com', 'https://www.instagram.com', 'https://www.facebook.com/', 'https://www.instagram.com/', 'https://fb.watch/'].sort());
    assert.doesNotMatch(shell, /<script[^>]*\ssrc=/i);
    assert.doesNotMatch(shell, /<link\b/i);
    assert.doesNotMatch(shell, /@import/i);
    assert.doesNotMatch(shell, /url\(\s*["']?(?!data:)/i, 'no url() in the stylesheet except data URIs');
    assert.doesNotMatch(shell, /\ssrc=["']https?:|\shref=["']https?:/i);
    assert.equal((shell.match(/<script\b/g) ?? []).length, 3);
    assert.match(shell, /http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https:;/);
  }
  assert.ok(bundle.SHARE_VIEWER_JS.includes(INSTALL_URL));
  assert.equal(INSTALL_URL, 'https://github.com/kevcltsai/visual-agent-map?ref=share');
  assert.ok(!/Open in VAM|在 VAM 開啟/.test(bundle.SHARE_VIEWER_JS + bundle.SHARE_VIEWER_CSS), 'P1 has no open-in-VAM');
});

test('AGPL distribution: plugin and share HTML carry both license texts and the candidate source offer', () => {
  const version = JSON.parse(read('manifest.json')).version;
  const isRelease = releaseBuild();
  const shell = html.renderShareShell(text.shareViewerUiFor('en'));
  for (const [index, output] of [read('main.js'), shell].entries()) {
    assert.match(output, /GNU AFFERO GENERAL PUBLIC LICENSE/);
    assert.match(output, /AGPL-3\.0-only/);
    assert.match(output, /Copyright © 2026 Kevin Tsai/);
    assert.match(output, /Corresponding Source/);
    assert.ok(output.includes(version));
    assert.ok(output.includes(`releases/download/${version}/visual-agent-map-${version}-source.tar.gz`));
    const channelMarker = isRelease
      ? index === 0
        ? `Visual Agent Map release ${version}`
        : `Corresponding Source for release ${version}`
      : `UNRELEASED CANDIDATE ${version}`;
    assert.ok(output.includes(channelMarker));
  }
  const escape = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  for (const file of ['LICENSE', 'LICENSES/Apache-2.0.txt']) assert.ok(shell.includes(escape(read(file))), `${file} full text is embedded`);
  assert.match(read('main.js'), /Apache License\n\/\/ Apache: Version 2\.0/);
  assert.match(shell, /Your map and media remain your content and are not relicensed by this viewer/);
  // The notice is one small button in a corner; the copyright line, the source offer and both texts open from it.
  assert.match(shell, /#vam-license-notice\{position:fixed;inset-inline-start:8px;inset-block-end:8px/);
  assert.match(shell, /<footer id="vam-license-notice">\n<details><summary>License<\/summary>\n<p>Viewer program: AGPL-3\.0-only\./);
  assert.match(shell, /<\/pre>\n<\/details>\n<\/footer>/);
  assert.match(shell, /details\[open\]\{[^}]*max-height:60vh;overflow:auto/);
  assert.doesNotMatch(shell, /<a\b[^>]*href=["']https?:/i, 'source offer is visible text and causes no automatic network request');
});

test('sharing viewer: the viewer program has no eval and writes titles and summaries with textContent only', () => {
  const sources = ['main.ts', 'detail.ts', 'edge-path.ts', 'index.ts', 'cover-dom.ts', 'image-data.ts', 'video.ts', 'reading.ts'].map(name => read(`experiences/sharing/viewer/${name}`));
  const js = bundle.SHARE_VIEWER_JS;
  for (const source of [...sources, js]) {
    assert.doesNotMatch(source, /\beval\s*\(/);
    assert.doesNotMatch(source, /new\s+Function\b|\bFunction\s*\(/);
    assert.doesNotMatch(source, /document\.write|insertAdjacentHTML|\.outerHTML|\.innerHTML|setTimeout\(\s*["'`]/);
  }
  assert.match(sources[0], /\.textContent = text/);
  // Storage is only touched inside try/catch.
  const main = sources[0];
  assert.equal((main.match(/localStorage/g) ?? []).length, 2);
  assert.match(main, /storageGet\(languageStorageKey\)/);
  assert.match(main, /storageSet\(languageStorageKey, code\)/);
  for (const name of ['storageGet', 'storageSet']) assert.match(main, new RegExp(`function ${name}[\\s\\S]*?try \\{[\\s\\S]*?localStorage[\\s\\S]*?catch`));
  assert.match(main, /vam-share-panel-width/);
});

test('sharing viewer: the shell and the viewer program hit no forbidden string, so only the payload needs a field scan', () => {
  const forbidden = forbiddenFor();
  for (const lang of LANGUAGES) {
    const shell = html.renderShareShell(text.shareViewerUiFor(lang));
    assert.deepEqual(plain(scan.scanForLeaks(shell, forbidden)), [], `${lang} shell`);
  }
  assert.deepEqual(plain(scan.scanForLeaks(bundle.SHARE_VIEWER_JS, forbidden)), []);
  assert.deepEqual(plain(scan.scanForLeaks(bundle.SHARE_VIEWER_CSS, forbidden)), []);
  for (const name of scan.INTERNAL_FIELD_NAMES) {
    assert.equal(bundle.SHARE_VIEWER_JS.includes(name), false, name);
    assert.equal(bundle.SHARE_VIEWER_CSS.includes(name), false, name);
  }
  for (const needle of ['[[', 'app://', 'obsidian://', 'file://', 'content-language']) {
    assert.equal(bundle.SHARE_VIEWER_JS.includes(needle), false, `JS ${needle}`);
    assert.equal(bundle.SHARE_VIEWER_CSS.includes(needle), false, `CSS ${needle}`);
  }
});

test('sharing viewer: the final-file gate is payload scan plus shell scan, and the demo payload passes it', () => {
  const data = payload();
  const forbidden = forbiddenFor();
  assert.deepEqual(plain(scan.scanPayloadForLeaks(data, forbidden)), []);
  const ui = text.shareViewerUiFor('en');
  assert.deepEqual(plain(scan.scanForLeaks(html.renderShareShell(ui), forbidden)), []);
  // A whole-file scan would wrongly block the demo's code sample (`[[1,[2]]]`): that is why the payload is scanned per field.
  const whole = html.renderShareHtml(data, ui);
  assert.ok(scan.scanForLeaks(whole, forbidden).every(hit => hit.category === 'wikilink'));
  data.nodes[0].summary = 'see [[Private]]';
  assert.ok(scan.scanPayloadForLeaks(data, forbidden).some(hit => hit.category === 'wikilink'));
});

test('sharing viewer: renderShareHtml output parses back to the payload and survives hostile content', () => {
  const data = payload();
  const ui = text.shareViewerUiFor('zh-TW');
  const output = html.renderShareHtml(data, ui);
  assert.deepEqual(plain(html.parseShareHtml(output)), plain(data));
  assert.match(output, /^<!doctype html>\n<html lang="zh-TW">/);
  assert.match(output, /<title>Cooking science \(demo\)<\/title>/);
  data.title = '</title><script>alert(1)</script> & "q"';
  data.nodes[0].detailHtml = '</script><script>alert(2)</script><!-- x --> ';
  data.nodes[0].summary = '</SCRIPT>';
  const hostile = html.renderShareHtml(data, ui);
  assert.equal((hostile.match(/<script\b/gi) ?? []).length, 3, 'only the file\'s own three script blocks');
  assert.equal((hostile.match(/<\/script>/gi) ?? []).length, 3);
  assert.deepEqual(plain(html.parseShareHtml(hostile)), plain(data));
  assert.match(hostile, /<title>&lt;\/title&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &quot;q&quot;<\/title>/);
  const uiBlock = /<script type="application\/json" id="vam-ui">([\s\S]*?)<\/script>/.exec(output)[1];
  assert.deepEqual(plain(JSON.parse(uiBlock)), plain(ui));
  assert.equal(html.parseShareHtml('<p>nothing</p>'), undefined);
});

test('sharing viewer: interface text exists in all three languages and the English fallback matches the dictionary', () => {
  assert.deepEqual(plain(text.shareViewerUiFor('en')), plain(uiModule.SHARE_VIEWER_UI_DEFAULT));
  const english = text.shareViewerUiFor('en');
  for (const lang of LANGUAGES) {
    const ui = text.shareViewerUiFor(lang);
    assert.equal(ui.lang, lang);
    assert.deepEqual(Object.keys(ui).sort(), Object.keys(english).sort());
    for (const [key, value] of Object.entries(ui).flatMap(([k, v]) => k === 'markerNames' || k === 'colorNames' || k === 'kindNames' || k === 'relationNames' ? Object.entries(v).map(([id, name]) => [`${k}.${id}`, name]) : [[k, v]])) assert.ok(typeof value === 'string' && value.trim(), `${lang}.${key}`);
    for (const key of ['expandToLevel', 'zoomReset', 'expandCount', 'imageSource']) assert.match(ui[key], /\{0\}/, `${lang}.${key}`);
    assert.ok(!/\{[1-9]\}/.test(JSON.stringify(ui)));
  }
  for (const lang of ['zh-TW', 'zh-CN']) for (const key of ['install', 'madeWithVam', 'readOnly', 'topicDetails']) assert.notEqual(text.shareViewerUiFor(lang)[key], english[key], `${lang}.${key} is translated`);
  assert.equal(text.shareViewerUiFor('zh-TW').install, '安裝 VAM');
  assert.equal(text.shareViewerUiFor('zh-CN').madeWithVam, '由 VAM 制作');
});

test('sharing viewer: the demo tool writes the same file renderShareHtml produces', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-demo-'));
  try {
    const out = path.join(directory, 'demo.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'zh-CN'], { cwd: root });
    const written = fs.readFileSync(out, 'utf8');
    const data = payload();
    data.language = 'zh-CN';
    assert.equal(written, html.renderShareHtml(data, text.shareViewerUiFor('zh-CN')));
    assert.match(written, /<html lang="zh-CN">/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('sharing viewer: the demo payload covers table, callout, SVG, data-URL image and a web image', () => {
  const data = payload();
  const rich = data.nodes.find(node => node.detailHtml?.includes('<table'));
  assert.ok(rich.detailHtml.includes('callout') && rich.detailHtml.includes('<svg') && rich.detailHtml.includes('vam-asset:image-1') && rich.detailHtml.includes('https://example.org/pic.jpg'));
  assert.match(data.assets['image-1'], /^data:image\/png;base64,/);
  assert.ok(data.nodes.some(node => node.tier === 'side') && data.nodes.some(node => node.manual) && data.nodes.some(node => node.status === 'idea'));
  const depth = id => { let d = 0; for (let n = data.nodes.find(x => x.id === id); n.parentId; n = data.nodes.find(x => x.id === n.parentId)) d++; return d; };
  assert.ok(Math.max(...data.nodes.map(node => depth(node.id))) >= 4, 'deep enough to test "expand to level N"');
});

test('sharing viewer: a web image gets a visible, localized source line with the original link', () => {
  const detail = load('experiences/sharing/viewer/detail.ts');
  for (const lang of LANGUAGES) {
    const ui = text.shareViewerUiFor(lang);
    assert.match(ui.imageSource, /\{0\}/, `${lang}.imageSource`);
    const [before, host, after] = detail.imageSourceParts('https://example.org/a/pic.jpg?x=1', ui);
    assert.equal(host, 'example.org');
    assert.equal(before + '{0}' + after, ui.imageSource);
  }
  assert.deepEqual(plain(detail.imageSourceParts('https://example.org/p.jpg', text.shareViewerUiFor('zh-TW'))), ['來源：', 'example.org', '']);
  assert.equal(detail.imageSourceParts('not a url', text.shareViewerUiFor('en'))[1], 'not a url');
  const js = bundle.SHARE_VIEWER_JS;
  assert.ok(js.includes('vam-image-source') && js.includes('noopener noreferrer'), 'the generated viewer builds the source line');
  assert.ok(bundle.SHARE_VIEWER_CSS.includes('.vam-sample-detail .vam-image-source'));
});

test('sharing viewer: at phone width the side panel covers the whole workspace and the map is not squeezed', () => {
  const css = bundle.SHARE_VIEWER_CSS;
  assert.match(css, /@media \(max-width: 600px\) \{ \.vam-workspace\.has-inspector > \.vam-canvas-overlay \{ right: 0; \} \.vam-inspector \{ width: 100%;/);
  assert.ok(css.indexOf('.vam-workspace.has-inspector > .vam-canvas-overlay { right: 0; }') > css.indexOf('.vam-workspace.has-inspector > .vam-canvas-overlay { right: 300px; }'), 'the narrow rule comes later and wins');
});

test('sharing viewer O-4: at phone width the panel heading scrolls away with the text (owner feedback on a phone: a stuck "topic details" row ate the screen); Close lives in the one-line bar instead', () => {
  const css = bundle.SHARE_VIEWER_CSS;
  assert.doesNotMatch(css, /\.vam-inspector-heading \{[^}]*position: sticky/, 'no sticky heading any more');
  assert.match(css, /@media \(max-width: 600px\) \{[^@]*\.vam-inspector-heading button \{ display: none; \}/, 'the heading Close button is hidden on a phone; the bar has the Close');
  {
    const panel = css.slice(css.indexOf('.vam-inspector { --vam-read-scale: 1; }'), css.indexOf('.vam-inspector-why {'));
    assert.ok(panel, 'the note panel has its reading rules');
    assert.match(panel, /\.vam-inspector > \.vam-sample-detail \{[^}]*font-size: calc\(17px \* var\(--vam-read-scale\)\); line-height: 1\.75;/);
    assert.match(panel, /\.vam-inspector > h3 \{[^}]*calc\(22px \* var\(--vam-read-scale\)\)/);
    assert.match(panel, /\.vam-inspector > \.vam-sample-summary \{[^}]*calc\(15px \* var\(--vam-read-scale\)\)/);
    assert.match(panel, /max-width: min\(calc\(578px \* var\(--vam-read-scale, 1\)\), 100%\); margin-inline: auto;/);
    assert.match(panel, /img \{[^}]*display: block;[^}]*max-height: min\(60vh, 440px\);[^}]*object-fit: contain;/);
    assert.match(panel, /p\.vam-picture-paragraph:first-child img \{ max-height: min\(30vh, 220px\); \}/);
    assert.doesNotMatch(panel, /max-height: [^;]*em/, 'picture caps are not in em: they would grow with the text size');
    assert.match(panel, /p\.vam-picture-paragraph br \{ display: none; \}/);
    assert.doesNotMatch(panel, /#[0-9a-fA-F]{3,8}\b/, 'theme variables only');
  }
  assert.match(css, /@media \(prefers-color-scheme: dark\) \{[^@]*\.vam-sample-detail img, \.vam-read-lightbox-figure img, \.vam-view \.vam-canvas-image img \{ background: #f2f2f2;/, 'dark theme: pictures get a light plate so a black transparent icon stays visible');
});

// ---- Sharing translation T1 (W-B): the viewer's language choice, menu text and the unchanged P1 page.
const pick = (languages, input = {}) => language.pickShareLanguage({ languages, browser: [], ...input });

test('sharing viewer language: order is stored, then defaultLanguage, then the browser, then the original', () => {
  const langs = ['fr', 'en', 'ja', 'zh-TW'];
  assert.equal(pick(langs), 'fr');
  assert.equal(pick(langs, { browser: ['de-DE', 'en-US'] }), 'en');
  assert.equal(pick(langs, { browser: ['ja'], defaultLanguage: 'zh-TW' }), 'zh-TW');
  assert.equal(pick(langs, { browser: ['en'], defaultLanguage: 'ja', stored: 'zh-TW' }), 'zh-TW');
  assert.equal(pick(langs, { browser: ['en'], defaultLanguage: 'ja', stored: 'ko' }), 'ja', 'a stored language the file lacks is ignored');
  assert.equal(pick(langs, { browser: ['en'], defaultLanguage: 'ko' }), 'en', 'a default the file lacks is ignored');
  assert.equal(pick(langs, { browser: ['de', 'it'] }), 'fr', 'nothing matches: the original');
  assert.equal(pick(langs, { stored: null, defaultLanguage: undefined, browser: [] }), 'fr');
  assert.equal(pick(['de', 'en'], { defaultLanguage: 'en', browser: ['de'] }), 'en', 'defaultLanguage beats the browser');
});

test('sharing viewer language: Chinese variants and region tags map the way the plan says', () => {
  const both = ['en', 'zh-TW', 'zh-CN'];
  for (const tag of ['zh-Hant', 'zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant-TW', 'zh-hant-hk', 'zh_TW']) assert.equal(language.matchBrowserLanguage(tag, both), 'zh-TW', tag);
  for (const tag of ['zh-Hans', 'zh-CN', 'zh-SG', 'zh', 'zh-Hans-CN', 'ZH']) assert.equal(language.matchBrowserLanguage(tag, both), 'zh-CN', tag);
  assert.equal(language.matchBrowserLanguage('zh-CN', ['en', 'zh-TW']), undefined, 'no Simplified in the file: no match, the next browser language is tried');
  assert.equal(pick(['en', 'zh-TW'], { browser: ['zh-CN', 'zh-TW'] }), 'zh-TW');
  assert.equal(language.matchBrowserLanguage('en-US', both), 'en');
  assert.equal(language.matchBrowserLanguage('ja-JP', ['fr', 'ja']), 'ja');
  // A region tag falls back to its main language code; an exact tag the file carries wins first.
  assert.equal(language.matchBrowserLanguage('pt-BR', ['fr', 'pt']), 'pt');
  assert.equal(language.matchBrowserLanguage('pt-PT', ['fr', 'pt-BR']), 'pt-BR');
  assert.equal(language.matchBrowserLanguage('pt-BR', ['pt', 'pt-BR']), 'pt-BR');
  assert.equal(language.matchBrowserLanguage('pt-BR', ['fr', 'es']), undefined);
  assert.equal(language.matchBrowserLanguage('', both), undefined);
  assert.equal(language.matchBrowserLanguage(undefined, both), undefined);
});

test('sharing viewer language: a throwing localStorage never stops the viewer from choosing a language', () => {
  const main = read('experiences/sharing/viewer/main.ts');
  // storageGet returns null on any error, and pickShareLanguage treats null/undefined stored as "no choice yet".
  assert.match(main, /function storageGet[\s\S]*?try \{[\s\S]*?catch \{\s*return null;/);
  assert.equal(pick(['fr', 'en'], { stored: null, browser: ['en'] }), 'en');
  assert.equal(pick(['fr', 'en'], { stored: undefined, browser: ['en'] }), 'en');
  // The navigator read is guarded too.
  assert.match(main, /try \{\s*browser = Array\.from\(window\.navigator\.languages/);
});

test('sharing viewer language: the remembered choice is per file; the old global key is never read; no map id remembers nothing', () => {
  assert.equal(language.shareLanguageKey('map-a'), 'vam-share-language:map-a');
  assert.notEqual(language.shareLanguageKey('map-a'), language.shareLanguageKey('map-b'));
  assert.equal(language.shareLanguageKey(undefined), undefined);
  assert.equal(language.shareLanguageKey(''), undefined);
  assert.equal(language.shareLanguageKey(42), undefined);
  const main = read('experiences/sharing/viewer/main.ts');
  assert.ok(!/["'`]vam-share-language["'`]/.test(main), 'the old global key is not referenced');
  assert.match(main, /stored: languageStorageKey \? storageGet\(languageStorageKey\) : null/);
  assert.match(main, /if \(languageStorageKey\) storageSet\(languageStorageKey, code\)/);
  // A stored choice for another file is simply not looked up; storage that throws still falls through to defaultLanguage.
  assert.equal(pick(['fr', 'en'], { stored: null, defaultLanguage: 'en', browser: ['fr'] }), 'en');
});

test('sharing viewer language: interface text for ja, ko and es is complete and marked as not native-reviewed', () => {
  const english = text.shareViewerUiFor('en');
  for (const code of ['ja', 'ko', 'es']) {
    const ui = dictionaries.SHARE_VIEWER_UI_EXTRA[code];
    assert.equal(ui.lang, code);
    assert.deepEqual(Object.keys(ui).sort(), Object.keys(english).sort(), code);
    for (const [key, value] of Object.entries(ui).flatMap(([k, v]) => k === 'markerNames' || k === 'colorNames' || k === 'kindNames' || k === 'relationNames' ? Object.entries(v).map(([id, name]) => [`${k}.${id}`, name]) : [[k, v]])) assert.ok(typeof value === 'string' && value.trim(), `${code}.${key}`);
    for (const key of ['expandToLevel', 'zoomReset', 'expandCount', 'imageSource', 'aiTranslated']) assert.match(ui[key], /\{0\}/, `${code}.${key}`);
    assert.ok(!/\{[1-9]\}/.test(JSON.stringify(ui)));
  }
  assert.match(read('experiences/sharing/share-viewer-dictionaries.ts'), /NOT[\s*]+native-reviewed/);
  // The three new strings exist in the plugin dictionaries for every interface language.
  for (const lang of LANGUAGES) {
    const ui = text.shareViewerUiFor(lang);
    assert.ok(ui.language && ui.aiTranslated.includes('{0}') && ui.imageTextUntranslated, lang);
  }
});

test('sharing viewer language: a translated file carries the interface text of each of its languages, a plain file nothing extra', () => {
  const data = payload();
  const ui = text.shareViewerUiFor('en');
  const plainOutput = html.renderShareHtml(data, ui);
  const plainBlock = JSON.parse(/<script type="application\/json" id="vam-ui">([\s\S]*?)<\/script>/.exec(plainOutput)[1]);
  assert.deepEqual(Object.keys(plainBlock).sort(), Object.keys(ui).sort(), 'no extra fields without translations');
  assert.match(plainOutput, /^<!doctype html>\n<html lang="en">/);
  const pieces = ['en', 'ja', 'ko', 'es', 'zh-TW'].map(lang => ({ language: lang, piece: { top: { title: `T ${lang}` }, nodes: {} } }));
  const translated = build.attachTranslations(data, { contentLanguage: 'fr', pieces, defaultLanguage: 'ja' });
  const output = html.renderShareHtml(translated, ui);
  assert.match(output, /<html lang="fr">/, '<html lang> is the content language');
  assert.equal((output.match(/<script\b/g) ?? []).length, 3);
  const block = JSON.parse(/<script type="application\/json" id="vam-ui">([\s\S]*?)<\/script>/.exec(output)[1]);
  assert.deepEqual(Object.keys(block.uiByLanguage).sort(), ['en', 'es', 'fr', 'ja', 'ko', 'zh-TW']);
  assert.equal(block.uiByLanguage.ja.install, dictionaries.SHARE_VIEWER_UI_EXTRA.ja.install);
  assert.equal(block.uiByLanguage.fr.install, ui.install, 'a language outside the six shows English interface text');
  assert.equal(block.languageNames.ja, '日本語');
  assert.equal(block.languageNames['zh-TW'], '繁體中文');
  assert.equal(block.languageNames.en, 'English');
  assert.equal(block.languageNames.fr, 'Français');
  assert.equal(block.install, ui.install, 'the plain fields are unchanged');
  assert.deepEqual(plain(html.parseShareHtml(output)), plain(translated));
  // The leak gate scans the same text.
  const forbidden = forbiddenFor();
  assert.deepEqual(plain(scan.scanForLeaks(html.renderShareShell(ui, translated.languages), forbidden)), []);
  assert.ok(html.renderShareShell(ui, translated.languages).includes('"uiByLanguage"'));
});

/** Waits until the page of the current document is ready: fonts loaded (the viewer fits again after that) and two painted frames. It never waits longer than `capMs`, the fixed wait this replaced, so a page that never gets there is read after the same time as before. */
async function settled(send, capMs) {
  const ready = send('Runtime.evaluate', { expression: 'document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))', awaitPromise: true, returnByValue: true }).catch(() => {});
  let timer;
  await Promise.race([ready, new Promise(resolve => { timer = setTimeout(resolve, capMs); })]);
  clearTimeout(timer);
}

/** Runs headless Chrome over CDP with the colour scheme pinned to light, so the DOM does not depend on the OS appearance. */
async function dumpDomLight(chrome, directory, url, timeoutMs = 60000, drive = undefined) {
  const profile = path.join(directory, 'profile');
  const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-sandbox', '--use-mock-keychain', '--password-store=basic', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1280,800', 'about:blank'], { stdio: 'ignore', detached: true }); // own process group, so cleanup can end Chrome's helper processes too
  let timer;
  let stopped = false;
  let exitInfo = null;
  child.once('exit', (code, signal) => { exitInfo = { code, signal }; });
  reapIfOrphaned(child, profile);
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`dumpDomLight timed out after ${timeoutMs} ms`)), timeoutMs); });
  const work = async () => {
    // Chrome picks a free port itself (port 0) and writes it to DevToolsActivePort; wait for that within the overall timeout.
    let target;
    while (!target && !stopped) {
      if (exitInfo) throw new Error(`Chrome exited before its debugging endpoint was up (code ${exitInfo.code}, signal ${exitInfo.signal})`);
      try {
        const port = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
        if (port > 0) target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(item => item.type === 'page');
      } catch { /* not up yet */ }
      if (!target) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(target, 'Chrome debugging endpoint is up');
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let id = 0;
    const pending = new Map();
    const eventWaiters = new Map();
    socket.onmessage = event => { const message = JSON.parse(event.data); pending.get(message.id)?.(message); if (message.method) { for (const resolve of eventWaiters.get(message.method) ?? []) resolve(); eventWaiters.delete(message.method); } };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const mine = ++id;
      pending.set(mine, message => (message.error ? reject(new Error(`${message.error.message} [${method} ${JSON.stringify(params).slice(0, 200)}]`)) : resolve(message.result)));
      socket.send(JSON.stringify({ id: mine, method, params }));
    });
    // A promise for the next time Chrome sends this event; ask for it before the call that causes the event, so it cannot be missed.
    send.waitEvent = method => new Promise(resolve => { eventWaiters.set(method, [...(eventWaiters.get(method) ?? []), resolve]); });
    await send('Page.enable');
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    const loaded = new Promise(resolve => { const previous = socket.onmessage; socket.onmessage = event => { previous(event); if (JSON.parse(event.data).method === 'Page.loadEventFired') resolve(); }; });
    await send('Page.navigate', { url });
    await loaded;
    await settled(send, 1500);
    // `drive(send)` lets a test operate the page (real mouse and key events) and returns its own result instead of the DOM dump.
    if (drive) {
      try { return await drive(send); } finally { socket.close(); }
    }
    const result = await send('Runtime.evaluate', { expression: 'document.documentElement.outerHTML', returnByValue: true });
    socket.close();
    return result.result.value;
  };
  try {
    const running = work();
    running.catch(() => {}); // after a timeout the killed Chrome makes it reject; that is already reported
    return await Promise.race([running, deadline]);
  } finally {
    clearTimeout(timer);
    stopped = true;
    const exited = exitInfo ? Promise.resolve() : new Promise(resolve => child.once('exit', resolve));
    // Chrome's crashpad/renderer helpers keep writing to the profile after the main process dies: end the whole group.
    try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
    await exited;
    // Removing the temp profile is not tested behaviour: a leftover temp directory must not fail the test.
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`dumpDomLight: could not remove temp profile: ${error.message}`); }
  }
}

test('headless Chrome cleanup: when the test process is killed before its finally runs, the browser and its profile are still removed', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-reaper-'));
  const profile = path.join(directory, 'profile');
  fs.mkdirSync(profile);
  // Stand-ins: a killed test process, and a long-running "Chrome" it started in its own process group.
  const script = `const { spawn } = require('node:child_process'); const { reapIfOrphaned } = require(${JSON.stringify(path.join(root, 'tests', 'support-chrome.cjs'))}); const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: true }); reapIfOrphaned(child, ${JSON.stringify(profile)}); console.log(child.pid); setInterval(() => {}, 1000);`;
  const parent = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
  const browser = Number(await new Promise(resolve => parent.stdout.once('data', data => resolve(String(data).trim()))));
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  try {
    assert.ok(alive(browser), 'the stand-in browser is running');
    parent.kill('SIGKILL');
    for (let i = 0; i < 50 && alive(browser); i++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(alive(browser), false, 'the browser is ended once its test process is gone');
    for (let i = 0; i < 20 && fs.existsSync(profile); i++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(fs.existsSync(profile), false, 'the temp profile is removed');
  } finally {
    try { process.kill(browser, 'SIGKILL'); } catch { /* already gone */ }
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('sharing viewer language: a plain file shows exactly the P1 page (same DOM in headless Chrome, light scheme pinned)', async t => {
  const candidates = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].filter(Boolean);
  const chrome = candidates.find(file => fs.existsSync(file));
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)'); // The page DOM is also compared by the viewer's own manual check; this layer needs a browser.
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-p1-'));
  try {
    const out = path.join(directory, 'p1.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en'], { cwd: root });
    // One evaluate: the page DOM and the card boxes the tree lines were drawn from, read in the same task.
    const geometry = `(() => { const box = e => ({ left: e.offsetLeft, top: e.offsetTop, width: e.offsetWidth, height: e.offsetHeight }); return { html: document.documentElement.outerHTML, cards: Object.fromEntries([...document.querySelectorAll('.vam-node')].map(e => [e.dataset.nodeId, box(e)])), edges: [...document.querySelectorAll('.vam-edges .vam-edge')].map(e => e.getAttribute('d')) }; })()`;
    const page = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => (await send('Runtime.evaluate', { expression: geometry, returnByValue: true })).result.value);
    const dom = page.html;
    const clean = value => value.replace(/transform: translate\([^)]*\) scale\([^)]*\);/, 'transform: T;');
    // A line ends at offsetTop + offsetHeight / 2, and the card height follows the font (one wrapped line more or less per OS): the golden keeps the x of every line and the pixel y is checked against the cards below.
    const noLineY = value => value.replace(/(<path d=")([^"]*)(" class="vam-edge)/g, (_, a, d, c) => a + d.replace(/-?\d+(?:\.\d+)?/g, (n, i, all) => (all.slice(0, i).match(/-?\d+(?:\.\d+)?/g) ?? []).length % 2 ? 'Y' : n) + c);
    const app = dom.slice(dom.indexOf('<div id="vam-app"'), dom.indexOf('<footer id="vam-license-notice">')).trimEnd() + '\n';
    assert.equal(noLineY(clean(app)), noLineY(clean(read('tests/fixtures/sharing/viewer-p1-app.html'))), 'cards, text and line x match the golden');
    const nodes = JSON.parse(read('tests/fixtures/sharing/viewer-payload.json')).nodes.filter(node => node.parentId);
    assert.equal(page.edges.length, nodes.length, 'one tree line per child topic');
    nodes.forEach((node, index) => {
      const parent = page.cards[node.parentId];
      const child = page.cards[node.id];
      const [x1, y1, , , , , x2, y2] = page.edges[index].match(/-?\d+(?:\.\d+)?/g).map(Number);
      const expected = [parent.left + parent.width, parent.top + parent.height / 2, child.left, child.top + child.height / 2];
      [x1, y1, x2, y2].forEach((value, i) => assert.ok(Math.abs(value - expected[i]) <= 0.5, `line ${node.parentId} > ${node.id} coordinate ${i}: ${value} vs ${expected[i]}`));
    });
    assert.match(dom, /<html lang="en">/);
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

test('sharing viewer fit: the first view and Show all include a free text block far from every topic (headless Chrome)', async t => {
  const candidates = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].filter(Boolean);
  const chrome = candidates.find(file => fs.existsSync(file));
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-fit-'));
  try {
    const data = payload();
    data.textNodes = [{ id: 'far', text: 'Far away note', x: 1200, y: 900 }];
    const source = path.join(directory, 'payload.json');
    fs.writeFileSync(source, JSON.stringify(data));
    const out = path.join(directory, 'fit.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en', '--payload', source], { cwd: root });
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const inside = () => evaluate(`(() => { const e = document.querySelector('.vam-text-node.is-free'); const v = document.querySelector('.vam-viewport').getBoundingClientRect(); if (!e) return null; const r = e.getBoundingClientRect(); return r.left >= v.left - 1 && r.top >= v.top - 1 && r.right <= v.right + 1 && r.bottom <= v.bottom + 1; })()`);
      await new Promise(resolve => setTimeout(resolve, 500));
      const first = await inside();
      await evaluate(`document.querySelector('.vam-viewport').dispatchEvent(new WheelEvent('wheel', { deltaY: -2000, clientX: 10, clientY: 10, cancelable: true }))`);
      const zoomed = await inside();
      await evaluate(`document.querySelector('button[aria-label="Show all"], button[title="Show all"]')?.click()`);
      await new Promise(resolve => setTimeout(resolve, 300));
      return { first, zoomed, again: await inside() };
    });
    assert.equal(report.first, true, 'the first view shows the free block');
    assert.equal(report.again, true, 'Show all brings the free block back into view');
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

test('P4.3: a shared reference draws its title as plain text with the mark, and one without a title says unavailable (headless Chrome)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-refs-'));
  try {
    const data = payload();
    const water = data.nodes.find(node => node.id === 'water');
    data.refs = [
      { id: 'ref-a', parentId: 'water', x: water.x + 300, y: water.y + 10, title: 'Original <b>card</b>' },
      { id: 'ref-b', parentId: 'water', x: water.x + 300, y: water.y + 120 }
    ];
    const source = path.join(directory, 'payload.json');
    fs.writeFileSync(source, JSON.stringify(data));
    const out = path.join(directory, 'refs.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en', '--payload', source], { cwd: root });
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => (await send('Runtime.evaluate', { expression: `(() => ({ refs: [...document.querySelectorAll('.vam-ref-node')].map(e => ({ text: e.textContent, unavailable: e.classList.contains('is-unavailable'), markup: e.querySelector('b') !== null })), cards: document.querySelectorAll('.vam-node').length }))()`, returnByValue: true })).result.value);
    assert.equal(report.refs.length, 2, 'both references are drawn');
    assert.equal(report.refs[0].unavailable, false);
    assert.match(report.refs[0].text, /Original <b>card<\/b>/, 'the title is text, not markup');
    assert.equal(report.refs[0].markup, false);
    assert.equal(report.refs[1].unavailable, true);
    assert.match(report.refs[1].text, /Unavailable reference/);
    assert.equal(report.cards, data.nodes.length, 'references are not topics');
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

test('P1.10a/P1.10b: a file exported by an older version, with a top-level goal, node tier and manual and removed markers, opens with every card, no goal chip, no tier and only status markers (headless Chrome)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-old-goal-'));
  try {
    const data = payload();
    data.goal = 'Pass the cook certification exam';
    Object.assign(data.nodes.find(node => node.id === 'water'), { tier: 'side', manual: true, markers: ['done', 'priority-2', 'progress-50', 'flag-red', 'smile', 'question'] });
    const source = path.join(directory, 'payload.json');
    fs.writeFileSync(source, JSON.stringify(data));
    const out = path.join(directory, 'old.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en', '--payload', source], { cwd: root });
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => (await send('Runtime.evaluate', { expression: `(() => ({ cards: document.querySelectorAll('.vam-node').length, relevance: document.querySelectorAll('[data-relevance], [data-tier], .vam-relevance-tag').length, waterMarks: [...document.querySelectorAll('.vam-node[data-node-id="water"] .vam-marker')].map(m => m.textContent), waterLabel: document.querySelector('.vam-node[data-node-id="water"]')?.getAttribute('aria-label') ?? '', goal: document.querySelectorAll('.vam-goal, .vam-goal-text, .vam-map-tools').length, goalText: document.getElementById('vam-app').textContent.includes('Pass the cook certification exam') }))()`, returnByValue: true })).result.value);
    assert.equal(report.cards, data.nodes.length, 'every topic is drawn');
    assert.equal(report.relevance, 0, 'P1.10b: the old node tier is not shown and styles nothing');
    assert.deepEqual(plain(report.waterMarks), ['✓'], 'P1.10b: only the status marker is drawn');
    assert.match(report.waterLabel, /Markers: Done$/); assert.doesNotMatch(report.waterLabel, /Priority|Progress|flag|Smile|Question/i);
    assert.equal(report.goal, 0, 'no goal chip or tools container');
    assert.equal(report.goalText, false, 'the old goal text is not shown anywhere');
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

test('sharing viewer summaries: brackets are drawn from textContent and one SVG path equal to the plugin geometry, hostile text stays text (headless Chrome)', async t => {
  const candidates = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].filter(Boolean);
  const chrome = candidates.find(file => fs.existsSync(file));
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const geometry = load('experiences/visual-map/summary-bracket-geometry.ts');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-summary-'));
  try {
    const evil = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>';
    const data = payload();
    data.summaries = [
      { id: 'sum1', parentId: 'root', members: ['heat', 'water'], side: 'right', text: evil },
      { id: 'sum2', parentId: 'root', members: ['nope'], side: 'right', text: 'dangling run' },
      { id: 'sum3', parentId: 'root', members: ['heat'], side: 'sideways', text: 'bad side' }
    ];
    const source = path.join(directory, 'payload.json');
    fs.writeFileSync(source, JSON.stringify(data));
    const out = path.join(directory, 'summary.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en', '--payload', source], { cwd: root });
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      await new Promise(resolve => setTimeout(resolve, 600));
      return evaluate(`(() => {
        const items = [...document.querySelectorAll('.vam-summary')];
        return {
          count: items.length,
          text: items[0]?.querySelector('.vam-summary-text')?.textContent,
          d: items[0]?.querySelector('path')?.getAttribute('d'),
          imgs: document.querySelectorAll('.vam-summary img, .vam-summary script').length,
          pwned: window.__pwned ?? null,
          tags: [...(items[0]?.querySelectorAll('*') ?? [])].map(e => e.tagName.toLowerCase()),
          rects: [...document.querySelectorAll('.vam-node')].map(c => ({ id: c.dataset.nodeId, x: c.offsetLeft, y: c.offsetTop, w: c.offsetWidth, h: c.offsetHeight }))
        };
      })()`);
    });
    assert.equal(report.count, 1, 'a dangling run and an unknown side draw nothing');
    assert.equal(report.text, evil);
    assert.equal(report.imgs, 0);
    assert.equal(report.pwned, null);
    assert.deepEqual(report.tags.sort(), ['div', 'path', 'svg']);
    // The brace follows the outer edge of heat, water and everything under them.
    const children = new Map(data.nodes.map(n => [n.id, data.nodes.filter(c => c.parentId === n.id).map(c => c.id)]));
    const below = id => [id, ...children.get(id).flatMap(below)];
    const ids = new Set(['heat', 'water'].flatMap(below));
    const rects = report.rects.filter(r => ids.has(r.id));
    const expected = geometry.bracketGeometry('right', rects, null);
    assert.equal(expected.ok, true);
    assert.equal(report.d, expected.path, 'the viewer copy of the brace shape equals the plugin geometry');
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

test('sharing viewer summaries: the drawing code writes text with textContent and builds only div, svg and path', () => {
  const src = read('experiences/sharing/viewer/main.ts');
  const start = src.indexOf('function drawSummaries');
  const block = src.slice(start, src.indexOf('let edgeFrame'));
  assert.ok(start > 0 && block.includes('label.textContent = summary.text'));
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment/.test(block));
});

test('sharing viewer collapse: the fold button is always visible and works by mouse and keyboard, then pan and zoom still work (headless Chrome)', async t => {
  const candidates = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].filter(Boolean);
  const chrome = candidates.find(file => fs.existsSync(file));
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-fold-'));
  try {
    const out = path.join(directory, 'fold.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en', '--payload', writeLevelOne(directory)], { cwd: root });
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const nodes = () => evaluate('document.querySelectorAll(".vam-node").length');
      const state = id => evaluate(`(() => { const c = document.querySelector('[data-node-id="${id}"]'); return c && { expanded: c.getAttribute('aria-expanded'), button: c.querySelector('.vam-collapse-button')?.textContent ?? null }; })()`);
      const click = async selector => {
        const point = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
      };
      const key = async (name, code) => {
        await send('Input.dispatchKeyEvent', { type: name === 'Enter' ? 'keyDown' : 'rawKeyDown', key: name, code: name, windowsVirtualKeyCode: code, ...(name === 'Enter' ? { text: '\r' } : {}) });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code });
      };
      const focusCard = id => evaluate(`document.querySelector('[data-node-id="${id}"]').focus()`);
      const stamp = id => evaluate(`document.querySelector('[data-node-id="${id}"]').__stamp = 1`);
      const stamped = id => evaluate(`document.querySelector('[data-node-id="${id}"]')?.__stamp === 1`);
      const transformOf = () => evaluate('document.querySelector(".vam-stage").style.transform');
      const result = {};
      const LEFT = 37, RIGHT = 39;
      result.start = await nodes();
      result.rootButton = await evaluate(`(() => { const b = document.querySelector('[data-node-id="root"] .vam-collapse-button'); return { inHeader: !!b.closest('.vam-node-header'), inTools: !!b.closest('.vam-node-tools'), opacity: getComputedStyle(b).opacity, label: b.getAttribute('aria-label'), title: b.title, text: b.textContent }; })()`);
      // Mouse: collapse hides the children and does not open the side panel; the next click brings them back and keeps focus on the button.
      await click('[data-node-id="root"] .vam-collapse-button');
      result.mouseCollapsed = { nodes: await nodes(), root: await state('root'), inspectorHidden: await evaluate('document.querySelector(".vam-inspector").hidden') };
      result.mouseCollapsedLabel = await evaluate(`document.querySelector('[data-node-id="root"] .vam-collapse-button').getAttribute('aria-label')`);
      await click('[data-node-id="root"] .vam-collapse-button');
      result.mouseExpanded = { nodes: await nodes(), root: await state('root'), inspectorHidden: await evaluate('document.querySelector(".vam-inspector").hidden'), focusOnButton: await evaluate(`document.activeElement === document.querySelector('[data-node-id="root"] .vam-collapse-button')`) };
      // Keyboard on the card: ArrowLeft folds, a second ArrowLeft does nothing, ArrowRight unfolds.
      await focusCard('root');
      await key('ArrowLeft', LEFT);
      result.keyCollapsed = { nodes: await nodes(), root: await state('root') };
      await stamp('root');
      await key('ArrowLeft', LEFT);
      result.keyCollapsedAgain = { nodes: await nodes(), root: await state('root'), same: await stamped('root') };
      await key('ArrowRight', RIGHT);
      result.keyExpanded = { nodes: await nodes(), root: await state('root') };
      // A card with no sub-topics: both arrows do nothing and there is no fold button.
      await focusCard('heat');
      await key('ArrowRight', RIGHT);
      result.heatOpened = await nodes();
      const leaf = await evaluate(`(() => { const c = Array.from(document.querySelectorAll('.vam-node')).find(card => !card.hasAttribute('aria-expanded')); return c && c.dataset.nodeId; })()`);
      result.leaf = leaf;
      await stamp(leaf);
      await focusCard(leaf);
      await key('ArrowLeft', LEFT);
      await key('ArrowRight', RIGHT);
      result.leafAfter = { nodes: await nodes(), same: await stamped(leaf), buttons: await evaluate(`document.querySelectorAll('[data-node-id="${leaf}"] .vam-collapse-button').length`) };
      // Keyboard on the button itself: it is a native button, so Enter folds it and focus comes back to the new button.
      await evaluate(`document.querySelector('[data-node-id="root"] .vam-collapse-button').focus()`);
      await key('Enter', 13);
      result.enterCollapsed = { nodes: await nodes(), root: await state('root'), focusOnButton: await evaluate(`document.activeElement === document.querySelector('[data-node-id="root"] .vam-collapse-button')`) };
      // With the map folded, zoom and pan still move the stage.
      const before = await transformOf();
      await click('.vam-zoom-controls button[aria-label="Zoom in"]');
      result.zoomed = (await transformOf()) !== before;
      const beforePan = await transformOf();
      const area = await evaluate(`(() => { const r = document.querySelector('.vam-viewport').getBoundingClientRect(); return { x: r.left + r.width * 0.5, y: r.bottom - 120 }; })()`);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...area });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...area, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: area.x + 60, y: area.y - 40, button: 'left' });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: area.x + 60, y: area.y - 40, button: 'left', clickCount: 1 });
      result.panned = (await transformOf()) !== beforePan;
      return result;
    });
    assert.equal(report.start, 4);
    assert.deepEqual(report.rootButton, { inHeader: true, inTools: false, opacity: '1', label: 'Collapse', title: 'Collapse', text: 'Collapse' }, 'the open card shows its fold button in the header without hover or focus');
    assert.deepEqual(report.mouseCollapsed, { nodes: 1, root: { expanded: 'false', button: 'Expand 11' }, inspectorHidden: true });
    assert.equal(report.mouseCollapsedLabel, 'Expand 11');
    assert.deepEqual(report.mouseExpanded, { nodes: 4, root: { expanded: 'true', button: 'Collapse' }, inspectorHidden: true, focusOnButton: true });
    assert.deepEqual(report.keyCollapsed, { nodes: 1, root: { expanded: 'false', button: 'Expand 11' } });
    assert.deepEqual(report.keyCollapsedAgain, { nodes: 1, root: { expanded: 'false', button: 'Expand 11' }, same: true }, 'ArrowLeft on a folded card changes nothing');
    assert.deepEqual(report.keyExpanded, { nodes: 4, root: { expanded: 'true', button: 'Collapse' } });
    assert.ok(report.heatOpened > 4, 'ArrowRight opens a folded card');
    assert.ok(report.leaf, 'the demo has a card without sub-topics');
    assert.deepEqual(report.leafAfter, { nodes: report.heatOpened, same: true, buttons: 0 }, 'arrows on a card without sub-topics do nothing');
    assert.deepEqual(report.enterCollapsed, { nodes: 1, root: { expanded: 'false', button: 'Expand 11' }, focusOnButton: true });
    assert.equal(report.zoomed, true, 'zoom works after folding');
    assert.equal(report.panned, true, 'dragging empty space pans after folding');
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

// ---- 0.28 ticket 05: the share viewer's left-hand outline.
test('sharing viewer outline: the interface text exists in every language and the viewer keeps its rules (textContent only, one storage key)', () => {
  assert.equal(text.shareViewerUiFor('en').outline, 'Outline');
  assert.equal(text.shareViewerUiFor('zh-TW').outline, '大綱');
  assert.equal(text.shareViewerUiFor('zh-CN').outline, '大纲');
  assert.equal(dictionaries.SHARE_VIEWER_UI_EXTRA.ja.outline, 'アウトライン');
  assert.equal(dictionaries.SHARE_VIEWER_UI_EXTRA.ko.outline, '개요');
  assert.equal(dictionaries.SHARE_VIEWER_UI_EXTRA.es.outline, 'Esquema');
  assert.equal(uiModule.SHARE_VIEWER_UI_DEFAULT.outline, 'Outline');
  const main = read('experiences/sharing/viewer/main.ts');
  assert.match(main, /vam-share-outline-open/);
  assert.equal((main.match(/localStorage/g) ?? []).length, 2, 'storage is still only touched inside storageGet and storageSet');
  assert.match(main, /storageGet\(OUTLINE_OPEN_KEY\)/);
  assert.doesNotMatch(main, /innerHTML|insertAdjacentHTML|outerHTML/);
  assert.match(main, /ui\.outline/);
  const css = bundle.SHARE_VIEWER_CSS;
  assert.match(css, /\.vam-outline \{[^}]*width: 260px/);
  assert.match(css, /@media \(max-width: 600px\) \{[^@]*\.vam-outline \{[^}]*min\(85vw, 320px\)/);
  assert.doesNotMatch(bundle.SHARE_VIEWER_JS, /<\/script|<!--/);
  assert.ok(bundle.SHARE_VIEWER_JS.includes('vam-outline-title'), 'the generated viewer builds the outline');
});

function findChrome() {
  const candidates = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].filter(Boolean);
  return candidates.find(file => fs.existsSync(file));
}

/** Page helpers for the outline tests: evaluate, real mouse clicks, real key events, a reload that keeps the emulation. */
function pageTools(send) {
  const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
  const centerOf = selector => evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const click = async selector => {
    const point = await centerOf(selector);
    assert.ok(point, `click target exists: ${selector}`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  };
  const CODES = { ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, Enter: 13, Escape: 27 };
  const key = async name => {
    await send('Input.dispatchKeyEvent', { type: name === 'Enter' ? 'keyDown' : 'rawKeyDown', key: name, code: name, windowsVirtualKeyCode: CODES[name], ...(name === 'Enter' ? { text: '\r' } : {}) });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: CODES[name] });
  };
  const reload = async () => {
    // Wait for the new document's load event first, so the readiness check below runs on the reloaded page and not on the old one.
    const loaded = send.waitEvent('Page.loadEventFired');
    await send('Page.reload');
    await Promise.race([loaded, new Promise(resolve => setTimeout(resolve, 1800))]);
    await settled(send, 1800);
  };
  const row = id => `.vam-outline [data-outline-id="${id}"]`;
  const focusedRow = () => evaluate(`document.activeElement?.closest('.vam-outline [role="treeitem"]')?.dataset.outlineId ?? null`);
  const visibleRows = () => evaluate(`Array.from(document.querySelectorAll('.vam-outline [role="treeitem"]')).filter(r => r.getClientRects().length).map(r => r.dataset.outlineId)`);
  const cardCount = () => evaluate('document.querySelectorAll(".vam-node").length');
  const transformOf = () => evaluate('document.querySelector(".vam-stage").style.transform');
  const current = () => evaluate(`Array.from(document.querySelectorAll('.vam-outline [aria-current]')).map(r => r.dataset.outlineId)`);
  const panelHidden = () => evaluate('document.querySelector(".vam-inspector").hidden');
  return { evaluate, click, key, reload, row, focusedRow, visibleRows, cardCount, transformOf, current, panelHidden };
}

function depthsOf(data) {
  const parent = new Map(data.nodes.map(node => [node.id, node.parentId]));
  const depth = id => (parent.get(id) ? 1 + depth(parent.get(id)) : 1);
  return Object.fromEntries(data.nodes.map(node => [node.id, depth(node.id)]));
}

const TOGGLE = '.vam-toolbar button[aria-controls]';

test('sharing viewer outline: the tree mirrors the map, folds on its own, jumps to a topic, is keyboard operable and does not disturb pan and zoom (headless Chrome, desktop)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-outline-'));
  try {
    const out = path.join(directory, 'outline.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en', '--payload', writeLevelOne(directory)], { cwd: root });
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 90000, async send => {
      const { evaluate, click, key, reload, row, focusedRow, visibleRows, cardCount, transformOf, current, panelHidden } = pageTools(send);
      const result = {};
      result.items = await evaluate(`Array.from(document.querySelectorAll('.vam-outline [role="treeitem"]')).map(r => [r.dataset.outlineId, Number(r.getAttribute('aria-level')), r.getAttribute('aria-expanded'), r.querySelector('.vam-outline-title')?.textContent, r.querySelector('.vam-outline-title')?.title])`);
      result.structure = await evaluate(`(() => { const n = document.querySelector('nav.vam-outline'); const b = document.querySelector('${TOGGLE}'); return { role: n.querySelector('[role="tree"]') ? 'tree' : null, label: n.getAttribute('aria-label'), hidden: n.hidden, width: n.getBoundingClientRect().width, toggleFirst: document.querySelector('.vam-toolbar').firstElementChild === b, toggleLabel: b.getAttribute('aria-label'), toggleTitle: b.title, expanded: b.getAttribute('aria-expanded'), controls: b.getAttribute('aria-controls') === n.id && !!n.id, tabbable: n.querySelectorAll('[role="treeitem"][tabindex="0"]').length }; })()`);
      result.layout = await evaluate(`(() => { const o = document.querySelector('.vam-outline').getBoundingClientRect(); const v = document.querySelector('.vam-viewport').getBoundingClientRect(); const ov = document.querySelector('.vam-canvas-overlay').getBoundingClientRect(); const h = document.querySelector('.vam-canvas-hint').getBoundingClientRect(); return { viewportLeft: v.left, outlineRight: o.right, overlayLeft: ov.left, hintLeft: h.left }; })()`);
      result.visibleAtStart = (await visibleRows()).length;
      result.cardsAtStart = await cardCount();
      // The arrow folds only the outline.
      await click(`${row('heat')} .vam-outline-twist`);
      result.folded = { rows: await visibleRows(), cards: await cardCount(), expanded: await evaluate(`document.querySelector('${row('heat')}').getAttribute('aria-expanded')`) };
      await click(`${row('heat')} .vam-outline-twist`);
      result.unfolded = { rows: (await visibleRows()).length, cards: await cardCount() };
      // A grandchild under a map-collapsed ancestor: the cards open, the card is selected, focused and on screen, and the panel stays shut.
      await click(`${row('deep')} .vam-outline-title`);
      result.jump = await evaluate(`(() => { const c = document.querySelector('[data-node-id="deep"]'); if (!c) return null; const r = c.getBoundingClientRect(); const v = document.querySelector('.vam-viewport').getBoundingClientRect(); const o = document.querySelector('.vam-outline').getBoundingClientRect(); return { selected: c.classList.contains('is-selected'), ariaSelected: c.getAttribute('aria-selected'), focused: document.activeElement === c, centerInside: r.left + r.width / 2 > v.left && r.left + r.width / 2 < v.right && r.top + r.height / 2 > v.top && r.top + r.height / 2 < v.bottom, clearOfOutline: r.left + r.width / 2 > o.right, cards: document.querySelectorAll('.vam-node').length, ancestorOpen: ['heat', 'maillard', 'amino'].map(id => document.querySelector('[data-node-id="' + id + '"]')?.getAttribute('aria-expanded')) }; })()`);
      result.jumpPanelHidden = await panelHidden();
      result.jumpCurrent = await current();
      // With the panel open, a jump shows the topic in it; a card click, the panel's sub-topic list and Escape all keep the outline in step.
      await evaluate(`document.querySelector('[data-node-id="root"]').click()`);
      result.afterCardClick = { panelHidden: await panelHidden(), current: await current() };
      await click(`${row('water')} .vam-outline-title`);
      result.jumpWithPanel = { panelHidden: await panelHidden(), heading: await evaluate('document.querySelector(".vam-inspector h3")?.textContent'), current: await current() };
      await evaluate(`Array.from(document.querySelectorAll('.vam-subtopics button')).find(b => b.textContent === 'Evaporation').click()`);
      result.afterSubtopic = await current();
      await key('Escape');
      result.afterEscape = { panelHidden: await panelHidden(), current: await current() };
      // Keyboard (roving tabindex).
      await evaluate(`document.querySelector('${row('root')}').focus()`);
      const walk = [];
      const expandedNow = () => evaluate(`document.activeElement.getAttribute('aria-expanded')`);
      await key('ArrowDown'); walk.push(await focusedRow());
      await key('ArrowRight'); walk.push(await focusedRow());
      await key('ArrowRight'); walk.push(await focusedRow());
      await key('ArrowRight'); walk.push(await focusedRow());
      await key('ArrowLeft'); walk.push(await focusedRow()); // a topic without sub-topics: to the parent
      await key('ArrowLeft'); walk.push(await expandedNow()); // an open parent: fold
      await key('ArrowLeft'); walk.push(await focusedRow()); // a folded one: to its parent
      await key('ArrowLeft'); walk.push(await expandedNow());
      await key('ArrowDown'); walk.push(await focusedRow());
      await key('ArrowUp'); walk.push(await focusedRow());
      await key('End'); walk.push(await focusedRow());
      await key('Home'); walk.push(await focusedRow());
      result.walk = walk;
      result.roving = await evaluate(`Array.from(document.querySelectorAll('.vam-outline [role="treeitem"][tabindex="0"]')).map(r => r.dataset.outlineId)`);
      await evaluate(`document.querySelector('${row('s1')}').focus()`);
      await key('Enter');
      result.enter = await evaluate(`(() => { const c = document.querySelector('[data-node-id="s1"]'); return c && { selected: c.classList.contains('is-selected'), focused: document.activeElement === c }; })()`);
      // Pan and zoom are untouched while the outline is open; scrolling over the outline does not zoom the map.
      const before = await transformOf();
      await click('.vam-zoom-controls button[aria-label="Zoom in"]');
      result.zoomed = (await transformOf()) !== before;
      const beforePan = await transformOf();
      const area = await evaluate(`(() => { const r = document.querySelector('.vam-viewport').getBoundingClientRect(); return { x: r.left + r.width * 0.5, y: r.bottom - 120 }; })()`);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...area });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...area, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: area.x + 60, y: area.y - 40, button: 'left' });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: area.x + 60, y: area.y - 40, button: 'left', clickCount: 1 });
      result.panned = (await transformOf()) !== beforePan;
      const beforeWheel = await transformOf();
      const onOutline = await evaluate(`(() => { const r = document.querySelector('.vam-outline').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 60 }; })()`);
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...onOutline, deltaX: 0, deltaY: -120, modifiers: 2 });
      result.wheelOnOutline = (await transformOf()) === beforeWheel;
      // Closing it gives the canvas the whole width and the choice is remembered; opening again brings it back.
      await click(TOGGLE);
      result.closed = await evaluate(`(() => ({ hidden: document.querySelector('.vam-outline').hidden, expanded: document.querySelector('${TOGGLE}').getAttribute('aria-expanded'), sameWidth: document.querySelector('.vam-viewport').getBoundingClientRect().width === document.querySelector('.vam-workspace').getBoundingClientRect().width, overlayLeft: document.querySelector('.vam-canvas-overlay').getBoundingClientRect().left, stored: window.localStorage.getItem('vam-share-outline-open') }))()`);
      await reload();
      result.closedAfterReload = await evaluate(`document.querySelector('.vam-outline').hidden`);
      await click(TOGGLE);
      result.reopened = await evaluate(`({ hidden: document.querySelector('.vam-outline').hidden, stored: window.localStorage.getItem('vam-share-outline-open') })`);
      return result;
    });
    const data = payload();
    const depth = depthsOf(data);
    assert.deepEqual(report.items.map(item => item[0]), ['root', 'heat', 'maillard', 'amino', 'deep', 'sugars', 'caramel', 'water', 'a1', 'a2', 'salt', 's1'], 'one row per topic, depth-first');
    for (const [id, level, expanded, title, tip] of report.items) {
      const node = data.nodes.find(item => item.id === id);
      assert.equal(level, depth[id], `aria-level of ${id}`);
      assert.equal(title, node.title);
      assert.equal(tip, node.title, 'the title attribute holds the full title');
      const hasKids = data.nodes.some(item => item.parentId === id);
      assert.equal(expanded, hasKids ? 'true' : null, `aria-expanded of ${id}: only a topic with sub-topics has it, and the outline starts fully open`);
    }
    assert.deepEqual(report.structure, { role: 'tree', label: 'Outline', hidden: false, width: 260, toggleFirst: true, toggleLabel: 'Outline', toggleTitle: 'Outline', expanded: 'true', controls: true, tabbable: 1 });
    assert.equal(report.layout.viewportLeft, report.layout.outlineRight, 'the map sits beside the outline, not under it');
    assert.equal(report.layout.overlayLeft, report.layout.outlineRight, 'the hint and zoom bar make way for the outline');
    assert.ok(report.layout.hintLeft > report.layout.outlineRight);
    assert.equal(report.visibleAtStart, 12);
    assert.equal(report.cardsAtStart, 4);
    assert.deepEqual(report.folded.rows, ['root', 'heat', 'water', 'a1', 'a2', 'salt', 's1']);
    assert.equal(report.folded.expanded, 'false');
    assert.equal(report.folded.cards, 4, 'folding the outline does not fold the map');
    assert.deepEqual(report.unfolded, { rows: 12, cards: 4 });
    assert.deepEqual(plain(report.jump), { selected: true, ariaSelected: 'true', focused: true, centerInside: true, clearOfOutline: true, cards: report.jump.cards, ancestorOpen: ['true', 'true', 'true'] });
    assert.ok(report.jump.cards > 4, 'the collapsed ancestors opened');
    assert.equal(report.jumpPanelHidden, true, 'a jump with the panel shut does not open it');
    assert.deepEqual(report.jumpCurrent, ['deep']);
    assert.deepEqual(report.afterCardClick, { panelHidden: false, current: ['root'] });
    assert.deepEqual(report.jumpWithPanel, { panelHidden: false, heading: 'Water in food', current: ['water'] });
    assert.deepEqual(report.afterSubtopic, ['a2']);
    assert.deepEqual(report.afterEscape, { panelHidden: true, current: [] });
    assert.deepEqual(report.walk, ['heat', 'maillard', 'amino', 'deep', 'amino', 'false', 'maillard', 'false', 'caramel', 'maillard', 's1', 'root']);
    assert.equal(report.roving.length, 1, 'one tab stop');
    assert.deepEqual(report.enter, { selected: true, focused: true });
    assert.equal(report.zoomed, true, 'zoom works with the outline open');
    assert.equal(report.panned, true, 'dragging empty space pans with the outline open');
    assert.equal(report.wheelOnOutline, true, 'scrolling the outline does not zoom the map');
    assert.deepEqual(report.closed, { hidden: true, expanded: 'false', sameWidth: true, overlayLeft: 0, stored: '0' });
    assert.equal(report.closedAfterReload, true, 'the closed state is remembered');
    assert.deepEqual(report.reopened, { hidden: false, stored: '1' });
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

test('sharing viewer outline: at phone width it starts shut, opens as a drawer over the map, closes after a jump and on Escape, and remembers nothing (headless Chrome, 390x800)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-outline-narrow-'));
  try {
    const out = path.join(directory, 'narrow.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en'], { cwd: root });
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 90000, async send => {
      const { evaluate, click, key, reload, row } = pageTools(send);
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: false });
      await reload();
      const state = () => evaluate(`(() => { const n = document.querySelector('.vam-outline'); const r = n.getBoundingClientRect(); const v = document.querySelector('.vam-viewport').getBoundingClientRect(); return { hidden: n.hidden, expanded: document.querySelector('${TOGGLE}').getAttribute('aria-expanded'), drawerWidth: n.hidden ? 0 : r.width, position: getComputedStyle(n).position, shadow: getComputedStyle(n).boxShadow !== 'none', canvasFull: v.width === document.querySelector('.vam-workspace').getBoundingClientRect().width, stored: window.localStorage.getItem('vam-share-outline-open') }; })()`);
      const result = { initial: await state() };
      await click(TOGGLE);
      result.opened = await state();
      await click(`${row('maillard')} .vam-outline-title`);
      result.afterJump = await state();
      result.focus = await evaluate(`document.activeElement === document.querySelector('[data-node-id="maillard"]')`);
      result.selected = await evaluate(`document.querySelector('[data-node-id="maillard"]').classList.contains('is-selected')`);
      await click(TOGGLE);
      await key('Escape');
      result.afterEscape = await state();
      result.focusOnToggle = await evaluate(`document.activeElement === document.querySelector('${TOGGLE}')`);
      await click(TOGGLE);
      result.reopened = await state();
      return result;
    });
    assert.deepEqual(report.initial, { hidden: true, expanded: 'false', drawerWidth: 0, position: 'absolute', shadow: true, canvasFull: true, stored: null });
    assert.deepEqual(report.opened, { hidden: false, expanded: 'true', drawerWidth: 320, position: 'absolute', shadow: true, canvasFull: true, stored: null });
    assert.deepEqual(report.afterJump, { hidden: true, expanded: 'false', drawerWidth: 0, position: 'absolute', shadow: true, canvasFull: true, stored: null });
    assert.equal(report.focus, true, 'the card gets focus after the drawer closes');
    assert.equal(report.selected, true);
    assert.equal(report.afterEscape.hidden, true);
    assert.equal(report.focusOnToggle, true, 'Escape returns focus to the toggle');
    assert.equal(report.reopened.stored, null, 'phone width never writes the remembered state');
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

test('sharing viewer outline: a hostile title stays literal text, a throwing localStorage still shows the outline, and a language switch keeps the outline folds (headless Chrome)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-outline-hostile-'));
  try {
    const hostile = '<img src=x onerror=alert(1)>';
    const data = payload();
    data.nodes.find(node => node.id === 's1').title = hostile;
    const payloadFile = path.join(directory, 'payload.json');
    fs.writeFileSync(payloadFile, JSON.stringify(data));
    const out = path.join(directory, 'hostile.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en', '--payload', payloadFile, '--translate', 'ja', '--content-language', 'en', '--default-language', 'en'], { cwd: root });
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 90000, async send => {
      const { evaluate, click, row, visibleRows } = pageTools(send);
      await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__errors = []; window.addEventListener('error', e => window.__errors.push(String(e.message))); Storage.prototype.getItem = function () { throw new Error('blocked'); }; Storage.prototype.setItem = function () { throw new Error('blocked'); };` });
      await send('Page.reload');
      await new Promise(resolve => setTimeout(resolve, 1800));
      const result = {};
      result.shown = { hidden: await evaluate(`document.querySelector('.vam-outline').hidden`), rows: (await visibleRows()).length, errors: await evaluate('window.__errors') };
      result.hostile = await evaluate(`(() => { const t = document.querySelector('${row('s1')} .vam-outline-title'); return { text: t.textContent, images: document.querySelectorAll('.vam-outline img').length, children: t.children.length }; })()`);
      await click(`${row('heat')} .vam-outline-twist`);
      await evaluate(`(() => { const s = document.querySelector('.vam-language'); s.value = 'ja'; s.dispatchEvent(new Event('change')); })()`);
      await new Promise(resolve => setTimeout(resolve, 300));
      result.switched = await evaluate(`({ heat: document.querySelector('${row('heat')} .vam-outline-title').textContent, folded: document.querySelector('${row('heat')}').getAttribute('aria-expanded'), rows: Array.from(document.querySelectorAll('.vam-outline [role="treeitem"]')).filter(r => r.getClientRects().length).length, label: document.querySelector('.vam-outline').getAttribute('aria-label'), errors: window.__errors })`);
      return result;
    });
    assert.deepEqual(report.shown, { hidden: false, rows: 12, errors: [] });
    assert.deepEqual(report.hostile, { text: hostile, images: 0, children: 0 });
    assert.equal(report.switched.heat, '[ja] Heat and food');
    assert.equal(report.switched.folded, 'false', 'the fold survives the language switch');
    assert.equal(report.switched.rows, 7);
    assert.equal(report.switched.label, 'アウトライン', 'the outline label follows the language');
    assert.deepEqual(report.switched.errors, []);
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

test('sharing viewer language: switching goes through the same text and detail paths as the original', () => {
  const main = read('experiences/sharing/viewer/main.ts');
  // A translated note's detailHtml reaches fillDetail (DOMParser clean-up) exactly like the original's, and every text is set with textContent.
  // The note renderer is shared by the side panel and the reading page (fillNote); a translated detailHtml still goes through fillDetail like the original's.
  assert.match(main, /fillDetail\(doc, container, item\.detailHtml, assets, ui\)/);
  assert.match(main, /detailHtml: isText\(translation\.detailHtml\) \? translation\.detailHtml : item\.detailHtml/);
  assert.doesNotMatch(main, /innerHTML|insertAdjacentHTML/);
  assert.match(main, /doc\.documentElement\.lang = code/);
  assert.match(main, /languageSelect\.setAttribute\("aria-label", ui\.language\)/);
});

/** In-page WCAG contrast: text colour against the background actually behind it, with every ancestor's opacity and translucent background blended in. */
const CONTRAST_PROBE = `(() => {
  const parse = value => {
    let m = value.match(/^rgba?\\(([^)]+)\\)$/);
    if (m) { const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; }
    m = value.match(/^color\\(srgb ([^)]+)\\)$/);
    if (m) { const p = m[1].split(/[ \\/]+/).filter(Boolean).map(Number); return { r: p[0] * 255, g: p[1] * 255, b: p[2] * 255, a: p.length > 3 ? p[3] : 1 }; }
    throw new Error('unparsed colour ' + value);
  };
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const mix = (o, inner, outer) => ({ r: o * inner.r + (1 - o) * outer.r, g: o * inner.g + (1 - o) * outer.g, b: o * inner.b + (1 - o) * outer.b, a: 1 });
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const contrast = (el, colour) => {
    const chain = [];
    for (let e = el; e; e = e.parentElement) chain.unshift(e);
    const backdrop = [];
    const inner = [];
    let below = { r: 255, g: 255, b: 255, a: 1 };
    chain.forEach((e, i) => {
      const style = getComputedStyle(e);
      backdrop[i] = below;
      inner[i] = over(parse(style.backgroundColor), below);
      below = mix(Number(style.opacity), inner[i], below);
    });
    const lift = start => { let x = start; for (let i = chain.length - 1; i >= 0; i--) x = mix(Number(getComputedStyle(chain[i]).opacity), x, backdrop[i]); return x; };
    const last = chain.length - 1;
    const text = lift(over(parse(colour ?? getComputedStyle(el).color), inner[last]));
    const bg = lift(inner[last]);
    return ratio(text, bg);
  };
  const shown = selector => Array.from(document.querySelectorAll(selector)).filter(e => e.getClientRects().length);
  const worst = (selector, colourOf) => { const els = shown(selector); if (!els.length) return null; return Math.round(Math.min(...els.map(e => contrast(e, colourOf?.(e)))) * 100) / 100; };
  const out = {};
  const text = {
    outlineItem: '.vam-outline-item:not([aria-current="true"]) .vam-outline-title',
    outlineCurrent: '.vam-outline-item[aria-current="true"] .vam-outline-title',
    shared: '.vam-shared',
    madeWith: '.vam-made-with',
    cardTitle: '.vam-node .vam-card-title',
    cardSummary: '.vam-node .vam-card-summary',
    collapse: '.vam-node .vam-collapse-button',
    idea: '.vam-status-idea',
    hint: '.vam-canvas-hint',
    zoom: '.vam-zoom'
  };
  for (const [name, selector] of Object.entries(text)) out[name] = worst(selector);
  out.twist = worst('.vam-outline-twist');
  out.ideaCircle = worst('.vam-status-idea', e => getComputedStyle(e, '::before').borderTopColor);
  return out;
})()`;

test('sharing viewer colour: every text and icon in the outline, toolbar, cards and tags meets WCAG AA in both light and dark (headless Chrome, opacity and translucent fills blended in)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-colour-'));
  try {
    const out = path.join(directory, 'colour.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en'], { cwd: root });
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 120000, async send => {
      const { evaluate, click, reload, row } = pageTools(send);
      const measure = async scheme => {
        await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
        await reload();
        await click(`${row('heat')} .vam-outline-title`);
        await new Promise(resolve => setTimeout(resolve, 300));
        const ratios = await evaluate(CONTRAST_PROBE);
        const details = await evaluate(`(() => {
          const current = document.querySelector('.vam-outline-item[aria-current="true"]');
          const plain = document.querySelector('.vam-outline-item:not([aria-current="true"])');
          return {
            scheme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
            tiers: document.querySelectorAll('[data-relevance], .vam-relevance-tag').length,
            currentShadow: getComputedStyle(current).boxShadow, currentBg: getComputedStyle(current).backgroundColor, plainBg: getComputedStyle(plain).backgroundColor, currentWeight: getComputedStyle(current).fontWeight
          };
        })()`);
        return { ratios, details };
      };
      return { light: await measure('light'), dark: await measure('dark') };
    });
    for (const scheme of ['light', 'dark']) {
      const { ratios, details } = report[scheme];
      assert.equal(details.scheme, scheme, 'the emulated scheme took effect');
      console.log(`contrast ${scheme}: ${JSON.stringify(ratios)}`);
      for (const [name, value] of Object.entries(ratios)) {
        assert.notEqual(value, null, `${scheme}: ${name} exists in the demo`);
        const need = name === 'twist' || name === 'ideaCircle' ? 3 : 4.5;
        assert.ok(value >= need, `${scheme}: ${name} contrast ${value} must be >= ${need}`);
      }
      assert.equal(details.tiers, 0, `${scheme}: P1.10b: no card carries a relevance tier or tag`);
      assert.notEqual(details.currentShadow, 'none', `${scheme}: the current outline row keeps its inset bar`);
      assert.notEqual(details.currentBg, details.plainBg, `${scheme}: the current outline row keeps its own fill`);
      assert.equal(details.currentWeight, '600', `${scheme}: the current outline row is bold`);
    }
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

test('sharing viewer: marker text exists in every language, names and the "markers: {0}" label', () => {
  const markers = ['done', 'warning', 'star'];
  const everyUi = [...LANGUAGES.map(lang => text.shareViewerUiFor(lang)), ...Object.values(dictionaries.SHARE_VIEWER_UI_EXTRA)];
  assert.equal(everyUi.length, 6);
  for (const ui of everyUi) {
    assert.match(ui.markerLabel, /\{0\}/, `${ui.lang}.markerLabel`);
    assert.deepEqual(Object.keys(ui.markerNames).sort(), [...markers].sort(), ui.lang);
    for (const id of markers) assert.ok(ui.markerNames[id].trim(), `${ui.lang}.${id}`);
  }
  assert.equal(text.shareViewerUiFor('zh-TW').markerLabel, '標記：{0}');
  assert.equal(text.shareViewerUiFor('zh-TW').markerNames.done, '完成');
  assert.equal(text.shareViewerUiFor('en').markerNames.star, 'Star');
});

test('sharing viewer markers: cards and outline show aria-hidden symbols and a named label, and a hostile id draws nothing (headless Chrome)', async t => {
  const candidates = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].filter(Boolean);
  const chrome = candidates.find(file => fs.existsSync(file));
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-markers-'));
  try {
    const data = payload();
    data.nodes[0].markers = ['star', 'done', '<img src=x onerror="document.title=1">', 'Done', 'priority-2', 'future-x', 'flag-red', 'progress-50', '<b>x</b>'];
    data.nodes[1].markers = 'done';
    const out = path.join(directory, 'markers.html');
    fs.writeFileSync(out, html.renderShareHtml(data, text.shareViewerUiFor('zh-TW')));
    const rootId = data.nodes[0].id;
    const secondId = data.nodes[1].id;
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      return evaluate(`(() => {
        const card = document.querySelector('[data-node-id=${JSON.stringify(rootId)}]');
        const other = document.querySelector('[data-node-id=${JSON.stringify(secondId)}]');
        const row = document.querySelector('[data-outline-id=${JSON.stringify(rootId)}]');
        const marks = el => [...el.querySelectorAll('.vam-marker')].map(m => ({ text: m.textContent, hidden: m.getAttribute('aria-hidden'), tag: m.tagName }));
        return { card: marks(card), label: card.getAttribute('aria-label'), otherMarks: other ? other.querySelectorAll('.vam-marker').length : -1, otherLabel: other && other.getAttribute('aria-label'), row: marks(row), rowLabel: row.getAttribute('aria-label'), images: document.querySelectorAll('img[src="x"]').length, title: document.title };
      })()`);
    });
    // P1.10b: priority, flag and progress ids are unknown values now and draw nothing, like future-x.
    assert.deepEqual(plain(report.card.map(m => m.text)), ['✓', '★']);
    assert.ok(report.card.every(m => m.hidden === 'true'), 'symbols are aria-hidden');
    assert.match(report.label, /標記：完成、星號$/);
    assert.deepEqual(plain(report.row.map(m => m.text)), ['✓', '★']);
    assert.ok(report.row.every(m => m.hidden === 'true'));
    assert.match(report.rowLabel, /標記：完成、星號$/);
    assert.equal(report.otherMarks, 0, 'a non-list value draws nothing');
    assert.ok(!/標記/.test(report.otherLabel ?? ''), 'no marker text without markers');
    assert.equal(report.images, 0, 'a hostile id is never turned into markup');
    assert.notEqual(report.title, '1');
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

test('sharing viewer topic-color: colour text exists in every language, names and the "colour: {0}" label', () => {
  const colors = ['red', 'orange', 'yellow', 'green', 'blue', 'purple'];
  const everyUi = [...LANGUAGES.map(lang => text.shareViewerUiFor(lang)), ...Object.values(dictionaries.SHARE_VIEWER_UI_EXTRA)];
  assert.equal(everyUi.length, 6);
  for (const ui of everyUi) {
    assert.match(ui.colorLabel, /\{0\}/, `${ui.lang}.colorLabel`);
    assert.deepEqual(Object.keys(ui.colorNames).sort(), [...colors].sort(), ui.lang);
    for (const id of colors) assert.ok(ui.colorNames[id].trim(), `${ui.lang}.${id}`);
  }
  assert.equal(text.shareViewerUiFor('zh-TW').colorLabel, '顏色：{0}');
  assert.equal(text.shareViewerUiFor('zh-TW').colorNames.red, '紅色');
  assert.equal(text.shareViewerUiFor('en').colorNames.blue, 'Blue');
});

test('sharing viewer topic-color: a card carries data-topic-color and a named label, and a hostile or malformed value draws nothing (headless Chrome)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-topic-color-'));
  try {
    const data = payload();
    data.nodes[0].color = 'red';
    data.nodes[0].markers = ['done'];
    data.nodes[1].color = 'red; background:url(x)';
    data.nodes[2].color = 'Blue';
    data.nodes[3].color = ['green'];
    data.nodes[4].color = '<img src=x onerror="document.title=1">';
    const out = path.join(directory, 'color.html');
    fs.writeFileSync(out, html.renderShareHtml(data, text.shareViewerUiFor('zh-TW')));
    const ids = data.nodes.slice(0, 5).map(n => n.id);
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      return evaluate(`(() => {
        const card = id => document.querySelector('[data-node-id="' + id + '"]');
        return {
          cards: ${JSON.stringify(ids)}.map(id => ({ color: card(id)?.dataset.topicColor ?? null, label: card(id)?.getAttribute('aria-label') ?? null, style: card(id)?.getAttribute('style') })),
          images: document.querySelectorAll('img[src="x"]').length, title: document.title
        };
      })()`);
    });
    assert.equal(report.cards[0].color, 'red');
    assert.match(report.cards[0].label, /顏色：紅色/);
    assert.match(report.cards[0].label, /標記：完成/, 'colour and markers both stay in the name');
    for (const card of report.cards.slice(1)) {
      assert.equal(card.color, null, 'a value off the whitelist sets no attribute');
      assert.ok(!/顏色/.test(card.label ?? ''), 'no colour text without a colour');
      assert.ok(!/url\(x\)/.test(card.style ?? ''), 'a hostile value never reaches style');
    }
    assert.equal(report.images, 0);
    assert.notEqual(report.title, '1');
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

test('sharing viewer topic-style: whitelisted tokens set data attributes, tampered tokens set none, and the shell has no url( (headless Chrome)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-topic-style-'));
  try {
    const data = payload();
    data.nodes[0].style = ['bold', 'text-large', 'border-thick'];
    data.nodes[1].style = ['BOLD', 'text-huge', '"><script>document.title=1</script>', 3, 'line-thick'];
    data.nodes[2].style = ['bold', 'LINE-THICK', 'line-thick"><x'];
    const out = path.join(directory, 'style.html');
    const shell = html.renderShareHtml(data, text.shareViewerUiFor('en'));
    assert.ok(!shell.includes('url('), 'the shell never contains url(');
    fs.writeFileSync(out, shell);
    const ids = data.nodes.slice(0, 3).map(n => n.id);
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      return evaluate(`(() => {
        const card = id => document.querySelector('[data-node-id="' + id + '"]');
        return { cards: ${JSON.stringify(ids)}.map(id => ({ bold: card(id)?.dataset.topicStyleBold ?? null, size: card(id)?.dataset.topicStyleSize ?? null, border: card(id)?.dataset.topicStyleBorder ?? null })),
          thick: document.querySelectorAll('.vam-edge[data-line-thick]').length, title: document.title };
      })()`);
    });
    assert.deepEqual(report.cards[0], { bold: 'true', size: 'large', border: 'thick' });
    assert.deepEqual(report.cards[1], { bold: null, size: null, border: null });
    assert.deepEqual(report.cards[2], { bold: 'true', size: null, border: null }, 'a lone string counts as one token');
    assert.equal(report.thick, 1, 'only the child with the exact line-thick token gets a thick line; tampered tokens get none');
    assert.notEqual(report.title, '1');
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

test('sharing viewer topic-color contrast: card text on every colour meets WCAG AA in light and dark (headless Chrome; the colour rules come from styles.css)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-topic-color-contrast-'));
  try {
    const data = payload();
    ['red', 'orange', 'yellow', 'green', 'blue', 'purple'].forEach((color, i) => { data.nodes[i].color = color; });
    const out = path.join(directory, 'color.html');
    fs.writeFileSync(out, html.renderShareHtml(data, text.shareViewerUiFor('en')));
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 120000, async send => {
      const { evaluate, reload } = pageTools(send);
      const measure = async scheme => {
        await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
        await reload();
        const colored = await evaluate(`Array.from(document.querySelectorAll('.vam-node[data-topic-color]')).filter(e => e.getClientRects().length).map(e => e.dataset.topicColor)`);
        return { colored, ratios: await evaluate(CONTRAST_PROBE) };
      };
      return { light: await measure('light'), dark: await measure('dark') };
    });
    for (const scheme of ['light', 'dark']) {
      const { colored, ratios } = report[scheme];
      assert.ok(colored.length >= 3, `${scheme}: coloured cards are shown (${colored.join(',')})`);
      for (const name of ['cardTitle', 'cardSummary', 'collapse']) assert.ok(ratios[name] >= 4.5, `${scheme}: ${name} contrast ${ratios[name]} must be >= 4.5`);
    }
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

// topic-links P3: the viewer has its own http(s) check (no plugin import); it must agree with the plugin on the shared cases.
test('sharing viewer links: viewerLinkHref and normalizeTopicLink accept and refuse the same cases', () => {
  const cases = JSON.parse(read('tests/fixtures/topic-link-cases.json'));
  for (const bad of [...cases.rejected, 3, null, undefined, {}, [], ['https://example.com'], true]) {
    assert.equal(viewerDetail.viewerLinkHref(bad), null, `viewer refuses ${JSON.stringify(bad)?.slice(0, 40)}`);
    assert.equal(topicLinks.normalizeTopicLink(bad), null);
  }
  for (const [input, href] of cases.accepted) {
    assert.equal(viewerDetail.viewerLinkHref(input), href);
    assert.equal(topicLinks.normalizeTopicLink(input), href);
  }
  assert.deepEqual(plain(viewerDetail.viewerLinksOf(['javascript:x', 'https://a.example/p', 'HTTPS://A.example/p', 'https://b.example:81/'])), [{ href: 'https://a.example/p', host: 'a.example' }, { href: 'https://b.example:81/', host: 'b.example:81' }]);
  assert.deepEqual(plain(viewerDetail.viewerLinksOf('https://a.example/')), [], 'a non-list reads as nothing');
  assert.equal(viewerDetail.viewerLinksOf(Array.from({ length: 30 }, (_, i) => `https://e${i}.example/`)).length, 20);
});

test('sharing viewer links: linkRow builds anchors with rel/referrer, host as text, and nothing for tampered values', () => {
  const makeEl = tag => ({ tag, attrs: {}, children: [], className: '', textContent: '', setAttribute(k, v) { this.attrs[k] = v; }, append(...c) { this.children.push(...c); } });
  const doc = { createElement: makeEl };
  const ui = { linksLabel: 'Links: {0}', linkOpen: 'Open link: {0}' };
  assert.equal(viewerDetail.linkRow(doc, ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' \tjavascript:x', 'data:text/html,x', 3, null, 'https://u:p@h.example/', 'https://x.example/' + 'a'.repeat(2100)], ui), null);
  assert.equal(viewerDetail.linkRow(doc, undefined, ui), null);
  const row = viewerDetail.linkRow(doc, ['javascript:x', 'https://a.example/p?q=1', 'http://b.example:8080/'], ui);
  assert.equal(row.children.length, 2);
  const [first, second] = row.children;
  assert.equal(first.tag, 'a');
  assert.equal(first.attrs.href, 'https://a.example/p?q=1');
  assert.equal(first.attrs.target, '_blank');
  assert.equal(first.attrs.rel, 'noopener noreferrer');
  assert.equal(first.attrs.referrerpolicy, 'no-referrer');
  assert.equal(first.textContent, 'a.example');
  assert.equal(second.textContent, 'b.example:8080');
  assert.equal(row.attrs['aria-label'], 'Links: a.example, b.example:8080');
  assert.equal(first.attrs['aria-label'], 'Open link: a.example');
});

test('sharing viewer links: link text exists in every language and the viewer imports no new module', () => {
  for (const lang of ['en', 'zh-TW', 'zh-CN', 'ja', 'ko', 'es']) {
    const ui = text.shareViewerUiFor(lang) ?? dictionaries.SHARE_VIEWER_UI_EXTRA[lang];
    assert.match(ui.linksLabel, /\{0\}/, `${lang}.linksLabel`);
    assert.match(ui.linkOpen, /\{0\}/, `${lang}.linkOpen`);
  }
  assert.equal(text.shareViewerUiFor('zh-TW').linksLabel, '網址：{0}');
  assert.equal(/from\s+["'][^"']*topic-links["']/.test(read('experiences/sharing/viewer/detail.ts') + read('experiences/sharing/viewer/main.ts')), false, 'the viewer sources do not import topic-links');
});

test('sharing viewer card-height: a short card keeps its title and loses the summary first, with a cover in between (headless Chrome, flex shrink order)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-card-height-'));
  try {
    const data = payload();
    data.nodes[0].height = 80;
    data.nodes[0].title = 'Short title';
    data.nodes[0].summary = 'A long summary that needs several lines of the card to be shown completely, one two three four five six seven eight nine ten eleven twelve.';
    const out = path.join(directory, 'height.html');
    fs.writeFileSync(out, html.renderShareHtml(data, text.shareViewerUiFor('en')));
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      return evaluate(`(() => {
        const card = document.querySelector('[data-node-id="${data.nodes[0].id}"]');
        const size = el => ({ h: el.offsetHeight, scroll: el.scrollHeight });
        const before = { title: size(card.querySelector('h3')), summary: size(card.querySelector('p')) };
        // The plugin draws a cover frame between title and summary; the viewer has none, so stand one in to check the order.
        const cover = document.createElement('div');
        cover.className = 'vam-card-cover';
        cover.style.height = '96px';
        card.querySelector('h3').after(cover);
        return { clipped: card.classList.contains('is-clipped'), cardHeight: card.offsetHeight, before, title: size(card.querySelector('h3')), summary: size(card.querySelector('p')), cover: size(cover), fade: getComputedStyle(card.querySelector('.vam-card-fade')).display, more: getComputedStyle(card.querySelector('.vam-card-more')).display };
      })()`);
    });
    assert.equal(report.clipped, true);
    assert.equal(report.cardHeight, 80);
    assert.equal(report.before.summary.h, 0, 'the summary is the first to shrink, down to nothing');
    console.log(JSON.stringify(report)); // At the 80px minimum the header and padding leave about one line, so the title may be partly cut, but it is the last thing to go.
    assert.ok(report.before.title.h > 0, 'the title is still visible');
    // A real cover frame is 96px: at 80px the header and the title leave no room for it, so the cover goes to nothing before the title gives up anything.
    assert.equal(report.cover.h, 0, 'the cover shrinks before the title');
    assert.ok(report.title.h > 0, 'the title is still visible with a cover present');
    assert.equal(report.summary.h, 0);
    assert.notEqual(report.fade, 'none');
    assert.notEqual(report.more, 'none');
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

test('sharing viewer text-then-topic: topics after a text block hang from it, clear of it on open, fold and Auto layout (headless Chrome)', async t => {
  const candidates = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].filter(Boolean);
  const chrome = candidates.find(file => fs.existsSync(file));
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-after-'));
  try {
    const data = levelOnePayload();
    // heat has a text block with two topics after it (and a child of the first), plus its two ordinary children.
    const base = { x: 0, y: 0, collapsed: false, status: 'idea', summary: '' };
    // A second block on the same topic has no topic after it, but must not be left for the followers to land on.
    data.textNodes = [
      { id: 'lead', parentId: 'heat', text: 'A lead-in note that is fairly long for a block', x: 600, y: 80 },
      { id: 'aside', parentId: 'heat', text: 'An aside that follows no topic', x: 600, y: 140 }
    ];
    data.nodes.push(
      // Folded as saved (the viewer used to fold it by opening at level 1): the test opens it by hand.
      { ...base, id: 'after1', parentId: 'heat', afterTextId: 'lead', title: 'After one', collapsed: true },
      { ...base, id: 'after2', parentId: 'heat', afterTextId: 'lead', title: 'After two' },
      { ...base, id: 'after1kid', parentId: 'after1', title: 'After one child' },
      // A link to a block on another parent is ignored: this one stays an ordinary child of heat.
      { ...base, id: 'stray', parentId: 'heat', afterTextId: 'lead-on-water', title: 'Stray' }
    );
    const source = path.join(directory, 'payload.json');
    fs.writeFileSync(source, JSON.stringify(data));
    const out = path.join(directory, 'after.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en', '--payload', source], { cwd: root });
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const snapshot = `(() => {
        const box = e => ({ x: e.offsetLeft, y: e.offsetTop, w: e.offsetWidth, h: e.offsetHeight });
        const cards = Object.fromEntries([...document.querySelectorAll('.vam-node')].map(c => [c.dataset.nodeId, box(c)]));
        const texts = [...document.querySelectorAll('.vam-text-node')].map(box);
        const rects = [...Object.entries(cards).map(([id, r]) => ({ id, ...r })), ...texts.map((r, i) => ({ id: 'text' + i, ...r }))];
        const hits = [];
        rects.forEach((a, i) => rects.slice(i + 1).forEach(b => { if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) hits.push(a.id + '/' + b.id); }));
        const edges = [...document.querySelectorAll('.vam-edge')].map(p => p.getAttribute('d'));
        return { cards, texts, hits, edges };
      })()`;
      await wait(600);
      await evaluate(`document.querySelector('[data-node-id="heat"] .vam-collapse-button')?.click()`);
      await wait(300);
      await evaluate(`document.querySelector('[data-node-id="after1"] .vam-collapse-button')?.click()`);
      await wait(300);
      const opened = await evaluate(snapshot);
      await evaluate(`document.querySelector('.vam-layout-button').click()`);
      await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(b => b.textContent === 'Auto layout')?.click()`);
      await wait(300);
      const auto = await evaluate(snapshot);
      await evaluate(`document.querySelector('[data-node-id="heat"] .vam-collapse-button')?.click()`);
      await wait(300);
      const folded = await evaluate(snapshot);
      return { opened, auto, folded };
    });
    for (const [name, shot] of [['open', report.opened], ['Auto layout', report.auto]]) {
      assert.equal(shot.texts.length, 2, `${name}: both blocks are drawn`);
      const text = shot.texts[0];
      assert.deepEqual(shot.hits, [], `${name}: nothing overlaps`);
      for (const id of ['after1', 'after2']) {
        assert.ok(shot.cards[id].x >= text.x + text.w, `${name}: ${id} sits after the block (x ${shot.cards[id].x} vs block end ${text.x + text.w})`);
        assert.ok(shot.edges.some(d => d.startsWith(`M ${text.x + text.w} `)), `${name}: a line leaves the block`);
      }
      assert.ok(shot.cards.after1kid.x > shot.cards.after1.x, `${name}: the child of a follower is further right`);
      assert.ok(Math.abs(shot.cards.stray.x - shot.cards.maillard.x) < 1, `${name}: the stray is in the column of heat's other children`);
    }
    assert.equal(report.folded.texts.length, 0, 'folding heat hides the block');
    assert.equal(report.folded.cards.after1, undefined, 'and the topics after it');
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

// ---- share-match-map P2: the viewer draws the map as it was saved (annotated pictures, anchors, covers, saved places and folds).
const imageData = load('experiences/sharing/viewer/image-data.ts');
const zlib = require('node:zlib');

/** A real PNG of the given size and colour as a data URI (no file, no network). */
function pngDataUri(width, height, [r, g, b]) {
  const chunk = (type, body) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(body.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type), body])));
    return Buffer.concat([head, Buffer.from(type), body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat())]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString('base64')}`;
}
const NODE_BASE = { collapsed: false, status: 'idea', summary: '' };
/** A map with a picture in the middle, three topics in a ring around it (saved places), and a folded topic whose children carry stale places on top of it. */
function ringPayload() {
  const data = payload();
  data.assets = { chart: pngDataUri(4, 3, [200, 120, 80]) };
  data.nodes = [
    { ...NODE_BASE, id: 't1', parentId: null, x: 60, y: 420, title: 'Left cut', collapsed: true },
    { ...NODE_BASE, id: 't2', parentId: null, x: 1000, y: 420, title: 'Right cut' },
    { ...NODE_BASE, id: 't3', parentId: null, x: 640, y: 60, title: 'Top cut' },
    { ...NODE_BASE, id: 'c1', parentId: 't1', x: 60, y: 420, title: 'Child one' },
    { ...NODE_BASE, id: 'c2', parentId: 't1', x: 60, y: 420, title: 'Child two' }
  ];
  data.images = [
    {
      id: 'img1', x: 500, y: 400, w: 400, h: 300, asset: 'chart', note: 'Beef chart',
      anchors: [{ id: 'a1', x: 0.2, y: 0.5 }, { id: 'a2', x: 0.8, y: 0.5 }, { id: 'a3', x: 0.5, y: 0.1 }, { id: 'a4', x: 0.5, y: 0.9, note: 'Fat <b>x</b>' }],
      links: [{ anchor: 'a1', topic: 't1', ring: true }, { anchor: 'a2', topic: 't2', ring: true }, { anchor: 'a3', topic: 't3', ring: true }]
    }
  ];
  return data;
}
const pageOf = async (directory, data, name = 'page') => {
  const out = path.join(directory, `${name}.html`);
  fs.writeFileSync(out, html.renderShareHtml(data, text.shareViewerUiFor('en')));
  return pathToFileURL(out).href;
};
const withChrome = async (t, prefix, run) => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    await run(chrome, directory);
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
};
/** In-page: every drawn card and picture as a box, and the pairs that overlap. */
const BOXES = `(() => {
  const box = e => ({ x: e.offsetLeft, y: e.offsetTop, w: e.offsetWidth, h: e.offsetHeight });
  const cards = Object.fromEntries([...document.querySelectorAll('.vam-node')].map(c => [c.dataset.nodeId, box(c)]));
  const pictures = Object.fromEntries([...document.querySelectorAll('.vam-canvas-image')].map(c => [c.dataset.itemId, box(c)]));
  const rects = [...Object.entries(cards), ...Object.entries(pictures)].map(([id, r]) => ({ id, ...r }));
  const hits = [];
  rects.forEach((a, i) => rects.slice(i + 1).forEach(b => { if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) hits.push(a.id + '/' + b.id); }));
  return { cards, pictures, hits };
})()`;

test('sharing viewer images: image-data keeps only what a viewer may draw (assets, frame, size, position, anchors, links)', () => {
  const good = pngDataUri(2, 1, [1, 2, 3]);
  const assets = { ok: good, web: 'https://example.com/x.png', script: 'javascript:alert(1)', text: 'data:text/html,<b>x</b>', number: 5 };
  assert.equal(imageData.assetSource(assets, 'ok'), good);
  for (const key of ['web', 'script', 'text', 'number', 'absent', '__proto__', 'toString', null, 7]) assert.equal(imageData.assetSource(assets, key), undefined, String(key));
  // Cover: asset must be a data:image entry; a look that is not valid becomes the default look (frame -> whole picture).
  assert.equal(imageData.readCover({ asset: 'web' }, assets), undefined);
  assert.equal(imageData.readCover(null, assets), undefined);
  assert.deepEqual(plain(imageData.readCover({ asset: 'ok' }, assets)), { asset: 'ok', src: good, frame: null, size: 1, position: 'top' });
  assert.deepEqual(plain(imageData.readCover({ asset: 'ok', frame: [0.1, 0.2, 0.5, 0.6], size: 0.5, position: 'left' }, assets)), { asset: 'ok', src: good, frame: { x: 0.1, y: 0.2, w: 0.5, h: 0.6 }, size: 0.5, position: 'left' });
  for (const frame of [[2, 2, 5, 5], [0, 0, 0, 1], [0.6, 0, 0.6, 1], [-0.1, 0, 0.5, 0.5], [0, 0, 1], ['0', 0, 1, 1], [null, 0, 1, 1], [NaN, 0, 1, 1], 'x', {}]) assert.equal(imageData.readCover({ asset: 'ok', frame }, assets).frame, null, JSON.stringify(frame));
  for (const size of [0.1, 1.5, NaN, '0.5', null]) assert.equal(imageData.readCover({ asset: 'ok', size }, assets).size, 1, String(size));
  for (const position of ['top', 'weird', 5, null]) assert.equal(imageData.readCover({ asset: 'ok', position }, assets).position, 'top', String(position));
  // Images: bad numbers drop the picture or the anchor, positions are clamped, links need both ends.
  const topics = new Set(['t1', 't2']);
  const read = raw => plain(imageData.readImages(raw, topics, assets));
  assert.deepEqual(read(undefined), []);
  assert.deepEqual(read({}), []);
  const base = { id: 'p', x: 1, y: 2, w: 100, h: 50, anchors: [] };
  assert.equal(read([{ ...base, x: null }, { ...base, w: 0 }, { ...base, h: -5 }, { ...base, y: '2' }, { ...base, id: '' }, { ...base, x: 1e9 }, null, 'x']).length, 0);
  assert.equal(read([base, base]).length, 1, 'a repeated id is drawn once');
  const [image] = read([{ ...base, asset: 'web', note: '  <img src=x onerror=1>\n two ', anchors: [
    { id: 'a1', x: 0.25, y: 0.75, note: 'N' }, { id: 'a2', x: 5, y: -3 }, { id: 'a3', x: null, y: 0.5 }, { id: 'a4', x: 'x', y: 1 }, { id: 'a1', x: 0.1, y: 0.1 }, { id: '', x: 0, y: 0 }
  ], links: [
    { anchor: 'a1', topic: 't1', ring: true }, { anchor: 'a1', topic: 't1' }, { anchor: 'a2', topic: 'gone' }, { anchor: 'gone', topic: 't2' }, { anchor: 'a3', topic: 't2' }, { anchor: 'a2', topic: 't2', ring: 'yes' }, 'x'
  ] }]);
  assert.equal(image.src, undefined, 'a web address is not a picture');
  assert.equal(image.note, '<img src=x onerror=1> two', 'the note stays a plain string');
  assert.deepEqual(image.anchors.map(a => [a.id, a.x, a.y, a.linked]), [['a1', 0.25, 0.75, true], ['a2', 1, 0, true]]);
  assert.deepEqual(image.links, [{ anchor: 'a1', topic: 't1', ring: true, description: '' }, { anchor: 'a2', topic: 't2', ring: false, description: '' }]);
  assert.equal(image.free, false, 'an image the file does not mark free is annotated, whatever it holds');
  assert.equal(read([{ ...base, free: true }])[0].free, true);
  for (const free of [1, 'true', {}, null]) assert.equal(read([{ ...base, free }])[0].free, false, `free must be exactly true: ${JSON.stringify(free)}`);
  assert.equal(read([{ ...base, asset: 'web' }])[0].free, false, 'an old picture with no anchors, links or note stays annotated');
});

test('sharing viewer images: a root topic is kept only when it is a topic of the file, not free, and not already a picture\'s; anything else leaves an ordinary picture', () => {
  const topics = new Set(['t1', 't2', 'root']);
  const read = raw => plain(imageData.readImages(raw, topics, {}));
  const base = { id: 'p', x: 1, y: 2, w: 100, h: 50, anchors: [] };
  assert.equal(read([{ ...base, topic: 'root' }])[0].topic, 'root', 'a valid root is kept');
  assert.equal(read([base])[0].topic, undefined, 'an old payload without topic reads as before');
  for (const topic of ['ghost', '', 7, null, {}, ['root'], true, '__proto__', 'toString']) {
    const [image] = read([{ ...base, topic }]);
    assert.equal(image.topic, undefined, `dropped: ${JSON.stringify(topic)}`);
    assert.equal(image.free, false, 'the picture is shown as an ordinary annotated one (the old bar)');
    assert.equal(image.id, 'p');
  }
  assert.deepEqual(read([{ ...base, id: 'a', topic: 'root' }, { ...base, id: 'b', topic: 'root' }, { ...base, id: 'c', topic: 't1' }]).map(i => [i.id, i.topic]), [['a', 'root'], ['b', undefined], ['c', 't1']], 'a topic names one picture: the first');
  assert.equal(read([{ ...base, free: true, topic: 'root' }])[0].topic, undefined, 'a free picture has no root');
  assert.deepEqual(read([{ ...base, id: 'f', free: true, topic: 'root' }, { ...base, id: 'g', topic: 'root' }]).map(i => i.topic), [undefined, 'root'], 'a dropped claim does not take the topic from a later picture');
  assert.deepEqual(read([{ ...base, id: 'a', topic: 'root' }, { ...base, id: 'a', topic: 't1' }]).map(i => i.topic), ['root'], 'a repeated picture id does not take another topic');
});

/** A picture 720 wide that is the root topic `rt` (a part with an anchor each side, one part without an anchor), under a parent topic `up`. */
function rootedPayload() {
  const data = payload();
  data.assets = { chart: pngDataUri(4, 3, [200, 120, 80]) };
  data.nodes = [
    { ...NODE_BASE, id: 'up', parentId: null, x: 60, y: 100, title: 'Upper topic' },
    { ...NODE_BASE, id: 'rt', parentId: 'up', x: 400, y: 100, title: 'Chart root' },
    { ...NODE_BASE, id: 'p1', parentId: 'rt', x: 60, y: 500, title: 'Left part' },
    { ...NODE_BASE, id: 'p2', parentId: 'rt', x: 600, y: 900, title: 'Loose part' },
    { ...NODE_BASE, id: 'p3', parentId: 'rt', x: 1300, y: 500, title: 'Right part' }
  ];
  data.images = [{
    id: 'img1', x: 500, y: 400, w: 720, h: 480, asset: 'chart', note: 'Beef chart', topic: 'rt',
    anchors: [{ id: 'a1', x: 0.1, y: 0.5 }, { id: 'a3', x: 0.9, y: 0.5 }],
    links: [{ anchor: 'a1', topic: 'p1', ring: true }, { anchor: 'a3', topic: 'p3', ring: true }]
  }];
  return data;
}
const ROOTED_STATE = `(() => {
  const box = e => e && ({ x: e.offsetLeft, y: e.offsetTop, w: e.offsetWidth, h: e.offsetHeight });
  const pic = document.querySelector('.vam-canvas-image');
  const num = d => (d.match(/-?\\d+(?:\\.\\d+)?/g) || []).map(Number);
  return {
    bar: box(document.querySelector('[data-node-id="rt"]')),
    picture: box(pic),
    oldBar: document.querySelectorAll('.vam-annotated-bar').length,
    parts: Object.fromEntries(['p1', 'p2', 'p3'].map(id => [id, box(document.querySelector('[data-node-id="' + id + '"]'))])),
    dashed: [...document.querySelectorAll('.vam-image-part-line')].map(p => num(p.getAttribute('d'))),
    edges: document.querySelectorAll('.vam-edges path.vam-edge').length,
    anchorLines: document.querySelectorAll('.vam-anchor-line').length,
    barClass: document.querySelector('[data-node-id="rt"]').className,
    title: document.querySelector('[data-node-id="rt"] .vam-card-title').textContent,
    zoom: Number(/scale\\(([^)]+)\\)/.exec(document.querySelector('.vam-stage').style.transform)?.[1] ?? 1)
  };
})()`;
const ROOTED_COLOURS = `(() => {
  const parse = value => { const p = (/\\(([^)]+)\\)/.exec(value)?.[1] ?? '').split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const card = document.querySelector('[data-node-id="rt"]');
  let under = { r: 255, g: 255, b: 255, a: 1 };
  for (let e = document.querySelector('.vam-viewport'); e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c.a > 0) { under = c; break; } }
  const bg = parse(getComputedStyle(card).backgroundColor);
  const back = { r: bg.r * bg.a + under.r * (1 - bg.a), g: bg.g * bg.a + under.g * (1 - bg.a), b: bg.b * bg.a + under.b * (1 - bg.a) };
  const ratio = (fore, base) => { const x = lum(fore), y = lum(base); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const read = selector => ratio(parse(getComputedStyle(card.querySelector(selector)).color), back);
  return { title: read('.vam-card-title'), count: read('.vam-annotated-count'), bg: getComputedStyle(card).backgroundColor, dark: matchMedia('(prefers-color-scheme: dark)').matches };
})()`;

test('sharing viewer image root: the bar is as wide as the picture and stands on its edge; no old bar; lines; fold; note; drag; both colour schemes (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-imgroot-', async (chrome, directory) => {
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, rootedPayload()), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const mouse = async (type, x, y) => send('Input.dispatchMouseEvent', type === 'mouseMoved' ? { type, x, y } : { type, x, y, button: 'left', clickCount: 1 });
      const result = {};
      await wait(600);
      result.opened = await evaluate(ROOTED_STATE);
      result.light = await evaluate(ROOTED_COLOURS);
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
      await wait(200);
      result.dark = await evaluate(ROOTED_COLOURS);
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
      // Selecting the root opens its note in the side panel (a press that does not move).
      const centre = await evaluate(`(() => { const r = document.querySelector('[data-node-id="rt"] .vam-card-title').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
      await mouse('mouseMoved', centre.x, centre.y); await mouse('mousePressed', centre.x, centre.y); await mouse('mouseReleased', centre.x, centre.y);
      await wait(300);
      result.panel = await evaluate(`({ hidden: document.querySelector('.vam-inspector').hidden, title: document.querySelector('.vam-inspector h3')?.textContent ?? null, selected: document.querySelector('[data-node-id="rt"]').classList.contains('is-selected') })`);
      // Dragging the bar moves the picture and the parts with it (the panel opening may have moved the view: find the bar again).
      const grip = await evaluate(`(() => { const r = document.querySelector('[data-node-id="rt"] .vam-card-title').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
      await mouse('mouseMoved', grip.x, grip.y); await mouse('mousePressed', grip.x, grip.y);
      // The first steps stay inside the bar (the card takes the pointer once the press has moved a few pixels), then it goes down.
      for (const [x, y] of [[10, 0], [30, 0], [60, 0], [60, 30], [60, 60]]) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: grip.x + x, y: grip.y + y, button: 'left' });
      await mouse('mouseReleased', grip.x + 60, grip.y + 60);
      await wait(300);
      result.dragged = await evaluate(ROOTED_STATE);
      // Folding the root hides the parts and their lines and keeps the picture.
      await evaluate(`document.querySelector('[data-node-id="rt"] .vam-collapse-button').click()`);
      await wait(400);
      result.folded = await evaluate(`({ nodes: [...document.querySelectorAll('.vam-node')].map(n => n.dataset.nodeId).sort(), picture: !!document.querySelector('.vam-canvas-image'), bar: !!document.querySelector('[data-node-id="rt"]'), dashed: document.querySelectorAll('.vam-image-part-line').length, edges: document.querySelectorAll('.vam-edges path.vam-edge').length, anchorLines: document.querySelectorAll('.vam-anchor-line').length })`);
      return result;
    });
    const { opened } = report;
    // The bar: as wide as the 720 px picture, 44 px high, flush on its top edge; no old bar.
    assert.deepEqual(plain({ x: opened.bar.x, w: opened.bar.w, h: opened.bar.h, bottom: opened.bar.y + opened.bar.h }), { x: 500, w: 720, h: 44, bottom: 400 });
    assert.deepEqual(plain({ x: opened.picture.x, y: opened.picture.y, w: opened.picture.w, h: opened.picture.h }), { x: 500, y: 400, w: 720, h: 480 });
    assert.match(opened.barClass, /is-image-root/);
    assert.equal(opened.title, 'Chart root');
    assert.equal(opened.oldBar, 0, 'the picture has no annotation bar of its own');
    // Lines: one dashed line (the part without an anchor) from the middle of the lower edge; two anchor lines; one tree line (the root's parent); none for the anchored parts.
    assert.equal(opened.dashed.length, 1);
    assert.ok(Math.abs(opened.dashed[0][0] - (500 + 360)) <= 0.5 && Math.abs(opened.dashed[0][1] - (400 + 480)) <= 0.5, `the dashed line starts at the middle of the lower edge: ${opened.dashed[0].slice(0, 2)}`);
    assert.equal(opened.anchorLines, 2);
    assert.equal(opened.edges, 2, 'the root\'s parent line and the one dashed line; no tree line to a part that has an anchor');
    // Both colour schemes keep the bar readable.
    assert.equal(report.light.dark, false);
    assert.equal(report.dark.dark, true);
    for (const scheme of ['light', 'dark']) for (const name of ['title', 'count']) assert.ok(report[scheme][name] >= 4.5, `${scheme} ${name} contrast ${report[scheme][name]} (card ${report[scheme].bg})`);
    // Selecting the root opens its note.
    assert.equal(report.panel.hidden, false);
    assert.equal(report.panel.title, 'Chart root');
    assert.equal(report.panel.selected, true);
    // Dragging the bar: the picture and the parts move by the same distance, the bar stays on the picture.
    const { dragged } = report;
    const dx = dragged.picture.x - opened.picture.x, dy = dragged.picture.y - opened.picture.y;
    assert.ok(dx > 20 && dy > 10, `the picture moved (${dx}, ${dy})`);
    assert.deepEqual(plain([dragged.bar.x - opened.bar.x, dragged.bar.y - opened.bar.y]), [dx, dy], 'the bar moves with the picture');
    assert.deepEqual(plain([dragged.bar.w, dragged.bar.h, dragged.bar.y + dragged.bar.h]), [720, 44, dragged.picture.y], 'and stays flush on its top edge');
    for (const id of ['p1', 'p2', 'p3']) assert.deepEqual(plain([dragged.parts[id].x - opened.parts[id].x, dragged.parts[id].y - opened.parts[id].y]), [dx, dy], `${id} moves with the picture`);
    assert.equal(dragged.dashed.length, 1);
    assert.ok(Math.abs(dragged.dashed[0][0] - (dragged.picture.x + 360)) <= 0.5, 'the dashed line follows the picture');
    // Folding the root: parts and their lines go, the picture, the bar and the root's own parent line stay.
    assert.deepEqual(report.folded.nodes, ['rt', 'up']);
    assert.equal(report.folded.picture, true);
    assert.deepEqual(plain([report.folded.dashed, report.folded.anchorLines, report.folded.edges]), [0, 0, 1]);
  });
});

/** The rooted payload plus an inner picture: its root `ir` hangs under the part `p3` of the outer picture; it has a part `q1` (with an anchor) and `q2` (none). `side` is an unrelated card. */
function nestedPayload() {
  const data = rootedPayload();
  data.nodes.push(
    { ...NODE_BASE, id: 'ir', parentId: 'p3', x: 1700, y: 556, title: 'Inner root' },
    { ...NODE_BASE, id: 'q1', parentId: 'ir', x: 2300, y: 600, title: 'Inner part' },
    { ...NODE_BASE, id: 'q2', parentId: 'ir', x: 2300, y: 900, title: 'Inner loose' },
    { ...NODE_BASE, id: 'side', parentId: 'up', x: 60, y: 1300, title: 'Side topic' }
  );
  data.images.push({ id: 'img2', x: 1700, y: 600, w: 400, h: 300, asset: 'chart', note: 'Inner', topic: 'ir', anchors: [{ id: 'b1', x: 0.5, y: 0.5 }], links: [{ anchor: 'b1', topic: 'q1', ring: true }] });
  return data;
}
const NESTED_STATE = `(() => {
  const box = e => e && [e.offsetLeft, e.offsetTop];
  const pics = [...document.querySelectorAll('.vam-canvas-image')].map(e => box(e));
  return { pics, nodes: Object.fromEntries(['up', 'rt', 'p1', 'p2', 'p3', 'ir', 'q1', 'q2', 'side'].map(id => [id, box(document.querySelector('[data-node-id="' + id + '"]'))])),
    dashed: [...document.querySelectorAll('.vam-image-part-line')].map(p => (p.getAttribute('d').match(/-?\\d+(?:\\.\\d+)?/g) || []).slice(0, 2).map(Number)),
    nan: [...document.querySelectorAll('.vam-edges path, .vam-anchor-line')].filter(p => /NaN|undefined/.test(p.getAttribute('d') || '')).length };
})()`;

test('sharing viewer nested pictures: dragging the outer bar takes the inner picture, its root and parts; a card with the inner root below it moves alone (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-nested-', async (chrome, directory) => {
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, nestedPayload()), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const result = {};
      const drag = async selector => {
        const grip = await evaluate(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: grip.x, y: grip.y });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: grip.x, y: grip.y, button: 'left', clickCount: 1 });
        for (const [x, y] of [[10, 0], [30, 0], [60, 0], [60, 30], [60, 60]]) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: grip.x + x, y: grip.y + y, button: 'left' });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: grip.x + 60, y: grip.y + 60, button: 'left', clickCount: 1 });
        await wait(300);
      };
      await wait(600);
      result.opened = await evaluate(NESTED_STATE);
      await drag('[data-node-id="rt"] .vam-card-title');
      result.afterBar = await evaluate(NESTED_STATE);
      await drag('[data-node-id="p3"] .vam-card-title');
      result.afterCard = await evaluate(NESTED_STATE);
      return result;
    });
    const { opened, afterBar, afterCard } = report;
    assert.equal(opened.pics.length, 2);
    const shift = (a, b) => plain([b[0] - a[0], b[1] - a[1]]);
    const [dx, dy] = shift(opened.nodes.rt, afterBar.nodes.rt);
    assert.ok(dx > 20 && dy > 10, `the outer bar moved (${dx}, ${dy})`);
    for (const id of ['p1', 'p2', 'p3', 'ir', 'q1', 'q2']) assert.deepEqual(shift(opened.nodes[id], afterBar.nodes[id]), [dx, dy], `${id} moves with the outer picture`);
    for (const i of [0, 1]) assert.deepEqual(shift(opened.pics[i], afterBar.pics[i]), [dx, dy], `picture ${i} moves`);
    for (const id of ['up', 'side']) assert.deepEqual(afterBar.nodes[id], opened.nodes[id], `${id} stays`);
    assert.equal(afterBar.dashed.length, opened.dashed.length);
    assert.equal(afterBar.nan, 0);
    // A card with the inner root below it moves alone: neither the inner picture nor its root follows.
    const [cx, cy] = shift(afterBar.nodes.p3, afterCard.nodes.p3);
    assert.ok(cx > 20 && cy > 10, `the part moved (${cx}, ${cy})`);
    assert.deepEqual(afterCard.pics, afterBar.pics, 'no picture moves with a plain card');
    for (const id of ['rt', 'p1', 'p2', 'ir', 'q1', 'q2', 'side', 'up']) assert.deepEqual(afterCard.nodes[id], afterBar.nodes[id], `${id} stays`);
  });
});

// A one-line title must show its whole line (descenders, Chinese glyphs): the box is at least as high as the line and nothing is hidden below it.
const TITLE_FIT = `(() => {
  const title = document.querySelector('.vam-node.is-image-root > .vam-card-title');
  const style = getComputedStyle(title);
  const lineHeight = parseFloat(style.lineHeight);
  const card = title.parentElement.getBoundingClientRect();
  const rect = title.getBoundingClientRect();
  return { box: rect.height, client: title.clientHeight, scroll: title.scrollHeight, lineHeight, inside: rect.top >= card.top - 0.5 && rect.bottom <= card.bottom + 0.5, display: style.display, ellipsis: style.textOverflow, wrap: style.whiteSpace };
})()`;
// In-page: where the folded-root button and the edge entry are, against the bar (screen pixels; `scale` is the stage's scale).
const BAR_PARTS = scale => `(() => {
  const bar = document.querySelector('.vam-node.is-image-root').getBoundingClientRect();
  const title = document.querySelector('.is-image-root > .vam-card-title').getBoundingClientRect();
  const fold = document.querySelector('.is-image-root .vam-collapse-button');
  const foldRect = fold.getBoundingClientRect();
  const pill = document.querySelector('.is-image-root .vam-card-edge-button').getBoundingClientRect();
  const s = ${scale};
  return { foldVisible: getComputedStyle(fold).visibility, foldInside: foldRect.left >= bar.left - 0.5 && foldRect.right <= bar.right + 0.5 && foldRect.top >= bar.top - 0.5 && foldRect.bottom <= bar.bottom + 0.5, titleEndsBeforeFold: title.right <= foldRect.left + 0.5,
    pillAbove: (bar.top - pill.top) / s, pillIntoBar: (pill.bottom - bar.top) / s, pillMiddle: ((pill.left + pill.right) / 2 - (bar.left + bar.right) / 2) / s, pillHeight: pill.height / s };
})()`;
const TITLE_FIT_MESSAGE = 'the title box shows the whole line (no clipping at the bottom)';

test('image root bar: the title is not clipped (viewer and map stylesheet, 100% / 63% / 30%), a folded root shows its Expand button, the edge entry stands in the ring margin above the bar (headless Chrome)', async t => {
  await withChrome(t, 'vam-imgroot-title-', async (chrome, directory) => {
    const viewer = await dumpDomLight(chrome, directory, await pageOf(directory, rootedPayload()), 60000, async send => {
      await new Promise(resolve => setTimeout(resolve, 600));
      return (await send('Runtime.evaluate', { returnByValue: true, expression: TITLE_FIT })).result.value;
    });
    // The map's own rules (styles.css) around a card built like the view builds it: .vam-view > .vam-node.is-image-root > h3.vam-card-title.
    const page = scale => `<!doctype html><meta charset="utf-8"><style>${read('styles.css')}</style><body style="font:15px sans-serif"><div class="vam-view"><div class="vam-viewport ${scale < 0.6 || scale === 0.63 ? 'is-zoom-overview' : ''}" style="--vam-zoom:${scale}"><div class="vam-stage" style="position:absolute;left:0;top:0;transform-origin:0 0;transform:scale(${scale})"><div class="vam-node is-image-root has-fold" data-topic-kind="atomic" style="left:20px;top:60px;width:720px;height:44px"><h3 class="vam-card-title">背部肌肉 gypsy Ägypten</h3><div class="vam-node-header"><button class="vam-collapse-button is-collapsed">Expand 12</button></div><div class="vam-card-edge is-edge-up"><button class="vam-card-edge-button vam-card-edge-add">＋ Topic card</button></div></div></div></div></div>`;
    const reports = {};
    for (const scale of [1, 0.63, 0.3]) {
      const file = path.join(directory, `map-${scale}.html`);
      fs.writeFileSync(file, page(scale));
      reports[scale] = await dumpDomLight(chrome, directory, pathToFileURL(file).href, 60000, async send => {
        await new Promise(resolve => setTimeout(resolve, 300));
        const evaluate = async expression => (await send('Runtime.evaluate', { returnByValue: true, expression })).result.value;
        return { ...(await evaluate(TITLE_FIT)), ...(await evaluate(BAR_PARTS(scale))) };
      });
    }
    for (const [name, report] of [['viewer', viewer], ['map 100%', reports[1]], ['map 63% (zoomed-out tier)', reports[0.63]], ['map 30% (zoomed-out tier)', reports[0.3]]]) {
      assert.ok(report.client >= report.lineHeight, `${name}: ${TITLE_FIT_MESSAGE} (box ${report.client} px, line ${report.lineHeight} px)`);
      assert.ok(report.inside, `${name}: the title stays inside the bar`);
      assert.ok(report.scroll <= report.client, `${name}: ${TITLE_FIT_MESSAGE} (content ${report.scroll} px in a box of ${report.client} px)`);
      assert.equal(report.wrap, 'nowrap', `${name}: one line`);
      assert.equal(report.ellipsis, 'ellipsis', `${name}: a long title ends in an ellipsis`);
    }
    // A folded root keeps its "Expand n" button in the bar at every zoom, including the overview, and the title ends before it.
    for (const scale of [1, 0.63, 0.3]) {
      const report = reports[scale];
      assert.equal(report.foldVisible, 'visible', `zoom ${scale}: the folded sign is shown`);
      assert.ok(report.foldInside, `zoom ${scale}: the folded sign is inside the bar`);
      assert.ok(report.titleEndsBeforeFold, `zoom ${scale}: the title does not run under the folded sign`);
    }
    // The edge entry stands above the bar, inside the 64 px ring margin (20 px free above the 44 px bar; it reaches 2 px into the bar's top border), centred on the bar (at 100%).
    const pill = reports[1];
    assert.ok(pill.pillAbove <= 20.5 && pill.pillIntoBar <= 2.5, `the entry stays inside the margin above the bar (${pill.pillAbove} px above, ${pill.pillIntoBar} px into it, ${pill.pillHeight} px high)`);
    assert.ok(Math.abs(pill.pillMiddle) <= 1, 'and is centred on the bar');
    // It keeps its own size when the map is zoomed out (an ordinary entry grows by 1/zoom), so it stays inside the margin at 63% and 30% too.
    for (const scale of [0.63, 0.3]) assert.ok(reports[scale].pillAbove <= 20.5, `zoom ${scale}: the entry stays inside the margin above the bar (${reports[scale].pillAbove} px above, ${reports[scale].pillHeight} px high)`);
  });
});

test('sharing viewer image root: a payload with an unknown root, a missing root or missing parts draws no broken link (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-imgroot-bad-', async (chrome, directory) => {
    const variants = {
      unknown: data => { data.images[0].topic = 'ghost'; },
      noRoot: data => { data.nodes = data.nodes.filter(node => node.id !== 'rt').map(node => (node.parentId === 'rt' ? { ...node, parentId: null } : node)); },
      noParts: data => { data.nodes = data.nodes.filter(node => !['p1', 'p2', 'p3'].includes(node.id)); },
      oldFile: data => { delete data.images[0].topic; }
    };
    for (const [name, change] of Object.entries(variants)) {
      const data = rootedPayload();
      change(data);
      const report = await dumpDomLight(chrome, directory, await pageOf(directory, data, name), 60000, async send => {
        await new Promise(resolve => setTimeout(resolve, 600));
        return (await send('Runtime.evaluate', { returnByValue: true, expression: `({ oldBar: document.querySelectorAll('.vam-annotated-bar').length, roots: document.querySelectorAll('.is-image-root').length, dashed: document.querySelectorAll('.vam-image-part-line').length, anchorLines: document.querySelectorAll('.vam-anchor-line').length, pictures: document.querySelectorAll('.vam-canvas-image').length, nan: [...document.querySelectorAll('.vam-edges path')].filter(p => /NaN|undefined/.test(p.getAttribute('d'))).length })` })).result.value;
      });
      const expected = { unknown: [1, 0, 0, 2], noRoot: [1, 0, 0, 2], noParts: [0, 1, 0, 0], oldFile: [1, 0, 0, 2] }[name];
      assert.deepEqual([report.oldBar, report.roots, report.dashed, report.anchorLines], expected, name);
      assert.deepEqual([report.pictures, report.nan], [1, 0], `${name}: the picture is drawn and no line is broken`);
    }
  });
});

// A .vam-view rule that declares nothing but --vam-* custom properties (the V3.3 design-token rule) is allowed through; decided by the rule's content, not by its selector text.
const onlyVamCustomProperties = rule => {
  const decls = rule.slice(rule.indexOf('{') + 1, rule.lastIndexOf('}')).split(';').map(item => item.trim()).filter(Boolean);
  return decls.length > 0 && decls.every(item => /^--vam-[a-z0-9-]+\s*:/.test(item));
};

test('sharing viewer images: the --vam-* only exception does not let an ordinary .vam-view declaration through', () => {
  assert.equal(onlyVamCustomProperties('.vam-view, .vam-stage { --vam-space-1: 4px; --vam-surface: var(--background-primary); }'), true);
  assert.equal(onlyVamCustomProperties('.vam-view, .vam-stage { --vam-space-1: 4px; color: red; }'), false);
  assert.equal(onlyVamCustomProperties('.vam-view { color: red; }'), false);
  assert.equal(onlyVamCustomProperties('.vam-view { --other-token: 1px; }'), false);
});

test('sharing viewer images: only the picture, bar and anchor rules of the map are taken from .vam-view; the viewer stylesheet lets a press pan', async () => {
  const tools = await cssTools;
  const styles = read('styles.css');
  const rules = tools.extractViewerRules(styles).flatMap(item => item.rules);
  const viewRules = rules.filter(rule => /^(?:\.theme-dark\s+)?\.vam-view\b/.test(rule));
  assert.ok(viewRules.length >= 10, 'the annotated image, bar and anchor rules are in');
  for (const rule of viewRules.filter(rule => !onlyVamCustomProperties(rule))) assert.match(rule, /^(?:\.theme-dark\s+)?\.vam-view\s+\.(?:vam-canvas-image|vam-annotated|vam-anchor)/, `an unrelated .vam-view rule was taken: ${rule.slice(0, 80)}`);
  for (const start of ['.vam-view .vam-canvas-image.is-annotated {', '.vam-view .vam-annotated-bar {', '.vam-view .vam-anchor {', '.vam-view .vam-anchor.is-linked {']) assert.ok(viewRules.some(rule => rule.startsWith(start)), `${start} must be taken`);
  // No rule that begins with another .vam-view descendant (placing mode, crosshair of the editor) is taken, and every card rule is still the same text.
  assert.ok(!rules.some(rule => /\.vam-view\s+\.is-placing/.test(rule)));
  // The one other .vam-view rule is the design-token rule (V3.3 P1.1): its .vam-stage selector is how the viewer gets the tokens.
  const css = read('experiences/sharing/viewer/viewer.css');
  assert.match(css, /\.vam-view \.vam-canvas-image \{[^}]*cursor: inherit/);
  assert.match(css, /\.vam-view \.vam-canvas-image img \{ pointer-events: none/);
  assert.equal(bundle.SHARE_VIEWER_CSS.includes('vam-anchor-line'), true);
});

test('sharing viewer images: new interface text exists in every language and the line rules are shared with the map view', () => {
  for (const lang of ['en', 'zh-TW', 'zh-CN', 'ja', 'ko', 'es']) {
    const ui = text.shareViewerUiFor(lang) ?? dictionaries.SHARE_VIEWER_UI_EXTRA[lang];
    const extra = dictionaries.SHARE_VIEWER_UI_EXTRA[lang] ?? ui;
    for (const source of [ui, extra]) {
      for (const key of ['annotatedImage', 'annotatedAnchors', 'anchorNamed', 'anchorUnnamed']) assert.ok(typeof source[key] === 'string' && source[key].trim(), `${lang}.${key}`);
      assert.match(source.annotatedAnchors, /\{0\}/, `${lang}.annotatedAnchors`);
      assert.match(source.anchorNamed, /\{0\}/, `${lang}.anchorNamed`);
    }
  }
  assert.equal(text.shareViewerUiFor('zh-TW').annotatedImage, '標註圖');
  // The tree-line rules (direction per branch, line kind, depth) live in one module that the map view imports, so the two cannot drift.
  const view = require('../support-view-source.cjs').viewSource();
  assert.match(view, /from "\.\/tree-edge-rules"/);
  for (const name of ['branchDirectionResolver', 'lineKind', 'depthOf']) {
    assert.equal(new RegExp(`^function ${name}\\b`, 'm').test(view), false, `${name} is no longer defined in view.ts`);
    assert.match(read('experiences/visual-map/tree-edge-rules.ts'), new RegExp(`export function ${name}\\b`));
  }
});

test('tree edge depth resolver shares a lazy index and preserves missing, text and cyclic parent rules', () => {
  const { depthOf, treeDepthResolver } = load('experiences/visual-map/tree-edge-rules.ts');
  const nodes = [
    { id: 'root', parentId: null },
    { id: 'child', parentId: 'root' },
    { id: 'text-child', parentId: 'child', afterTextId: 'text' },
    { id: 'orphan', parentId: 'missing' },
    { id: 'cycle-a', parentId: 'cycle-b' },
    { id: 'cycle-b', parentId: 'cycle-a', afterTextId: 'text' }
  ];
  const ids = [...nodes.map(n => n.id), 'missing'];
  const expected = ids.map(id => depthOf(nodes, id));
  const map = nodes.map.bind(nodes);
  let scans = 0;
  nodes.map = (...args) => { scans++; return map(...args); };
  const resolve = treeDepthResolver(nodes);
  assert.equal(scans, 0);
  for (let pass = 0; pass < 2; pass++) assert.deepEqual(ids.map(resolve), expected);
  assert.equal(scans, 1);
  const indexed = treeDepthResolver(nodes, new Map(nodes.map(n => [n.id, n])));
  const before = scans;
  assert.deepEqual(ids.map(indexed), expected);
  assert.equal(scans, before, 'viewer can reuse its existing node index');
});

test('sharing viewer images: a file with no pictures, covers or layout draws none of them (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-noimg-', async (chrome, directory) => {
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, payload()), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      return evaluate(`({ images: document.querySelectorAll('.vam-canvas-image').length, layer: document.querySelectorAll('.vam-canvas-items').length, covers: document.querySelectorAll('.vam-card-cover, .vam-card-side').length, lines: document.querySelectorAll('.vam-anchor-line').length, anchors: document.querySelectorAll('.vam-anchor').length, stage: document.querySelector('.vam-stage').className })`);
    });
    assert.deepEqual(report, { images: 0, layer: 0, covers: 0, lines: 0, anchors: 0, stage: 'vam-stage vam-view' });
  });
});

test('sharing viewer images: opening keeps every saved place and fold, draws the picture and anchors where the map does, and expanding does not stack cards (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-ring-', async (chrome, directory) => {
    const data = ringPayload();
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const result = {};
      await wait(500);
      result.opened = await evaluate(BOXES);
      result.t1 = await evaluate(`document.querySelector('[data-node-id="t1"]').getAttribute('aria-expanded')`);
      result.picture = await evaluate(`(() => { const el = document.querySelector('.vam-canvas-image'); const v = document.querySelector('.vam-viewport').getBoundingClientRect(); const r = el.getBoundingClientRect(); const bar = el.querySelector('.vam-annotated-bar').getBoundingClientRect(); const img = el.querySelector('img'); return { classes: el.className, role: el.getAttribute('role'), label: el.getAttribute('aria-label'), pill: el.querySelector('.vam-annotated-pill').textContent, note: el.querySelector('.vam-annotated-note').textContent, count: el.querySelector('.vam-annotated-count').textContent, src: img?.src.slice(0, 22), missing: el.classList.contains('is-missing'), inView: r.left >= v.left - 1 && r.right <= v.right + 1 && r.top >= v.top - 1 && r.bottom <= v.bottom + 1, barInView: bar.top >= v.top - 1, overStage: !!el.closest('.vam-stage.vam-view'), layerZ: getComputedStyle(el.parentElement).zIndex }; })()`);
      result.anchors = await evaluate(`[...document.querySelectorAll('.vam-anchor')].map(a => ({ id: a.dataset.anchorId, left: a.style.left, top: a.style.top, linked: a.classList.contains('is-linked'), label: a.getAttribute('aria-label'), tip: a.querySelector('.vam-anchor-tip-note')?.textContent ?? null, tipChildren: a.querySelector('.vam-anchor-tip-note')?.children.length ?? null, tag: a.tagName }))`);
      result.lines = await evaluate(`[...document.querySelectorAll('.vam-anchor-line')].map(p => p.getAttribute('d'))`);
      // A press on the picture pans the canvas (it is not an obstacle); a press on an anchor does not; the picture never moves.
      const centre = await evaluate(`(() => { const r = document.querySelector('.vam-canvas-image').getBoundingClientRect(); return { x: r.left + r.width * 0.35, y: r.top + r.height * 0.3 }; })()`);
      const drag = async from => {
        const before = await evaluate('document.querySelector(".vam-stage").style.transform');
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...from });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...from, button: 'left', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + 40, y: from.y + 25, button: 'left' });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: from.x + 40, y: from.y + 25, button: 'left', clickCount: 1 });
        return (await evaluate('document.querySelector(".vam-stage").style.transform')) !== before;
      };
      result.panFromPicture = await drag(centre);
      result.pictureAfterPan = await evaluate(`(() => { const e = document.querySelector('.vam-canvas-image'); return [e.offsetLeft, e.offsetTop]; })()`);
      const dot = await evaluate(`(() => { const r = document.querySelector('.vam-anchor[data-anchor-id="a4"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      result.panFromAnchor = await drag(dot);
      // Expand the folded topic: the arrangement of the map runs; nothing lands on anything else.
      await evaluate(`document.querySelector('[data-node-id="t1"] .vam-collapse-button').click()`);
      await wait(400);
      result.expanded = await evaluate(BOXES);
      result.lineCountAfter = await evaluate(`document.querySelectorAll('.vam-anchor-line').length`);
      return result;
    });
    // Opening: nothing was arranged or folded; offsetLeft/Top are the saved x/y.
    for (const node of data.nodes.filter(node => !['c1', 'c2'].includes(node.id))) assert.deepEqual(plain({ x: report.opened.cards[node.id].x, y: report.opened.cards[node.id].y }), { x: node.x, y: node.y }, `${node.id} stays where it was saved`);
    assert.deepEqual(Object.keys(report.opened.cards).sort(), ['t1', 't2', 't3'], 'the folded topic keeps its children hidden');
    assert.equal(report.t1, 'false', 'the saved fold is kept (no expand-to-level-1)');
    assert.deepEqual(plain({ x: report.opened.pictures.img1.x, y: report.opened.pictures.img1.y, w: report.opened.pictures.img1.w, h: report.opened.pictures.img1.h }), { x: 500, y: 400, w: 400, h: 300 });
    assert.equal(report.picture.classes, 'vam-canvas-image is-annotated');
    assert.equal(report.picture.role, 'group');
    assert.equal(report.picture.label, 'Annotated image: Beef chart');
    assert.deepEqual([report.picture.pill, report.picture.note, report.picture.count], ['Annotated image', 'Beef chart', '4 anchors']);
    assert.equal(report.picture.src, 'data:image/png;base64,', 'the picture comes from assets');
    assert.equal(report.picture.missing, false);
    assert.equal(report.picture.inView, true, 'the first view includes the picture');
    assert.equal(report.picture.barInView, true, 'and the bar above it');
    assert.equal(report.picture.overStage, true);
    assert.equal(report.picture.layerZ, '-1', 'the picture paints behind the cards');
    assert.deepEqual(report.anchors.map(a => [a.id, a.left, a.top, a.linked, a.tag]), [['a1', '20%', '50%', true, 'BUTTON'], ['a2', '80%', '50%', true, 'BUTTON'], ['a3', '50%', '10%', true, 'BUTTON'], ['a4', '50%', '90%', false, 'BUTTON']]);
    assert.equal(report.anchors[3].tip, 'Fat <b>x</b>', 'an anchor note is shown as text');
    assert.equal(report.anchors[3].tipChildren, 0, 'and creates no element');
    assert.equal(report.anchors[3].label, 'Anchor: Fat <b>x</b>');
    assert.equal(report.anchors[0].label, 'Anchor (no note)');
    // A line per link, straight into the middle of the card's edge that faces the picture (ring card), starting on the picture.
    assert.equal(report.lines.length, 3);
    const edgeOf = (id, side) => { const c = report.opened.cards[id]; return side === 'right' ? [c.x + c.w, c.y + c.h / 2] : side === 'left' ? [c.x, c.y + c.h / 2] : [c.x + c.w / 2, c.y + c.h]; };
    const wanted = [edgeOf('t1', 'right'), edgeOf('t2', 'left'), edgeOf('t3', 'bottom')];
    report.lines.forEach((d, index) => {
      const m = d.match(/^M (\S+) (\S+) L (\S+) (\S+)$/);
      assert.ok(m, `a straight line: ${d}`);
      assert.deepEqual([Number(m[3]), Number(m[4])], wanted[index], `line ${index} ends on the facing edge`);
      const img = report.opened.pictures.img1;
      assert.ok(Number(m[1]) >= img.x - 1 && Number(m[1]) <= img.x + img.w + 1 && Number(m[2]) >= img.y - 1 && Number(m[2]) <= img.y + img.h + 1, `line ${index} starts on the picture`);
    });
    assert.equal(report.panFromPicture, true, 'a press on the picture pans the canvas');
    assert.deepEqual(report.pictureAfterPan, [500, 400], 'the picture cannot be dragged');
    assert.equal(report.panFromAnchor, false, 'a press on an anchor does not pan');
    // Expanding: the children are there, and no card stands on another card or on the picture.
    assert.deepEqual(Object.keys(report.expanded.cards).sort(), ['c1', 'c2', 't1', 't2', 't3']);
    assert.deepEqual(report.expanded.hits, [], 'expanding does not stack cards');
    assert.equal(report.lineCountAfter, 3);
  });
});

test('sharing viewer layout: the map\'s direction decides the tree lines and "Auto layout", and opening does not arrange (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-direction-', async (chrome, directory) => {
    const data = payload();
    data.layout = { direction: 'down', spacing: 'compact' };
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      await wait(500);
      const result = {};
      result.opened = await evaluate(`(() => { const r = ${BOXES}; return { cards: r.cards, edges: [...document.querySelectorAll('.vam-edge')].map(p => p.getAttribute('d')) }; })()`);
      await evaluate(`document.querySelector('.vam-layout-button').click()`);
      await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(b => b.textContent === 'Auto layout')?.click()`);
      await wait(300);
      result.auto = await evaluate(`(() => { const r = ${BOXES}; return { cards: r.cards, hits: r.hits, edges: [...document.querySelectorAll('.vam-edge')].map(p => p.getAttribute('d')) }; })()`);
      return result;
    });
    for (const node of data.nodes) assert.deepEqual(plain({ x: report.opened.cards[node.id].x, y: report.opened.cards[node.id].y }), { x: node.x, y: node.y }, `${node.id} is where it was saved`);
    // The first line runs from the bottom edge of the root to the top edge of its child (a "down" map), not the right-to-left curve of a "right" map.
    const root = report.opened.cards.root, heat = report.opened.cards.heat;
    assert.ok(report.opened.edges[0].startsWith(`M ${root.x + root.w / 2} ${root.y + root.h} `), report.opened.edges[0]);
    assert.ok(report.opened.edges[0].endsWith(`${heat.x + heat.w / 2} ${heat.y}`), report.opened.edges[0]);
    // Auto layout puts every child below its parent and nothing on anything else.
    for (const node of data.nodes.filter(node => node.parentId)) {
      const parent = report.auto.cards[node.parentId], child = report.auto.cards[node.id];
      assert.ok(child.y >= parent.y + parent.h, `${node.id} is below ${node.parentId} after Auto layout`);
    }
    assert.deepEqual(report.auto.hits, []);
    const rootAfter = report.auto.cards.root, heatAfter = report.auto.cards.heat;
    assert.ok(report.auto.edges[0].startsWith(`M ${rootAfter.x + rootAfter.w / 2} ${rootAfter.y + rootAfter.h} `));
    assert.ok(report.auto.edges[0].endsWith(`${heatAfter.x + heatAfter.w / 2} ${heatAfter.y}`));
  });
});

test('sharing viewer images: a picture that is not in the file is a grey placeholder with the note, hostile pictures, notes and numbers draw nothing unsafe (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-hostile-', async (chrome, directory) => {
    const data = payload();
    data.assets = { web: 'https://evil.example/x.png', js: 'javascript:window.__pwn=1', ok: pngDataUri(4, 3, [10, 20, 30]) };
    data.nodes = data.nodes.slice(0, 3);
    data.images = [
      { id: 'hostile', x: 300, y: 600, w: 300, h: 200, asset: 'web', note: '<img src=x onerror="window.__pwn=1"> secret/Vault/Path.png', anchors: [
        { id: 'in', x: 0.5, y: 0.5, note: '<script>window.__pwn=1</script>' }, { id: 'far', x: 5, y: -3 }, { id: 'nan', x: null, y: 0.5 }, { id: 'str', x: '0.2', y: 0.2 }
      ], links: [{ anchor: 'in', topic: 'heat' }, { anchor: 'in', topic: 'no-such-topic' }, { anchor: 'no-such-anchor', topic: 'heat' }, { anchor: 'nan', topic: 'heat' }] },
      { id: 'absent', x: 700, y: 600, w: 200, h: 100, asset: 'missing-key', anchors: [] },
      { id: 'proto', x: 1000, y: 600, w: 200, h: 100, asset: '__proto__', note: 'Proto', anchors: [] },
      { id: 'script', x: 1300, y: 600, w: 200, h: 100, asset: 'js', anchors: [] },
      { id: 'noasset', x: 1600, y: 600, w: 200, h: 100, note: 'Not included', anchors: [{ id: 'z', x: 0.1, y: 0.1 }] },
      { id: 'badbox', x: null, y: 0, w: 100, h: 100, asset: 'ok', anchors: [] }
    ];
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      await new Promise(resolve => setTimeout(resolve, 500));
      return evaluate(`({
        pictures: [...document.querySelectorAll('.vam-canvas-image')].map(e => ({ id: e.dataset.itemId, missing: e.classList.contains('is-missing'), img: e.querySelectorAll('img').length, name: e.querySelector('.vam-canvas-image-name')?.textContent ?? null, kids: [...e.querySelectorAll('*')].map(k => k.tagName.toLowerCase()).filter(tag => !['div', 'span', 'button', 'svg', 'path', 'circle'].includes(tag)) })),
        hostileAnchors: [...document.querySelectorAll('[data-item-id="hostile"] .vam-anchor')].map(a => [a.dataset.anchorId, a.style.left, a.style.top, a.querySelector('.vam-anchor-tip-note')?.textContent ?? null]),
        lines: document.querySelectorAll('.vam-anchor-line').length,
        injected: [typeof window.__pwn, document.querySelectorAll('script').length, document.querySelectorAll('.vam-canvas-items img, .vam-canvas-items script').length],
        requested: performance.getEntriesByType('resource').map(e => e.name).filter(name => /evil\.example/.test(name)),
        offsets: [...document.querySelectorAll('.vam-canvas-image')].map(e => [e.dataset.itemId, e.offsetLeft, e.offsetTop])
      })`);
    });
    assert.deepEqual(report.pictures.map(p => p.id), ['hostile', 'absent', 'proto', 'script', 'noasset'], 'the picture with a non-number place is dropped');
    for (const picture of report.pictures) {
      assert.equal(picture.missing, true, `${picture.id} is a placeholder`);
      assert.equal(picture.img, 0, `${picture.id} loads no image`);
      assert.deepEqual(picture.kids, [], `${picture.id} holds no unexpected element`);
    }
    const names = Object.fromEntries(report.pictures.map(p => [p.id, p.name]));
    assert.equal(names.hostile, '<img src=x onerror="window.__pwn=1"> secret/Vault/Path.png', 'the note is shown as text, exactly');
    assert.equal(names.absent, '[image not included]', 'no note: the "image not included" text, never a file name');
    assert.equal(names.proto, 'Proto');
    assert.equal(names.script, '[image not included]');
    assert.equal(names.noasset, 'Not included');
    assert.deepEqual(report.hostileAnchors, [['in', '50%', '50%', '<script>window.__pwn=1</script>'], ['far', '100%', '0%', null]], 'out-of-range numbers are clamped, non-numbers dropped, notes are text');
    assert.equal(report.lines, 1, 'only the link whose anchor and topic both exist is drawn');
    assert.deepEqual(report.injected, ['undefined', 3, 0], 'nothing ran, and the page has only its own three script blocks');
    assert.deepEqual(report.requested, [], 'a web address in assets is never requested');
    assert.deepEqual(report.offsets.slice(0, 2), [['hostile', 300, 600], ['absent', 700, 600]]);
  });
});

test('sharing viewer images: covers follow the map card (position, mask window, size), a bad look becomes the whole picture, an undecodable picture is dropped (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-cover-', async (chrome, directory) => {
    const data = payload();
    data.assets = { wide: pngDataUri(8, 4, [200, 50, 50]), tall: pngDataUri(2, 6, [50, 50, 200]), web: 'https://evil.example/x.png', broken: 'data:image/png;base64,AAAA' };
    const sum = 'A summary line';
    const ratio = value => Number(String(value).split('/')[0]);
    data.nodes = [
      { ...NODE_BASE, id: 'top', parentId: null, x: 80, y: 80, title: 'Top', summary: sum, cover: { asset: 'wide' } },
      { ...NODE_BASE, id: 'bottom', parentId: null, x: 440, y: 80, title: 'Bottom', summary: sum, cover: { asset: 'wide', position: 'bottom' } },
      { ...NODE_BASE, id: 'left', parentId: null, x: 800, y: 80, title: 'Left', summary: sum, cover: { asset: 'wide', position: 'left', size: 0.5 } },
      { ...NODE_BASE, id: 'right', parentId: null, x: 1160, y: 80, title: 'Right', summary: sum, cover: { asset: 'wide', position: 'right' } },
      { ...NODE_BASE, id: 'framed', parentId: null, x: 80, y: 500, title: 'Framed', summary: sum, cover: { asset: 'tall', frame: [0.5, 0, 0.5, 0.5] } },
      { ...NODE_BASE, id: 'badframe', parentId: null, x: 440, y: 500, title: 'Bad frame', summary: sum, cover: { asset: 'wide', frame: [2, 2, 5, 5], size: 7, position: 'diagonal' } },
      { ...NODE_BASE, id: 'web', parentId: null, x: 800, y: 500, title: 'Web', summary: sum, cover: { asset: 'web' } },
      { ...NODE_BASE, id: 'broken', parentId: null, x: 1160, y: 500, title: 'Broken', summary: sum, cover: { asset: 'broken', position: 'left' } },
      { ...NODE_BASE, id: 'plain', parentId: null, x: 1520, y: 500, title: 'Plain', summary: sum }
    ];
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      await new Promise(resolve => setTimeout(resolve, 800));
      return evaluate(`Object.fromEntries([...document.querySelectorAll('.vam-node')].map(card => {
        const frame = card.querySelector('.vam-card-cover'), win = card.querySelector('.vam-card-cover-window'), row = card.querySelector('.vam-card-side');
        const order = [...card.children].map(c => c.classList.contains('vam-card-cover') ? 'cover' : c.classList.contains('vam-card-side') ? 'side' : c.tagName === 'H3' ? 'title' : c.tagName === 'P' ? 'summary' : null).filter(Boolean);
        return [card.dataset.nodeId, {
          order, cls: card.className, frame: frame ? { cls: frame.className, aspect: frame.style.aspectRatio, width: frame.style.width, img: !!frame.querySelector('img') } : null,
          window: win ? { left: win.style.left, width: win.style.width, aspect: win.style.aspectRatio, img: ['width', 'height', 'left', 'top'].map(k => win.querySelector('img').style[k]) } : null,
          side: row ? [...row.children].map(c => c.className) : null, sideText: row ? [...row.querySelector('.vam-card-side-text').children].map(c => c.tagName) : null,
          rect: card.getBoundingClientRect().height > 0
        }];
      }))`);
    });
    assert.deepEqual(report.top.order, ['cover', 'title', 'summary']);
    assert.equal(report.top.frame.cls, 'vam-card-cover is-sized');
    assert.equal(ratio(report.top.frame.aspect), 2, 'the box takes the picture\'s shape (8 x 4)');
    assert.equal(report.top.window, null);
    assert.deepEqual(report.bottom.order, ['title', 'summary', 'cover']);
    assert.match(report.bottom.cls, /has-cover-bottom/);
    assert.deepEqual(report.left.order, ['side']);
    assert.match(report.left.cls, /has-cover-left/);
    assert.deepEqual(report.left.side, ['vam-card-cover is-sized', 'vam-card-side-text']);
    assert.deepEqual(report.left.sideText, ['H3', 'P']);
    assert.equal(report.left.frame.width, '50%', 'size 0.5 is the picture column width');
    assert.match(report.right.cls, /has-cover-right/);
    assert.deepEqual(report.right.side, ['vam-card-cover is-sized', 'vam-card-side-text']);
    // A mask: the picture sits in a window; the window and the picture are placed by percentages of the frame (same numbers as the map).
    assert.match(report.framed.frame.cls, /is-framed/);
    assert.deepEqual({ ...report.framed.window, aspect: undefined }, { left: '50%', width: '50%', aspect: undefined, img: ['200%', '200%', '-100%', '0%'] });
    assert.ok(Math.abs(ratio(report.framed.window.aspect) - 0.5 / (0.5 * 3)) < 1e-3, 'the window is as tall as the masked region of a 2 x 6 picture');
    // A look that does not hold up is the whole picture, at full size, on top.
    assert.deepEqual(report.badframe.order, ['cover', 'title', 'summary']);
    assert.doesNotMatch(report.badframe.frame.cls, /is-framed|is-resized/);
    assert.equal(report.badframe.window, null);
    // Not a data:image picture: no cover; a picture that cannot be decoded is taken out again, side row and class included.
    assert.equal(report.web.frame, null);
    assert.deepEqual(report.web.order, ['title', 'summary']);
    assert.equal(report.broken.frame, null);
    assert.deepEqual(report.broken.order, ['title', 'summary']);
    assert.doesNotMatch(report.broken.cls, /has-cover/);
    assert.equal(report.plain.frame, null);
  });
});


// ---- share-match-map F1: a ring keeps the sizes the map measured, so fold changes and Auto layout land where the map puts them.
const ringFixture = () => {
  const layoutText = load('map-layout-text.ts');
  const format = load('experiences/sharing/share-format.ts');
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  // What the map measured for each ring card (header, tag and relation rows make it taller than the viewer's card).
  const mapHeight = { a: 425, b: 353, c: 380, d: 425, e: 340, f: 410, g: 353, h: 425 };
  const heightOf = id => mapHeight[id] ?? 340;
  const nodes = [];
  ids.forEach((id, index) => {
    nodes.push({ id, path: `${id}.md`, parentId: null, x: index * 300, y: -900, collapsed: true });
    nodes.push({ id: `${id}1`, path: `${id}1.md`, parentId: id, x: index * 300 + 400, y: -900, collapsed: false });
    nodes.push({ id: `${id}2`, path: `${id}2.md`, parentId: id, x: index * 300 + 400, y: -700, collapsed: false });
  });
  const anchors = ids.map((id, index) => ({ id: `an${id}`, at: { kind: 'image-2d', x: (index + 0.5) / ids.length, y: 0.2 + (0.6 * ((index * 3) % 8)) / 8 } }));
  const items = [{ id: 'img', kind: 'annotated-image', path: 'img.png', x: 0, y: 0, w: 720, h: 540, anchors, relations: ids.map(id => ({ kind: 'related', from: `an${id}`, to: id, ring: true })) }];
  // The saved map is the map's own arrangement of the ring with its sizes.
  const saved = layoutText.solveRings(nodes, items, heightOf, undefined, { direction: 'right' });
  const map = { version: 1, id: 'ring-map', title: 'Ring map', nodes: saved.nodes, canvasItems: saved.items, viewport: { x: 0, y: 0, zoom: 1 } };
  const options = ringHeights => ({ includeDetail: false, includeImages: false, language: 'en', vamVersion: '1', exportedAt: '2026-11-07T00:00:00.000Z', ...(ringHeights ? { ringHeights } : {}) });
  const ringHeights = Object.fromEntries(ids.map(id => [id, mapHeight[id]]));
  // The map's answer to the same action: the whole arrangement again (toggleCollapsed and arrangeAll).
  const mapAfter = toggled => {
    const copy = JSON.parse(JSON.stringify(map.nodes));
    if (toggled) copy.find(node => node.id === toggled).collapsed = false;
    return layoutText.arrangeMapWithRings(copy, map.canvasItems, undefined, heightOf, { direction: 'right' }, {}).nodes;
  };
  return { ids, map, saved, format, options, ringHeights, mapAfter };
};

test('sharing viewer ring: the payload carries the map\'s card height for ring members only, and a map without a ring is unchanged', () => {
  const { ids, map, format, options, ringHeights } = ringFixture();
  const withHeights = format.buildSharePayload(map, {}, options(ringHeights));
  for (const node of withHeights.nodes) assert.equal(node.ringHeight, ids.includes(node.id) ? ringHeights[node.id] : undefined, node.id);
  const without = format.buildSharePayload(map, {}, options());
  assert.ok(without.nodes.every(node => !('ringHeight' in node)), 'no heights given: no key written');
  const plain = { ...map, canvasItems: undefined };
  delete plain.canvasItems;
  assert.equal(format.serializeShareJson(format.buildSharePayload(plain, {}, options())), format.serializeShareJson(format.buildSharePayload(plain, {}, options({}))));
  const bad = format.buildSharePayload(map, {}, options({ a: Number.NaN, b: -3, c: 1e9, d: 400.4 }));
  assert.deepEqual(bad.nodes.filter(node => 'ringHeight' in node).map(node => [node.id, node.ringHeight]), [['d', 400]]);
});

test('sharing viewer ring: expanding a ring root and Auto layout land the ring where the map puts it (headless Chrome)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const { ids, map, format, options, ringHeights, mapAfter } = ringFixture();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-ring-'));
  try {
    const payloadFile = path.join(directory, 'ring.json');
    fs.writeFileSync(payloadFile, JSON.stringify(format.buildSharePayload(map, {}, options(ringHeights))));
    const out = path.join(directory, 'ring.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en', '--payload', payloadFile], { cwd: root });
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => {
      const page = pageTools(send);
      const ringCards = () => page.evaluate(`Object.fromEntries(${JSON.stringify(ids)}.map(id => { const c = document.querySelector('[data-node-id="' + id + '"]'); return [id, c && [c.offsetLeft, c.offsetTop]]; }))`);
      const result = {};
      result.opened = await ringCards();
      await page.click('[data-node-id="a"] .vam-collapse-button');
      await settled(send, 400);
      result.expanded = await ringCards();
      result.childrenShown = await page.evaluate(`['a1', 'a2'].map(id => !!document.querySelector('[data-node-id="' + id + '"]'))`);
      // Auto layout from the menu, on the state the map would have after the same fold change.
      await page.click('.vam-layout-button');
      await page.evaluate(`Array.from(document.querySelectorAll('.vam-layout-menu button')).at(-1).click()`);
      await settled(send, 400);
      result.autoLaid = await ringCards();
      return result;
    });
    const positions = list => Object.fromEntries(ids.map(id => [id, (() => { const node = list.find(item => item.id === id); return [node.x, node.y]; })()]));
    assert.deepEqual(report.opened, positions(map.nodes), 'opening keeps the saved places');
    assert.deepEqual(report.childrenShown, [true, true]);
    assert.deepEqual(report.expanded, positions(mapAfter('a')), 'after expanding one root every ring card stays where the map leaves it');
    assert.deepEqual(report.autoLaid, positions(mapAfter('a')), 'Auto layout lands the ring where the map does');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});


// ---- share-match-map F4: the real sample (a 12-card ring whose covers made the map's cards 425 / 414 / 353 / 500 tall, while the share saw 271 / 263 placeholders).
const RING_ROOT = 'd0fb8c71-6a06-4695-8259-a0f4699bf9d9';
const ringSample = ringHeightOverride => {
  const data = JSON.parse(read('tests/fixtures/sharing/viewer-ring-sample.json'));
  if (ringHeightOverride) for (const node of data.nodes) if (node.ringHeight) node.ringHeight = ringHeightOverride;
  return data;
};
/** Opens the sample, expands the first root, and reports where everything is: the numbers the acceptance (decision #8) is judged on. */
const runRingSample = async (data, drive) => {
  const chrome = findChrome();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-ringsample-'));
  try {
    const payloadFile = path.join(directory, 'ring.json');
    fs.writeFileSync(payloadFile, JSON.stringify(data));
    const out = path.join(directory, 'ring.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en', '--payload', payloadFile], { cwd: root });
    return await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => {
      const page = pageTools(send);
      const snapshot = () => page.evaluate(`(() => {
        const cards = Array.from(document.querySelectorAll('.vam-node')).map(c => ({ id: c.dataset.nodeId, x: c.offsetLeft, y: c.offsetTop, w: c.offsetWidth, h: c.offsetHeight }));
        const img = document.querySelector('.vam-canvas-image');
        const image = img && { x: img.offsetLeft, y: img.offsetTop, w: img.offsetWidth, h: img.offsetHeight };
        const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        let stacked = 0, overImage = 0;
        cards.forEach((a, i) => { if (image && hit(a, image)) overImage++; for (let j = i + 1; j < cards.length; j++) if (hit(a, cards[j])) stacked++; });
        return { cards, stacked, overImage };
      })()`);
      return drive({ page, snapshot, send });
    });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
};
const ringShape = (cards, ringIds, image) => {
  const members = cards.filter(card => ringIds.includes(card.id));
  const top = members.filter(c => c.y + c.h <= image.y).length, bottom = members.filter(c => c.y >= image.y + image.h).length;
  const left = members.filter(c => c.x + c.w <= image.x && c.y + c.h > image.y && c.y < image.y + image.h).length;
  const right = members.filter(c => c.x >= image.x + image.w && c.y + c.h > image.y && c.y < image.y + image.h).length;
  return [top, left, right, bottom].join('/');
};
const driveRingSample = async ({ page, snapshot, send }) => {
  const result = {};
  result.opened = await snapshot();
  result.image = await page.evaluate(`(() => { const i = document.querySelector('.vam-canvas-image'); return { x: i.offsetLeft, y: i.offsetTop, w: i.offsetWidth, h: i.offsetHeight }; })()`);
  await page.click(`[data-node-id="${RING_ROOT}"] .vam-collapse-button`);
  await settled(send, 600);
  result.expanded = await snapshot();
  await page.click('.vam-layout-button');
  await page.evaluate(`Array.from(document.querySelectorAll('.vam-layout-menu button')).find(b => /level 1/.test(b.textContent)).click()`);
  await settled(send, 600);
  result.level1 = await snapshot();
  return result;
};

/** The map's own answer for the same action, computed outside the viewer: arrange first with the heights of what is drawn now (a ring card keeps the map's height; a card not drawn yet gets the median), as toggleCollapsed -> arrangeAll does. */
const mapAnswer = (data, drawn, mutate) => {
  const layoutText = load('map-layout-text.ts');
  const layout = load('map-layout.ts');
  const graph = load('map-graph.ts');
  const ringOf = new Map(data.nodes.filter(node => node.ringHeight).map(node => [node.id, node.ringHeight]));
  const nodes = data.nodes.map(({ id, parentId, x, y, collapsed }) => ({ id, path: `${id}.md`, parentId: parentId ?? null, x, y, collapsed: !!collapsed }));
  for (const node of drawn.cards) Object.assign(nodes.find(each => each.id === node.id), { x: node.x, y: node.y });
  mutate(nodes, graph);
  const heights = new Map(drawn.cards.map(card => [card.id, ringOf.get(card.id) ?? card.h]));
  const median = layout.medianHeight([...heights.values()]);
  const image = data.images[0];
  const items = [{ id: image.id, kind: 'annotated-image', path: image.id, x: image.x, y: image.y, w: image.w, h: image.h,
    anchors: image.anchors.map(a => ({ id: a.id, at: { kind: 'image-2d', x: a.x, y: a.y } })),
    relations: image.links.map(link => ({ kind: 'related', from: link.anchor, to: link.topic, ring: true })) }];
  const out = layoutText.arrangeMapWithRings(nodes, items, undefined, id => heights.get(id) ?? median, { direction: 'right' }, {});
  return { positions: new Map(out.nodes.map(node => [node.id, [node.x, node.y]])), median };
};
const near = (actual, expected, limit, label) => assert.ok(Math.abs(actual - expected) <= limit, `${label}: ${actual} vs ${expected}`);

const assertRingSample = (data, report) => {
  const ringIds = data.nodes.filter(node => node.ringHeight).map(node => node.id);
  const at = (shot, id) => shot.cards.find(card => card.id === id);
  // The fixture is the real sample: the viewer's cards are as tall as the export's (403-ish, not the 271 placeholder).
  assert.ok(ringIds.every(id => at(report.opened, id).h >= 340), 'ring cards are drawn tall');
  // Opening keeps the saved places; expanding one root keeps every ring card where it is and the ring in its shape.
  for (const id of ringIds) {
    const was = data.nodes.find(node => node.id === id);
    assert.deepEqual([at(report.opened, id).x, at(report.opened, id).y], [was.x, was.y], `opened ${id}`);
    assert.deepEqual([at(report.expanded, id).x, at(report.expanded, id).y], [was.x, was.y], `expanded ${id} did not move`);
  }
  assert.equal(ringShape(report.expanded.cards, ringIds, report.image), '5/1/1/5');
  assert.equal(report.expanded.stacked, 0, 'no cards stacked after expanding');
  assert.equal(report.expanded.overImage, 0, 'no card over the centre image');
  assert.equal(report.level1.stacked, 0, 'no cards stacked at level 1');
  assert.equal(report.level1.overImage, 0);
  // The child row of the expanded root sits where the map puts it (the real sample: -908).
  const expected = mapAnswer(data, report.opened, nodes => { nodes.find(node => node.id === RING_ROOT).collapsed = false; });
  const children = data.nodes.filter(node => node.parentId === RING_ROOT).map(node => node.id);
  for (const id of children) {
    assert.equal(at(report.expanded, id).y, -908, `child row y of ${id}`);
    near(at(report.expanded, id).x, expected.positions.get(id)[0], 1, `child x ${id}`);
    near(at(report.expanded, id).y, expected.positions.get(id)[1], 1, `child y ${id}`);
  }
  // Level 1: cards not drawn before are laid out with the median of the drawn cards (map order), not their real height.
  const level1 = mapAnswer(data, report.expanded, (nodes, graph) => graph.applyCollapseLevel(nodes, 1));
  for (const card of report.level1.cards) {
    if (at(report.expanded, card.id) || card.id === undefined) continue;
    const want = level1.positions.get(card.id);
    near(card.x, want[0], 1, `level 1 x ${card.id}`);
    near(card.y, want[1], 1, `level 1 y ${card.id}`);
  }
};

test('sharing viewer ring (real sample): expanding keeps the ring, the shape and the child row; level 1 uses the median row gap (headless Chrome)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const data = ringSample();
  assert.deepEqual([...new Set(data.nodes.map(node => node.ringHeight).filter(Boolean))].sort(), [353, 414, 425, 500]);
  assertRingSample(data, await runRingSample(data, driveRingSample));
});

test('sharing viewer ring (real sample): with the placeholder heights (271) the same checks fail (headless Chrome)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const data = ringSample(271);
  const report = await runRingSample(data, driveRingSample);
  assert.throws(() => assertRingSample(data, report), /expanded .* did not move/, 'a ring solved at 271 moves the ring');
});

// ---- share-match-map R1/R2/R3 (reviewer round 1): the first fold click, the covers that load after it, and the text blocks.
/** A folded topic `a` (and a sibling) whose three children carry tall covers: the covers are drawn, and sized, only after the first expand. */
function coverFoldPayload() {
  const data = payload();
  data.assets = { tall: pngDataUri(2, 6, [50, 50, 200]), tall2: pngDataUri(2, 6, [200, 50, 50]), tall3: pngDataUri(2, 6, [50, 200, 50]) };
  data.nodes = [
    { ...NODE_BASE, id: 'r', parentId: null, x: 0, y: 0, title: 'Root' },
    { ...NODE_BASE, id: 'a', parentId: 'r', x: 320, y: 0, title: 'A', collapsed: true },
    { ...NODE_BASE, id: 'b', parentId: 'r', x: 320, y: 200, title: 'B' },
    { ...NODE_BASE, id: 'a1', parentId: 'a', x: 640, y: 0, title: 'A1', cover: { asset: 'tall' } },
    { ...NODE_BASE, id: 'a2', parentId: 'a', x: 640, y: 0, title: 'A2', cover: { asset: 'tall2' } },
    { ...NODE_BASE, id: 'a3', parentId: 'a', x: 640, y: 0, title: 'A3', cover: { asset: 'tall3' } }
  ];
  return data;
}
const OVERLAPS = `(() => {
  const box = e => ({ x: e.offsetLeft, y: e.offsetTop, w: e.offsetWidth, h: e.offsetHeight });
  const rects = [...document.querySelectorAll('.vam-node, .vam-text-node')].map((e, i) => ({ id: e.dataset.nodeId || 'text' + i, ...box(e) }));
  const hits = [];
  rects.forEach((a, i) => rects.slice(i + 1).forEach(b => { if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) hits.push(a.id + '/' + b.id); }));
  return { hits, rects, stage: document.querySelector('.vam-stage').style.transform };
})()`;

// One synchronous evaluate: act, then take the snapshot in the same task, so a fast machine cannot run the cover load in between (the load is a later task).
const ACT_THEN_SNAPSHOT = (action, ids) => `(() => { ${action}
  const rect = id => { const b = document.querySelector('[data-node-id="' + id + '"]').getBoundingClientRect(); return { left: b.left, top: b.top, width: b.width, height: b.height }; };
  const covers = [...document.querySelectorAll('.vam-card-cover')];
  return { transform: document.querySelector('.vam-stage').style.transform, rects: Object.fromEntries(${JSON.stringify(ids)}.map(id => [id, rect(id)])), covers: covers.length, sized: covers.filter(c => c.classList.contains('is-sized')).length };
})()`;
const scaleOf = transform => /scale\(([^)]*)\)/.exec(transform)?.[1];

test('sharing viewer fold R1: the first expand of covered children ends with no overlap once the covers load, and opening does not move cards (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-r1-', async (chrome, directory) => {
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, coverFoldPayload()), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      await wait(1000);
      const open = await evaluate(OVERLAPS);
      const sync = await evaluate(`(() => { document.querySelector('[data-node-id="a"] .vam-collapse-button').click(); return ${OVERLAPS}; })()`);
      await wait(1500);
      const settled = await evaluate(OVERLAPS);
      const sized = await evaluate(`[...document.querySelectorAll('.vam-card-cover')].map(c => c.classList.contains('is-sized'))`);
      return { open, sync, settled, sized };
    });
    const at = (shot, id) => shot.rects.find(r => r.id === id);
    assert.deepEqual([at(report.open, 'b').x, at(report.open, 'b').y, at(report.open, 'a').x, at(report.open, 'a').y], [320, 200, 320, 0], 'opening keeps the saved places');
    assert.equal(report.sized.length, 3);
    assert.ok(report.sized.every(Boolean), 'the covers are sized');
    assert.deepEqual(report.settled.hits, [], 'R1: nothing overlaps after the covers are sized');
  });
});

test('sharing viewer fold R3: after the reader folds or unfolds, a cover load does not fit the view away (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-r3-', async (chrome, directory) => {
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, coverFoldPayload()), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      await wait(1000);
      const before = await evaluate(ACT_THEN_SNAPSHOT('', ['a']));
      const sync = await evaluate(ACT_THEN_SNAPSHOT(`document.querySelector('[data-node-id="a"] .vam-collapse-button').click();`, ['a']));
      await wait(1500);
      return { before, sync, settled: await evaluate(ACT_THEN_SNAPSHOT('', ['a'])) };
    });
    assert.equal(report.sync.covers, 3, 'the click drew the three covers');
    assert.equal(report.sync.sized, 0, 'the snapshot is taken before any cover is sized, so the later load is what is tested');
    assert.equal(report.settled.sized, 3, 'the covers are sized afterwards');
    // The view may be shifted to keep the clicked card in place (R2-F1), but never refitted: a fit changes the scale.
    assert.equal(scaleOf(report.sync.transform), scaleOf(report.before.transform), 'the fold itself does not change the scale');
    assert.equal(scaleOf(report.settled.transform), scaleOf(report.sync.transform), 'a cover load does not change the scale (no fit)');
    const moved = Math.max(Math.abs(report.sync.rects.a.left - report.settled.rects.a.left), Math.abs(report.sync.rects.a.top - report.settled.rects.a.top));
    assert.ok(moved <= 1, `the clicked card keeps its place on screen: ${JSON.stringify(report)}`);
  });
});

test('sharing viewer fold R2: the first click on a folded topic with text blocks leaves no overlap (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-r2-', async (chrome, directory) => {
    const data = levelOnePayload();
    data.textNodes = [
      { id: 'lead', parentId: 'heat', text: 'A lead-in note that is fairly long for a block', x: 600, y: 80 },
      { id: 'aside', parentId: 'heat', text: 'An aside that follows no topic', x: 600, y: 140 }
    ];
    data.nodes.push(
      { ...NODE_BASE, id: 'after1', parentId: 'heat', afterTextId: 'lead', title: 'After one' },
      { ...NODE_BASE, id: 'after2', parentId: 'heat', afterTextId: 'lead', title: 'After two' }
    );
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      await new Promise(resolve => setTimeout(resolve, 600));
      await evaluate(`document.querySelector('[data-node-id="heat"] .vam-collapse-button').click()`);
      return evaluate(OVERLAPS);
    });
    assert.equal(report.rects.filter(r => r.id.startsWith('text')).length, 2, 'both blocks are drawn');
    assert.deepEqual(report.hits, [], 'nothing overlaps right after the first click');
    const block = report.rects.find(r => r.id.startsWith('text'));
    for (const id of ['after1', 'after2']) assert.ok(report.rects.find(r => r.id === id).x >= block.x + block.w, `${id} sits after the block`);
  });
});

// ---- share-match-map R2-F1/F2/F3 (reviewer round 2): a cover that loads after the reader's action keeps their place, "show all" lasts, opening still does not arrange.
const SCREEN_RECT = id => `(() => { const b = document.querySelector('[data-node-id="${id}"]').getBoundingClientRect(); return { left: b.left, top: b.top, width: b.width, height: b.height }; })()`;
const MENU_ITEM = index => `document.querySelector('.vam-layout-button').click(); [...document.querySelectorAll('[role="menuitem"]')][${index}].click();`;
const drift = (a, b) => Math.max(Math.abs(a.left - b.left), Math.abs(a.top - b.top));

test('sharing viewer fold R2-F1: the clicked card and the selected card keep their place on screen when the covers load (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-f1-', async (chrome, directory) => {
    const run = async script => dumpDomLight(chrome, directory, await pageOf(directory, coverFoldPayload()), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      await wait(1000);
      return script(evaluate, wait);
    });
    const clicked = await run(async (evaluate, wait) => {
      const sync = await evaluate(`(() => { document.querySelector('[data-node-id="a"] .vam-collapse-button').click(); return ${SCREEN_RECT('a')}; })()`);
      await wait(1500);
      return { sync, settled: await evaluate(SCREEN_RECT('a')), sized: await evaluate(`[...document.querySelectorAll('.vam-card-cover')].every(c => c.classList.contains('is-sized'))`) };
    });
    assert.ok(clicked.sized, 'the covers are sized');
    assert.ok(drift(clicked.sync, clicked.settled) <= 1, `the clicked card stays put: ${JSON.stringify(clicked)}`);
    const selected = await run(async (evaluate, wait) => {
      const sync = await evaluate(`(() => { document.querySelector('[data-node-id="a"]').click(); [...document.querySelectorAll('.vam-subtopics button')].find(b => /A3/.test(b.textContent)).click(); return ${SCREEN_RECT('a3')}; })()`);
      await wait(1500);
      return { sync, settled: await evaluate(SCREEN_RECT('a3')), sel: await evaluate(`document.querySelector('.vam-node.is-selected')?.dataset.nodeId`) };
    });
    assert.equal(selected.sel, 'a3');
    assert.ok(drift(selected.sync, selected.settled) <= 1, `the selected card stays put: ${JSON.stringify(selected)}`);
  });
});

test('sharing viewer fold R2-F2: "Expand all" and "Level 3" still show every card after the covers load (headless Chrome; one card unfolded stays with R3)', async t => {
  await withChrome(t, 'vam-share-f2-', async (chrome, directory) => {
    for (const [label, item] of [['expand all', 1], ['level 3', 4]]) {
      const report = await dumpDomLight(chrome, directory, await pageOf(directory, coverFoldPayload(), label.replace(' ', '-')), 60000, async send => {
        const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
        await new Promise(resolve => setTimeout(resolve, 1000));
        await evaluate(MENU_ITEM(item));
        await new Promise(resolve => setTimeout(resolve, 1500));
        return evaluate(`(() => { const v = document.querySelector('.vam-viewport').getBoundingClientRect(); return { sized: [...document.querySelectorAll('.vam-card-cover')].every(c => c.classList.contains('is-sized')), cards: [...document.querySelectorAll('.vam-node')].map(c => { const b = c.getBoundingClientRect(); return { id: c.dataset.nodeId, inside: b.left >= v.left - 1 && b.top >= v.top - 1 && b.right <= v.right + 1 && b.bottom <= v.bottom + 1 }; }) }; })()`);
      });
      assert.ok(report.sized, `${label}: covers sized`);
      assert.equal(report.cards.length, 6, `${label}: every card is drawn`);
      assert.deepEqual(report.cards.filter(c => !c.inside).map(c => c.id), [], `${label}: every card is inside the viewport`);
    }
  });
});

test('sharing viewer fold R2-F3: opening a file whose expanded covered cards overlap does not arrange them when the covers load (headless Chrome)', async t => {
  await withChrome(t, 'vam-share-f3-', async (chrome, directory) => {
    const data = coverFoldPayload();
    data.nodes.find(n => n.id === 'a').collapsed = false;
    const report = await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      await wait(300);
      const first = await evaluate(OVERLAPS);
      await wait(1500);
      return { first, settled: await evaluate(OVERLAPS), sized: await evaluate(`[...document.querySelectorAll('.vam-card-cover')].every(c => c.classList.contains('is-sized'))`) };
    });
    assert.ok(report.sized, 'the covers are sized');
    const places = shot => JSON.stringify(shot.rects.map(r => [r.id, r.x, r.y]));
    assert.ok(report.settled.hits.length > 0, 'the saved places overlap, so there is something an arrangement would move');
    assert.equal(places(report.settled), places(report.first), 'no card moved when the covers loaded');
  });
});

// share-complete P2: types, frames and free pictures in the viewer.
test('sharing viewer shapes: the copied shape drawing, padding and table equal the map\'s topic-kind-shape.ts for every type', () => {
  const copy = load('experiences/sharing/viewer/topic-shapes.ts');
  // A tiny element that records what the two drawings do (the map's version binds to Obsidian's createSvg / addClass).
  const make = tag => { const el = { tag, attrs: {}, children: [] }; el.setAttribute = (k, v) => { el.attrs[k] = v; }; el.addClass = c => { el.attrs.class = c; }; el.appendChild = child => { el.children.push(child); return child; }; return el; };
  const strip = el => ({ tag: el.tag, attrs: el.attrs, children: el.children.map(strip) });
  const doc = { createElementNS: (_ns, tag) => make(tag) };
  const original = load('experiences/visual-map/topic-kind-shape.ts', {}, { createSvg: tag => make(tag) });
  {
    const kinds = Object.keys(original.TOPIC_KIND_SHAPES);
    assert.deepEqual(plain(Object.fromEntries(kinds.map(kind => [kind, original.TOPIC_KIND_SHAPES[kind].shape]))), plain(copy.TOPIC_KIND_SHAPES), 'kind -> shape table');
    assert.deepEqual(plain(copy.VIEWER_KINDS), kinds.filter(kind => kind !== 'topic'));
    for (const kind of kinds) {
      const shape = original.TOPIC_KIND_SHAPES[kind].shape;
      const cardA = make('div'), cardB = make('div');
      const drawn = original.renderShapeBackground(cardA, kind);
      if (shape === 'rounded') { assert.equal(copy.readViewerShape(shape), undefined, 'rounded is never a viewer shape'); assert.ok(!drawn); continue; }
      const mine = copy.renderShapeBackground(doc, cardB, shape);
      assert.deepEqual(plain(strip(cardB)), plain(strip(cardA)), `${kind} drawing`);
      assert.equal(Boolean(mine), Boolean(drawn), kind);
      for (const width of [120, 280, 400]) for (const height of [0, 30, 90, 200]) assert.deepEqual(plain(copy.shapeInsets(shape, { width, height })), plain(original.shapeInsets(kind, { width, height })), `${kind} ${width}x${height}`);
    }
  }
});

test('sharing viewer shapes: only whitelisted words are read; relation and frame readers keep ids that exist and plain text', () => {
  const copy = load('experiences/sharing/viewer/topic-shapes.ts');
  for (const bad of ['topic', 'Atomic', '<b>', 'evil" onclick="x', '', 5, null, {}, ['atomic']]) assert.equal(copy.readViewerKind(bad), undefined, String(bad));
  for (const bad of ['rounded', 'circle', 'RECT', '', 5, null, ['rect']]) assert.equal(copy.readViewerShape(bad), undefined, String(bad));
  const data = load('experiences/sharing/viewer/relation-data.ts');
  const ids = new Set(['a', 'b']);
  assert.deepEqual(plain(data.readFrames([{ id: 'f', members: ['a', 'gone', 5, 'a'], label: ' <b>x</b>\n y ' }, { id: 'g', members: ['gone'] }, { id: 'f', members: ['b'] }, { members: ['a'] }, 'x'], ids)), [{ id: 'f', members: ['a'], label: '<b>x</b> y' }]);
  assert.deepEqual(plain(data.readFrames({}, ids)), []);
});

test('sharing viewer: the new interface text for types, relations and frames exists in all six languages', () => {
  const everyUi = [...LANGUAGES.map(lang => text.shareViewerUiFor(lang)), ...Object.values(dictionaries.SHARE_VIEWER_UI_EXTRA)];
  assert.equal(everyUi.length, 6);
  const kinds = ['action', 'atomic', 'hypothesis', 'evidence', 'conclusion'];
  const relations = ['supports', 'contradicts', 'verifies', 'derives_from', 'related', 'prerequisite'];
  for (const ui of everyUi) {
    assert.match(ui.kindLabel, /\{0\}/, `${ui.lang}.kindLabel`);
    assert.match(ui.frameNamed, /\{0\}/, `${ui.lang}.frameNamed`);
    for (const key of ['frameLabel', 'relationsHeading']) assert.ok(String(ui[key]).trim(), `${ui.lang}.${key}`);
    for (const id of kinds) assert.ok(ui.kindNames[id]?.trim(), `${ui.lang}.kind.${id}`);
    for (const id of relations) assert.ok(ui.relationNames[id]?.trim(), `${ui.lang}.relation.${id}`);
  }
});

test('sharing viewer types, frames and free pictures: whitelisted kinds draw the map\'s shape, forged ones draw nothing, frames wrap drawn members, a free picture has no bar (headless Chrome)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-kinds-'));
  try {
    const data = payload();
    const ids = data.nodes.slice(0, 6).map(n => n.id);
    data.nodes[0].kind = 'hypothesis'; data.nodes[0].shape = 'diamond';
    data.nodes[1].kind = 'conclusion';
    data.nodes[2].kind = 'evil" onclick="document.title=1'; data.nodes[2].shape = 'circle';
    data.nodes[3].kind = 'topic'; data.nodes[3].shape = 'rounded';
    data.nodes[4].shape = 'rect';
    data.nodes[5].kind = ['atomic'];
    data.assets = { ...data.assets, pic: pngDataUri(4, 3, [9, 8, 7]) };
    data.images = [
      { id: 'freeok', x: 900, y: 0, w: 120, h: 90, asset: 'pic', free: true, anchors: [] },
      { id: 'freegone', x: 900, y: 200, w: 120, h: 90, free: true, anchors: [] },
      { id: 'oldplain', x: 900, y: 400, w: 120, h: 90, asset: 'pic', anchors: [] }
    ];
    data.boundaries = [
      { id: 'f1', members: [ids[0], ids[1], 'not-in-file', 'freeok'], label: '<img src=x onerror="document.title=1">' },
      { id: 'f2', members: ['not-in-file'], label: 'ghost' },
      { id: 'f3', members: [ids[4]] },
      { id: 'f4" onmouseover="x', members: [ids[3]] }
    ];
    const out = path.join(directory, 'kinds.html');
    fs.writeFileSync(out, html.renderShareHtml(data, text.shareViewerUiFor('en')));
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      return evaluate(`(() => {
        const card = id => document.querySelector('[data-node-id="' + id + '"]');
        const rect = el => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
        const frame = id => document.querySelector('[data-frame-id="' + id + '"]');
        const f1 = frame('f1');
        const members = ${JSON.stringify([ids[0], ids[1]])}.map(id => rect(card(id)));
        return {
          cards: ${JSON.stringify(ids)}.map(id => { const c = card(id); return { kind: c.dataset.shareKind ?? null, shape: c.dataset.shareShape ?? null, svg: c.querySelectorAll('svg.vam-kind-shape').length, polygons: c.querySelectorAll('svg.vam-kind-shape polygon').length, label: c.getAttribute('aria-label'), kindText: c.querySelector('.vam-card-kind')?.textContent ?? null, padding: c.style.padding }; }),
          frames: [...document.querySelectorAll('.vam-share-frame')].map(f => f.dataset.frameId),
          frameLabel: f1 && f1.querySelector('.vam-share-frame-label')?.textContent,
          frameChildren: f1 ? f1.querySelectorAll('*').length : -1,
          frameAria: f1 && f1.getAttribute('aria-label'),
          frameRole: f1 && f1.getAttribute('role'),
          frameContains: f1 ? members.every(m => { const r = rect(f1); return r.l <= m.l && r.t <= m.t && r.r >= m.r && r.b >= m.b; }) : false,
          frameBehind: !!document.querySelector('.vam-share-frames') && !!(document.querySelector('.vam-share-frames').compareDocumentPosition(card(${JSON.stringify(ids[0])})) & Node.DOCUMENT_POSITION_FOLLOWING),
          pics: ['freeok', 'freegone', 'oldplain'].map(id => { const e = document.querySelector('[data-item-id="' + id + '"]'); return { annotated: e.classList.contains('is-annotated'), bar: !!e.querySelector('.vam-annotated-bar'), missing: e.classList.contains('is-missing'), name: e.querySelector('.vam-canvas-image-name')?.textContent ?? null, img: !!e.querySelector('img') }; }),
          title: document.title, injected: document.querySelectorAll('img[src="x"]').length
        };
      })()`);
    });
    const [hyp, con, forged, plainTopic, rectOnly, listKind] = report.cards;
    assert.equal(hyp.kind, 'hypothesis'); assert.equal(hyp.shape, 'diamond'); assert.equal(hyp.svg, 1); assert.equal(hyp.polygons, 1);
    assert.match(hyp.label, /Type: Hypothesis/); assert.equal(hyp.kindText, 'Hypothesis');
    assert.ok(hyp.padding, 'the text is fitted inside the shape');
    assert.equal(con.kind, 'conclusion'); assert.equal(con.shape, 'hexagon', 'a kind without a shape takes the map\'s shape for it'); assert.equal(con.svg, 1);
    for (const card of [forged, plainTopic, listKind]) { assert.equal(card.kind, null); assert.equal(card.shape, null); assert.equal(card.svg, 0); assert.equal(card.kindText, null); assert.ok(!/Type:/.test(card.label ?? ''), 'no type text'); }
    assert.equal(rectOnly.shape, 'rect'); assert.equal(rectOnly.kind, null); assert.equal(rectOnly.svg, 0, 'a rectangle is the card\'s own frame');
    assert.deepEqual(report.frames, ['f1', 'f3', null], 'a frame with no member in the file is not drawn; an id outside the safe charset is drawn without a frame id');
    assert.equal(report.frameLabel, '<img src=x onerror="document.title=1">', 'a frame name stays text');
    assert.equal(report.frameChildren, 1); assert.equal(report.frameRole, 'group'); assert.match(report.frameAria, /^Frame: /);
    assert.equal(report.frameContains, true, 'the frame is drawn outside its members');
    assert.equal(report.frameBehind, true);
    assert.deepEqual(plain(report.pics[0]), { annotated: false, bar: false, missing: false, name: null, img: true });
    assert.equal(report.pics[1].annotated, false); assert.equal(report.pics[1].bar, false); assert.equal(report.pics[1].missing, true); assert.equal(report.pics[1].name, '[image not included]');
    assert.equal(report.pics[2].annotated, true, 'an old file\'s picture with no anchors stays annotated'); assert.equal(report.pics[2].bar, true);
    assert.notEqual(report.title, '1'); assert.equal(report.injected, 0);
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

test('sharing viewer relations: lines, arrows and names for known kinds only; folded ends draw nothing; the panel lists them as text; note links go only to cards in the file (headless Chrome)', async t => {
  const candidates = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].filter(Boolean);
  const chrome = candidates.find(file => fs.existsSync(file));
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-rel-'));
  try {
    const data = payload();
    data.nodes.find(node => node.id === 'heat').collapsed = true;
    data.nodes.find(node => node.id === 'root').detailHtml = '<p><a class="vam-node-link" href="#vam-node-ghost">G</a> <a class="vam-node-link" href="#vam-node-water">W</a></p>';
    data.relations = [
      { kind: 'supports', from: 'water', to: 'salt', description: '<img src=x onerror="window.__pwned=1">hostile' },
      { kind: 'contradicts', from: 'salt', to: 'water' },
      { kind: 'derives_from', from: 'water', to: 'root' },
      { kind: 'related', from: 'salt', to: 'root' },
      { kind: 'evil" onload="window.__pwned=1', from: 'water', to: 'salt' },
      { kind: 'supports', from: 'maillard', to: 'salt' },
      { kind: 'supports', from: 'water', to: 'nowhere' }
    ];
    const source = path.join(directory, 'payload.json');
    fs.writeFileSync(source, JSON.stringify(data));
    const out = path.join(directory, 'rel.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en', '--payload', source], { cwd: root });
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => {
      const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      await wait(500);
      const lines = await evaluate(`(() => ({ paths: [...document.querySelectorAll('.vam-edges path.vam-relation')].map(e => e.getAttribute('class')), polygons: document.querySelectorAll('.vam-edges polygon').length, gaps: document.querySelectorAll('.vam-edges .vam-relation-gap').length, labels: [...document.querySelectorAll('.vam-edges text.vam-relation-label')].map(e => e.textContent), evil: !!document.querySelector('[class*="evil"]'), pwned: !!window.__pwned }))()`);
      await evaluate(`document.querySelector('[data-node-id="water"]').click()`);
      await wait(200);
      const panel = await evaluate(`(() => ({ rows: [...document.querySelectorAll('.vam-relation-item')].map(e => e.textContent), imgs: document.querySelectorAll('.vam-relations img').length, pwned: !!window.__pwned }))()`);
      await evaluate(`document.querySelector('[data-node-id="root"]').click()`);
      await wait(200);
      await evaluate(`document.querySelector('a.vam-node-link[href="#vam-node-ghost"]').click()`);
      const afterGhost = await evaluate(`document.querySelector('.vam-node.is-selected')?.dataset.nodeId`);
      await evaluate(`document.querySelector('a.vam-node-link[href="#vam-node-water"]').click()`);
      await wait(200);
      return { lines, panel, afterGhost, afterWater: await evaluate(`document.querySelector('.vam-node.is-selected')?.dataset.nodeId`), hash: await evaluate('location.hash') };
    });
    assert.deepEqual(report.lines.paths.sort(), ['vam-relation vam-relation-contradicts', 'vam-relation vam-relation-derives_from', 'vam-relation vam-relation-related', 'vam-relation vam-relation-supports'], 'forged kind, folded end and unknown end draw nothing');
    assert.equal(report.lines.polygons, 4, 'supports 1, contradicts head and bar 2, derives 1, related 0');
    assert.equal(report.lines.gaps, 1);
    assert.deepEqual(report.lines.labels.sort(), ['Contradicts', 'Derives from', 'Related', 'Supports']);
    assert.equal(report.lines.evil, false);
    assert.equal(report.lines.pwned, false);
    assert.equal(report.panel.rows.length, 3, 'water: supports out, contradicts in, derives_from out');
    assert.ok(report.panel.rows.some(row => row.includes('hostile') && row.includes('<img')), 'the description is shown as text');
    assert.equal(report.panel.imgs, 0);
    assert.equal(report.panel.pwned, false);
    assert.equal(report.afterGhost, 'root', 'a link to an id that is not in the file does nothing');
    assert.equal(report.afterWater, 'water');
    assert.equal(report.hash, '', 'the link never changes the address');
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
});

// ---- share-complete P5: file cards ----
test('sharing viewer attachments: a card offers an opaque download only for a well-formed octet-stream entry; everything else says not included', () => {
  const made = [];
  const makeEl = tag => ({ tag, attrs: {}, children: [], className: '', textContent: '', listeners: {}, setAttribute(k, v) { this.attrs[k] = v; }, append(...c) { this.children.push(...c); }, addEventListener(type, fn) { this.listeners[type] = fn; }, click() { made.push({ href: this.href, download: this.download }); } });
  const blobs = []; const revoked = []; const timers = [];
  const doc = { createElement: makeEl, defaultView: { atob: value => Buffer.from(value, 'base64').toString('binary'), Blob: class { constructor(parts, init) { blobs.push({ parts, type: init.type }); } }, URL: { createObjectURL: () => 'blob:x', revokeObjectURL: url => revoked.push(url) }, setTimeout: fn => timers.push(fn) } };
  const ui = { attachmentDownload: 'Download ({0})', attachmentNotIncluded: 'Not included' };
  const link = (name, text) => ({ textContent: text, getAttribute: () => `#vam-attachment-${name}` });
  const texts = card => card.children.map(child => child.textContent);
  const ok = viewerDetail.attachmentCard(doc, link('file-1', 'page.html'), { 'file-1': 'data:application/octet-stream;base64,QUJD' }, ui);
  assert.deepEqual(texts(ok), ['HTML', 'page.html', 'Download (3 B)']);
  ok.children[2].listeners.click();
  assert.equal(blobs[0].type, 'application/octet-stream', '.html is still an opaque Blob');
  assert.deepEqual(made, [{ href: 'blob:x', download: 'page.html' }]);
  assert.equal(revoked.length, 0); timers.forEach(fn => fn()); assert.deepEqual(revoked, ['blob:x'], 'the URL is revoked after the click');
  const notIncluded = ['data:text/html;base64,QUJD', 'data:image/svg+xml;base64,QUJD', 'data:application/octet-stream;base64,@@@', 'data:application/octet-stream;base64,QUJ', 5, undefined];
  for (const data of notIncluded) assert.deepEqual(texts(viewerDetail.attachmentCard(doc, link('file-1', 'a.svg'), { 'file-1': data }, ui)), ['SVG', 'a.svg', 'Not included']);
  assert.deepEqual(texts(viewerDetail.attachmentCard(doc, link('nope', 'a.pdf'), { 'file-1': 'data:application/octet-stream;base64,QUJD' }, ui)).slice(2), ['Not included'], 'an unknown name');
  assert.deepEqual(texts(viewerDetail.attachmentCard(doc, link('__proto__', 'a.pdf'), {}, ui)).slice(2), ['Not included']);
  assert.deepEqual(texts(viewerDetail.attachmentCard(doc, link('file-1', 'Private/Dir/archive.tar.gz'), {}, ui)).slice(0, 2), ['GZ', 'archive.tar.gz'], 'a path in the text shows its file name only');
  assert.equal(viewerDetail.formatFileSize(412 * 1024), '412 KB');
  assert.equal(viewerDetail.formatFileSize(5 * 1024 * 1024), '5.0 MB');
  for (const lang of ['en', 'zh-TW', 'zh-CN', 'ja', 'ko', 'es']) { const u = text.shareViewerUiFor(lang); assert.match(u.attachmentDownload, /\{0\}/, lang); assert.ok(u.attachmentNotIncluded, lang); }
  assert.equal(text.shareViewerUiFor('zh-TW').attachmentNotIncluded, '未附上');
});

// ---- share-complete P6: click-to-play video ----
class VNode {
  constructor(tag) { this.localName = tag; this.attrs = {}; this.kids = []; this.parent = null; this.handlers = {}; this.className = ''; this.text = ''; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  append(...nodes) { for (const node of nodes) { node.parent = this; this.kids.push(node); } }
  replaceChildren(...nodes) { this.kids = []; this.append(...nodes); }
  replaceWith(node) { const at = this.parent.kids.indexOf(this); this.parent.kids[at] = node; node.parent = this.parent; this.parent = null; }
  addEventListener(type, fn) { this.handlers[type] = fn; }
  set textContent(value) { this.text = value; this.kids = []; }
  get textContent() { return this.text; }
  all() { return this.kids.flatMap(kid => [kid, ...kid.all()]); }
}
const videoFixture = hrefs => {
  const doc = { createElement: tag => new VNode(tag) };
  const root = new VNode('div');
  const links = hrefs.map(([href, cls]) => { const a = new VNode('a'); a.setAttribute('href', href); if (cls) a.setAttribute('class', cls); a.text = '▶ Cat video'; return a; });
  root.append(...links);
  root.querySelectorAll = selector => { assert.equal(selector, 'a.vam-video-link'); return root.kids.filter(kid => kid.localName === 'a' && (kid.attrs.class ?? '').split(' ').includes('vam-video-link')); };
  return { doc, root, links };
};

test('sharing video: only a marked link to a real YouTube video becomes a card; a look-alike host or an author link stays a link', () => {
  const video = load('experiences/sharing/viewer/video.ts');
  const ui = text.shareViewerUiFor('en');
  const { doc, root, links } = videoFixture([['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'vam-video-link'], ['https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ', 'vam-video-link'], ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', ''], ['https://youtu.be/short', 'vam-video-link'], ['https://youtu.be/dQw4w9WgXcQ"onload=1', 'vam-video-link']]);
  video.upgradeVideoLinks(root, doc, ui);
  assert.deepEqual(root.kids.map(kid => kid.localName), ['div', 'a', 'a', 'a', 'a'], 'one card, the other four are untouched');
  assert.equal(links[1].getAttribute('class'), 'vam-video-link', 'a fake host keeps its link');
  const card = root.kids[0];
  assert.equal(card.className, 'vam-video-card');
  assert.equal(card.all().filter(node => node.localName === 'iframe').length, 0, 'no iframe before the click');
  assert.equal(card.all().filter(node => node.localName === 'iframe' || node.attrs.src).length, 0, 'nothing that could load');
  const open = card.kids[2];
  assert.equal(open, links[0]);
  assert.equal(open.text, ui.videoOpen, 'the original link stays as the fallback');
  assert.equal(open.getAttribute('href'), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(card.kids[1].text, ui.videoNote);
  const button = card.kids[0].kids[0];
  assert.equal(button.localName, 'button'); assert.equal(button.getAttribute('type') ?? button.type, 'button');
  button.handlers.click();
  const frames = card.all().filter(node => node.localName === 'iframe');
  assert.equal(frames.length, 1);
  assert.deepEqual(plain(frames[0].attrs), {
    src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1',
    allow: 'autoplay; encrypted-media; picture-in-picture', allowfullscreen: '', referrerpolicy: 'strict-origin-when-cross-origin',
    sandbox: 'allow-scripts allow-same-origin allow-presentation allow-popups', title: 'Cat video'
  });
});

test('sharing video: the player is never in the file; the viewer drops an iframe that arrives in a note and rebuilds the detail (and so the player) for each card', () => {
  const detail = read('experiences/sharing/viewer/detail.ts');
  assert.match(detail, /"script, iframe, frame, object, embed, applet, link, meta, base"/);
  assert.ok(detail.indexOf('upgradeVideoLinks(target, doc, ui)') > detail.indexOf('root.querySelectorAll("script, iframe'), 'the strip runs before the viewer builds its own player');
  const main = read('experiences/sharing/viewer/main.ts');
  assert.match(main, /inspector\.replaceChildren\(\);/);
  assert.match(main, /const detail = make\("div", "vam-sample-detail"\);/, 'each selection builds a new detail');
  assert.ok(/if \(\/\^\[A-Za-z0-9_-\]\{1,100\}\$\/\.test\(frame\.id\)\) el\.dataset\.frameId = frame\.id;/.test(main), 'frame ids are written only when safe');
  assert.ok(!bundle.SHARE_VIEWER_JS.includes('youtube-nocookie.com') || bundle.SHARE_VIEWER_JS.includes('vam-video-card'), 'the bundle carries the player builder');
  for (const forbidden of [/url\(/, /<\/script/i, /<!--/]) { assert.doesNotMatch(bundle.SHARE_VIEWER_JS, forbidden); assert.doesNotMatch(bundle.SHARE_VIEWER_CSS, forbidden); }
});

test('sharing video: the file policy allows only the no-cookie player frame, and every language has the card text', () => {
  const shell = html.renderShareShell(text.shareViewerUiFor('en'));
  assert.ok(shell.includes(`content="default-src 'none'; img-src data: https:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-src https://www.youtube-nocookie.com https://www.facebook.com https://www.instagram.com"`), 'exact policy');
  assert.equal((shell.match(/frame-src/g) ?? []).length, 1);
  for (const lang of ['en', 'zh-TW', 'zh-CN', 'ja', 'ko', 'es']) {
    const ui = Object.values(text.shareViewerUiExtras([lang]).uiByLanguage)[0];
    for (const key of ['videoPlay', 'videoNote', 'videoOpen']) assert.ok(typeof ui[key] === 'string' && ui[key].length > 3, `${lang}.${key}`);
  }
  assert.equal(text.shareViewerUiFor('zh-TW').videoNote, '播放時才會連到 YouTube（不記錄 cookie 的版本）');
  assert.equal(text.shareViewerUiFor('zh-TW').videoOpen, '在 YouTube 開啟');
  assert.equal(text.shareViewerUiFor('zh-TW').videoPlay, '按一下播放 YouTube 影片');
});

test('sharing video: opened from a local file (file://), play opens YouTube in a new tab instead of an embed that YouTube refuses (error 153)', () => {
  const video = load('experiences/sharing/viewer/video.ts');
  const ui = text.shareViewerUiFor('en');
  const { doc, root } = videoFixture([['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'vam-video-link']]);
  doc.location = { protocol: 'file:' };
  video.upgradeVideoLinks(root, doc, ui);
  const card = root.kids[0];
  const play = card.kids[0].kids[0];
  assert.equal(play.localName, 'a', 'a real link, so a click never builds an embed');
  assert.equal(play.getAttribute('href'), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(play.getAttribute('target'), '_blank');
  assert.equal(play.getAttribute('rel'), 'noopener noreferrer');
  assert.equal(play.handlers.click, undefined);
  assert.equal(card.all().filter(node => node.localName === 'iframe').length, 0);
  assert.equal(card.kids[1].text, ui.videoNoteLocal, 'the note says it plays on YouTube in a new tab');
  for (const lang of ['zh-TW', 'zh-CN', 'en', 'ja', 'ko', 'es']) assert.ok(text.shareViewerUiFor(lang).videoNoteLocal.length > 3, lang);
});

test('sharing video: Facebook and Instagram play in the card both from a file and from a web address, with their official embed', () => {
  const video = load('experiences/sharing/viewer/video.ts');
  const ui = text.shareViewerUiFor('en');
  for (const protocol of ['file:', 'http:']) {
    const { doc, root } = videoFixture([['https://www.instagram.com/reel/DgF28H6PcXh/', 'vam-video-link'], ['https://www.facebook.com/facebook/videos/1128464476453508/', 'vam-video-link']]);
    doc.location = { protocol };
    video.upgradeVideoLinks(root, doc, ui);
    const [ig, fb] = root.kids;
    for (const [card, site, src, tall] of [[ig, 'Instagram', 'https://www.instagram.com/reel/DgF28H6PcXh/embed', true], [fb, 'Facebook', 'https://www.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Ffacebook%2Fvideos%2F1128464476453508%2F&show_text=false', false]]) {
      assert.equal(card.className, 'vam-video-card', `${protocol} ${site}`);
      assert.equal(card.all().filter(node => node.localName === 'iframe').length, 0, 'nothing loads before the click');
      const button = card.kids[0].kids[0];
      assert.equal(button.localName, 'button', `${protocol} ${site}: plays in the card`);
      assert.equal(button.getAttribute('aria-label'), `${ui.videoPlaySite.replace('{0}', site)}: Cat video`);
      assert.equal(card.kids[1].text, ui.videoNoteSite.replace('{0}', site));
      assert.equal(card.kids[2].text, ui.videoOpenSite.replace('{0}', site));
      button.handlers.click();
      const frames = card.all().filter(node => node.localName === 'iframe');
      assert.equal(frames.length, 1);
      assert.equal(frames[0].attrs.src, src);
      assert.equal(frames[0].attrs.sandbox, 'allow-scripts allow-same-origin allow-presentation allow-popups');
      assert.equal(frames[0].attrs.referrerpolicy, 'strict-origin-when-cross-origin');
      assert.equal((frames[0].className ?? '').includes('vam-video-tall'), tall);
    }
  }
  const shell = html.renderShareShell(ui);
  assert.ok(shell.includes('frame-src https://www.youtube-nocookie.com https://www.facebook.com https://www.instagram.com"'), 'the policy allows exactly the three player hosts');
  for (const lang of ['en', 'zh-TW', 'zh-CN', 'ja', 'ko', 'es']) for (const key of ['videoPlaySite', 'videoNoteSite', 'videoOpenSite']) assert.match(text.shareViewerUiFor(lang)[key], /\{0\}/, `${lang}.${key}`);
  assert.equal(text.shareViewerUiFor('zh-TW').videoOpenSite, '在 {0} 開啟');
});

// ---- Map share page at phone width (P3): one-line bar, no sticky heading, install and license in the outline foot.
const PHONE_BAR = `(() => {
  const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility === 'visible'; };
  const toolbar = document.querySelector('.vam-toolbar');
  const box = toolbar.getBoundingClientRect();
  const items = Array.from(toolbar.querySelectorAll(':scope > *, .vam-toolbar-actions > *')).filter(vis);
  const small = Array.from(document.querySelectorAll('.vam-toolbar button, .vam-toolbar select, .vam-toolbar a, .vam-outline-footer a, #vam-license-notice summary')).filter(vis)
    .filter(el => { const r = el.getBoundingClientRect(); return r.width < 43.5 || r.height < 43.5; }).map(el => el.className + ' ' + Math.round(el.getBoundingClientRect().width) + 'x' + Math.round(el.getBoundingClientRect().height));
  const license = document.getElementById('vam-license-notice');
  const footer = document.querySelector('.vam-outline-footer');
  return {
    barHeight: Math.round(box.height), oneRow: items.every(el => el.getBoundingClientRect().top >= box.top - 1 && el.getBoundingClientRect().bottom <= box.bottom + 1),
    items: items.map(el => el.className || el.tagName), small,
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    sticky: Array.from(document.querySelectorAll('*')).filter(el => getComputedStyle(el).position === 'sticky').map(el => el.className || el.tagName),
    footer: footer ? Array.from(footer.children).map(el => el.id || el.className) : null, licenseIn: license ? (license.closest('.vam-outline-footer') ? 'footer' : (license.parentElement.tagName)) : null,
    licensePosition: license ? getComputedStyle(license).position : null,
    barClose: document.querySelector('.vam-bar-close') ? { hidden: document.querySelector('.vam-bar-close').hidden, display: getComputedStyle(document.querySelector('.vam-bar-close')).display } : null,
    sharedInToolbar: !!toolbar.querySelector(':scope > .vam-shared'), installInActions: !!toolbar.querySelector(':scope > .vam-toolbar-actions > .vam-install'),
    installVisible: vis(document.querySelector('.vam-install'))
  };
})()`;
const PHONE_NOTE = `(() => {
  const panel = document.querySelector('.vam-inspector');
  const pr = panel.getBoundingClientRect();
  const heading = panel.querySelector('.vam-inspector-heading');
  const covered = [];
  for (const el of Array.from(panel.querySelectorAll('p, li, img, h3, table'))) {
    const r = el.getBoundingClientRect();
    const top = Math.max(r.top, pr.top), bottom = Math.min(r.bottom, pr.bottom);
    if (bottom - top < 6 || r.width < 4) continue;
    const hit = document.elementFromPoint(r.left + Math.min(r.width / 2, 40), (top + bottom) / 2);
    if (!hit || !(el.contains(hit) || hit.contains(el))) covered.push((hit && (hit.className || hit.tagName)) + ' over ' + el.tagName + ' ' + el.textContent.slice(0, 20));
  }
  const toolbar = document.querySelector('.vam-toolbar').getBoundingClientRect();
  return {
    scrollTop: Math.round(panel.scrollTop), panelTop: Math.round(pr.top), toolbarBottom: Math.round(toolbar.bottom), panelWidth: Math.round(pr.width),
    headingPosition: getComputedStyle(heading).position, headingButton: getComputedStyle(heading.querySelector('button')).display, headingBottom: Math.round(heading.getBoundingClientRect().bottom),
    covered, imgs: panel.querySelectorAll('img').length,
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, panelOverflow: panel.scrollWidth - panel.clientWidth,
    hidden: panel.hidden, barClose: document.querySelector('.vam-bar-close')?.hidden ?? null,
    focusIsCard: document.activeElement === document.querySelector('[data-node-id="heat"]'),
    bar: Math.round(toolbar.height)
  };
})()`;
for (const [width, height] of [[375, 640], [320, 640], [1280, 800]]) {
  const phone = width < 700;
  test(`sharing viewer map page (not a book) at ${width}x${height}: ${phone ? 'one-line bar, heading scrolls with the text, install and license in the outline foot, Close in the bar' : 'wide DOM and behaviour unchanged'} (headless Chrome)`, async t => {
    const report = await bookPage(t, 'map-phone', ['--translate', 'ja', '--content-language', 'en', '--default-language', 'en'], width, height, async ({ evaluate, click, key, shot, send }) => {
      const result = { bar: await evaluate(PHONE_BAR) };
      await shot('1-bar');
      if (phone) {
        await click(TOGGLE);
        result.drawer = await evaluate(PHONE_BAR);
        result.drawerState = await evaluate(`(() => { const o = document.querySelector('.vam-outline'); const f = document.querySelector('.vam-outline-footer').getBoundingClientRect(); const r = o.getBoundingClientRect(); return { hidden: o.hidden, footerInside: f.top >= r.top - 1 && f.bottom <= r.bottom + 1, install: document.querySelector('.vam-outline-footer .vam-install').getAttribute('href') }; })()`);
        await shot('2-drawer');
        await key('Escape');
      }
      await click('[data-node-id="heat"]');
      await new Promise(resolve => setTimeout(resolve, 300));
      result.open = await evaluate(PHONE_NOTE);
      await shot('3-note-top');
      result.scrolled = [];
      for (const y of [260, 700]) {
        await evaluate(`document.querySelector('.vam-inspector').scrollTop = ${y}`);
        result.scrolled.push(await evaluate(PHONE_NOTE));
        if (y === 700) await shot('4-note-scrolled');
      }
      if (phone) {
        await evaluate(`document.querySelector('.vam-inspector').scrollTop = 0`);
        await click('.vam-bar-close');
        result.closed = await evaluate(`({ hidden: document.querySelector('.vam-inspector').hidden, barClose: document.querySelector('.vam-bar-close').hidden, focusIsCard: document.activeElement === document.querySelector('[data-node-id="heat"]') })`);
        // The wide DOM comes back when the window grows (rotation): no leftovers of the phone bar.
        await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
        await new Promise(resolve => setTimeout(resolve, 400));
        result.grown = await evaluate(PHONE_BAR);
      }
      return result;
    });
    if (!report) return;
    const check = (bar, where) => {
      assert.ok(bar.pageOverflow <= 0, `no sideways scroll ${where}: ${bar.pageOverflow}`);
      if (phone) {
        assert.ok(bar.barHeight <= 56, `the fixed top area is one row of at most 56px ${where}: ${bar.barHeight}`);
        assert.equal(bar.oneRow, true, `every bar item sits inside the one row ${where}: ${bar.items}`);
        assert.deepEqual(bar.small, [], `controls are at least 44x44 ${where}`);
        assert.deepEqual(bar.sticky, [], `nothing is sticky ${where}`);
        assert.equal(bar.sharedInToolbar, false);
        assert.equal(bar.installInActions, false);
        assert.deepEqual(bar.footer, ['vam-shared', 'vam-made-with', 'vam-install', 'vam-license-notice'], `the foot holds read-only, install and license ${where}`);
        assert.equal(bar.licenseIn, 'footer');
        assert.equal(bar.licensePosition, 'static', 'the license no longer floats over the page');
      }
    };
    if (phone) {
      check(report.bar, 'at first');
      assert.deepEqual(report.bar.barClose, { hidden: true, display: 'none' }, 'Close is only in the bar while a topic is open');
      assert.ok(report.bar.items.includes('vam-language'), 'the language select stays in the bar');
      assert.equal(report.bar.installVisible, false, 'install is not in the shut drawer');
      assert.equal(report.drawerState.hidden, false);
      assert.equal(report.drawerState.footerInside, true, 'the foot is inside the drawer');
      assert.match(report.drawerState.install, /^https:/);
      assert.equal(report.drawer.installVisible, true);
      assert.deepEqual(report.drawer.small, [], 'drawer controls are at least 44x44');
      assert.equal(report.drawer.pageOverflow <= 0, true);
      assert.equal(report.open.hidden, false);
      assert.equal(report.open.barClose, false, 'Close shows in the bar');
      assert.equal(report.open.headingButton, 'none', 'the panel heading has no Close of its own on a phone');
      assert.equal(report.open.headingPosition, 'static', 'the heading is not sticky');
      assert.ok(report.open.imgs > 0, 'the heat note has a picture to cover');
      for (const state of [report.open, ...report.scrolled]) {
        assert.ok(state.bar <= 56);
        assert.ok(state.panelTop >= state.toolbarBottom - 1, `the panel starts below the bar: ${state.panelTop} / ${state.toolbarBottom}`);
        assert.deepEqual(state.covered, [], `no text or picture is covered at scroll ${state.scrollTop}`);
        assert.ok(state.pageOverflow <= 0 && state.panelOverflow <= 0, `no sideways scroll at scroll ${state.scrollTop}: ${state.pageOverflow}/${state.panelOverflow}`);
      }
      assert.ok(report.scrolled[1].scrollTop > 0 && report.scrolled[1].headingBottom < report.scrolled[1].panelTop, 'the heading scrolled away with the text');
      assert.equal(report.closed.hidden, true, 'Close shuts the panel');
      assert.equal(report.closed.barClose, true, 'Close hides itself again');
      assert.equal(report.closed.focusIsCard, true, 'focus goes back to the card');
      assert.deepEqual([report.grown.footer, report.grown.barClose, report.grown.sharedInToolbar, report.grown.installInActions, report.grown.licensePosition], [null, null, true, true, 'fixed'], 'growing past the breakpoint puts everything back where the wide page has it');
    } else {
      assert.equal(report.bar.sharedInToolbar, true);
      assert.equal(report.bar.installInActions, true);
      assert.equal(report.bar.footer, null);
      assert.equal(report.bar.barClose, null, 'no phone Close on a wide page');
      assert.equal(report.bar.licensePosition, 'fixed', 'the license stays in its corner');
      assert.equal(report.open.headingButton, 'flex', 'the heading Close stays (a flex item of the heading row)');
    }
  });
}

// ---- Illustrated book reading page (P2): headless Chrome at 375x640, 320x640 and 1280x800. Real mouse and key events; no Obsidian, no AI.
const BOOK_ORDER = ['root', 'heat', 'maillard', 'amino', 'deep', 'sugars', 'caramel', 'water', 'a1', 'a2', 'salt', 's1'];
const BOOK_TITLES = Object.fromEntries(payload().nodes.map(node => [node.id, node.title]));
/** Geometry and style facts of the reading page right now, all measured in the page. */
const READING_AUDIT = `(() => {
  const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility === 'visible'; };
  const root = document.querySelector('.vam-read');
  // Whole-page scrolling: the sticky bar (and, wide, the sticky contents column) are the only pinned layers.
  const fixedOrSticky = Array.from(document.querySelectorAll('*')).filter(el => el !== root && !el.matches('.vam-read-bar, .vam-read-toc') && ['fixed', 'sticky'].includes(getComputedStyle(el).position) && vis(el)).map(el => el.className || el.tagName);
  const bar = document.querySelector('.vam-read-bar').getBoundingClientRect();
  const scroller = document.querySelector('.vam-read-scroll');
  const column = document.querySelector('.vam-read-column');
  const colBox = column.getBoundingClientRect();
  const text = Array.from(document.querySelectorAll('.vam-read-note p, .vam-read-note li, .vam-read-summary')).filter(vis);
  const covered = [];
  for (const el of text) {
    const r = el.getBoundingClientRect();
    const top = Math.max(r.top, bar.bottom), bottom = Math.min(r.bottom, window.innerHeight);
    if (bottom - top < 4) continue;
    const hit = document.elementFromPoint(r.left + Math.min(r.width / 2, 40), (top + bottom) / 2);
    if (!hit || !el.contains(hit)) covered.push((hit && (hit.className || hit.tagName)) + ' over ' + el.textContent.slice(0, 20));
  }
  const small = Array.from(document.querySelectorAll('.vam-read-bar button, .vam-read-bar select, .vam-read-toc-item, .vam-read-next, .vam-read-install, #vam-license-notice summary')).filter(vis)
    .filter(el => { const r = el.getBoundingClientRect(); return r.width < 43.5 || r.height < 43.5; }).map(el => el.className + ' ' + Math.round(el.getBoundingClientRect().width) + 'x' + Math.round(el.getBoundingClientRect().height));
  return {
    fixedOrSticky, barHeight: bar.height, barTop: bar.top,
    stickyHeadings: Array.from(document.querySelectorAll('.vam-inspector-heading')).filter(el => getComputedStyle(el).position === 'sticky').length,
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, scrollOverflow: scroller.scrollWidth - scroller.clientWidth,
    minFont: Math.min(...text.map(el => parseFloat(getComputedStyle(el).fontSize))),
    imgs: Array.from(document.querySelectorAll('.vam-read-note img')).map(img => ({ w: img.getBoundingClientRect().width, col: colBox.width })),
    covered, small, noteLine: parseFloat(getComputedStyle(document.querySelector('.vam-read-note p') || document.querySelector('.vam-read-summary')).lineHeight), noteGap: parseFloat(getComputedStyle(document.querySelector('.vam-read-note p') || document.querySelector('.vam-read-summary')).marginTop), noteFont: parseFloat(getComputedStyle(document.querySelector('.vam-read-note p') || document.querySelector('.vam-read-summary')).fontSize), columnWidth: colBox.width, columnLeft: colBox.left - scroller.getBoundingClientRect().left, columnRight: scroller.getBoundingClientRect().left + scroller.clientWidth - colBox.right, scrollbar: scroller.offsetWidth - scroller.clientWidth
  };
})()`;
const READING_STATE = `(() => {
  const scroller = document.querySelector('.vam-read-scroll');
  const id = document.querySelector('.vam-read-toc [aria-current="true"]')?.dataset.readId ?? null;
  const section = id ? document.querySelector('.vam-read-section[data-read-id="' + id + '"]') : null;
  const toc = document.querySelector('.vam-read-toc');
  return {
    id, title: document.querySelector('.vam-read-current').textContent,
    sectionTop: section ? Math.round(section.getBoundingClientRect().top - document.querySelector('.vam-read-bar').getBoundingClientRect().bottom) : null,
    drawer: document.querySelector('.vam-read-toc').classList.contains('is-open'), expanded: document.querySelector('.vam-read-menu').getAttribute('aria-expanded'),
    focusIsHeading: document.activeElement?.closest('.vam-read-section')?.dataset.readId ?? null, focusTag: document.activeElement?.tagName,
    focusMenu: document.activeElement === document.querySelector('.vam-read-menu'),
    readingShown: !document.querySelector('.vam-read').hidden, tocWidth: toc.getBoundingClientRect().width, tocDisplay: getComputedStyle(toc).display,
    menuDisplay: getComputedStyle(document.querySelector('.vam-read-menu')).display, installDisplay: getComputedStyle(document.querySelector('.vam-read-bar-install')).display
  };
})()`;
const MAP_STATE = `(() => {
  const reading = document.querySelector('.vam-node.is-reading');
  const view = document.querySelector('.vam-viewport').getBoundingClientRect();
  const r = reading?.getBoundingClientRect();
  const button = document.querySelector('.vam-read-button');
  const b = button.getBoundingClientRect();
  return {
    readingId: reading?.dataset.nodeId ?? null, inView: !!r && r.left >= view.left - 1 && r.right <= view.right + 1 && r.top >= view.top - 1 && r.bottom <= view.bottom + 1,
    toolbarVisible: getComputedStyle(document.querySelector('.vam-toolbar')).visibility === 'visible', toolbarInert: document.querySelector('.vam-toolbar').hasAttribute('inert'),
    buttonText: button.textContent, buttonHidden: button.hidden, buttonSize: [Math.round(b.width), Math.round(b.height)], readingHidden: document.querySelector('.vam-read')?.hidden ?? null
  };
})()`;

async function bookPage(t, name, args, width, height, drive, payloadFile = path.join(root, 'tests/fixtures/sharing/viewer-payload.json'), patchHtml = null) {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), `vam-share-${name}-`));
  try {
    const out = path.join(directory, `${name}.html`);
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en', '--payload', payloadFile, ...args], { cwd: root });
    if (patchHtml) fs.writeFileSync(out, patchHtml(fs.readFileSync(out, 'utf8')));
    return await dumpDomLight(chrome, directory, pathToFileURL(out).href, 120000, async send => {
      const tools = pageTools(send);
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 700 });
      await tools.reload();
      const shots = process.env.VAM_SHARE_SHOTS;
      const shot = async label => {
        if (!shots) return;
        fs.mkdirSync(shots, { recursive: true });
        fs.writeFileSync(path.join(shots, `${name}-${width}-${label}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      };
      return await drive({ ...tools, send, shot });
    });
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
}

for (const [width, height] of [[375, 640], [320, 640], [1280, 800]]) {
  const phone = width < 700;
  test(`sharing viewer reading page: book.open "read" opens one scrolling page that is clear of fixed layers, jumps by contents, goes to the map and back (headless Chrome, ${width}x${height})`, async t => {
    const report = await bookPage(t, 'book-read', ['--book', 'read'], width, height, async ({ evaluate, click, key, shot }) => {
      const result = { steps: [] };
      const sectionTop = id => evaluate(`Math.round(document.querySelector('.vam-read-section[data-read-id="${id}"]').getBoundingClientRect().top - document.querySelector('.vam-read-bar').getBoundingClientRect().bottom)`);
      result.first = await evaluate(READING_STATE);
      result.order = await evaluate(`Array.from(document.querySelectorAll('.vam-read-toc [data-read-id]')).map(el => el.dataset.readId)`);
      result.numbers = await evaluate(`Array.from(document.querySelectorAll('.vam-read-toc .vam-read-toc-n')).map(el => el.textContent)`);
      result.kickers = await evaluate(`Object.fromEntries(Array.from(document.querySelectorAll('.vam-read-section[data-read-id]')).map(el => [el.dataset.readId, el.querySelector('.vam-read-kicker')?.textContent ?? null]))`);
      result.sectionIds = await evaluate(`Array.from(document.querySelectorAll('.vam-read-section')).map(el => el.dataset.readId)`);
      result.cover = await evaluate(`({ title: document.querySelector('.vam-read-title').textContent, count: document.querySelector('.vam-read-count').textContent, summary: document.querySelector('.vam-read-cover .vam-read-summary')?.textContent ?? null, inlineToc: getComputedStyle(document.querySelector('.vam-read-intoc')).display, inlineTocAtTop: document.querySelector('.vam-read-intoc').getBoundingClientRect().top < window.innerHeight, mapHidden: getComputedStyle(document.querySelector('.vam-workspace')).visibility, mapInert: document.querySelector('.vam-workspace').hasAttribute('inert'), cards: document.querySelectorAll('.vam-node').length })`);
      await shot('1-cover');
      result.audits = [];
      for (const id of ['root', 'heat', 'maillard', 'water', 's1']) {
        await evaluate(`(() => { const el = document.querySelector('.vam-read-section[data-read-id="${id}"]'); document.scrollingElement.scrollTop = el.getBoundingClientRect().top - document.querySelector('.vam-read-bar').getBoundingClientRect().bottom + document.scrollingElement.scrollTop; })()`);
        result.audits.push({ id, ...(await evaluate(READING_AUDIT)) });
      }
      await evaluate(`document.scrollingElement.scrollTop = 1e6`);
      result.bottom = await evaluate(READING_AUDIT);
      result.license = await evaluate(`(() => { const l = document.getElementById('vam-license-notice'); return { inSlot: !!l.closest('.vam-read-license'), position: getComputedStyle(l).position, staticClass: l.classList.contains('is-static') }; })()`);
      await shot('2-end');
      await evaluate(`document.scrollingElement.scrollTop = 0`);
      // Contents: a jump lands the chapter under the bar and updates the bar.
      if (phone) {
        await click('.vam-read-menu');
        result.drawerOpen = await evaluate(READING_STATE);
        await shot('3-drawer');
        await click('.vam-read-toc.is-open [data-read-id="water"]');
      } else await click('.vam-read-toc [data-read-id="water"]');
      result.afterJump = await evaluate(READING_STATE);
      await shot('4-chapter');
      await evaluate(`document.scrollingElement.scrollTop = 0`);
      await evaluate(`document.querySelector('.vam-read-section[data-read-id="heat"] .vam-read-next').scrollIntoView({ block: 'center' })`); // a real click only lands on what is on screen
      await click('.vam-read-section[data-read-id="heat"] .vam-read-next');
      result.afterNext = await evaluate(READING_STATE);
      result.lastNext = await evaluate(`document.querySelectorAll('.vam-read-section[data-read-id="s1"] .vam-read-next').length`);
      // The last chapter is too short to reach the top: it still becomes the current one.
      if (phone) { await click('.vam-read-menu'); await click('.vam-read-toc.is-open [data-read-id="s1"]'); } else await click('.vam-read-toc [data-read-id="s1"]');
      await new Promise(resolve => setTimeout(resolve, 200));
      result.afterLast = await evaluate(READING_STATE);
      // Escape shuts the drawer and gives focus back to the menu button.
      if (phone) {
        await click('.vam-read-menu');
        await key('Escape');
        result.afterEscape = await evaluate(READING_STATE);
      }
      // Reading -> map: the chapter being read is marked and in view.
      if (phone) await click('.vam-read-menu');
      await click(phone ? '.vam-read-toc.is-open [data-read-id="heat"]' : '.vam-read-toc [data-read-id="heat"]');
      result.beforeMap = await evaluate(READING_STATE);
      await click('.vam-read-map');
      result.map = await evaluate(MAP_STATE);
      await shot('5-map');
      result.licenseInMap = await evaluate(`(() => { const l = document.getElementById('vam-license-notice'); return { position: getComputedStyle(l).position, inSlot: !!l.closest('.vam-read-license') }; })()`);
      await click('[data-node-id="salt"]');
      result.afterCardClick = await evaluate(READING_STATE);
      await click('.vam-read-map');
      await evaluate(`document.querySelector('[data-node-id="water"]').focus()`);
      await key('Enter');
      result.afterEnter = await evaluate(READING_STATE);
      await click('.vam-read-map');
      await click('.vam-read-button');
      result.afterBack = await evaluate(READING_STATE);
      return result;
    });
    if (!report) return;
    assert.equal(report.first.readingShown, true);
    assert.equal(report.first.id, 'root');
    assert.deepEqual(report.order, BOOK_ORDER, 'the contents follow the outline order');
    assert.deepEqual(report.numbers, ['1', '2', '3'], 'only the direct children of the root are numbered');
    assert.deepEqual(report.sectionIds, BOOK_ORDER);
    assert.equal(report.kickers.maillard, 'Chapter 1 · Heat and food');
    assert.equal(report.kickers.deep, 'Chapter 1 · Heat and food');
    assert.equal(report.kickers.a1, 'Chapter 2 · Water in food');
    assert.equal(report.kickers.water, 'Chapter 2');
    assert.equal(report.cover.title, payload().title, 'the cover shows the book (map) title');
    assert.equal(report.cover.count, '3 chapters');
    assert.equal(report.cover.summary, 'The big picture of why food changes when we cook it.', 'the cover carries the root summary');
    assert.equal(report.cover.mapHidden, 'hidden');
    assert.equal(report.cover.mapInert, true);
    assert.ok(report.cover.cards > 0, 'the map keeps its cards (laid out, not removed)');
    if (phone) { assert.equal(report.cover.inlineToc, 'block'); assert.equal(report.cover.inlineTocAtTop, true, 'the phone shows the contents right under the cover'); } else assert.equal(report.cover.inlineToc, 'none');
    for (const audit of [...report.audits, report.bottom]) {
      const where = `at ${audit.id ?? 'bottom'}`;
      assert.deepEqual(audit.fixedOrSticky, [], `no fixed or sticky layer but the bar and the wide contents column ${where}`);
      assert.ok(audit.barHeight <= 56 && audit.barTop === 0, `one bar row of at most 56px ${where}: ${audit.barHeight}`);
      assert.equal(audit.stickyHeadings, 0);
      assert.ok(audit.pageOverflow <= 0 && audit.scrollOverflow <= 0, `no sideways scroll ${where}: ${audit.pageOverflow}/${audit.scrollOverflow}`);
      assert.ok(audit.minFont >= 17, `body text is at least 17px ${where}: ${audit.minFont}`);
      assert.deepEqual(audit.covered, [], `no text is covered ${where}`);
      assert.deepEqual(audit.small, [], `every control is at least 44x44 ${where}`);
      for (const img of audit.imgs) assert.ok(img.w <= img.col + 0.5, `image fits the column ${where}`);
    }
    assert.ok(report.audits.some(audit => audit.imgs.length), 'the heat chapter has an image to measure');
    assert.deepEqual(report.license, { inSlot: true, position: 'static', staticClass: true }, 'the license sits at the end of the book, not floating');
    if (phone) {
      assert.equal(report.audits[1].noteFont, 17, 'phone body text stays 17px');
      assert.equal(report.audits[1].noteLine, 1.75 * 17, 'phone line height is 1.75');
      assert.equal(report.audits[1].noteGap, 17, 'phone paragraph gap is 1em');
      assert.equal(report.first.menuDisplay, 'flex', 'shown (a flex item of the bar, so inline-flex computes to flex)');
      assert.equal(report.drawerOpen.drawer, true);
      assert.equal(report.drawerOpen.expanded, 'true');
    } else {
      assert.equal(report.first.menuDisplay, 'none');
      assert.equal(report.first.installDisplay, 'flex', 'the wide bar carries a small install button');
      assert.equal(report.first.tocWidth, 260);
      assert.ok(report.audits[1].columnWidth <= 612.5, `the reading column is at most 34em (612px at 18px): ${report.audits[1].columnWidth}`);
      assert.equal(report.audits[1].noteLine, 1.8 * 18, 'wide line height is 1.8');
      assert.equal(report.audits[1].noteFont, 18, 'wide body text is 18px');
      assert.ok(Math.abs(report.audits[1].columnLeft - report.audits[1].columnRight) <= 2, `the column is centred: ${report.audits[1].columnLeft} / ${report.audits[1].columnRight}`);
    }
    assert.equal(report.afterJump.id, 'water');
    assert.equal(report.afterJump.title, 'Water in food');
    assert.ok(report.afterJump.sectionTop >= 0 && report.afterJump.sectionTop <= 4, `the chapter is right under the bar: ${report.afterJump.sectionTop}`);
    assert.equal(report.afterJump.drawer, false, 'a jump shuts the drawer');
    assert.equal(report.afterJump.focusIsHeading, 'water', 'focus goes to the chapter heading');
    assert.equal(report.afterJump.focusTag, 'H2');
    assert.equal(report.afterNext.id, 'maillard');
    assert.equal(report.afterNext.title, 'Maillard reaction');
    assert.ok(report.afterNext.sectionTop >= 0 && report.afterNext.sectionTop <= 4);
    assert.equal(report.lastNext, 0, 'the last section has no next-chapter link');
    assert.equal(report.afterLast.id, 's1', 'a last section too short to reach the top is still the current one');
    assert.equal(report.afterLast.title, 'Brining');
    if (phone) {
      assert.equal(report.afterEscape.drawer, false);
      assert.equal(report.afterEscape.focusMenu, true, 'Escape returns focus to the menu button');
    }
    assert.equal(report.map.readingId, report.beforeMap.id, 'the card of the chapter being read is marked');
    assert.equal(report.map.inView, true, 'and it is in the visible part of the map');
    assert.equal(report.map.toolbarVisible, true);
    assert.equal(report.map.toolbarInert, false);
    assert.match(report.map.buttonText, /Back to reading/);
    assert.ok(report.map.buttonSize[0] >= 44 && report.map.buttonSize[1] >= 44, `the way back is at least 44x44: ${report.map.buttonSize}`);
    assert.equal(report.map.readingHidden, true);
    assert.equal(report.licenseInMap.inSlot, false);
    assert.equal(report.licenseInMap.position, phone ? 'static' : 'fixed', phone ? 'on a phone the map keeps the license in the outline foot' : 'on the map the license is back in its corner');
    assert.equal(report.afterCardClick.readingShown, true, 'a card leads back to its chapter');
    assert.equal(report.afterCardClick.id, 'salt');
    assert.equal(report.afterEnter.id, 'water', 'Enter on a card leads back to its chapter too');
    assert.equal(report.afterBack.readingShown, true);
    assert.equal(report.afterBack.id, 'water', 'the way back returns to the chapter that was being read');
  });
}

// Whole-page scrolling (owner decided from the research report): the document scrolls, the bar is sticky, the map overlay keeps the reader's place.
for (const [width, height] of [[375, 640], [1280, 800]]) {
  const phone = width < 700;
  test(`sharing viewer reading page: the whole page scrolls under a sticky one-row bar and the place survives a trip to the map (headless Chrome, ${width}x${height})`, async t => {
    const report = await bookPage(t, 'book-page-scroll', ['--book', 'read'], width, height, async ({ evaluate, click, shot }) => {
      const result = {};
      const facts = `(() => { const bar = document.querySelector('.vam-read-bar'); const b = bar.getBoundingClientRect(); const toc = document.querySelector('.vam-read-toc'); return {
        top: Math.round(document.scrollingElement.scrollTop), innerScroll: document.querySelector('.vam-read-scroll').scrollTop, innerOverflow: getComputedStyle(document.querySelector('.vam-read-scroll')).overflowY,
        docScrollable: document.scrollingElement.scrollHeight > window.innerHeight, barPosition: getComputedStyle(bar).position, barTop: Math.round(b.top), barHeight: Math.round(b.height),
        bodyOverflow: getComputedStyle(document.body).overflowY, tocPosition: getComputedStyle(toc).position, tocTop: Math.round(toc.getBoundingClientRect().top), tocDisplay: getComputedStyle(toc).display,
        pageOverflow: document.documentElement.scrollWidth - window.innerWidth, current: document.querySelector('.vam-read-toc [aria-current="true"]')?.dataset.readId ?? null
      }; })()`;
      result.start = await evaluate(facts);
      if (phone) { await click('.vam-read-menu'); await click('.vam-read-toc.is-open [data-read-id="water"]'); } else await click('.vam-read-toc [data-read-id="water"]');
      await evaluate(`document.scrollingElement.scrollTop += 90`);
      await new Promise(resolve => setTimeout(resolve, 150));
      result.scrolled = await evaluate(facts);
      await shot('1-scrolled');
      await click('.vam-read-map');
      result.map = await evaluate(`({ top: Math.round(document.scrollingElement.scrollTop), bodyOverflow: getComputedStyle(document.body).overflowY, scrollable: document.scrollingElement.scrollHeight > window.innerHeight, viewportH: Math.round(document.querySelector('.vam-viewport').getBoundingClientRect().height), cards: document.querySelectorAll('.vam-node').length })`);
      await evaluate(`window.scrollTo(0, 300)`);
      result.mapAfterWheel = await evaluate(`Math.round(document.scrollingElement.scrollTop)`);
      await click('.vam-read-button');
      await new Promise(resolve => setTimeout(resolve, 150));
      result.back = await evaluate(facts);
      return result;
    });
    if (!report) return;
    assert.equal(report.start.innerOverflow, 'visible', 'the old inner scroll box is gone');
    assert.equal(report.start.barPosition, 'sticky');
    assert.ok(report.start.barHeight <= 56, `one bar row: ${report.start.barHeight}`);
    assert.ok(report.scrolled.top > 0 && report.scrolled.docScrollable, `the document itself scrolls: ${report.scrolled.top}`);
    assert.equal(report.scrolled.innerScroll, 0);
    assert.equal(report.scrolled.barTop, 0, 'the bar stays at the top while the page scrolls');
    assert.equal(report.scrolled.current, 'water');
    assert.ok(report.scrolled.pageOverflow <= 0);
    if (!phone) { assert.equal(report.scrolled.tocPosition, 'sticky'); assert.ok(report.scrolled.tocTop <= report.scrolled.barHeight + 1, 'the wide contents column stays in view'); }
    assert.equal(report.map.bodyOverflow, 'hidden', 'the page does not scroll under the map');
    assert.equal(report.map.scrollable, false);
    assert.equal(report.mapAfterWheel, 0);
    assert.ok(report.map.cards > 0 && report.map.viewportH > 100, `the map still measures: ${JSON.stringify(report.map)}`);
    assert.ok(Math.abs(report.back.top - report.scrolled.top) <= 1, `the scroll place survives the map: ${report.scrolled.top} -> ${report.back.top}`);
    assert.equal(report.back.current, 'water');
  });
}

test('sharing viewer reading page: a file that opens on the map keeps its first screen and gains a Read button; a plain file has no reading page (headless Chrome, 375x640)', async t => {
  const report = await bookPage(t, 'book-map', ['--book', 'map'], 375, 640, async ({ evaluate, click, shot }) => {
    const result = {};
    result.start = await evaluate(`(() => { const b = document.querySelector('.vam-read-button'); const r = b.getBoundingClientRect(); return { text: b.textContent, hidden: b.hidden, size: [Math.round(r.width), Math.round(r.height)], reading: document.querySelector('.vam-read'), cards: document.querySelectorAll('.vam-node').length, mapVisible: getComputedStyle(document.querySelector('.vam-workspace')).visibility }; })()`);
    await shot('1-map');
    await click('.vam-read-button');
    result.read = await evaluate(READING_STATE);
    result.buttonHidden = await evaluate(`document.querySelector('.vam-read-button').hidden`);
    return result;
  });
  if (!report) return;
  assert.equal(report.start.text, 'Read');
  assert.equal(report.start.hidden, false);
  assert.ok(report.start.size[0] >= 44 && report.start.size[1] >= 44, `the Read button is at least 44x44: ${report.start.size}`);
  assert.equal(report.start.reading, null, 'the reading page is built only when asked for');
  assert.ok(report.start.cards > 0);
  assert.equal(report.start.mapVisible, 'visible');
  assert.equal(report.read.readingShown, true);
  assert.equal(report.buttonHidden, true);
  const plain = await bookPage(t, 'book-none', [], 375, 640, async ({ evaluate }) => evaluate(`({ reading: !!document.querySelector('.vam-read'), button: !!document.querySelector('.vam-read-button') })`));
  assert.deepEqual(plain, { reading: false, button: false });
});

test('sharing viewer reading page: switching the language rewrites the titles, notes and interface text and stays on the same chapter (headless Chrome, 375x640)', async t => {
  const ja = dictionaries.SHARE_VIEWER_UI_EXTRA.ja; // ja is an extra-dictionary language, not a plugin language
  const report = await bookPage(t, 'book-lang', ['--book', 'read', '--translate', 'en,ja', '--content-language', 'zh-TW'], 375, 640, async ({ evaluate, click, shot }) => {
    const result = {};
    await click('.vam-read-menu');
    await click('.vam-read-toc.is-open [data-read-id="water"]');
    result.before = await evaluate(READING_STATE);
    result.select = await evaluate(`(() => { const s = document.querySelector('.vam-read-lang'); const r = s.getBoundingClientRect(); return { hidden: s.hidden, values: Array.from(s.options).map(o => o.value), size: [Math.round(r.width), Math.round(r.height)] }; })()`);
    await evaluate(`(() => { const s = document.querySelector('.vam-read-lang'); s.value = 'ja'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await new Promise(resolve => setTimeout(resolve, 300));
    result.after = await evaluate(READING_STATE);
    result.texts = await evaluate(`({ map: document.querySelector('.vam-read-map').textContent, select: document.querySelector('.vam-read-lang').value, chapter: document.querySelector('.vam-read-section[data-read-id="water"] h2').textContent, toc: document.querySelector('.vam-read-toc [data-read-id="heat"]').textContent, note: document.querySelector('.vam-read-section[data-read-id="heat"] .vam-read-note').textContent.slice(0, 40), kicker: document.querySelector('.vam-read-section[data-read-id="a1"] .vam-read-kicker').textContent, next: document.querySelector('.vam-read-next-label').textContent, count: document.querySelector('.vam-read-count').textContent, translation: document.querySelector('.vam-read-translation')?.textContent ?? '', lang: document.documentElement.lang })`);
    await shot('1-ja');
    return result;
  });
  if (!report) return;
  assert.deepEqual(report.select.values.slice().sort(), ['en', 'ja', 'zh-TW']);
  assert.equal(report.select.hidden, false);
  assert.ok(report.select.size[1] >= 44, 'the language menu is at least 44px tall');
  assert.equal(report.before.id, 'water');
  assert.equal(report.after.id, 'water', 'the same chapter stays current');
  assert.ok(report.after.sectionTop >= 0 && report.after.sectionTop <= 4, `and stays at the top: ${report.after.sectionTop}`);
  assert.equal(report.after.title, `[ja] ${BOOK_TITLES.water}`);
  assert.equal(report.texts.map, ja.mindMap);
  assert.equal(report.texts.select, 'ja');
  assert.equal(report.texts.chapter, `[ja] ${BOOK_TITLES.water}`);
  assert.equal(report.texts.toc, `1[ja] ${BOOK_TITLES.heat}`);
  assert.match(report.texts.note, /^\[ja\] translated note/);
  assert.equal(report.texts.kicker, `${ja.chapterLabel.replace('{0}', '2')} · [ja] ${BOOK_TITLES.water}`);
  assert.equal(report.texts.next, ja.nextChapter);
  assert.equal(report.texts.count, ja.chapterCount.replace('{0}', '3'));
  assert.ok(report.texts.translation.length > 0, 'the translation notice stays under the cover');
  assert.equal(report.texts.lang, 'ja');
});

/** A book payload variant written to a temp file: `change(data)` edits the fixture. */
function variantFile(name, change) {
  const data = payload();
  change(data);
  const file = path.join(os.tmpdir(), `vam-variant-${name}-${process.pid}.json`);
  fs.writeFileSync(file, JSON.stringify(data));
  return file;
}

test('sharing viewer reading page: edge books (only a root, very long titles, an empty chapter, an image that loads late) stay readable at 320px (headless Chrome)', async t => {
  const rootOnly = variantFile('root', data => { data.nodes = data.nodes.filter(node => node.id === 'root'); data.edges = []; });
  const longTitle = 'A very long chapter title that keeps going and going '.repeat(4) + 'Supercalifragilisticexpialidocious'.repeat(3);
  const edgeCase = variantFile('edge', data => {
    data.title = longTitle;
    const heat = data.nodes.find(node => node.id === 'heat');
    heat.title = longTitle; heat.summary = ''; heat.detailHtml = '';
  });
  try {
    const state = `(() => { const s = document.querySelector('.vam-read-scroll'); const bar = document.querySelector('.vam-read-bar').getBoundingClientRect(); return { shown: !document.querySelector('.vam-read').hidden, barHeight: Math.round(bar.height), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, scrollOverflow: s.scrollWidth - s.clientWidth, sections: document.querySelectorAll('.vam-read-section').length, nexts: document.querySelectorAll('.vam-read-next').length, count: document.querySelector('.vam-read-count')?.textContent ?? null, tocItems: document.querySelectorAll('.vam-read-toc-item').length, bodyChars: s.textContent.length }; })()`;
    const rootReport = await bookPage(t, 'book-root', ['--book', 'read'], 320, 640, async ({ evaluate, shot }) => { const r = await evaluate(state); await shot('1-root-only'); return r; }, rootOnly);
    if (!rootReport) return;
    assert.equal(rootReport.shown, true);
    assert.equal(rootReport.sections, 1, 'a book with only a root is just the cover');
    assert.equal(rootReport.nexts, 0, 'no next-chapter link without a next chapter');
    assert.ok(rootReport.barHeight <= 56 && rootReport.overflow <= 0 && rootReport.scrollOverflow <= 0, JSON.stringify(rootReport));
    const edgeReport = await bookPage(t, 'book-edge', ['--book', 'read'], 320, 640, async ({ evaluate, click, shot }) => {
      const result = { start: await evaluate(state) };
      await shot('1-long-title');
      await click('.vam-read-menu');
      await click('.vam-read-toc.is-open [data-read-id="heat"]');
      result.heat = await evaluate(`Object.assign(${state}, { top: Math.round(document.querySelector('.vam-read-section[data-read-id="heat"]').getBoundingClientRect().top - document.querySelector('.vam-read-bar').getBoundingClientRect().bottom), titleBox: (() => { const r = document.querySelector('.vam-read-section[data-read-id="heat"] h2').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; })() })`);
      await shot('2-empty-chapter');
      // A late image above the current chapter must not push it out of place.
      await click('.vam-read-menu');
      await evaluate(`document.querySelector('.vam-read-toc.is-open [data-read-id="water"]').scrollIntoView({ block: 'center' })`); // the long title pushes it below the drawer's fold
      await click('.vam-read-toc.is-open [data-read-id="water"]');
      await new Promise(resolve => setTimeout(resolve, 800)); // the jump may scroll smoothly
      const before = await evaluate(`Math.round(document.querySelector('.vam-read-section[data-read-id="water"]').getBoundingClientRect().top)`);
      await evaluate(`(() => { const i = document.createElement('img'); i.width = 200; i.height = 900; i.style.display = 'block'; i.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="900"/>'); document.querySelector('.vam-read-section[data-read-id="maillard"] .vam-read-note').append(i); })()`);
      await new Promise(resolve => setTimeout(resolve, 300));
      result.lateImage = { before, after: await evaluate(`Math.round(document.querySelector('.vam-read-section[data-read-id="water"]').getBoundingClientRect().top)`) };
      return result;
    }, edgeCase);
    assert.ok(edgeReport.start.barHeight <= 56, `a very long book title stays on one bar row: ${edgeReport.start.barHeight}`);
    assert.ok(edgeReport.start.overflow <= 0 && edgeReport.start.scrollOverflow <= 0, `no sideways scroll with a long title: ${JSON.stringify(edgeReport.start)}`);
    assert.ok(edgeReport.heat.barHeight <= 56 && edgeReport.heat.overflow <= 0 && edgeReport.heat.scrollOverflow <= 0, JSON.stringify(edgeReport.heat));
    assert.ok(edgeReport.heat.titleBox[0] >= 0 && edgeReport.heat.titleBox[1] <= 320, `the long heading fits the screen: ${edgeReport.heat.titleBox}`);
    assert.ok(edgeReport.heat.top >= 0 && edgeReport.heat.top <= 4, 'an empty chapter can still be jumped to');
    assert.ok(Math.abs(edgeReport.lateImage.after - edgeReport.lateImage.before) <= 4, `a late image above does not move the chapter being read: ${JSON.stringify(edgeReport.lateImage)}`);
  } finally {
    for (const file of [rootOnly, edgeCase]) fs.rmSync(file, { force: true });
  }
});

const NARROW_BAR = `(() => {
  const bar = document.querySelector('.vam-toolbar').getBoundingClientRect();
  const controls = Array.from(document.querySelectorAll('.vam-toolbar button, .vam-toolbar select')).filter(el => getComputedStyle(el).display !== 'none' && el.getClientRects().length);
  return {
    barHeight: Math.round(bar.height), overflow: document.documentElement.scrollWidth - window.innerWidth,
    controls: controls.map(el => { const r = el.getBoundingClientRect(); return { cls: el.className, w: Math.round(r.width), h: Math.round(r.height), inView: r.left >= -0.5 && r.right <= window.innerWidth + 0.5 }; })
  };
})()`;
function assertNarrowBar(bar, where) {
  assert.ok(bar.barHeight <= 56, `bar is one row ${where}: ${bar.barHeight}`);
  assert.ok(bar.overflow <= 0, `no horizontal overflow ${where}: ${bar.overflow}`);
  assert.ok(bar.controls.some(c => /vam-language/.test(c.cls)), `language select is in the bar ${where}`);
  for (const c of bar.controls) assert.ok(c.inView && c.w >= 44 && c.h >= 44, `control ${c.cls} whole and at least 44px ${where}: ${JSON.stringify(c)}`);
}
test('sharing viewer narrow bar: a multi-language book switched from reading to the map, and a map page with notes open, stay one row without overflow at 320px in es', async t => {
  const book = await bookPage(t, 'book-narrow-es', ['--book', 'read', '--translate', 'en,ja,es', '--content-language', 'en'], 320, 640, async ({ evaluate, click, shot }) => {
    await evaluate(`(() => { const s = document.querySelector('.vam-read-lang'); s.value = 'es'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await new Promise(resolve => setTimeout(resolve, 300));
    await click('.vam-read-map');
    await new Promise(resolve => setTimeout(resolve, 300));
    const bar = await evaluate(NARROW_BAR);
    await shot('map-from-reading-es');
    return bar;
  });
  if (book) assertNarrowBar(book, 'book map from reading (es)');
  const plain = await bookPage(t, 'map-narrow-es', ['--translate', 'en,ja,es', '--content-language', 'en'], 320, 640, async ({ evaluate, click, shot }) => {
    await evaluate(`(() => { const s = document.querySelector('.vam-language'); s.value = 'es'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await new Promise(resolve => setTimeout(resolve, 300));
    await click('[data-node-id="heat"]');
    await new Promise(resolve => setTimeout(resolve, 300));
    const bar = await evaluate(NARROW_BAR);
    await shot('note-open-es');
    return bar;
  });
  if (plain) assertNarrowBar(plain, 'map with note open (es)');
});

// ---- Reading page round 2: remembering the place (item 2) and the Aa text size (item 6). Headless Chrome at 375x640, 320x640, 1280x800.
const READ_POSITION = `(() => ({
  hash: location.hash, history: history.length,
  keys: Object.keys(localStorage).filter(key => key.startsWith('vam-read-pos')),
  stored: Object.fromEntries(Object.keys(localStorage).filter(key => key.startsWith('vam-read-pos')).map(key => [key, localStorage.getItem(key)])),
  resume: (() => { const el = document.querySelector('.vam-read-resume'); return el && !el.hidden && el.getClientRects().length ? { text: el.textContent, h: Math.round(el.getBoundingClientRect().height) } : null; })()
}))()`;
/** Makes localStorage throw on every call, in every document the tab loads from now on. */
const BROKEN_STORAGE = `(() => { const boom = () => { throw new DOMException('blocked', 'SecurityError'); }; Storage.prototype.getItem = boom; Storage.prototype.setItem = boom; Storage.prototype.removeItem = boom; })()`;

for (const [width, height] of [[375, 640], [320, 640], [1280, 800]]) {
  const phone = width < 700;
  test(`sharing viewer reading page: the chapter goes into the address, a reopened page returns to it, a bad address or blocked storage changes nothing (headless Chrome, ${width}x${height})`, async t => {
    const report = await bookPage(t, 'book-place', ['--book', 'read'], width, height, async ({ evaluate, click, reload, send, shot }) => {
      const result = {};
      const jump = async id => {
        if (phone) { await click('.vam-read-menu'); await click(`.vam-read-toc.is-open [data-read-id="${id}"]`); } else await click(`.vam-read-toc [data-read-id="${id}"]`);
        await new Promise(resolve => setTimeout(resolve, 250));
      };
      result.fresh = await evaluate(READ_POSITION);
      result.freshState = await evaluate(READING_STATE);
      await jump('maillard');
      result.afterJump = await evaluate(READ_POSITION);
      await evaluate(`document.scrollingElement.scrollTop += 40`); // scrolling within the chapter keeps it
      await jump('water');
      result.water = await evaluate(READ_POSITION);
      await reload();
      result.reloaded = { state: await evaluate(READING_STATE), position: await evaluate(READ_POSITION) };
      await shot('1-reloaded');
      // A hash for a chapter that does not exist is ignored; the stored place then offers itself on the cover.
      const reopenFromTop = async hash => { // a new visit (no scroll position to put back) to the same file with this hash
        const url = (await evaluate(`location.href`)).split('#')[0];
        let loaded = send.waitEvent('Page.loadEventFired');
        await send('Page.navigate', { url: 'about:blank' });
        await loaded;
        loaded = send.waitEvent('Page.loadEventFired');
        await send('Page.navigate', { url: url + hash });
        await Promise.race([loaded, new Promise(resolve => setTimeout(resolve, 1800))]);
        await settled(send, 1800);
      };
      await reopenFromTop('#not-a-chapter');
      result.bad = { state: await evaluate(READING_STATE), position: await evaluate(READ_POSITION) };
      await shot('2-resume-cover');
      await click('.vam-read-resume');
      await new Promise(resolve => setTimeout(resolve, 250));
      result.resumed = { state: await evaluate(READING_STATE), position: await evaluate(READ_POSITION) };
      // The hash wins over the stored place.
      await reopenFromTop('#caramel');
      result.hashFirst = await evaluate(READING_STATE);
      // The cover is a place too, but it is not "read part of it": the hash goes and the stored chapter stays.
      await evaluate(`document.scrollingElement.scrollTop = 0`);
      await new Promise(resolve => setTimeout(resolve, 250));
      result.toCover = await evaluate(READ_POSITION);
      // Blocked storage: the page still opens, jumps and writes the hash.
      await send('Page.addScriptToEvaluateOnNewDocument', { source: BROKEN_STORAGE });
      await reopenFromTop('#heat');
      result.broken = { state: await evaluate(READING_STATE), error: await evaluate(`(() => { try { localStorage.getItem('x'); return null; } catch (error) { return error.name; } })()`) };
      await jump('water');
      result.brokenJump = { state: await evaluate(READING_STATE), hash: await evaluate(`location.hash`) };
      return result;
    });
    if (!report) return;
    assert.equal(report.fresh.hash, '', 'a first visit has no hash');
    assert.equal(report.fresh.resume, null, 'a first visit has no "continue" line');
    assert.equal(report.freshState.id, 'root');
    assert.equal(report.afterJump.hash, '#maillard', 'a jump writes the chapter into the address');
    assert.equal(report.water.hash, '#water');
    assert.equal(report.water.history, report.fresh.history, 'the address is replaced, not added to the history');
    assert.equal(report.water.keys.length, 1, 'one storage key');
    assert.match(report.water.keys[0], /^vam-read-pos:[0-9a-f]{6,}$/, `the key holds only a hash: ${report.water.keys[0]}`);
    assert.ok(!/viewer-demo|\.json|\/Users|vault/i.test(report.water.keys[0] + JSON.stringify(report.water.stored)), 'no map id, name or path in the stored data');
    assert.equal(Object.values(report.water.stored)[0], 'water');
    assert.equal(report.reloaded.state.id, 'water', 'after a reload the page is back on that chapter');
    assert.ok(report.reloaded.state.sectionTop >= 0 && report.reloaded.state.sectionTop <= 4, `at the top of the chapter: ${report.reloaded.state.sectionTop}`);
    assert.equal(report.bad.state.id, 'root', 'a bad hash opens the cover');
    assert.ok(report.bad.position.resume, 'the cover offers to continue');
    assert.ok(report.bad.position.resume.text.includes(BOOK_TITLES.water), `the line names the chapter: ${report.bad.position.resume.text}`);
    assert.ok(report.bad.position.resume.h >= 44, 'and is a 44px target');
    assert.equal(report.resumed.state.id, 'water', 'continue goes to the stored chapter');
    assert.equal(report.resumed.position.hash, '#water');
    assert.equal(report.hashFirst.id, 'caramel', 'the hash is read before the stored place');
    assert.equal(report.toCover.hash, '', 'the cover has no hash');
    assert.equal(Object.values(report.toCover.stored)[0], 'caramel', 'the last chapter read is kept when the reader goes back to the cover');
    assert.equal(report.broken.error, 'SecurityError', 'the test really blocked storage');
    assert.equal(report.broken.state.id, 'heat', 'blocked storage: the page opens on the hash chapter');
    assert.equal(report.brokenJump.state.id, 'water', 'and a jump still works');
    assert.equal(report.brokenJump.hash, '#water');
  });
}

const SCALE_STATE = `(() => {
  const button = document.querySelector('.vam-read-scale');
  const menu = document.querySelector('.vam-read-scale-menu');
  const bar = document.querySelector('.vam-read-bar').getBoundingClientRect();
  const column = document.querySelector('.vam-read-column').getBoundingClientRect();
  const para = document.querySelector('.vam-read-note p') || document.querySelector('.vam-read-summary');
  const style = getComputedStyle(para);
  const b = button ? button.getBoundingClientRect() : null;
  return {
    button: b ? { w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right), inBar: b.top >= bar.top - 0.5 && b.bottom <= bar.bottom + 0.5 && b.left >= 0 && b.right <= innerWidth + 0.5, expanded: button.getAttribute('aria-expanded'), label: button.getAttribute('aria-label'), text: button.textContent } : null,
    menuOpen: !!menu && !menu.hidden && menu.getClientRects().length > 0,
    items: menu ? Array.from(menu.querySelectorAll('[role="menuitemradio"]')).map(el => ({ scale: el.dataset.scale, checked: el.getAttribute('aria-checked'), text: el.textContent, h: Math.round(el.getBoundingClientRect().height), w: Math.round(el.getBoundingClientRect().width) })) : [],
    focus: document.activeElement === button ? 'button' : (document.activeElement?.dataset?.scale ?? document.activeElement?.tagName),
    barHeight: Math.round(bar.height), pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    font: parseFloat(style.fontSize), lineRatio: Math.round(parseFloat(style.lineHeight) / parseFloat(style.fontSize) * 100) / 100,
    chapterTitle: parseFloat(getComputedStyle(document.querySelector('.vam-read-chapter-title')).fontSize),
    noteHeading: (() => { const h = document.querySelector('.vam-read-note h1, .vam-read-note h2, .vam-read-note h3'); return h ? parseFloat(getComputedStyle(h).fontSize) : null; })(),
    columnWidth: Math.round(column.width * 10) / 10, stored: (() => { try { return localStorage.getItem('vam-read-scale'); } catch { return 'blocked'; } })(),
    wide: matchMedia('(min-width: 601px)').matches
  };
})()`;

for (const [width, height] of [[375, 640], [320, 640], [1280, 800]]) {
  const phone = width < 700;
  test(`sharing viewer reading page: the Aa menu sets four text sizes from the keyboard or the mouse, keeps the bar on one row and the page free of sideways scroll, and remembers the choice (headless Chrome, ${width}x${height})`, async t => {
    const report = await bookPage(t, 'book-scale', ['--book', 'read'], width, height, async ({ evaluate, click, key, reload, send, shot }) => {
      const result = { sizes: {} };
      result.start = await evaluate(SCALE_STATE);
      await click('.vam-read-scale');
      result.open = await evaluate(SCALE_STATE);
      await shot('1-menu');
      await key('Escape');
      result.escaped = await evaluate(SCALE_STATE);
      // Keyboard: open, move down to 1.15x, Enter.
      await evaluate(`document.querySelector('.vam-read-scale').focus()`);
      await key('Enter');
      result.keyOpen = await evaluate(SCALE_STATE);
      await key('ArrowDown');
      await key('Enter');
      result.keyChosen = await evaluate(SCALE_STATE);
      // Mouse: every size in turn.
      for (const scale of ['0.9', '1', '1.15', '1.3']) {
        await click('.vam-read-scale');
        await click(`.vam-read-scale-menu [data-scale="${scale}"]`);
        result.sizes[scale] = await evaluate(SCALE_STATE);
        if (scale === '1.3') await shot('2-xlarge');
      }
      // Outside click closes.
      await click('.vam-read-scale');
      await click('.vam-read-current');
      result.outside = await evaluate(SCALE_STATE);
      await reload();
      result.reloaded = await evaluate(SCALE_STATE);
      await evaluate(`localStorage.setItem('vam-read-scale', 'huge')`);
      await reload();
      result.garbage = await evaluate(SCALE_STATE);
      await send('Page.addScriptToEvaluateOnNewDocument', { source: BROKEN_STORAGE });
      await reload();
      result.blocked = await evaluate(SCALE_STATE);
      await click('.vam-read-scale');
      await click('.vam-read-scale-menu [data-scale="1.3"]');
      result.blockedChosen = await evaluate(SCALE_STATE);
      return result;
    });
    if (!report) return;
    const base = report.sizes['1'];
    assert.ok(report.start.button, 'the bar has an Aa button');
    assert.ok(report.start.button.w >= 44 && report.start.button.h >= 44, `44px target: ${JSON.stringify(report.start.button)}`);
    assert.ok(report.start.button.inBar, `inside the bar and the screen: ${JSON.stringify(report.start.button)}`);
    assert.equal(report.start.button.expanded, 'false');
    assert.ok(report.start.button.label && report.start.button.label !== 'Aa', 'an accessible name');
    assert.equal(report.start.items.length, 4);
    assert.equal(report.open.menuOpen, true);
    assert.equal(report.open.button.expanded, 'true');
    assert.deepEqual(report.open.items.map(item => item.scale), ['0.9', '1', '1.15', '1.3']);
    assert.deepEqual(report.open.items.map(item => item.checked), ['false', 'true', 'false', 'false'], 'standard is the default');
    assert.ok(report.open.items.every(item => item.h >= 44 && item.w >= 44), `44px items: ${JSON.stringify(report.open.items)}`);
    assert.equal(report.open.focus, '1', 'focus goes to the current size');
    assert.equal(report.escaped.menuOpen, false, 'Esc closes');
    assert.equal(report.escaped.focus, 'button', 'and the focus goes back to Aa');
    assert.equal(report.escaped.button.expanded, 'false');
    assert.equal(report.keyOpen.menuOpen, true);
    assert.equal(report.keyOpen.focus, '1');
    assert.equal(report.keyChosen.menuOpen, false, 'a choice closes the menu');
    assert.equal(report.keyChosen.focus, 'button');
    assert.equal(report.keyChosen.stored, '1.15', 'ArrowDown then Enter picks 1.15');
    assert.ok(Math.abs(report.keyChosen.font - (phone ? 17 : 18) * 1.15) < 0.2, `the keyboard choice applies: ${report.keyChosen.font}`);
    const baseFont = phone ? 17 : 18;
    assert.equal(base.font, baseFont, 'standard is 17px on a phone and 18px wide');
    for (const [scale, state] of Object.entries(report.sizes)) {
      assert.ok(Math.abs(state.font - baseFont * Number(scale)) < 0.2, `body ${scale}x: ${state.font}`);
      assert.equal(state.lineRatio, base.lineRatio, `the line height ratio does not change at ${scale}x`);
      assert.ok(Math.abs(state.chapterTitle - base.chapterTitle * Number(scale)) < 0.4, `chapter title ${scale}x: ${state.chapterTitle}`);
      if (base.noteHeading !== null) assert.ok(Math.abs(state.noteHeading - base.noteHeading * Number(scale)) < 0.4, `heading in the chapter ${scale}x`);
      assert.equal(state.stored, scale);
      assert.ok(state.barHeight <= 56, `the bar stays one row at ${scale}x: ${state.barHeight}`);
      assert.ok(state.pageOverflow <= 0, `no sideways scroll at ${scale}x: ${state.pageOverflow}`);
      assert.ok(state.button.inBar, `Aa stays whole at ${scale}x`);
      assert.deepEqual(state.items.map(item => item.checked), ['0.9', '1', '1.15', '1.3'].map(item => String(item === scale)));
      assert.equal(state.menuOpen, false);
    }
    if (!phone) {
      for (const scale of ['0.9', '1.15', '1.3']) assert.ok(Math.abs(report.sizes[scale].columnWidth / base.columnWidth - Number(scale)) < 0.02, `the column follows the size at ${scale}x: ${report.sizes[scale].columnWidth} vs ${base.columnWidth}`);
      assert.ok(report.sizes['1.3'].columnWidth <= 34 * 18 * 1.3 + 1, 'at most 34em');
    } else assert.ok(report.sizes['1.3'].columnWidth <= width, 'on a phone the column is never wider than the screen');
    assert.equal(report.outside.menuOpen, false, 'a click elsewhere closes');
    assert.equal(report.reloaded.stored, '1.3');
    assert.ok(Math.abs(report.reloaded.font - baseFont * 1.3) < 0.2, 'the choice comes back after a reload');
    assert.equal(report.garbage.font, baseFont, 'an unknown stored value means standard');
    assert.equal(report.blocked.stored, 'blocked');
    assert.equal(report.blocked.font, baseFont, 'blocked storage: standard');
    assert.ok(Math.abs(report.blockedChosen.font - baseFont * 1.3) < 0.2, 'blocked storage: a choice still applies for this visit');
  });
}

test('sharing viewer: the reading page and the note panel share one text size within a visit (headless Chrome, 1280x800)', async t => {
  const scaleOf = sel => `getComputedStyle(document.querySelector('${sel}')).getPropertyValue('--vam-read-scale').trim() || '1'`;
  const checked = id => `document.querySelector('#${id} [aria-checked="true"]')?.dataset.scale ?? null`;
  const report = await bookPage(t, 'book-scale-shared', ['--book', 'map'], 1280, 800, async ({ evaluate, click }) => {
    const result = {};
    await evaluate(`document.querySelector('.vam-node[data-node-id="water"]').click()`);
    await click('.vam-inspector .vam-read-scale');
    await click('#vam-inspector-scale-menu [data-scale="1.3"]');
    await click('.vam-read-button');
    result.reading = await evaluate(scaleOf('.vam-read'));
    result.readingChecked = await evaluate(checked('vam-read-scale-menu'));
    await click('.vam-read .vam-read-scale');
    await click('#vam-read-scale-menu [data-scale="0.9"]');
    await click('.vam-read-map');
    result.panelOpen = await evaluate(`!document.querySelector('.vam-inspector').hidden`);
    result.panel = await evaluate(scaleOf('.vam-inspector'));
    result.panelChecked = await evaluate(checked('vam-inspector-scale-menu'));
    return result;
  });
  if (!report) return;
  assert.equal(report.reading, '1.3', 'a size picked in the panel is the reading size after switching to the book');
  assert.equal(report.readingChecked, '1.3', 'and the reading menu marks it');
  assert.equal(report.panelOpen, true, 'the panel is still open on the map');
  assert.equal(report.panel, '0.9', 'a size picked on the reading page is the panel size after switching back');
  assert.equal(report.panelChecked, '0.9');
});

const PANEL_SCALE = `(() => {
  const panel = document.querySelector('.vam-inspector');
  const button = panel.querySelector('.vam-read-scale') || document.querySelector('.vam-toolbar .vam-read-scale');
  const menu = document.querySelector('.vam-inspector-heading .vam-read-scale-menu, .vam-toolbar .vam-read-scale-menu');
  const close = document.querySelector('.vam-bar-close');
  const r = button ? button.getBoundingClientRect() : null;
  const px = (sel, root = panel) => { const el = root.querySelector(sel); return el ? parseFloat(getComputedStyle(el).fontSize) : null; };
  const img = panel.querySelector('.vam-sample-detail img');
  return {
    has: !!button, inToolbar: !!button && !!button.closest('.vam-toolbar'), inHeading: !!button && !!button.closest('.vam-inspector-heading'),
    w: r && Math.round(r.width), h: r && Math.round(r.height), label: button && button.getAttribute('aria-label'), expanded: button && button.getAttribute('aria-expanded'),
    menuOpen: !!menu && !menu.hidden, items: menu ? Array.from(menu.querySelectorAll('[role="menuitemradio"]')).map(el => el.getAttribute('aria-checked')) : [],
    nextIsClose: !!button && (() => { const c = close && !close.hidden ? close : button.closest('.vam-inspector-heading')?.lastElementChild; return !!c && (button.nextElementSibling === c || button.nextElementSibling?.nextElementSibling === c); })(),
    closeButtons: Array.from(document.querySelectorAll('button')).filter(el => el.textContent.trim() === '\u95dc\u9589' || el.classList.contains('vam-bar-close') || el.parentElement?.classList.contains('vam-inspector-heading')).filter(el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible' && !el.classList.contains('vam-read-scale')).length,
    scale: getComputedStyle(panel).getPropertyValue('--vam-read-scale').trim(),
    title: px('h3'), detail: px('.vam-sample-detail'), summary: px('.vam-sample-summary'),
    imgMax: img ? getComputedStyle(img).maxHeight : null, imgW: img ? Math.round(img.getBoundingClientRect().width) : null, panelW: Math.round(panel.getBoundingClientRect().width),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, panelOverflow: panel.scrollWidth - panel.clientWidth,
    stored: (() => { try { return localStorage.getItem('vam-read-scale'); } catch { return 'blocked'; } })()
  };
})()`;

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

// ---- Reading page round 2: pictures open full screen, sources fold, a short chapter named by the address stays the current one.
const svgData = (w, h) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#c33"/></svg>`);
function round2Book() {
  return variantFile('round2', data => {
    const set = (id, html) => { data.nodes.find(node => node.id === id).detailHtml = html; };
    set('amino', `<p>Lysine reacts fastest.</p><figure><img src="${svgData(400, 1600)}" alt="Tall alt" width="400" height="1600"><figcaption>Figure caption text</figcaption></figure><p><img src="${svgData(2000, 300)}" alt="Wide alt" width="2000" height="300"></p><p>Lead paragraph.</p><h3>Sources</h3><ul><li>One</li><li>Two</li></ul><ol><li>Three</li></ol><p>Trailing note after sources.</p>`);
    set('caramel', '<p>Sugar browns.</p><h2>References</h2><p>Just prose without a list.</p>');
    set('a2', '<p>Wider pans.</p><h3>來源：</h3><ul><li>A</li></ul><h3>After sources</h3><p>tail text</p>');
  });
}
const NOTE = id => `.vam-read-section[data-read-id="${id}"] .vam-read-note`;
const LIGHTBOX = `(() => {
  const box = document.querySelector('.vam-read-lightbox');
  const open = !!box && !box.hidden && box.getClientRects().length > 0;
  const img = box?.querySelector('img');
  const close = box?.querySelector('button');
  const r = el => { if (!el) return null; const b = el.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
  const active = document.activeElement;
  return {
    open, box: r(box), img: r(img), close: r(close), natural: img ? [img.naturalWidth, img.naturalHeight] : null,
    bg: box ? getComputedStyle(box).backgroundColor : null, position: box ? getComputedStyle(box).position : null,
    caption: box?.querySelector('.vam-read-lightbox-caption')?.textContent ?? null,
    touch: box ? [box, ...box.querySelectorAll('*')].map(el => getComputedStyle(el).touchAction).filter(value => value === 'none') : [],
    viewportMeta: document.querySelector('meta[name="viewport"]').content,
    boxOverflow: box ? box.scrollWidth - box.clientWidth : 0, pageOverflow: document.documentElement.scrollWidth - innerWidth,
    top: Math.round(document.scrollingElement.scrollTop),
    focus: active?.closest('.vam-read-lightbox') ? 'lightbox' : (active?.getAttribute?.('data-lb') ?? active?.tagName),
    focusAlt: active?.getAttribute?.('alt') ?? null
  };
})()`;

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

// ---- the ebook reader (`--ebook`): headless Chrome, 375x640 / 320x640 / 1280x800 (plan Validation 3-8)
const ebookPage = (t, name, width, height, drive, payloadFile) => bookPage(t, name, ['--ebook'], width, height, drive, payloadFile);
const EB_PAUSE = ms => new Promise(resolve => setTimeout(resolve, ms));
/** The page number at the bottom as [page, pages]. */
const EB_FOLIO = `(() => { const m = /^(\\d+)\\s*\\/\\s*(\\d+)$/.exec((document.querySelector('.eb-folio')?.textContent ?? '').trim()); return m ? [Number(m[1]), Number(m[2])] : null; })()`;
/** The shown page is the window `.eb-page`; other pages sit above or below it, hidden by its clip. In-page code: `const W = EB_WIN;` then `onWin(r)`. */
const EB_WIN_JS = `const W = document.querySelector('.eb-page').getBoundingClientRect(); const onWin = r => r.width > 0 && r.height > 0 && r.top >= W.top - 1 && r.bottom <= W.bottom + 1 && r.left >= -1 && r.right <= innerWidth + 1;`;
/** In-page: `indentOf(p)` is the visible first-line indent in em: the x of the first character minus the content-box left (no text-indent: a floated ::before makes it). */
const EB_INDENT_JS = `const indentOf = p => { const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let t; while ((t = w.nextNode())) { const k = t.data.length - t.data.trimStart().length; if (k < t.data.length) { const rg = document.createRange(); rg.setStart(t, k); rg.setEnd(t, k + 1); const c = getComputedStyle(p); const left = p.getBoundingClientRect().left + parseFloat(c.paddingLeft) + parseFloat(c.borderLeftWidth); return Math.round((rg.getClientRects()[0].left - left) / parseFloat(c.fontSize) * 10) / 10 + 0; } } return null; };`;
/** Pages, not scrolling: turns pages with the arrow keys until the element's first box is on the shown page (inside the window). */
async function ebShow(evaluate, key, selector) {
  for (let i = 0; i < 80; i++) {
    const away = await evaluate(`(() => { const W = document.querySelector('.eb-page').getBoundingClientRect(); const r = Array.from(document.querySelector(${JSON.stringify(selector)}).getClientRects()).find(r => r.width > 0 || r.height > 0); if (!r) return null; return r.top < W.top - 1 ? -1 : r.top >= W.bottom - 1 ? 1 : 0; })()`);
    if (away === 0) return true;
    if (away === null || away === undefined) return false;
    await key(away > 0 ? 'ArrowRight' : 'ArrowLeft');
    await EB_PAUSE(40);
  }
  return false;
}
/** True when an element has a box on the shown page: inside the window, which lies between the top bar and the page number. */
const EB_ON_PAGE = selector => `(() => { ${EB_WIN_JS} const el = document.querySelector(${JSON.stringify(selector)}); return Array.from(el.getClientRects()).some(onWin); })()`;
/** Walks the book from page 1 to the last page with the arrow keys; `expr` is evaluated on every page and the results are returned in order. */
async function ebWalk(evaluate, key, expr) {
  for (let i = 0; i < 400; i++) {
    const f = await evaluate(EB_FOLIO);
    if (!f || f[0] <= 1) break;
    await key('ArrowLeft');
    await EB_PAUSE(40);
  }
  const out = [];
  for (let i = 0; i < 400; i++) {
    out.push(await evaluate(expr));
    const f = await evaluate(EB_FOLIO);
    if (!f || f[0] >= f[1]) break;
    await key('ArrowRight');
    await EB_PAUSE(60);
  }
  return out;
}
/** In-page: `textLines(all)` lists "textNodeIndex:rectIndex" for every line box of the book's text (all, or only those whole inside the window); license notice and closed details (but not their summary) are skipped. */
const EB_LINES_JS = `${EB_WIN_JS}
  const textLines = all => { const out = []; let i = 0; const w = document.createTreeWalker(document.querySelector('.eb-book'), NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) { const idx = i++; const el = n.parentElement; if (!n.data.trim() || el.closest('#vam-license-notice') || (el.closest('details:not([open])') && !el.closest('summary'))) continue;
      const rg = document.createRange(); rg.selectNodeContents(n); Array.from(rg.getClientRects()).forEach((r, j) => { if (r.width > 0 && r.height > 0 && (all || onWin(r))) out.push(idx + ':' + j); }); }
    return out; };
  const imgBoxes = all => Array.from(document.querySelectorAll('.eb-book img')).map((img, i) => [i, img.getBoundingClientRect()]).filter(([, r]) => r.width > 0 && r.height > 0 && (all || onWin(r))).map(([i]) => i);`;
/** In-page: the paragraphs split by the shown page, as { text, shown, lines } (a paragraph with some lines in the window and some outside it). */
const EB_SPLITS = `(() => { ${EB_WIN_JS}
  const out = [];
  for (const p of document.querySelectorAll('.eb-book p:not(.eb-dup)')) {
    if (p.closest('#vam-license-notice, details:not([open])')) continue;
    const rg = document.createRange(); rg.selectNodeContents(p);
    const rects = Array.from(rg.getClientRects()).filter(r => r.width > 0 && r.height > 0).sort((a, b) => a.top - b.top);
    const lines = []; for (const r of rects) { const last = lines[lines.length - 1]; if (last && r.top < last.bottom - 2) { last.top = Math.min(last.top, r.top); last.bottom = Math.max(last.bottom, r.bottom); } else lines.push({ top: r.top, bottom: r.bottom }); }
    const shown = lines.filter(l => l.top >= W.top - 1 && l.bottom <= W.bottom + 1).length;
    if (shown > 0 && shown < lines.length) out.push({ text: p.textContent.slice(0, 30), shown, lines: lines.length});
  }
  return out; })()`;
/** The fixture book: a prologue (the root's note), three chapters, subsections, covers, a figure, sources, two card links. */
function ebookBook() {
  return variantFile('ebook', data => {
    const set = (id, patch) => Object.assign(data.nodes.find(node => node.id === id), patch);
    data.assets.pic = pngDataUri(40, 30, [180, 60, 60]);
    for (const id of ['root', 'heat', 'water', 'salt']) set(id, { cover: { asset: 'image-1' } });
    set('root', { detailHtml: '<p>Prologue text.</p>' });
    set('heat', { detailHtml: '<p><strong>Heat and food</strong></p><p>First paragraph of heat.</p><p><img src="vam-asset:pic" alt="pic one"></p><p>Second paragraph with <a class="vam-node-link" href="#vam-node-maillard">Maillard link</a> and <a class="vam-node-link" href="#vam-node-ghost">Ghost link</a>.</p><h2>Sources</h2><ul><li>A</li><li>B</li></ul><h2>References</h2><p>Prose without a list.</p>' });
    set('maillard', { detailHtml: '<p>Maillard text.</p><h3>Sources:</h3><ul><li>C</li></ul>' });
    set('water', { detailHtml: '<p>Water text.</p>' });
  });
}
const EB_TOP = ['root', 'heat', 'water', 'salt'];
const EB_STATE = `(() => {
  const q = s => Array.from(document.querySelectorAll(s));
  const vis = el => { const r = el.getBoundingClientRect(); const c = getComputedStyle(el); return r.width > 0 && r.height > 0 && c.visibility !== 'hidden' && c.display !== 'none'; };
  const eb = document.querySelector('.eb');
  const run = document.querySelector('.eb-run');
  const top = document.querySelector('.eb-top');
  return { cover: eb.classList.contains('is-cover'), tools: eb.classList.contains('tools-on'), run: run.textContent, runVisible: vis(run), runHeight: run.getBoundingClientRect().height,
    topOpacity: getComputedStyle(top).opacity, topChapter: document.querySelector('.eb-top-chapter').textContent, start: document.querySelector('.eb-start').textContent,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, active: document.activeElement?.className ?? null };
})()`;
const EB_STRUCTURE = `(() => {
  ${EB_INDENT_JS}
  const q = s => Array.from(document.querySelectorAll(s));
  const scripts = q('script').filter(s => !/json/.test(s.type)).map(s => s.textContent).join('\\n');
  const styles = q('style').map(s => s.textContent).join('\\n');
  const section = id => document.querySelector('.eb-chapter[data-eb-id="' + id + '"]');
  const lines = el => el.innerText.split('\\n').map(s => s.trim());
  const heat = section('heat');
  const para = heat.querySelector('.eb-prose p:not(.eb-dup)');
  const pc = getComputedStyle(para);
  const data = JSON.parse(document.getElementById('vam-ebook').textContent);
  const invite = document.querySelector('.eb-invite');
  const colophon = document.querySelector('.eb-colophon');
  const lastChapter = section('salt');
  const follows = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  const imprint = document.querySelector('.eb-imprint');
  const ic = getComputedStyle(imprint);
  const group = document.querySelector('.eb-notes-group[data-eb-notes-group]');
  const notesLink = heat.querySelector('.eb-notes-link');
  const groupOf = n => q('.eb-notes-group').find(g => g.dataset.ebNotesGroup === n);
  return {
    chapters: q('.eb-chapter').map(s => s.dataset.ebId), subsInside: q('.eb-sub').every(s => !!s.closest('.eb-chapter')) && q('.eb-sub').length > 0,
    subIds: q('.eb-sub').map(s => s.dataset.ebId), subsAreTop: q('.eb-sub').some(s => EB_TOP_IDS.includes(s.dataset.ebId)),
    toc: q('.eb-toc:not(.eb-drawer-toc) .eb-toc-item').map(a => a.dataset.ebGoto), drawerToc: q('.eb-drawer-toc .eb-toc-item').map(a => a.dataset.ebGoto),
    nexts: q('.eb-chapter').map(s => [s.dataset.ebId, s.querySelector('.eb-next')?.dataset.ebGoto ?? null]),
    mapDom: q('.vam-workspace, .vam-node, .vam-toolbar, .vam-stage, .vam-outline, [class*="vam-map"], [class*="vam-edge"], [data-outline-id]').length,
    mapButtons: q('button').filter(b => /map|心智圖/i.test(b.textContent + ' ' + (b.getAttribute('aria-label') ?? '') + ' ' + b.className)).length,
    installVisible: /install vam|安裝 ?vam/i.test(document.body.innerText),
    installCode: /install vam|安裝 ?vam/i.test(scripts + styles), mapCode: /vam-workspace|vam-toolbar|vam-stage|vam-outline|vam-canvas|vam-edge|vam-read-map|(?<!#)vam-node\\b/.test(scripts + styles),
    mapData: ['edges', 'viewport'].filter(k => k in data), nodeXY: data.nodes.some(n => 'x' in n || 'y' in n),
    titleCount: lines(heat).filter(l => l === 'Heat and food').length, dupHidden: heat.querySelectorAll('.eb-dup').length,
    para: { marginTop: pc.marginTop, marginBottom: pc.marginBottom, indent: indentOf(para), fontSize: pc.fontSize, align: pc.textAlign },
    fignums: q('.eb-chapter[data-eb-id="heat"] .eb-fignum').map(e => e.textContent), fignumsWater: q('.eb-chapter[data-eb-id="water"] .eb-fignum').map(e => e.textContent),
    countLine: notesLink?.textContent ?? null, groupCount: groupOf('Chapter 1')?.dataset.ebCount ?? null, groupItems: groupOf('Chapter 1')?.querySelectorAll('li').length ?? null, groupCountWater: groupOf('Chapter 2')?.dataset.ebCount ?? null,
    stayed: heat.querySelector('.eb-prose')?.textContent.includes('Prose without a list.'), sourcesGone: !heat.querySelector('.eb-prose')?.textContent.includes('Sources'),
    imprint: { count: q('.eb-imprint').length, inTitlePage: !!imprint.closest('.eb-titlepage'), inCover: !!imprint.closest('.eb-cover, .eb-cover-text'), position: ic.position, text: imprint.textContent },
    invite: { count: q('.eb-invite').length, afterLast: follows(lastChapter, invite), afterColophon: follows(colophon, invite), link: invite.querySelector('a')?.href ?? null },
    colophon: { title: colophon.querySelector('.eb-col-title').textContent, made: colophon.querySelector('.eb-col-made').textContent, url: colophon.querySelector('.eb-col-url')?.href ?? null, date: colophon.querySelector('.eb-col-date').textContent, license: !!colophon.querySelector('#vam-license-notice'), licenseText: colophon.querySelector('#vam-license-notice')?.textContent.trim().length > 0 },
    bookTitle: document.querySelector('.eb-title').textContent, links: { goto: heat.querySelector('a[data-eb-goto="maillard"]')?.textContent ?? null, ghostLink: !!heat.querySelector('a')?.textContent.includes('Ghost'), ghostText: heat.querySelector('.eb-prose').textContent.includes('Ghost link'), stale: q('a.vam-node-link').length },
    captions: q('.eb-fig .eb-captext').map(e => e.textContent), groups: q('.eb-notes-group').map(g => g.dataset.ebNotesGroup), scale: q('.vam-read-scale-item').length,
    // Paragraph rules per content language: two probe paragraphs (a paragraph that follows a paragraph, with an <em>),
    // measured as English, then with the page language switched to Traditional Chinese; both removed afterwards.
    langRules: (() => {
      const prose = heat.querySelector('.eb-prose'); const lang = document.documentElement.lang;
      const a = document.createElement('p'); a.textContent = 'Probe one.'; const b = document.createElement('p'); b.innerHTML = 'Probe two <em>stress</em>.';
      prose.append(a, b);
      const m = () => { const c = getComputedStyle(b); return { indent: indentOf(b), align: c.textAlign, emphasis: getComputedStyle(b.querySelector('em')).textEmphasisStyle, firstIndent: indentOf(para) }; };
      const en = m(); document.documentElement.lang = 'zh-TW'; const zh = m(); document.documentElement.lang = lang; a.remove(); b.remove();
      return { en, zh };
    })()
  };
})()`.replace('EB_TOP_IDS', JSON.stringify(EB_TOP));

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

for (const [width, height] of [[375, 640], [320, 640]]) {
  test(`sharing ebook reader: phone chrome, taps, Tab and Esc, Aa and the picture box (headless Chrome, ${width}x${height})`, async t => {
    const report = await ebookPage(t, 'ebook-chrome', width, height, async ({ evaluate, click, key, send, shot }) => {
      const result = {};
      const tab = async () => {
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      };
      const esc = async () => {
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      };
      result.cover = await evaluate(EB_STATE);
      // Reading: tap the first paragraph of chapter 1 (not a link or a picture).
      await ebShow(evaluate, key, '.eb-toc:not(.eb-drawer-toc) .eb-toc-item[data-eb-goto="heat"]');
      await click('.eb-toc:not(.eb-drawer-toc) .eb-toc-item[data-eb-goto="heat"]');
      await EB_PAUSE(400);
      result.reading = await evaluate(EB_STATE);
      // A tap on the text in the middle third of the screen (the sides turn the page).
      const para = '.eb-chapter[data-eb-id="heat"] .eb-prose p:not(.eb-dup):not(:has(img))';
      const tap = async () => {
        await ebShow(evaluate, key, para);
        const y = await evaluate(`(() => { ${EB_WIN_JS} const r = Array.from(document.querySelector(${JSON.stringify(para)}).getClientRects()).find(onWin); return r.top + r.height / 2; })()`);
        const point = { x: Math.round(width / 2), y: Math.round(y) };
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
        await EB_PAUSE(350);
        return evaluate(EB_STATE);
      };
      result.shown = await tap();
      await shot('1-bars');
      result.boxes = await evaluate(`Array.from(document.querySelectorAll('.eb-top > button, .eb-top select, .eb-bottom button')).map(el => { const r = el.getBoundingClientRect(); return [el.className, Math.round(r.width), Math.round(r.height)]; })`);
      result.hidden = await tap();
      // A picture opens the box, and the bars stay as they were.
      await ebShow(evaluate, key, '.eb-chapter[data-eb-id="heat"] .eb-prose img');
      await click('.eb-chapter[data-eb-id="heat"] .eb-prose img');
      await EB_PAUSE(300);
      result.box = await evaluate(`(() => { const b = document.querySelector('.eb-lightbox'); const c = b.querySelector('.eb-lightbox-close').getBoundingClientRect(); return { open: !b.hidden, closeSize: [Math.round(c.width), Math.round(c.height)], tools: document.querySelector('.eb').classList.contains('tools-on'), focusClose: document.activeElement === b.querySelector('.eb-lightbox-close') }; })()`);
      await shot('2-box');
      await esc();
      await EB_PAUSE(200);
      result.boxClosed = await evaluate(`({ open: !document.querySelector('.eb-lightbox').hidden, focusImg: document.activeElement?.tagName === 'IMG', tools: document.querySelector('.eb').classList.contains('tools-on') })`);
      // Tab reaches the bars: from the last control of the page, one Tab lands on the menu button of the top bar.
      await evaluate(`(() => { const last = Array.from(document.querySelectorAll('.eb-book a, .eb-book button, .eb-book summary, .eb-book [tabindex="0"]')).pop(); last.focus({ preventScroll: true }); })()`);
      await tab();
      await EB_PAUSE(350);
      result.tabbed = await evaluate(EB_STATE);
      result.tabBox = await evaluate(`Math.round(document.querySelector('.eb-top').getBoundingClientRect().top)`);
      await esc();
      await EB_PAUSE(350);
      result.escaped = await evaluate(EB_STATE);
      // Esc also closes the bars a tap opened.
      result.tapped = await tap();
      await esc();
      await EB_PAUSE(350);
      result.tapEsc = await evaluate(EB_STATE);
      // Aa has four steps.
      await tap();
      await click('.vam-read-scale');
      await EB_PAUSE(200);
      result.aa = await evaluate(`({ items: Array.from(document.querySelectorAll('.vam-read-scale-item')).map(b => [b.textContent, Math.round(b.getBoundingClientRect().height)]), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth })`);
      await click('.vam-read-scale-item:last-child');
      await EB_PAUSE(250);
      // Pages: what lies on the shown page (boxes that start on it) must end inside the screen.
      result.largest = await evaluate(`(() => { ${EB_WIN_JS} return { scale: document.documentElement.dataset.ebScale, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, widest: Math.max(...Array.from(document.querySelectorAll('.eb *')).filter(e => !e.closest('.eb-top, .eb-bottom, .eb-drawer, .eb-scrim')).flatMap(e => Array.from(e.getClientRects())).filter(r => r.width > 0 && r.top >= W.top - 1 && r.top < W.bottom).map(r => r.right)) }; })()`);
      await shot('3-aa-largest');
      // The drawer works once the book is entered: bars on, menu, jump to a chapter.
      if (!(await evaluate(EB_STATE)).tools) await tap();
      await click('.eb-menu');
      await EB_PAUSE(300);
      await click('.eb-drawer-toc .eb-toc-item[data-eb-goto="salt"]');
      await EB_PAUSE(500);
      result.drawer = await evaluate(`({ hash: location.hash, shown: ${EB_ON_PAGE('.eb-chapter[data-eb-id="salt"] .eb-chtitle')}, run: document.querySelector('.eb-run').textContent, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth })`);
      return result;
    }, ebookBook());
    if (!report) return;
    assert.deepEqual([report.cover.cover, report.cover.runVisible], [true, false], 'the running head is hidden on the cover');
    assert.ok(report.drawer.hash === '#salt' && report.drawer.shown && report.drawer.overflow <= 0, `the drawer turns to the chapter's page once the book is entered: ${JSON.stringify(report.drawer)}`);
    assert.equal(report.cover.topOpacity, '0');
    assert.deepEqual([report.reading.cover, report.reading.runVisible], [false, true], `reading shows the running head: ${JSON.stringify(report.reading)}`);
    assert.ok(report.reading.runHeight <= 44, `one thin running head: ${report.reading.runHeight}`);
    assert.equal(report.reading.tools, false, 'no bars until a tap');
    assert.equal(report.shown.tools, true, `a tap on the text shows the bars: ${JSON.stringify(report.shown)}`);
    assert.equal(report.hidden.tools, false, 'and a second tap hides them');
    assert.ok(report.boxes.length >= 4 && report.boxes.every(([, w, h]) => w >= 44 && h >= 44), `every bar button is at least 44px: ${JSON.stringify(report.boxes)}`);
    assert.deepEqual([report.box.open, report.box.tools, report.box.focusClose], [true, false, true], `a tap on a picture opens the box and does not toggle the bars: ${JSON.stringify(report.box)}`);
    assert.ok(report.box.closeSize[0] >= 44 && report.box.closeSize[1] >= 44, JSON.stringify(report.box));
    assert.deepEqual([report.boxClosed.open, report.boxClosed.focusImg], [false, true], 'Esc closes the box and the focus goes back to the picture');
    assert.equal(report.tabbed.active, 'eb-menu', `Tab reaches the bar: ${JSON.stringify(report.tabbed)}`);
    assert.equal(report.tabbed.topOpacity, '1', 'and shows it');
    assert.equal(report.tabBox, 0);
    assert.equal(report.escaped.topOpacity, '0', `Esc hides the bar the focus showed: ${JSON.stringify(report.escaped)}`);
    assert.equal(report.tapped.tools, true);
    assert.deepEqual([report.tapEsc.tools, report.tapEsc.topOpacity], [false, '0'], 'Esc closes the bars a tap showed');
    assert.equal(report.aa.items.length, 4, 'Aa has four steps');
    assert.ok(report.aa.items.every(([, h]) => h >= 44), JSON.stringify(report.aa.items));
    assert.ok(report.aa.overflow <= 0 && report.largest.overflow <= 0, `no sideways scroll, also at the largest size: ${JSON.stringify([report.aa, report.largest])}`);
    assert.ok(report.largest.widest <= width + 1, `nothing on the page wider than the screen at the largest size: ${report.largest.widest}`);
    assert.notEqual(report.largest.scale, '1');
  });
}

for (const [width, height] of [[375, 640], [1280, 800]]) {
  test(`sharing ebook reader: the picture box on a ${width}px screen opens, closes and gives the focus back (headless Chrome)`, async t => {
    const report = await ebookPage(t, 'ebook-box', width, height, async ({ evaluate, click, key }) => {
      await ebShow(evaluate, key, '.eb-chapter[data-eb-id="heat"] .eb-prose img');
      const page = await evaluate(EB_FOLIO);
      await click('.eb-chapter[data-eb-id="heat"] .eb-prose img');
      await EB_PAUSE(300);
      const open = await evaluate(`(() => { const b = document.querySelector('.eb-lightbox'); const i = b.querySelector('img'); return { open: !b.hidden, src: i.src.slice(0, 20), caption: b.querySelector('.eb-lightbox-caption').textContent, scrollLocked: document.documentElement.classList.contains('eb-lightbox-open') }; })()`);
      await click('.eb-lightbox-close');
      await EB_PAUSE(200);
      const closed = await evaluate(`({ open: !document.querySelector('.eb-lightbox').hidden, focusImg: document.activeElement?.tagName === 'IMG', locked: document.documentElement.classList.contains('eb-lightbox-open'), folio: ${EB_FOLIO} })`);
      return { open, closed, page };
    }, ebookBook());
    if (!report) return;
    assert.deepEqual([report.open.open, report.open.scrollLocked], [true, true]);
    assert.ok(report.open.src.startsWith('data:image/'), report.open.src);
    assert.deepEqual([report.closed.open, report.closed.focusImg, report.closed.locked], [false, true, false]);
    assert.deepEqual(report.closed.folio, report.page, 'closing the box shows the page it was opened from');
  });
}

test('sharing ebook reader: a card link to a root with no note is plain text, and a reader who stops in the end matter resumes there (headless Chrome, 375x640)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const book = variantFile('ebook-noroot', data => {
    data.nodes.find(node => node.id === 'root').detailHtml = '';
    data.nodes.find(node => node.id === 'heat').detailHtml = '<p>Heat text with <a class="vam-node-link" href="#vam-node-root">Root link</a>.</p>';
  });
  const report = await ebookPage(t, 'ebook-noroot', 375, 640, async ({ evaluate, send }) => {
    const url = (await evaluate('location.href')).split('#')[0];
    const go = async target => {
      const loaded = send.waitEvent('Page.loadEventFired');
      await send('Page.navigate', { url: target });
      await Promise.race([loaded, EB_PAUSE(2500)]);
      await settled(send, 1800);
    };
    const result = {};
    result.link = await evaluate(`(() => { const heat = document.querySelector('.eb-chapter[data-eb-id="heat"]'); return { anchors: heat.querySelectorAll('.eb-prose a').length, gotoRoot: document.querySelectorAll('.eb-prose a[data-eb-goto="root"]').length, text: heat.querySelector('.eb-prose').textContent.includes('Root link') }; })()`);
    await evaluate('localStorage.clear()');
    await go(url + '#eb-end');
    result.stored = await evaluate(`Object.entries(localStorage).filter(([k]) => k.startsWith('vam-read-pos:')).map(([, v]) => v)`);
    await go('about:blank');
    await go(url);
    result.start = await evaluate(`document.querySelector('.eb-start').textContent`);
    return result;
  }, book);
  if (!report) return;
  assert.deepEqual([report.link.anchors, report.link.gotoRoot, report.link.text], [0, 0, true], 'a link to a root without a note keeps its text and is not an <a>');
  assert.deepEqual(report.stored, ['eb-end'], 'the end matter is stored as the place');
  assert.ok(/Continue/.test(report.start), `and the cover offers to continue: ${report.start}`);
});
test('sharing ebook reader: resume returns to a subsection with its chapter in the head, an unknown address opens the cover, a throwing localStorage does not break the page (headless Chrome, 375x640)', async t => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const report = await ebookPage(t, 'ebook-resume', 375, 640, async ({ evaluate, send, click, key }) => {
    const url = (await evaluate('location.href')).split('#')[0];
    const go = async target => {
      const loaded = send.waitEvent('Page.loadEventFired');
      await send('Page.navigate', { url: target });
      await Promise.race([loaded, EB_PAUSE(2500)]);
      await settled(send, 1800);
    };
    const result = {};
    await evaluate('localStorage.clear()');
    await go(url + '#amino');
    result.stored = await evaluate(`Object.entries(localStorage).filter(([k]) => k.startsWith('vam-read-pos:')).map(([, v]) => v)`);
    await go('about:blank');
    await go(url);
    result.resumeHash = await evaluate('location.hash');
    // A later visit opens on the page read last; the contents page still offers to continue there.
    result.later = await evaluate(EB_STATE);
    result.laterAmino = await evaluate(EB_ON_PAGE('.eb-sub[data-eb-id="amino"] > .eb-subtitle'));
    // Turning back to the contents page would move the place itself, so the button is pressed where it is.
    await evaluate(`document.querySelector('.eb-start').click()`);
    await EB_PAUSE(500);
    result.resumed = await evaluate(EB_STATE);
    result.aminoShown = await evaluate(EB_ON_PAGE('.eb-sub[data-eb-id="amino"] > .eb-subtitle'));
    await go('about:blank');
    await go(url + '#bogus');
    result.bogus = await evaluate(EB_STATE);
    result.bogusPage = await evaluate(EB_FOLIO);
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__errors = []; window.addEventListener('error', e => window.__errors.push(String(e.message))); ${BROKEN_STORAGE}` });
    await go('about:blank');
    await go(url);
    result.broken = await evaluate(`({ rendered: !!document.querySelector('.eb .eb-chapter'), errors: window.__errors })`);
    // Nothing is stored, so the phone shows no start button: enter through the contents on the title page.
    await ebShow(evaluate, key, '.eb-toc:not(.eb-drawer-toc) .eb-toc-item');
    await click('.eb-toc:not(.eb-drawer-toc) .eb-toc-item');
    await EB_PAUSE(400);
    result.brokenRead = await evaluate(EB_STATE);
    return result;
  }, ebookBook());
  if (!report) return;
  assert.deepEqual(report.stored, ['amino'], 'the place is stored by node id');
  assert.deepEqual([report.later.cover, report.laterAmino], [false, true], `a later visit opens on the page of the stored place: ${JSON.stringify(report.later)}`);
  assert.ok(report.later.run.includes('Chapter 1'), `the head shows the chapter of the subsection: ${report.later.run}`);
  assert.ok(/Continue/.test(report.later.start), `the contents page offers to continue: ${report.later.start}`);
  assert.equal(report.resumed.cover, false);
  assert.ok(report.resumed.run.includes('Chapter 1'), `the head shows the chapter of the subsection: ${report.resumed.run}`);
  assert.equal(report.aminoShown, true, 'continue turns back to the page of the subsection');
  assert.deepEqual([report.bogus.cover, report.bogusPage?.[0]], [true, 1], '#bogus opens the cover, page 1');
  assert.deepEqual([report.broken.rendered, report.broken.errors], [true, []], 'a throwing localStorage does not break the page');
  assert.equal(report.brokenRead.cover, false, 'and reading still works');
});

// ---- the ebook as a page-flip reader: one page per screen, page numbers, flips, nested contents (2026-12-05 ebook-pages)
/** The fixture book with long chapters, so they run over several pages, and more figures. */
function ebookPagesBook() {
  return variantFile('ebook-pages', data => {
    const set = (id, patch) => Object.assign(data.nodes.find(node => node.id === id), patch);
    data.assets.pic = pngDataUri(40, 30, [180, 60, 60]);
    data.assets.tall = pngDataUri(300, 900, [60, 120, 60]);
    for (const id of ['root', 'heat', 'water', 'salt']) set(id, { cover: { asset: 'image-1' } });
    const paras = (name, count) => Array.from({ length: count }, (_, i) => `<p>${name} paragraph ${i + 1}. Water moves through food as it cooks, and the cook who knows where it goes can keep a roast juicy and a crust crisp.</p>`).join('');
    set('root', { detailHtml: '<p>Prologue text.</p>' });
    set('heat', { detailHtml: `<p><strong>Heat and food</strong></p><p>First paragraph of heat.</p><p><img src="vam-asset:pic" alt="pic one"></p>${paras('Heat', 12)}<p><img src="vam-asset:tall" alt="tall picture"></p>${paras('Heat late', 6)}` });
    set('maillard', { detailHtml: `${paras('Maillard', 8)}<h3>Sources:</h3><ul><li>C</li></ul>` });
    set('water', { detailHtml: `${paras('Water', 30)}<p><img src="vam-asset:pic" alt="pic water"></p>${paras('Water late', 10)}` });
  });
}
/** What the current page shows: the page box between the visible top chrome and the page number, and per kind of element what lies on it. */
const EB_PAGE_AUDIT = `(() => {
  ${EB_LINES_JS}
  const q = s => Array.from(document.querySelectorAll(s));
  const shown = el => { const c = getComputedStyle(el); return c.display !== 'none' && c.visibility !== 'hidden' && Number(c.opacity) > 0; };
  const onPage = el => Array.from(el.getClientRects()).filter(onWin);
  const heads = ['.eb-run', '.eb-top'].map(s => document.querySelector(s)).filter(el => el && shown(el)).map(el => el.getBoundingClientRect().bottom);
  const folio = document.querySelector('.eb-folio').getBoundingClientRect();
  const box = { top: Math.max(0, ...heads), bottom: folio.top };
  const leaves = q('.eb-pages :is(p, h1, h2, h3, h4, li, figure, .eb-chno, .eb-chlabel, .eb-ornament, .eb-next)').filter(el => !el.closest('.eb-dup') && shown(el) && onPage(el).length);
  const tops = leaves.map(el => Math.min(...onPage(el).map(r => r.top)));
  const openers = q('.eb-opener').filter(el => Array.from(el.getClientRects()).some(r => r.width > 0 && r.bottom > W.top + 1 && r.top < W.bottom - 1)).map(el => { const first = el.firstElementChild; return { id: el.closest('.eb-chapter').dataset.ebId, first: Math.round(Math.min(...onPage(first).map(r => r.top))), minTop: Math.round(Math.min(...tops)) }; });
  const figures = q('.eb-pages figure').filter(el => !el.closest('.eb-dup') && Array.from(el.getClientRects()).some(r => r.bottom > W.top && r.top < W.bottom)).map(el => { const r = el.getBoundingClientRect(); const img = el.querySelector('img').getBoundingClientRect(); return { alt: el.querySelector('.eb-captext')?.textContent ?? '', inside: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && img.height > 0, rect: [r.left, r.top, r.right, r.bottom].map(Math.round), box }; });
  const textBelow = leaves.filter(el => el.tagName === 'P').flatMap(onPage).filter(r => r.bottom > box.bottom + 1 || r.top < box.top - 1).length;
  const doc = document.scrollingElement;
  return { folio: ${EB_FOLIO}, lines: textLines(false), imgs: imgBoxes(false), openers, figures, textBelow, box, scroll: [doc.scrollHeight, doc.clientHeight, doc.scrollWidth, doc.clientWidth] };
})()`;

/** Front and end matter on the current page: which parts show, the order of the contents page, and the running head. */
const EB_MATTER = `(() => {
  ${EB_WIN_JS}
  const onPage = el => Array.from(el.getClientRects()).some(onWin);
  const has = s => Array.from(document.querySelectorAll(s)).some(onPage);
  const top = s => { const el = document.querySelector(s); return el && onPage(el) ? Math.round(el.getBoundingClientRect().top) : null; };
  return { title: has('.eb-title'), imprint: has('.eb-imprint'), bookTitles: document.querySelectorAll('.eb-booktitle').length,
    contents: [top('.eb-titlepage .eb-toc-hd'), top('.eb-titlepage .eb-start'), top('.eb-titlepage .eb-toc-item')],
    run: document.querySelector('.eb-run').textContent, book: document.querySelector('.eb-title').textContent,
    endTitle: has('.eb-end-title'), colophon: has('.eb-colophon'), invite: has('.eb-invite'), notes: has('.eb-notes'), chapterText: has('.eb-chapter p') };
})()`;

for (const [width, height] of [[375, 640], [1280, 800]]) {
  test(`sharing ebook reader: one page per screen, no vertical scroll, keys and edge clicks flip, page numbers, chapters open a page, figures fit a page (headless Chrome, ${width}x${height})`, async t => {
    const report = await ebookPage(t, 'ebook-pages', width, height, async ({ evaluate, key, send, shot }) => {
      const result = {};
      result.first = await evaluate(EB_FOLIO);
      result.scroll = await evaluate(`(() => { const d = document.scrollingElement; d.scrollTop = 400; window.scrollBy(0, 400); return { top: d.scrollTop, y: scrollY, h: d.scrollHeight, c: d.clientHeight }; })()`);
      await key('ArrowRight');
      await EB_PAUSE(250);
      result.right = await evaluate(EB_FOLIO);
      await key('ArrowLeft');
      await EB_PAUSE(250);
      result.left = await evaluate(EB_FOLIO);
      const tapAt = async (x, y) => {
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
        await EB_PAUSE(250);
      };
      await tapAt(width - 8, Math.round(height / 2));
      result.edgeRight = await evaluate(EB_FOLIO);
      await tapAt(8, Math.round(height / 2));
      result.edgeLeft = await evaluate(EB_FOLIO);
      // Walk the whole book forward, one page at a time.
      result.pages = [];
      for (let i = 0; i < 400; i++) {
        const audit = await evaluate(EB_PAGE_AUDIT);
        audit.matter = await evaluate(EB_MATTER);
        result.pages.push(audit);
        if (i === 6) await shot('page-7');
        if (!audit.folio || audit.folio[0] >= audit.folio[1]) break;
        await key('ArrowRight');
        await EB_PAUSE(60);
      }
      result.figureCount = await evaluate(`document.querySelectorAll('.eb-pages figure:not(.eb-dup)').length`);
      result.allLines = await evaluate(`(() => { ${EB_LINES_JS} return { lines: textLines(true), imgs: imgBoxes(true) }; })()`);
      return result;
    }, ebookPagesBook());
    if (!report) return;
    assert.ok(report.first && report.first[0] === 1 && report.first[1] > 5, `a page number "1 / N" shows: ${JSON.stringify(report.first)}`);
    assert.ok(report.scroll.top === 0 && report.scroll.y === 0 && report.scroll.h <= report.scroll.c + 1, `the page does not scroll up and down: ${JSON.stringify(report.scroll)}`);
    assert.deepEqual([report.right?.[0], report.left?.[0]], [2, 1], '→ turns to the next page and ← back');
    assert.deepEqual([report.edgeRight?.[0], report.edgeLeft?.[0]], [2, 1], 'a click on the right edge turns forward, on the left edge back');
    const last = report.pages[report.pages.length - 1];
    assert.equal(last.folio[0], last.folio[1], `the walk reaches the last page: ${JSON.stringify(last.folio)}`);
    report.pages.forEach((page, at) => {
      assert.equal(page.folio[0], at + 1, `each → shows the next page number: ${JSON.stringify(page.folio)} at step ${at}`);
      assert.ok(page.scroll[0] <= page.scroll[1] + 1 && page.scroll[2] <= page.scroll[3] + 1, `no scrolling page on page ${at + 1}: ${JSON.stringify(page.scroll)}`);
      assert.equal(page.textBelow, 0, `no text under the page number or the head on page ${at + 1}: ${JSON.stringify(page.box)}`);
      for (const opener of page.openers) assert.ok(opener.first <= opener.minTop + 1, `chapter ${opener.id} starts its page: ${JSON.stringify(opener)}`);
      for (const figure of page.figures) assert.ok(figure.inside, `figure "${figure.alt}" lies whole inside page ${at + 1}: ${JSON.stringify(figure)}`);
    });
    // Every line of text and every picture shows whole on exactly one page (lines) / some page (pictures): nothing lost, nothing twice.
    const lineCount = new Map();
    for (const page of report.pages) for (const k of page.lines) lineCount.set(k, (lineCount.get(k) ?? 0) + 1);
    const lostLines = report.allLines.lines.filter(k => !lineCount.has(k));
    const twiceLines = [...lineCount].filter(([, n]) => n > 1).map(([k]) => k);
    assert.ok(report.allLines.lines.length > 50, `the book has lines to check: ${report.allLines.lines.length}`);
    assert.deepEqual([lostLines.length, twiceLines.length], [0, 0], `every line of text shows whole on exactly one page: lost ${JSON.stringify(lostLines.slice(0, 10))}, twice ${JSON.stringify(twiceLines.slice(0, 10))}`);
    const imgSeen = new Set(report.pages.flatMap(page => page.imgs));
    assert.ok(report.allLines.imgs.length > 0 && report.allLines.imgs.every(i => imgSeen.has(i)), `every picture shows whole on some page: ${JSON.stringify([report.allLines.imgs, [...imgSeen]])}`);
    const openersSeen = new Set(report.pages.flatMap(page => page.openers.map(o => o.id)));
    assert.deepEqual([...openersSeen].sort(), [...EB_TOP].sort(), 'every chapter opener is seen on some page');
    const figuresSeen = new Set(report.pages.flatMap(page => page.figures.map(f => f.alt)));
    assert.ok(figuresSeen.size >= 4 && report.pages.flatMap(page => page.figures).length >= report.figureCount, `every figure appears on a page: ${JSON.stringify([...figuresSeen])}`);
    // Front matter: page 1 is the cover with the imprint (no second title page), page 2 the contents: heading, then the button, then the list.
    const [cover, contents] = report.pages.map(page => page.matter);
    assert.deepEqual([cover.title, cover.imprint, cover.bookTitles, cover.contents], [true, true, 0, [null, null, null]], `page 1 is the cover with the imprint and no contents: ${JSON.stringify(cover)}`);
    assert.equal(contents.title, false, 'the title is not repeated on the contents page');
    assert.ok(contents.contents.every(y => y !== null) && contents.contents[0] < contents.contents[1] && contents.contents[1] < contents.contents[2], `page 2: contents heading, then the button, then the list: ${JSON.stringify(contents.contents)}`);
    // The running head names the chapter, never the book.
    for (const [at, page] of report.pages.entries()) assert.ok(!page.matter.run.includes(page.matter.book), `the running head on page ${at + 1} leaves out the book title: ${page.matter.run}`);
    // End matter: the colophon page first (only the end-matter title and the colophon), then the invite, then the notes.
    const pageWith = key => report.pages.findIndex(page => page.matter[key]);
    const colophonPage = report.pages[pageWith('colophon')].matter;
    assert.deepEqual([colophonPage.endTitle, colophonPage.invite, colophonPage.notes, colophonPage.chapterText], [true, false, false, false], `the colophon has a page of its own: ${JSON.stringify(colophonPage)}`);
    assert.ok(pageWith('colophon') < pageWith('invite') && pageWith('invite') <= pageWith('notes'), `colophon, then invite, then notes: ${[pageWith('colophon'), pageWith('invite'), pageWith('notes')]}`);
  });

  test(`sharing ebook reader: the contents nest every section under its chapter, fold by chevron, and a section jump shows its page; Aa keeps the paragraph; a reload and a new visit come back to the page (headless Chrome, ${width}x${height})`, async t => {
    const report = await ebookPage(t, 'ebook-toc', width, height, async ({ evaluate, click, key, send, reload, shot }) => {
      const result = {};
      result.tree = await evaluate(`(() => {
        const subs = Array.from(document.querySelectorAll('.eb-sub')).map(s => [s.dataset.ebId, s.closest('.eb-chapter').dataset.ebId]);
        const toc = nav => ({
          chapters: Array.from(nav.querySelectorAll('.eb-toc-item')).map(a => a.dataset.ebGoto),
          nested: subs.every(([id, ch]) => { const a = nav.querySelector('.eb-toc-sec[data-eb-goto="' + id + '"]'); const li = a?.closest('li.eb-toc-ch'); return !!li && li.querySelector('.eb-toc-item').dataset.ebGoto === ch; }),
          chevrons: Array.from(nav.querySelectorAll('li.eb-toc-ch')).map(li => [li.querySelector('.eb-toc-item').dataset.ebGoto, !!li.querySelector('button.eb-toc-chev[aria-expanded]')]),
          weights: [getComputedStyle(nav.querySelector('.eb-toc-item .eb-toc-t')).fontWeight, getComputedStyle(nav.querySelector('.eb-toc-sec')).fontWeight]
        });
        return { subs: subs.map(s => s[0]), title: toc(document.querySelector('.eb-toc:not(.eb-drawer-toc)')), drawer: toc(document.querySelector('.eb-drawer-toc')) };
      })()`);
      // Into chapter 1 by the contents, then open the drawer.
      await evaluate(`document.querySelector('.eb-toc:not(.eb-drawer-toc) .eb-toc-item[data-eb-goto="heat"]').click()`);
      await EB_PAUSE(300);
      // A tap opens it: focus goes to the current item, marked by its tint, not an outline; a key brings the outline back.
      await evaluate(`document.dispatchEvent(new PointerEvent('pointerdown')); document.querySelector('.eb-menu').click()`);
      await EB_PAUSE(300);
      const quietState = `(() => { const a = document.activeElement; return { current: a.getAttribute('aria-current'), inDrawer: !!a.closest('.eb-drawer'), outline: getComputedStyle(a).outlineStyle, quiet: document.querySelector('.eb-drawer').hasAttribute('data-quiet') }; })()`;
      result.tapFocus = await evaluate(quietState);
      await key('ArrowDown');
      result.keyFocus = await evaluate(quietState);
      const openState = `Array.from(document.querySelectorAll('.eb-drawer-toc li.eb-toc-ch')).filter(li => li.querySelector('.eb-toc-chev')).map(li => [li.querySelector('.eb-toc-item').dataset.ebGoto, li.querySelector('.eb-toc-chev').getAttribute('aria-expanded'), Array.from(li.querySelectorAll('.eb-toc-sec')).some(a => a.getClientRects().length > 0)])`;
      result.defaultOpen = await evaluate(openState);
      await shot('drawer-open');
      await click('.eb-drawer-toc li.eb-toc-ch:has(.eb-toc-item[data-eb-goto="heat"]) .eb-toc-chev');
      await EB_PAUSE(150);
      result.folded = await evaluate(openState);
      await shot('drawer-folded');
      await click('.eb-drawer-toc li.eb-toc-ch:has(.eb-toc-item[data-eb-goto="heat"]) .eb-toc-chev');
      await EB_PAUSE(150);
      result.unfolded = await evaluate(openState);
      await click('.eb-drawer-toc .eb-toc-sec[data-eb-goto="amino"]');
      await EB_PAUSE(400);
      result.jump = await evaluate(`(() => { ${EB_WIN_JS} const h = document.querySelector('.eb-sub[data-eb-id="amino"] > .eb-subtitle'); const r = h.getBoundingClientRect(); const f = document.querySelector('.eb-folio').getBoundingClientRect();
        return { drawer: document.querySelector('.eb-drawer').classList.contains('is-open'), hash: location.hash, onPage: onWin(r), current: Array.from(document.querySelectorAll('.eb-toc-sec[aria-current="true"]')).map(a => a.dataset.ebGoto), folio: ${EB_FOLIO}, red: getComputedStyle(document.querySelector('.eb-drawer-toc .eb-toc-sec[aria-current="true"]')).color }; })()`);
      // Aa: the first paragraph on a page in the middle of chapter 2 stays on screen at the largest size.
      await evaluate(`document.querySelector('.eb-toc:not(.eb-drawer-toc) .eb-toc-item[data-eb-goto="water"]').click()`);
      await EB_PAUSE(300);
      for (let i = 0; i < 3; i++) { await key('ArrowRight'); await EB_PAUSE(80); }
      const firstPara = `(() => { ${EB_WIN_JS} const ps = Array.from(document.querySelectorAll('.eb-pages p')).filter(p => Array.from(p.getClientRects()).some(onWin)); return ps[0]?.textContent.slice(0, 40) ?? null; })()`;
      const isShown = text => `(() => { ${EB_WIN_JS} return Array.from(document.querySelectorAll('.eb-pages p')).filter(p => p.textContent.startsWith(${JSON.stringify(text ?? '')})).some(p => Array.from(p.getClientRects()).some(onWin)); })()`;
      result.aaText = await evaluate(firstPara);
      result.aaBefore = await evaluate(EB_FOLIO);
      await evaluate(`document.querySelector('.vam-read-scale').click()`);
      await EB_PAUSE(150);
      await evaluate(`document.querySelector('.vam-read-scale-item:last-child').click()`);
      await EB_PAUSE(400);
      result.aaAfter = { shown: await evaluate(isShown(result.aaText)), folio: await evaluate(EB_FOLIO), scale: await evaluate('document.documentElement.dataset.ebScale') };
      // Reload, and a new visit without the address, come back to the same page.
      result.beforeReload = await evaluate(EB_FOLIO);
      await reload();
      await EB_PAUSE(300);
      result.afterReload = await evaluate(EB_FOLIO);
      const url = (await evaluate('location.href')).split('#')[0];
      const loaded = send.waitEvent('Page.loadEventFired');
      await send('Page.navigate', { url });
      await Promise.race([loaded, EB_PAUSE(2500)]);
      await settled(send, 1800);
      await EB_PAUSE(300);
      result.newVisit = await evaluate(EB_FOLIO);
      return result;
    }, ebookPagesBook());
    if (!report) return;
    const tree = report.tree;
    for (const [name, toc] of [['title page', tree.title], ['drawer', tree.drawer]]) {
      assert.deepEqual(toc.chapters, [...EB_TOP, 'eb-end'], `${name}: one row per chapter plus the end matter`);
      assert.equal(toc.nested, true, `${name}: every section (deeper levels included) is listed under its chapter: ${JSON.stringify(tree.subs)}`);
      assert.deepEqual(toc.chevrons, [['root', false], ['heat', true], ['water', true], ['salt', true], ['eb-end', false]], `${name}: a chevron only on chapters with sections`);
      assert.ok(Number(toc.weights[0]) >= 600 && Number(toc.weights[1]) < 600, `${name}: chapters bold, sections normal: ${toc.weights}`);
    }
    assert.ok(tree.subs.includes('deep') && tree.subs.includes('amino'), JSON.stringify(tree.subs));
    assert.deepEqual(report.tapFocus, { current: 'true', inDrawer: true, outline: 'none', quiet: true }, 'a tap puts the focus on the current item without an outline');
    assert.equal(report.keyFocus.quiet, false, 'a key press lets the focus outline show again');
    assert.deepEqual(report.defaultOpen, [['heat', 'true', true], ['water', 'false', false], ['salt', 'false', false]], 'only the current chapter is unfolded');
    assert.deepEqual(report.folded[0], ['heat', 'false', false], 'the chevron folds the chapter');
    assert.deepEqual(report.unfolded[0], ['heat', 'true', true], 'and unfolds it again');
    assert.deepEqual([report.jump.drawer, report.jump.hash, report.jump.onPage, report.jump.current], [false, '#amino', true, ['amino', 'amino']], `a section in the contents closes the drawer and shows its page: ${JSON.stringify(report.jump)}`);
    assert.ok(/^rgb\(168, 50, 43\)$/.test(report.jump.red), `the current section is red: ${report.jump.red}`);
    assert.ok(report.aaText && /Water/.test(report.aaText), `a chapter 2 paragraph was on the page: ${report.aaText}`);
    assert.equal(report.aaAfter.shown, true, `Aa keeps the same paragraph on screen: ${JSON.stringify([report.aaText, report.aaBefore, report.aaAfter])}`);
    assert.notEqual(report.aaAfter.scale, '1');
    assert.deepEqual(report.afterReload, report.beforeReload, 'a reload shows the same page');
    assert.deepEqual(report.newVisit, report.beforeReload, 'a new visit opens on the page read last');
  });
}

for (const [width, height] of [[375, 640], [1280, 800]]) {
  test(`sharing ebook reader: a paragraph that splits across pages leaves at least two lines on each page (headless Chrome, ${width}x${height})`, async t => {
    const report = await ebookPage(t, 'ebook-split', width, height, async ({ evaluate, key }) => {
      const pages = await ebWalk(evaluate, key, EB_SPLITS);
      return { pages };
    }, variantFile('ebook-split', data => {
      const long = n => Array.from({ length: n }, (_, i) => `Sentence ${i + 1} of a long paragraph that runs on over more than one page.`).join(' ');
      const paras = Array.from({ length: 8 }, (_, k) => `<p>${long(70 + 11 * k)}</p><p>Short paragraph ${k}.</p>`).join('');
      Object.assign(data.nodes.find(node => node.id === 'heat'), { detailHtml: paras });
    }));
    if (!report) return;
    const splits = report.pages.flat();
    assert.ok(splits.length >= 2, `the long paragraphs split across pages: ${JSON.stringify(report.pages.length)} pages, ${splits.length} fragments`);
    for (const f of splits) assert.ok(f.shown >= 2, `a split paragraph leaves at least two lines on a page: ${JSON.stringify(f)}`);
    for (const f of splits) assert.ok(f.lines - f.shown >= 2, `and at least two lines on the other page(s): ${JSON.stringify(f)}`);
  });
}

test('sharing ebook reader: a blank paragraph is marked eb-blank and the paragraph after it keeps the 2em indent; copying a paragraph gives its own text (headless Chrome, 375x640)', async t => {
  const report = await ebookPage(t, 'ebook-blank', 375, 640, async ({ evaluate }) => evaluate(`(() => {
    ${EB_INDENT_JS}
    const ps = Array.from(document.querySelectorAll('.eb-chapter[data-eb-id="heat"] .eb-prose p:not(.eb-dup)'));
    const blank = ps.find(p => p.classList.contains('eb-blank'));
    const after = blank?.nextElementSibling;
    const copy = p => { const sel = getSelection(); sel.removeAllRanges(); sel.selectAllChildren(p); const out = sel.toString(); sel.removeAllRanges(); return [out.slice(0, 3), p.textContent.slice(0, 3)]; };
    return { lang: document.documentElement.lang, blankCount: ps.filter(p => !p.children.length && !p.textContent.trim()).length, blankMarked: ps.filter(p => p.classList.contains('eb-blank')).length, afterText: after?.textContent.slice(0, 20) ?? null, afterIndent: after ? indentOf(after) : null, beforeIndent: indentOf(ps[0]), copies: ps.filter(p => p.textContent.trim()).map(copy) };
  })()`), variantFile('ebook-blank', data => {
    data.contentLanguage = 'zh-TW';
    Object.assign(data.nodes.find(node => node.id === 'heat'), { detailHtml: '<p>第一段文字，用來當作前一段。</p><p>   </p><p>空白段之後的這一段，應該只縮排兩個字。</p><p>Copy me: a paragraph with <em>inline</em> parts.</p>' });
  }));
  if (!report) return;
  assert.equal(report.lang, 'zh-TW', JSON.stringify(report));
  assert.deepEqual([report.blankCount, report.blankMarked], [1, 1], `a paragraph with only whitespace gets eb-blank: ${JSON.stringify(report)}`);
  assert.equal(report.afterIndent, 2, `the paragraph after a blank one starts at exactly the 2em indent: ${JSON.stringify(report)}`);
  assert.equal(report.beforeIndent, 2, `an ordinary paragraph keeps the 2em indent: ${JSON.stringify(report)}`);
  assert.ok(report.copies.length >= 3 && report.copies.every(([copied, own]) => copied === own), `copying a paragraph starts with the paragraph's own first characters (no inserted spaces): ${JSON.stringify(report.copies)}`);
});

test('sharing ebook reader: turning a phone sideways keeps the paragraph the reader was on (headless Chrome, 375x640 -> 640x375)', async t => {
  // The paragraph that starts the shown page; after the resize the page shown must still contain it.
  const FIRST = `(() => { const box = document.querySelector('.eb-page').getBoundingClientRect();
    const el = Array.from(document.querySelectorAll('.eb-flow p, .eb-flow h2, .eb-flow h3')).find(e => Array.from(e.getClientRects()).some(r => r.width > 0 && r.bottom > box.top + 2 && r.top < box.bottom - 2));
    return el ? el.textContent.trim().slice(0, 40) : null; })()`;
  const SHOWN = text => `(() => { const box = document.querySelector('.eb-page').getBoundingClientRect();
    return Array.from(document.querySelectorAll('.eb-flow p, .eb-flow h2, .eb-flow h3')).some(e => e.textContent.trim().startsWith(${JSON.stringify(text)}) && Array.from(e.getClientRects()).some(r => r.width > 0 && r.bottom > box.top + 2 && r.top < box.bottom - 2)); })()`;
  const report = await ebookPage(t, 'ebook-resize', 375, 640, async ({ evaluate, key, send }) => {
    for (let i = 0; i < 6; i++) { await key('ArrowRight'); await EB_PAUSE(120); }
    const before = { folio: await evaluate(EB_FOLIO), first: await evaluate(FIRST) };
    await send('Emulation.setDeviceMetricsOverride', { width: 640, height: 375, deviceScaleFactor: 1, mobile: true });
    await EB_PAUSE(700);
    return { before, after: await evaluate(EB_FOLIO), shown: before.first ? await evaluate(SHOWN(before.first)) : null };
  }, ebookPagesBook());
  if (!report) return;
  assert.ok(report.before.first && report.before.folio[0] === 7, `six turns from the cover: ${JSON.stringify(report)}`);
  assert.equal(report.shown, true, `after turning the phone sideways the same paragraph is on the shown page: ${JSON.stringify(report)}`);
});

test('sharing ebook reader: closing the picture box on a page that starts mid-paragraph stays on that page (headless Chrome, 375x640)', async t => {
  // True when the shown page begins inside a paragraph that started on the page before.
  const MID = `(() => { const box = document.querySelector('.eb-page').getBoundingClientRect();
    for (const e of document.querySelectorAll('.eb-flow p, .eb-flow h2, .eb-flow h3, .eb-flow figure')) { const rs = Array.from(e.getClientRects()).filter(r => r.width > 0);
      if (rs.some(r => r.bottom > box.top + 2 && r.top < box.bottom - 2)) { if (!(rs[0].top < box.top - 2)) return false; break; } }
    const img = Array.from(document.querySelectorAll('.eb-flow .eb-prose img')).find(i => { const r = i.getBoundingClientRect(); const mid = r.top + r.height / 2; return r.width > 0 && mid > box.top && mid < box.bottom; });
    if (!img) return false; img.dataset.testPick = '1'; return true; })()`;
  const report = await ebookPage(t, 'ebook-box-mid', 375, 640, async ({ evaluate, key }) => {
    let found = false;
    for (let i = 0; i < 200 && !found; i++) { await key('ArrowRight'); await EB_PAUSE(100); found = await evaluate(MID); }
    const before = await evaluate(EB_FOLIO);
    await evaluate(`document.querySelector('img[data-test-pick]').click()`);
    await EB_PAUSE(250);
    const open = await evaluate(`!document.querySelector('.eb-lightbox').hidden`);
    await key('Escape');
    await EB_PAUSE(250);
    return { found, before, open, after: await evaluate(EB_FOLIO) };
  }, variantFile('ebook-box-mid', data => {
    // Long paragraphs of many lengths, each followed by a small picture: whatever the fonts, some page starts in the
    // middle of a paragraph and also shows a picture.
    data.assets.pic = pngDataUri(40, 30, [180, 60, 60]);
    const long = n => Array.from({ length: n }, (_, i) => `Sentence ${i + 1} of a long paragraph that runs on to the next page.`).join(' ');
    const parts = Array.from({ length: 14 }, (_, k) => `<p>${long(18 + 3 * k)}</p><p><img src="vam-asset:pic" alt="pic ${k}"></p>`).join('');
    Object.assign(data.nodes.find(node => node.id === 'heat'), { detailHtml: `${parts}<p>After the pictures.</p>` });
  }));
  if (!report) return;
  assert.deepEqual([report.found, report.open], [true, true], JSON.stringify(report));
  assert.deepEqual(report.after, report.before, `closing the picture box shows the page it was opened on: ${JSON.stringify(report)}`);
});

test('sharing ebook reader: every turn moves exactly one page, and a page that opens mid-paragraph stays when the flow above it grows (headless Chrome, 375x640)', async t => {
  const long = n => Array.from({ length: n }, (_, i) => `<p>${'Long paragraph text that runs over several lines of the page. '.repeat(9)}(${i})</p>`).join('');
  const report = await ebookPage(t, 'ebook-turns', 375, 640, async ({ evaluate }) => {
    await evaluate(`(async () => {
    const folio = () => Number(document.querySelector('.eb-folio b').textContent);
    const all = Number(document.querySelector('.eb-folio').textContent.split('/')[1]);
    const key = k => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const bad = [];
    for (let i = 1; i < all; i++) { const before = folio(); key('ArrowRight'); await frame(); if (folio() !== before + 1) bad.push(['next', before, folio()]); }
    for (let i = all; i > 1; i--) { const before = folio(); key('ArrowLeft'); await frame(); if (folio() !== before - 1) bad.push(['back', before, folio()]); }
    // A page that opens mid-paragraph stays put when the flow above it grows (the contents fold does that on a turn).
    key('Home');
    while (folio() > 1) { key('ArrowLeft'); await frame(); }
    let mid = null;
    for (let i = 1; i < all && !mid; i++) {
      key('ArrowRight'); await frame();
      const w = document.querySelector('.eb-page').getBoundingClientRect();
      const p = Array.from(document.querySelectorAll('.eb-book .eb-prose p')).find(e => { const r = e.getBoundingClientRect(); return r.top < w.top - 1 && r.bottom > w.top + 1; });
      if (p) mid = { page: folio(), p };
    }
    let grown = null;
    if (mid) {
      const pad = document.createElement('div'); pad.style.height = '3px';
      document.querySelector('.eb-titlepage').append(pad);
      await frame(); await frame();
      const w = document.querySelector('.eb-page').getBoundingClientRect(); const r = mid.p.getBoundingClientRect();
      grown = { before: mid.page, after: folio(), stillMid: r.top < w.top - 1 && r.bottom > w.top + 1 };
      pad.remove(); await frame();
    }
    window.__ebTurns = { all, bad, grown };
  })(), 0`);
    for (let i = 0; i < 300; i++) { const done = await evaluate('window.__ebTurns || null'); if (done) return done; await EB_PAUSE(100); }
    return { all: 0, bad: ['no result'] };
  }, variantFile('ebook-turns', data => {
    const set = (id, patch) => Object.assign(data.nodes.find(node => node.id === id), patch);
    set('heat', { detailHtml: long(6) });
    set('maillard', { detailHtml: long(4) });
    set('water', { detailHtml: long(5) });
    set('salt', { detailHtml: long(3) });
  }));
  if (!report) return;
  assert.ok(report.all > 8, JSON.stringify(report));
  assert.deepEqual(report.bad, [], `a turn that is not exactly one page: ${JSON.stringify(report.bad)}`);
  assert.ok(report.grown, `the book has a page that opens mid-paragraph: ${JSON.stringify(report)}`);
  assert.deepEqual([report.grown.after, report.grown.stillMid], [report.grown.before, true], `the flow above growing keeps the page that opens mid-paragraph: ${JSON.stringify(report.grown)}`);
});

test('sharing ebook reader: pictures are not lazy, so a picture arriving late never re-flows the pages being read (headless Chrome, 375x640)', async t => {
  const report = await ebookPage(t, 'ebook-eager', 375, 640, async ({ evaluate }) => evaluate(`({ lazy: document.querySelectorAll('.eb-flow img[loading="lazy"]').length, all: document.querySelectorAll('.eb-flow .eb-prose img[src^="https:"]').length })`),
    variantFile('ebook-eager', data => { Object.assign(data.nodes.find(node => node.id === 'heat'), { detailHtml: '<p>Text.</p><p><img src="https://example.invalid/a.png" alt="web picture"></p><p>More.</p>' }); }));
  if (!report) return;
  assert.ok(report.all > 0, JSON.stringify(report));
  assert.equal(report.lazy, 0, `no picture in the book loads lazily: ${JSON.stringify(report)}`);
});

test('sharing ebook reader: a tall picture set inside a paragraph with its caption fits whole on one page (headless Chrome, 1280x800)', async t => {
  const tall = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="1713"><rect width="1280" height="1713" fill="#888"/></svg>')}`;
  const report = await ebookPage(t, 'ebook-tall-pic', 1280, 800, async ({ evaluate, key }) => {
    await ebShow(evaluate, key, '.eb-chapter[data-eb-id="heat"] p.vam-picture-paragraph img');
    await EB_PAUSE(200);
    return evaluate(`(() => {
    const img = document.querySelector('.eb-chapter[data-eb-id="heat"] p.vam-picture-paragraph img');
    if (!img) return { missing: document.querySelector('.eb-chapter[data-eb-id="heat"] .eb-prose')?.innerHTML.slice(0, 300) };
    const frame = document.querySelector('.eb-page').getBoundingClientRect();
    const r = img.getBoundingClientRect();
    return { loaded: img.complete && img.naturalHeight, frameH: frame.height, h: r.height, top: r.top - frame.top, bottom: r.bottom - frame.top, rects: img.getClientRects().length, w: r.width, frameW: frame.width };
  })()`);
  }, variantFile('ebook-tall-pic', data => {
    Object.assign(data.nodes.find(node => node.id === 'heat'), { detailHtml: '<p>Text before the picture.</p><p class="vam-picture-paragraph"><img src="' + tall + '" alt="a tall statue"><br>A tall statue<br><span class="vam-image-source">Source: somewhere</span></p><p>Text after.</p>' });
  }));
  if (!report) return;
  assert.ok(report.loaded && report.h > 0, JSON.stringify(report));
  assert.ok(report.top >= -1 && report.bottom <= report.frameH + 1, `the picture lies whole inside the page: ${JSON.stringify(report)}`);
  assert.ok(report.h <= report.frameH - 60, `room is left on the page for the caption: ${JSON.stringify(report)}`);
});

for (const lang of ['zh-TW', 'en']) test(`sharing ebook reader: headings stand out from the text (a bold-only line is a heading; every level clearly larger than the body), paragraphs are spaced (${lang}, headless Chrome, 375x812)`, async t => {
  const report = await ebookPage(t, 'ebook-heads-' + lang, 375, 812, async ({ evaluate, key }) => {
   const result = await evaluate(`(() => {
    ${EB_INDENT_JS}
    const px = (el, prop) => parseFloat(getComputedStyle(el)[prop]);
    const body = document.querySelector('.eb-chapter[data-eb-id="heat"] .eb-prose p:not(.eb-dup):not(.eb-bold-head)');
    const head = document.querySelector('.eb-chapter[data-eb-id="heat"] .eb-prose p.eb-bold-head');
    const size = el => el ? Math.round(px(el, 'fontSize') / px(body, 'fontSize') * 100) / 100 : null;
    return { lang: document.documentElement.lang, head: head && { text: head.textContent, role: head.getAttribute('role'), indent: indentOf(head), size: size(head), above: px(head, 'marginTop') / px(head, 'fontSize'), below: px(head, 'marginBottom') / px(head, 'fontSize'), weight: getComputedStyle(head).fontWeight },
      chapter: size(document.querySelector('.eb-chapter[data-eb-id="heat"] .eb-chtitle')), section: size(document.querySelector('.eb-sub .eb-subtitle')), end: size(document.querySelector('.eb-end-title')),
      gap: px(body, 'marginBottom') / px(body, 'fontSize'), notHead: Array.from(document.querySelectorAll('.eb-prose p.eb-bold-head')).map(p => p.textContent) };
  })()`);
   // A heading stays with what follows: on no shown page is the last line of text a heading (the water chapter has headings after runs of lines of every length).
   result.lastBlocks = await ebWalk(evaluate, key, `(() => { ${EB_LINES_JS}
     let best = null; const w = document.createTreeWalker(document.querySelector('.eb-book'), NodeFilter.SHOW_TEXT); let n;
     while ((n = w.nextNode())) { if (!n.data.trim() || n.parentElement.closest('.eb-dup')) continue; const rg = document.createRange(); rg.selectNodeContents(n);
       for (const r of rg.getClientRects()) if (onWin(r) && (!best || r.bottom >= best.bottom - 1)) best = { bottom: r.bottom, el: n.parentElement }; }
     return best && { text: best.el.textContent.trim().slice(0, 40), head: !!best.el.closest('h1, h2, h3, h4, h5, h6, p.eb-bold-head, .eb-subtitle, .eb-chtitle, .eb-end-title') }; })()`);
   return result;
  }, variantFile('ebook-heads-' + lang, data => {
    data.contentLanguage = lang;
    const set = (id, patch) => Object.assign(data.nodes.find(node => node.id === id), patch);
    set('heat', { detailHtml: '<p>Opening paragraph of the chapter, long enough to wrap.</p><p><strong>A heading inside the section</strong></p><p>The paragraph after the heading.</p><p>Body with <strong>a bold phrase</strong> inside.</p><p><strong>This bold paragraph is far too long to be a heading because it goes on and on past forty characters</strong></p>' });
    const filler = n => Array.from({ length: n }, (_, i) => `<p>Filler line ${i + 1}.</p>`).join('');
    set('water', { detailHtml: Array.from({ length: 16 }, (_, k) => `${filler(2 + k)}<h4>Stress heading ${k + 1}</h4><p>Text after stress heading ${k + 1} that is long enough to wrap over a couple of lines on a phone screen.</p>`).join('') });
  }));
  if (!report) return;
  const h = report.head;
  assert.ok(h, JSON.stringify(report));
  assert.deepEqual([h.text, h.role, h.indent, h.weight], ['A heading inside the section', 'heading', 0, '700'], JSON.stringify(report));
  assert.ok(report.lastBlocks.filter(Boolean).length > 5 && report.lastBlocks.every(b => !b || !b.head), `no shown page ends with a heading: ${JSON.stringify(report.lastBlocks.filter(b => b && b.head))}`);
  assert.ok(h.size >= 1.3 && h.above > h.below && h.above >= 1.2, `a heading inside a section is larger, unindented, with more room above than below: ${JSON.stringify(report)}`);
  assert.deepEqual(report.notHead, ['A heading inside the section'], 'a bold phrase in a paragraph or a long bold paragraph is not a heading');
  assert.ok(report.section >= 1.45 && report.section > h.size, `section titles are a step larger: ${JSON.stringify(report)}`);
  assert.ok(report.chapter >= 1.9 && report.chapter > report.section, `chapter titles are a step larger again: ${JSON.stringify(report)}`);
  assert.ok(report.end >= 1.9, `the end-matter title is as large as a chapter title: ${JSON.stringify(report)}`);
  assert.ok(Math.abs(report.gap - 0.7) < 0.05, `space between paragraphs: ${JSON.stringify(report)}`);
});

test('sharing ebook reader: what is not the running text does not look like it: callout boxes, captions, source lines, chart colours (headless Chrome, 375x640)', async t => {
  const body = 'Body text that fills a few lines on a phone so that boxes land at every height of a page. '.repeat(3);
  const box = n => `<div class="callout" data-callout="warning"><div class="callout-title"><div class="callout-icon"><svg width="24" height="24"></svg></div><div class="callout-title-inner">Note ${n}</div></div><div class="callout-content"><p>${body}</p></div></div>`;
  const chart = '<svg class="pele pele-xychart" viewBox="0 0 700 100" width="700" height="100" style="--_fg:var(--pele-fg,#1f1f1f)" fill="var(--_fg)"><text class="pele-title" x="9" y="20">Chart</text></svg>';
  const report = await ebookPage(t, 'ebook-not-body', 375, 640, async ({ evaluate, key, send }) => {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    const result = await evaluate(`(() => {
      ${EB_INDENT_JS}
      const heat = document.querySelector('.eb-chapter[data-eb-id="heat"] .eb-prose');
      const look = el => { const c = getComputedStyle(el); return { size: parseFloat(c.fontSize), color: c.color, bg: c.backgroundColor, left: parseFloat(c.borderLeftWidth) }; };
      const lines = Array.from(heat.querySelectorAll('p.eb-note-line')).map(p => p.textContent);
      return { body: look(heat.querySelector('p')), page: getComputedStyle(document.body).backgroundColor, box: look(heat.querySelector('.callout')), title: getComputedStyle(heat.querySelector('.callout-title')).display, boxIndent: indentOf(heat.querySelector('.callout p')),
        folded: Array.from(heat.querySelectorAll('.callout.is-collapsed')).map(e => e.getBoundingClientRect().height), lines, line: look(heat.querySelector('p.eb-note-line')), caption: look(heat.querySelector('p.vam-picture-paragraph')), chartText: getComputedStyle(heat.querySelector('svg.pele text')).fill };
    })()`);
    result.split = (await ebWalk(evaluate, key, `(() => { const w = document.querySelector('.eb-page').getBoundingClientRect();
      return Array.from(document.querySelectorAll('.eb-prose .callout')).filter(e => { const r = e.getBoundingClientRect(); return r.height <= w.height && r.top < w.bottom - 1 && r.bottom > w.top + 1 && (r.top < w.top - 1 || r.bottom > w.bottom + 1); }).map(e => e.textContent.slice(0, 8)); })()`)).flat();
    return result;
  }, variantFile('ebook-not-body', data => {
    Object.assign(data.nodes.find(node => node.id === 'heat'), { detailHtml: `<p>${body}</p>${chart}<p>Diagram | A chart (drawn from this chapter's text, not a source image)</p><p>資料出處：PNAS 2025</p><p>（概念示意，依 <a href="https://example.com">Wikipedia</a> 繪製）</p><p>Source: this line is under a source line too</p><p>${body}</p><p>Source: this one follows running text and stays</p><p class="vam-picture-paragraph"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="x"><br>A caption</p>` + [1, 2, 3, 4, 5].map(n => `<p>${body}</p>${box(n)}`).join('') + box(6).replace('class="callout"', 'class="callout is-collapsible is-collapsed"').replace('class="callout-content"', 'class="callout-content" style="display: none;"') });
  }));
  if (!report) return;
  const seen = JSON.stringify(report);
  assert.ok(report.box.left >= 2 && report.box.bg !== 'rgba(0, 0, 0, 0)' && report.box.bg !== report.page, `a callout is a box: ${seen}`);
  assert.equal(report.title, 'flex', `icon and title share a line: ${seen}`);
  assert.deepEqual(report.folded, [0], `a folded box leaves no empty title: ${seen}`);
  assert.equal(report.boxIndent, 0, `no first-line indent in a box: ${seen}`);
  assert.equal(report.lines.length, 4, `only the lines right under the chart belong to it: ${seen}`);
  for (const part of [report.line, report.caption]) assert.ok(part.size < report.body.size && part.color !== report.body.color, `captions and source lines are smaller and quieter: ${seen}`);
  assert.equal(report.chartText, report.body.color, `chart text takes the page's colour in dark: ${seen}`);
  assert.deepEqual(report.split, [], `a box that fits a page is never split: ${seen}`);
});

test('sharing ebook reader: a callout taller than a page follows its heading and no page ends with a heading or a box title (headless Chrome, 375x640)', async t => {
  const body = 'Body text that fills a few lines on a phone so that boxes land at every height of a page. '.repeat(3);
  const tall = n => `<h3>Heading ${n}</h3><div class="callout" data-callout="note"><div class="callout-title"><div class="callout-title-inner">Box ${n}</div></div><div class="callout-content">${`<p>${body}</p>`.repeat(6)}</div></div>`;
  const report = await ebookPage(t, 'ebook-tall-box', 375, 640, async ({ evaluate, key }) => ({
    tall: await evaluate(`Array.from(document.querySelectorAll('.callout')).map(e => e.getBoundingClientRect().height > document.querySelector('.eb-pages').clientHeight)`),
    last: await ebWalk(evaluate, key, `(() => { ${EB_LINES_JS}
      let best = null; const w = document.createTreeWalker(document.querySelector('.eb-book'), NodeFilter.SHOW_TEXT); let n;
      while ((n = w.nextNode())) { if (!n.data.trim() || n.parentElement.closest('.eb-dup')) continue; const rg = document.createRange(); rg.selectNodeContents(n);
        for (const r of rg.getClientRects()) if (onWin(r) && (!best || r.bottom >= best.bottom - 1)) best = { bottom: r.bottom, el: n.parentElement }; }
      return best && best.el.closest('.eb-prose h3, .callout-title') ? best.el.textContent : null; })()`)
  }), variantFile('ebook-tall-box', data => {
    Object.assign(data.nodes.find(node => node.id === 'heat'), { detailHtml: [1, 2, 3, 4].map(n => `<p>${body.repeat(n)}</p>${tall(n)}`).join('') });
  }));
  if (!report) return;
  assert.deepEqual(report.tall, [true, true, true, true], JSON.stringify(report));
  assert.deepEqual(report.last.filter(Boolean), [], `a page ends with a heading or a box title: ${JSON.stringify(report)}`);
});

// ---- 圖集 and 圖解書: the book's kind in the file changes the reading layout; no kind, 插圖書 and an unknown value read as before
/** A picture paragraph (picture, caption, source line) and, when given, the paragraph that explains it. */
const kindPicture = (asset, caption, text) => `<p class="vam-picture-paragraph"><img src="vam-asset:${asset}" alt="${asset}"><br>${caption}<br><span class="vam-image-source">Source: Test, CC BY</span></p>${text ? `<p>${text}</p>` : ''}`;
const KIND_SENTENCE = 'The light comes from behind the windows, so anyone who stands up is only a dark line against it. ';
const KIND_FIGURE = '<div class="vam-figure"><svg class="vam-figure-svg" viewBox="0 0 480 140" role="img"><line class="fig-axis" x1="20" y1="100" x2="460" y2="100"></line><rect class="fig-bar-0" x="60" y="40" width="50" height="60"></rect><text class="fig-text-sm" x="85" y="34" text-anchor="middle">12%</text><text class="fig-text" x="85" y="122" text-anchor="middle">1791</text><text class="fig-text-inv" x="85" y="70" text-anchor="middle">7</text></svg></div>';
const KIND_CHART = '<svg id="mmd-1" viewBox="0 0 400 100" width="100%" style="max-width: 400px;" aria-roledescription="flowchart-v2"><text x="10" y="40" style="font-size:16px">A chart</text></svg>';
/** A book with every shape of picture and figure a kind book has: whole groups that fit a page, one that needs a narrower picture, tall and thin pictures, a picture alone, a figure and a chart. */
function kindBookFile() {
  return variantFile('ebook-kind', data => {
    const set = (id, patch) => Object.assign(data.nodes.find(node => node.id === id), patch);
    Object.assign(data.assets, { wide: pngDataUri(300, 200, [180, 60, 60]), sq: pngDataUri(200, 200, [60, 60, 180]), tall: pngDataUri(180, 320, [60, 120, 60]), scroll: pngDataUri(100, 300, [120, 120, 60]), cover: pngDataUri(100, 100, [90, 90, 90]) });
    for (const id of ['root', 'heat', 'water']) set(id, { cover: { asset: 'cover' } });
    set('heat', { detailHtml: `<p>Opening paragraph of the chapter.</p>${kindPicture('wide', 'A harbour at dusk', 'Short text about the harbour.')}${kindPicture('sq', 'The inner courtyard', KIND_SENTENCE.repeat(4))}${kindPicture('tall', 'A very tall window', KIND_SENTENCE.repeat(6))}${kindPicture('wide', 'A picture with no text under it', '')}${kindPicture('scroll', 'A long scroll', KIND_SENTENCE.repeat(2))}${KIND_FIGURE}<p>Diagram | A small bar figure (drawn from this chapter's text)</p><p>${KIND_SENTENCE.repeat(2)}</p>${KIND_CHART}<p>Diagram | A chart (drawn from this chapter's text)</p><p>${KIND_SENTENCE}</p><p>${KIND_SENTENCE.repeat(8)}</p>` });
    set('water', { detailHtml: `${kindPicture('wide', 'Water', KIND_SENTENCE.repeat(3))}${kindPicture('tall', 'Tall water', KIND_SENTENCE)}<p>${KIND_SENTENCE.repeat(10)}</p>` });
  });
}
/** In-page: every element of the book that has a box on the shown page, with its position (relative to the page window), rounded. */
const EB_SNAP = `(() => { ${EB_WIN_JS} const out = [];
  for (const el of document.querySelectorAll('.eb-book *')) { if (el.parentElement.closest('svg')) continue;
    const rs = Array.from(el.getClientRects()).filter(r => r.width > 0 && r.height > 0 && r.bottom > W.top && r.top < W.bottom && r.right > 0 && r.left < innerWidth);
    if (rs.length) out.push([el.tagName, String(el.getAttribute('class') ?? ''), ...rs.map(r => [Math.round(r.left), Math.round(r.top - W.top), Math.round(r.width), Math.round(r.height)])]); }
  return out; })()`;
const EB_SETTLED = `Array.from(document.images).every(img => img.complete)`;
/** In-page: what a new layout changes (the painted frames so far, the book's height, the page count, the narrowed pictures). `evaluate` does not wait for a promise, so the frames are counted in the page. */
const EB_LAYOUT = `(() => { if (window.ebFrames === undefined) { window.ebFrames = 0; const tick = () => { window.ebFrames++; requestAnimationFrame(tick); }; requestAnimationFrame(tick); }
  return { frames: window.ebFrames, look: JSON.stringify([document.querySelector('.eb-book').scrollHeight, (document.querySelector('.eb-folio')?.textContent ?? '').trim(), Array.from(document.querySelectorAll('[style*="--eb-pic-w"]'), el => el.getAttribute('style'))]) }; })()`;
/** Waits until every picture is in and the reader has laid the book out with them: on a busy machine its size watcher can run seconds late. */
async function ebSettle(evaluate) {
  for (let i = 0; i < 300 && !(await evaluate(EB_SETTLED)); i++) await EB_PAUSE(100);
  assert.ok(await evaluate(EB_SETTLED), 'every picture has loaded');
  let last = await evaluate(EB_LAYOUT);
  let same = 0;
  for (let i = 0; i < 150 && same < 3; i++) {
    await EB_PAUSE(200);
    const now = await evaluate(EB_LAYOUT);
    // A look counts only when the page painted two more frames since the last one: without frames nothing can have been laid out again.
    if (now.look !== last.look) { same = 0; last = now; } else if (now.frames >= last.frames + 2) { same++; last = now; }
  }
  assert.equal(same, 3, 'the layout came to rest');
}
async function ebSnapshot(t, name, width, height, args, payloadFile, patchHtml) {
  return bookPage(t, name, ['--ebook', ...args], width, height, async ({ evaluate, key }) => {
    await ebSettle(evaluate);
    const dom = await evaluate(`document.querySelector('.eb').outerHTML`);
    return { dom, pages: await ebWalk(evaluate, key, EB_SNAP) };
  }, payloadFile, patchHtml);
}

for (const [width, height] of [[375, 640], [1280, 800]]) {
  test(`sharing ebook reader: a book without the kind field, one that says 插圖書 and one with a value the reader does not know are laid out identically, in markup and in position, and have none of the kind markup (headless Chrome, ${width}x${height})`, async t => {
    const file = kindBookFile();
    const plain = await ebSnapshot(t, 'ebook-kind-none', width, height, [], file);
    if (!plain) return;
    // `--kind` with anything but figures/atlas writes no field (the exporter's rule); a file that was edited by hand to carry a value the reader does not know is patched in.
    const illustrated = await ebSnapshot(t, 'ebook-kind-illustrated', width, height, ['--kind', 'illustrated'], file);
    const edited = value => html => { assert.ok(html.includes('"bookKind":"figures"'), 'the demo file carries the field'); return html.replace('"bookKind":"figures"', `"bookKind":${value}`); };
    const unknown = await ebSnapshot(t, 'ebook-kind-unknown', width, height, ['--kind', 'figures'], file, edited('"poster"'));
    const number = await ebSnapshot(t, 'ebook-kind-number', width, height, ['--kind', 'figures'], file, edited('1'));
    const wrongCase = await ebSnapshot(t, 'ebook-kind-case', width, height, ['--kind', 'figures'], file, edited('"Atlas"'));
    assert.ok(plain.pages.length > 6, `the book has several pages: ${plain.pages.length}`);
    assert.ok(!/data-eb-kind|data-eb-group|data-eb-keep/.test(plain.dom), 'no kind markup in a book without a kind');
    for (const [name, other] of [['插圖書', illustrated], ['unknown string', unknown], ['number', number], ['wrong case', wrongCase]]) {
      assert.equal(other.dom, plain.dom, `${name}: the same markup`);
      assert.deepEqual(other.pages, plain.pages, `${name}: the same pages and positions`);
    }
  });
}

test('sharing ebook reader: a 圖解書 and a book without a kind keep the crop of their cover and next-chapter pictures (headless Chrome, 375x640)', async t => {
  const file = kindBookFile();
  const look = `(() => { const fit = sel => { const el = document.querySelector(sel); if (!el) return null; const c = getComputedStyle(el); const r = el.getBoundingClientRect(); return { fit: c.objectFit, w: Math.round(r.width), h: Math.round(r.height), ar: el.naturalHeight ? +(el.naturalWidth / el.naturalHeight).toFixed(2) : null }; };
    return { cover: fit('.eb-cover-img'), next: fit('.eb-next-img'), kind: document.querySelector('.eb').dataset.ebKind ?? null }; })()`;
  const run = async (kind) => bookPage(t, `ebook-crop-${kind}`, kind === 'none' ? ['--ebook'] : ['--ebook', '--kind', kind], 375, 640, async ({ evaluate, key }) => {
    await ebSettle(evaluate);
    const result = { cover: (await evaluate(look)).cover };
    result.kind = (await evaluate(look)).kind;
    result.next = null;
    for (let i = 0; i < 80 && !result.next; i++) { result.next = (await evaluate(look)).next; if (!result.next) { const f = await evaluate(EB_FOLIO); if (!f || f[0] >= f[1]) break; await key('ArrowRight'); await EB_PAUSE(40); } }
    return result;
  }, file);
  const figures = await run('figures');
  if (!figures) return;
  const none = await run('none');
  for (const [name, other] of [['figures', figures], ['none', none]]) {
    assert.equal(other.cover.fit, 'cover', `${name}: the cover keeps its crop: ${JSON.stringify(other)}`);
    assert.equal(other.next && other.next.fit, 'cover', `${name}: the next picture keeps its crop: ${JSON.stringify(other)}`);
  }
  assert.equal(figures.kind, 'figures');
  assert.equal(none.kind, null);
});

/** In-page: for every picture/figure group, its size, its pictures size and whether it has text, measured in the laid-out flow (no turning needed). */
const EB_GROUP_SIZES = `(() => { const flow = document.querySelector('.eb-flow'); const pageH = parseFloat(flow.style.getPropertyValue('--eb-page-h'));
  const ids = [...new Set(Array.from(document.querySelectorAll('.eb-book [data-eb-group]')).map(e => e.getAttribute('data-eb-group')))];
  return { pageH, vw: innerWidth, groups: ids.map(id => { const els = Array.from(document.querySelectorAll('.eb-book [data-eb-group="' + id + '"]')); const top = els[0].getBoundingClientRect().top; const bottom = Math.max(...els.map(e => e.getBoundingClientRect().bottom));
    const pic = els[0].matches('img, svg') ? els[0] : els[0].querySelector('img, svg'); const pr = pic.getBoundingClientRect(); const nat = pic.naturalWidth ? { w: pic.naturalWidth, h: pic.naturalHeight } : { w: pic.viewBox.baseVal.width, h: pic.viewBox.baseVal.height };
    return { id, label: els[0].textContent.trim().slice(0, 24) || els[0].tagName, extent: Math.round(bottom - top), members: els.length, text: els.some(e => e.tagName === 'P' && !e.matches('.vam-picture-paragraph, .eb-note-line')), drawn: pic.tagName.toLowerCase() === 'svg', pic: { w: Math.round(pr.width), h: Math.round(pr.height), nat } }; }) }; })()`;
/** In-page: for every group, which of its members are whole on the shown page and which only touch it. */
const EB_GROUP_PAGE = `(() => { ${EB_WIN_JS} const gs = {};
  for (const el of document.querySelectorAll('.eb-book [data-eb-group]')) { const r = el.getBoundingClientRect(); (gs[el.getAttribute('data-eb-group')] ??= []).push({ touch: r.bottom > W.top + 1 && r.top < W.bottom - 1, whole: r.top >= W.top - 1 && r.bottom <= W.bottom + 1 }); }
  return gs; })()`;
async function ebGroups(t, name, width, height, kind) {
  return bookPage(t, name, ['--ebook', '--kind', kind], width, height, async ({ evaluate, key }) => {
    await ebSettle(evaluate);
    const sizes = await evaluate(EB_GROUP_SIZES);
    const perPage = await ebWalk(evaluate, key, EB_GROUP_PAGE);
    for (const group of sizes.groups) {
      const rows = perPage.map((page, i) => ({ page: i + 1, members: page[group.id] })).filter(row => row.members && row.members.some(m => m.touch));
      group.pages = rows.map(row => row.page);
      group.together = rows.some(row => row.members.length === group.members && row.members.every(m => m.whole));
      // The picture (and its caption and credit lines: every member but the explaining text) whole on one page.
      group.leadWhole = rows.some(row => row.members.slice(0, group.text ? -1 : undefined).every(m => m.whole));
    }
    return sizes;
  }, kindBookFile());
}
for (const [width, height, kind] of [[375, 640, 'figures'], [360, 640, 'figures'], [1280, 800, 'figures']]) {
  test(`sharing ebook reader: in a 圖解書 a picture, its caption and its text share a page when they fit one, a narrower picture makes them fit down to the floor, and a picture is never cut or squeezed (headless Chrome, ${width}x${height})`, async t => {
    const report = await ebGroups(t, `ebook-groups-${kind}-${width}`, width, height, kind);
    if (!report) return;
    const seen = JSON.stringify(report.groups.map(g => ({ ...g, pic: undefined })));
    assert.ok(report.groups.length >= 8, `every picture, figure and chart leads a group: ${seen}`);
    const fitting = report.groups.filter(g => g.extent <= report.pageH + 1);
    assert.ok(fitting.length >= 4, `several groups fit a page: ${seen}`);
    for (const g of fitting) assert.ok(g.together, `a group that fits a page is whole on one page (${g.label}): ${JSON.stringify(g)} pageH ${report.pageH}`);
    for (const g of report.groups) {
      assert.ok(g.leadWhole, `the picture and its caption lines are whole on one page (${g.label}): ${JSON.stringify(g)}`);
      const ratio = g.pic.nat.w / g.pic.nat.h;
      assert.ok(Math.abs(g.pic.w / g.pic.h - ratio) / ratio < 0.03, `a picture keeps its shape (${g.label}): ${JSON.stringify(g)}`);
    }
    // A group that did not fit at full size was narrowed only above the floor: 60% of the screen (a photo) or 80% (a figure or chart) on a phone.
    if (width < 700) for (const g of report.groups) {
      const floor = g.drawn ? 0.8 : 0.6;
      if (g.extent <= report.pageH + 1 && g.pic.nat.w > 0 && g.pic.w < Math.min(g.pic.nat.w, report.vw) - 2) assert.ok(g.pic.w >= floor * report.vw - 2, `a narrowed picture stays above its floor (${g.label}): ${JSON.stringify(g)}`);
    }
    // A picture alone (no text under it) is a group of its own and stays whole.
    assert.ok(report.groups.some(g => !g.text && g.leadWhole), `a picture with no text stays whole: ${seen}`);
  });
}

for (const [width, height] of [[375, 640], [360, 640]]) {
  test(`sharing ebook reader: on a phone a figure or chart of a 圖解書 takes the whole screen width, its words read at 10px or more, a halo is behind them; without a kind they stay as they were (headless Chrome, ${width}x${height})`, async t => {
    const probe = `(() => { const fig = document.querySelector('.eb-book .vam-figure svg'); const chart = document.querySelector('.eb-book #mmd-1'); const rect = el => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), left: Math.round(r.left) }; };
      const k = fig.getBoundingClientRect().width / fig.viewBox.baseVal.width; const texts = Array.from(fig.querySelectorAll('text')).map(x => { const c = getComputedStyle(x); return { cls: x.getAttribute('class'), px: +(parseFloat(c.fontSize) * k).toFixed(2), size: parseFloat(c.fontSize), stroke: c.stroke, order: c.paintOrder }; });
      return { vw: innerWidth, fig: rect(fig), chart: rect(chart), texts }; })()`;
    const run = async kind => bookPage(t, `ebook-figures-${kind}-${width}`, kind === 'none' ? ['--ebook'] : ['--ebook', '--kind', kind], width, height, async ({ evaluate }) => {
      await ebSettle(evaluate);
      return evaluate(probe);
    }, kindBookFile());
    const kinded = await run('figures');
    if (!kinded) return;
    const none = await run('none');
    const seen = JSON.stringify({ kinded, none });
    assert.ok(kinded.fig.w >= width - 1 && kinded.fig.left <= 1, `the figure takes the screen width: ${seen}`);
    assert.ok(kinded.chart.w >= width - 1 && kinded.chart.left <= 1, `a chart takes the screen width: ${seen}`);
    assert.equal(kinded.texts.length, 3);
    for (const x of kinded.texts) assert.ok(x.px >= 10, `a figure word is 10px or more as seen (${x.cls}): ${seen}`);
    for (const x of kinded.texts.filter(x => x.cls !== 'fig-text-inv')) assert.ok(x.stroke !== 'none' && x.order.startsWith('stroke'), `a halo behind the word (${x.cls}): ${seen}`);
    assert.equal(kinded.texts.find(x => x.cls === 'fig-text-inv').stroke, 'none', 'the number on a bar has no halo');
    assert.ok(none.fig.w < width - 20 && none.chart.w < width - 20, `without a kind the figure and the chart keep the reading column: ${seen}`);
    assert.deepEqual(none.texts.map(x => [x.size, x.stroke]), [[11, 'none'], [13, 'none'], [11, 'none']], `without a kind the words keep their size and have no halo: ${seen}`);
  });
}

// ---- a Mermaid chart in a 圖解書 or 圖集: its own width is a cap, a wide one shrinks to the page, and its labels are not cut or pushed by the reader's paragraph rules
/** A chart as Mermaid leaves it: width 100%, its natural width as max-width, and HTML labels (a paragraph in a span in a div in a foreignObject). */
const kindMermaid = (id, w, h, labels) => `<svg id="${id}" viewBox="0 0 ${w} ${h}" width="100%" style="max-width: ${w}px;" aria-roledescription="flowchart-v2">${labels.map((label, i) => `<g transform="translate(10, ${10 + i * 40})"><foreignObject width="${Math.min(w - 20, 120)}" height="24"><div style="display: table-cell; white-space: nowrap; line-height: 1.5; max-width: 200px; text-align: center;" xmlns="http://www.w3.org/1999/xhtml"><span class="nodeLabel"><p>${label}</p></span></div></foreignObject></g>`).join('')}</svg>`;
/** A chart as Obsidian draws it itself: its natural size only in width, height and viewBox, max-width 100%. */
const kindPele = (id, w, h) => `<svg id="${id}" class="pele pele-flowchart" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" style="height: auto; max-width: 100%;"><rect width="${w}" height="${h}" fill="none"/><text x="10" y="30">看守塔</text></svg>`;
function kindChartFile() {
  return variantFile('ebook-kind-chart', data => {
    const heat = data.nodes.find(node => node.id === 'heat');
    heat.detailHtml = `<p>Before the charts.</p>${kindMermaid('mmd-narrow', 120, 150, ['牢3囚', 'Watchtower', '看守塔'])}<p>Between the charts.</p>${kindMermaid('mmd-wide', 900, 120, ['牢3囚'])}<p>Obsidian's own.</p>${kindPele('pele-narrow', 120, 150)}${kindPele('pele-wide', 900, 120)}<p>After the charts.</p>`;
  });
}
const CHART_PROBE = `(() => { const prose = document.querySelector('.eb-book .eb-prose'); const pr = prose.getBoundingClientRect(); const cs = getComputedStyle(prose);
  const col = pr.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); const colLeft = pr.left + parseFloat(cs.paddingLeft);
  const box = id => { const r = document.getElementById(id).getBoundingClientRect(); return { w: +r.width.toFixed(1), h: +r.height.toFixed(1), mid: +(r.left + r.width / 2 - (colLeft + col / 2)).toFixed(1) }; };
  const p = document.querySelector('#mmd-narrow p'); const c = getComputedStyle(p); const rg = document.createRange(); rg.selectNodeContents(p); const textW = rg.getBoundingClientRect().width;
  const before = c.textAutospace; p.style.textAutospace = 'no-autospace'; const plainW = rg.getBoundingClientRect().width; p.style.textAutospace = '';
  return { vw: innerWidth, col: +col.toFixed(1), narrow: box('mmd-narrow'), wide: box('mmd-wide'), peleNarrow: box('pele-narrow'), peleWide: box('pele-wide'), label: { margin: c.marginTop + '/' + c.marginBottom, before: getComputedStyle(p, '::before').content, autospace: before, textW: +textW.toFixed(2), plainW: +plainW.toFixed(2), overflow: p.closest('foreignObject').getBoundingClientRect().width } }; })()`;
for (const [width, height] of [[375, 640], [1280, 800]]) {
  test(`sharing ebook reader: a Mermaid chart in a kind book keeps its own width as a cap and sits in the middle, a wider one shrinks to the page, a label with a digit is as wide as it was measured; a book without a kind is as before (headless Chrome, ${width}x${height})`, async t => {
    const run = async kind => bookPage(t, `ebook-chart-${kind}-${width}`, kind === 'none' ? ['--ebook'] : ['--ebook', '--kind', kind], width, height, async ({ evaluate }) => {
      await ebSettle(evaluate);
      return evaluate(CHART_PROBE);
    }, kindChartFile());
    const kinded = await run('figures');
    if (!kinded) return;
    const none = await run('none');
    const seen = JSON.stringify({ kinded, none });
    assert.ok(Math.abs(kinded.narrow.w - 120) <= 1, `a narrow chart keeps its own width, not the page width: ${seen}`);
    assert.ok(Math.abs(kinded.narrow.mid) <= 1.5, `a narrow chart is centred in the column: ${seen}`);
    assert.ok(kinded.wide.w <= kinded.vw + 1 && kinded.wide.w >= Math.min(kinded.col, 900) - 1, `a wide chart shrinks to the page (screen on a phone, column on a desktop): ${seen}`);
    assert.ok(Math.abs(kinded.wide.mid) <= 1.5, `a wide chart is centred: ${seen}`);
    assert.deepEqual([kinded.peleNarrow, kinded.peleWide], [kinded.narrow, kinded.wide], `a chart Obsidian drew itself is sized like a Mermaid one: ${seen}`);
    // The label: the reader's first-line float and paragraph margin are off, and the text is as wide as the drawing measured it (no Chinese-Latin gap added by the book).
    assert.equal(kinded.label.margin, '0px/0px', seen);
    assert.equal(kinded.label.before, 'none', seen);
    assert.equal(kinded.label.autospace, 'no-autospace', `the book's text-autospace stops at the chart: ${seen}`);
    assert.ok(Math.abs(kinded.label.textW - kinded.label.plainW) < 0.05, `a label with a digit is as wide as measured: ${seen}`);
    // Without a kind nothing changes: the chart is stretched to the column as before, the book's own text rules apply.
    assert.ok(none.narrow.w > 150, `without a kind the chart is as wide as it was: ${seen}`);
    assert.notEqual(none.label.autospace, 'no-autospace', seen);
  });
}

// ---- a picture of a 圖集 or 圖解書 keeps its own ratio at every width, in every place a figure.eb-fig is made and also when the reader narrows it
/** Portrait covers (chapter opener, subsection cover), a picture alone, a picture with a caption line and text that is too long for the page. */
function kindPortraitFile() {
  return variantFile('ebook-kind-portrait', data => {
    const set = (id, patch) => Object.assign(data.nodes.find(node => node.id === id), patch);
    Object.assign(data.assets, { port: pngDataUri(800, 1200, [60, 120, 60]), thin: pngDataUri(360, 1200, [120, 60, 60]), land: pngDataUri(1200, 800, [60, 60, 180]), cover: pngDataUri(800, 1200, [90, 90, 90]) });
    for (const id of ['root', 'heat', 'water', 'salt', 'maillard', 'sugars', 's1']) set(id, { cover: { asset: 'cover' } });
    const alone = (asset, text) => `<p><img src="vam-asset:${asset}" alt="${asset}"></p><p>Source: Test, CC BY-SA 3.0, Wikimedia Commons</p>${text ? `<p>${text}</p>` : ''}`;
    // Which length makes the reader narrow a picture depends on the machine's fonts: one picture for every length from short to longer than a page.
    const every = Array.from({ length: 14 }, (_, n) => kindPicture('land', `Length ${n + 1}`, KIND_SENTENCE.repeat(n + 1))).join('');
    set('heat', { detailHtml: `${alone('port', KIND_SENTENCE.repeat(2))}${alone('thin', '')}${alone('land', KIND_SENTENCE)}${kindPicture('port', 'A portrait with a caption line', KIND_SENTENCE.repeat(9))}${kindPicture('thin', 'A thin one', KIND_SENTENCE.repeat(9))}${alone('port', KIND_SENTENCE.repeat(12))}${kindPicture('land', 'A landscape with a caption line', KIND_SENTENCE.repeat(4))}${alone('land', KIND_SENTENCE.repeat(4))}${every}` });
  });
}
for (const [width, height] of [[1280, 800], [1024, 768]]) {
  test(`sharing ebook reader: on a desktop a portrait photo of a 圖解書 is narrowed so its text shares its page, down to 60% of its own width (headless Chrome, ${width}x${height})`, async t => {
    const read = `(() => { const flow = document.querySelector('.eb-flow'); const pageH = parseFloat(flow.style.getPropertyValue('--eb-page-h'));
      return Array.from(document.querySelectorAll('.eb-book p.vam-picture-paragraph[data-eb-group]')).map(p => { const id = p.getAttribute('data-eb-group'); const els = Array.from(document.querySelectorAll('.eb-book [data-eb-group="' + id + '"]')); const img = p.querySelector('img'); const w = img.getBoundingClientRect().width; const narrowed = !!p.style.getPropertyValue('--eb-pic-w');
        const kept = p.style.getPropertyValue('--eb-pic-w'); p.style.removeProperty('--eb-pic-w'); const full = img.getBoundingClientRect().width; const extent = els[els.length - 1].getBoundingClientRect().bottom - p.getBoundingClientRect().top; if (kept) p.style.setProperty('--eb-pic-w', kept);
        const shown = els[els.length - 1].getBoundingClientRect().bottom - p.getBoundingClientRect().top; return { w, full, narrowed, over: extent - pageH, fits: shown <= pageH + 1, h: full * img.naturalHeight / img.naturalWidth, ratio: img.naturalWidth / img.naturalHeight }; }); })()`;
    const file = variantFile('ebook-kind-upright', data => {
      Object.assign(data.assets, { port: pngDataUri(800, 1200, [60, 120, 60]) });
      data.nodes.find(node => node.id === 'heat').detailHtml = `<p>Opening.</p>${Array.from({ length: 12 }, (_, n) => kindPicture('port', `Upright ${n + 1}`, KIND_SENTENCE.repeat(n + 1))).join('')}`;
    });
    const rows = await bookPage(t, `ebook-upright-${width}`, ['--ebook', '--kind', 'figures'], width, height, async ({ evaluate }) => { await ebSettle(evaluate); return evaluate(read); }, file);
    if (!rows) return;
    const seen = JSON.stringify(rows);
    const narrowed = rows.filter(row => row.narrowed);
    assert.ok(narrowed.length >= 2, `portraits are narrowed: ${seen}`);
    for (const row of narrowed) { assert.ok(row.fits, `a narrowed portrait shares its page with its text: ${seen}`); assert.ok(row.w >= 0.6 * row.full - 2, `never below 60% of its own width: ${seen}`); }
    for (const row of rows.filter(row => row.over > 2 && (row.h - row.over - 3) * row.ratio > 0.6 * row.full + 3)) assert.ok(row.narrowed, `a portrait that can make room does: ${seen}`);
  });
}

test('sharing ebook reader: a web picture its note credits has no second, automatic source line in a 圖解書; one without a credit keeps it, and a book without a kind is as before (headless Chrome)', async t => {
  const src = 'https://upload.example.test/a.jpg';
  const file = variantFile('ebook-kind-credit', data => {
    data.nodes.find(node => node.id === 'heat').detailHtml = `<p>Opening.</p><p class="vam-picture-paragraph"><img src="${src}" alt="one"><br>A hall<br>來源：<a href="https://commons.example.test/a">Ann, CC BY 4.0</a></p><p>Text one.</p><p><img src="${src}" alt="two"></p><p>Source: Ben, CC BY 4.0</p><p>Text two.</p><p class="vam-picture-paragraph"><img src="${src}" alt="three"><br>A hall with no credit</p><p>Text three.</p><p><img src="${src}" alt="four"></p><p><img src="${src}" alt="five"></p><p><img src="${src}" alt="six"><br>來源：Cat, CC BY 4.0</p><p class="vam-picture-paragraph"><img src="${src}" alt="seven"><br>來源：Dan, CC BY 4.0<br><img src="${src}" alt="eight"></p><p>Last text.</p>`;
  });
  const look = async kind => bookPage(t, `ebook-credit-${kind}`, kind === 'none' ? ['--ebook'] : ['--ebook', '--kind', kind], 1280, 800, async ({ evaluate }) => evaluate(`(() => { const all = Array.from(document.querySelectorAll('.eb-book .eb-prose :is(img, .vam-image-source)')); return all.flatMap((el, i) => el.tagName === 'IMG' ? [[el.alt, all[i + 1]?.classList.contains('vam-image-source') ? 1 : 0]] : []); })()`), file);
  const figures = await look('figures');
  if (!figures) return;
  // Four and five follow each other without a credit, six credits itself, seven and eight share a paragraph that credits only seven.
  assert.deepEqual(figures, [['one', 0], ['two', 0], ['three', 1], ['four', 1], ['five', 1], ['six', 0], ['seven', 0], ['eight', 1]]);
  assert.deepEqual((await look('none')).map(row => row[1]), [1, 1, 1, 1, 1, 1, 1, 1]);
});

const EB_PICTURE_RATIOS = `(() => Array.from(document.querySelectorAll('.eb-book .eb-fig img, .eb-book p.vam-picture-paragraph > img')).map(img => { const r = img.getBoundingClientRect(); return { where: (img.closest('.eb-opener-fig') ? 'opener ' : img.closest('.eb-sub') ? 'sub ' : '') + (img.getAttribute('alt') || 'cover'), own: +(img.naturalWidth / img.naturalHeight).toFixed(3), box: r.height ? +(r.width / r.height).toFixed(3) : 0, w: Math.round(r.width), h: Math.round(r.height), narrowed: !!img.closest('[style*="--eb-pic-w"]') }; }).filter(p => p.h > 0))()`;
for (const kind of ['figures']) {
  test(`sharing ebook reader: in a 圖解書 a portrait picture keeps its own ratio at 1280x800 and 844x390: opener, subsection cover, a picture alone, with a caption line, narrowed (headless Chrome)`, async t => {
    const seen = [];
    for (const [width, height] of [[1280, 800], [844, 390]]) {
      const rows = await bookPage(t, `ebook-portrait-${kind}-${width}`, ['--ebook', '--kind', kind], width, height, async ({ evaluate }) => {
        await ebSettle(evaluate);
        return evaluate(EB_PICTURE_RATIOS);
      }, kindPortraitFile());
      if (!rows) return;
      seen.push(`${width}x${height} ${JSON.stringify(rows)}`);
      assert.ok(rows.length >= 9, `the book shows its pictures: ${rows.length}`);
      assert.ok(rows.some(p => p.where.startsWith('opener')) && rows.some(p => p.where.startsWith('sub ')), 'an opener and a subsection cover are among them: ' + JSON.stringify(rows));
      for (const p of rows) assert.ok(Math.abs(p.box - p.own) / p.own < 0.03, `${p.where} keeps its own ratio at ${width}x${height} (own ${p.own}, shown ${p.box}): ${JSON.stringify(rows)}`);
      if (width === 1280) assert.ok(rows.some(p => p.narrowed), `at least one picture is narrowed by the reader: ${JSON.stringify(rows)}`);
    }
  });
}

// ---- the height a picture is narrowed for counts the heading that stays with it; a chart or figure taller than the page shrinks as a whole
const EB_HEADED_GROUPS = `(() => { const flow = document.querySelector('.eb-flow'); const pageH = parseFloat(flow.style.getPropertyValue('--eb-page-h'));
  const heads = 'h1, h2, h3, h4, h5, h6, p.eb-bold-head, .eb-subtitle';
  const leads = Array.from(document.querySelectorAll('.eb-book [data-eb-group]')).filter(el => el.previousElementSibling?.getAttribute('data-eb-group') !== el.getAttribute('data-eb-group'));
  return { pageH, groups: leads.map(lead => { const id = lead.getAttribute('data-eb-group'); const members = Array.from(document.querySelectorAll('.eb-book [data-eb-group="' + id + '"]')); const bottom = Math.max(...members.map(e => e.getBoundingClientRect().bottom));
    let top = lead.getBoundingClientRect().top; let head = lead.previousElementSibling; let headed = false; while (head && head.matches(heads)) { top = head.getBoundingClientRect().top; head = head.previousElementSibling; headed = true; }
    return { label: lead.textContent.trim().slice(0, 20), headed, narrowed: lead.style.getPropertyValue('--eb-pic-w') !== '', extent: Math.round(bottom - lead.getBoundingClientRect().top), withHead: Math.round(bottom - top) }; }) }; })()`;
function kindHeadedFile() {
  return variantFile('ebook-kind-headed', data => {
    Object.assign(data.assets, { land: pngDataUri(1200, 800, [60, 60, 180]) });
    const heat = data.nodes.find(node => node.id === 'heat');
    heat.detailHtml = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12].map(n => `<h3>Heading ${n}</h3>${kindPicture('land', `Caption ${n}`, KIND_SENTENCE.repeat(n))}<p>${KIND_SENTENCE.repeat(3)}</p>`).join('');
  });
}
test('sharing ebook reader: a picture under a heading of a 圖解書 is narrowed only when the heading, the picture and its text then fit one page (headless Chrome, 1280x800)', async t => {
  const report = await bookPage(t, 'ebook-headed', ['--ebook', '--kind', 'figures'], 1280, 800, async ({ evaluate }) => {
    await ebSettle(evaluate);
    return evaluate(EB_HEADED_GROUPS);
  }, kindHeadedFile());
  if (!report) return;
  const seen = JSON.stringify(report);
  const narrowed = report.groups.filter(g => g.narrowed);
  assert.ok(narrowed.length >= 1 && report.groups.some(g => !g.narrowed && g.withHead > report.pageH + 1), `the book has a narrowed picture and one that does not fit even narrowed: ${seen}`);
  assert.ok(report.groups.every(g => g.headed), `every group is under a heading: ${seen}`);
  for (const g of narrowed) assert.ok(g.withHead <= report.pageH + 1, `a narrowed group fits its page with its heading (${g.label}): ${seen}`);
});

function kindTallFile() {
  return variantFile('ebook-kind-tall', data => {
    const heat = data.nodes.find(node => node.id === 'heat');
    const tallFigure = '<div class="vam-figure" id="fig-tall"><svg class="vam-figure-svg" viewBox="0 0 480 900" role="img"><rect class="fig-bar-0" x="60" y="40" width="50" height="800"></rect><text class="fig-text" x="85" y="34" text-anchor="middle">12%</text></svg></div>';
    heat.detailHtml = `<p>Before.</p>${tallFigure}<p>Diagram | A tall figure (drawn from this chapter's text)</p><p>Between.</p>${kindPele('pele-tall', 300, 800)}<p>Between.</p>${kindMermaid('mmd-tall', 200, 800, ['牢3囚'])}<p>${KIND_SENTENCE.repeat(3)}</p>${kindPele('pele-fits', 120, 100)}<p>After.</p>`;
  });
}
const EB_TALL = `(() => { ${EB_WIN_JS}
  const flow = document.querySelector('.eb-flow'); const pageH = parseFloat(flow.style.getPropertyValue('--eb-page-h'));
  const prose = document.querySelector('.eb-book .eb-prose'); const cs = getComputedStyle(prose); const pr = prose.getBoundingClientRect();
  const colMid = pr.left + parseFloat(cs.paddingLeft) + (pr.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) / 2;
  const one = (id, sel) => { const svg = document.querySelector(sel); const r = svg.getBoundingClientRect(); const vb = svg.viewBox.baseVal; const k = Math.min(r.width / vb.width, r.height / vb.height);
    return { id, pageH, boxH: +r.height.toFixed(1), drawnW: +(vb.width * k).toFixed(1), drawnH: +(vb.height * k).toFixed(1), ratio: +(vb.width / vb.height).toFixed(3), mid: +(r.left + r.width / 2 - colMid).toFixed(1) }; };
  return [one('fig-tall', '#fig-tall svg'), one('pele-tall', '#pele-tall'), one('mmd-tall', '#mmd-tall'), one('pele-fits', '#pele-fits')]; })()`;
const EB_TALL_PAGES = `(() => { ${EB_WIN_JS} const out = {};
  for (const sel of ['#fig-tall', '#pele-tall', '#mmd-tall', '#pele-fits']) { const r = document.querySelector(sel).getBoundingClientRect(); out[sel] = r.bottom > W.top + 1 && r.top < W.bottom - 1 ? { whole: r.top >= W.top - 1 && r.bottom <= W.bottom + 1 } : null; }
  return out; })()`;
test('sharing ebook reader: in a kind book a figure or chart taller than the page shrinks as a whole and stays whole on one page, centred; one that fits is not changed (headless Chrome, 844x390 and 375x640)', async t => {
  for (const [width, height] of [[844, 390], [375, 640]]) {
    const run = async kind => bookPage(t, `ebook-tall-${kind}-${width}`, kind === 'none' ? ['--ebook'] : ['--ebook', '--kind', kind], width, height, async ({ evaluate, key }) => {
      await ebSettle(evaluate);
      const sizes = await evaluate(EB_TALL);
      const pages = await ebWalk(evaluate, key, EB_TALL_PAGES);
      return { sizes, whole: ['#fig-tall', '#pele-tall', '#mmd-tall', '#pele-fits'].map(sel => pages.some(p => p[sel] && p[sel].whole)) };
    }, kindTallFile());
    const kinded = await run('figures');
    if (!kinded) return;
    const seen = JSON.stringify(kinded);
    for (const s of kinded.sizes.slice(0, 3)) {
      assert.ok(s.boxH <= s.pageH + 1, `${s.id} is at most as high as the page at ${width}x${height}: ${seen}`);
      assert.ok(Math.abs(s.drawnW / s.drawnH - s.ratio) / s.ratio < 0.02, `${s.id} keeps its ratio: ${seen}`);
      assert.ok(Math.abs(s.mid) <= 1.5, `${s.id} is centred: ${seen}`);
    }
    assert.deepEqual(kinded.whole, [true, true, true, true], `each one is whole on a page: ${seen}`);
    const fits = kinded.sizes[3];
    assert.ok(Math.abs(fits.boxH - 100) <= 1 && Math.abs(fits.drawnW - 120) <= 1, `a chart that fits keeps its size: ${seen}`);
  }
});

// ---- 圖集: one scrolling page (experiences/sharing/ebook/atlas.ts), or one section at a time (atlas-pager.ts)
const ATLAS_WEB = 'https://upload.example.test/a.jpg';
/** Waits until every picture has loaded or failed and the sections have taken their shape from them. */
async function atlasSettle(evaluate) {
  for (let i = 0; i < 100 && !(await evaluate(EB_SETTLED)); i++) await EB_PAUSE(100);
  await EB_PAUSE(500);
}
/** A book with pictures of every shape (wide, square, tall, thin, a web one that does not load) and a flowchart, under chapters with covers. */
function atlasPictureFile() {
  return variantFile('atlas-pictures', data => {
    Object.assign(data.assets, { wide: pngDataUri(300, 200, [180, 60, 60]), sq: pngDataUri(200, 200, [60, 60, 180]), tall: pngDataUri(180, 320, [60, 120, 60]), thin: pngDataUri(100, 400, [120, 120, 60]), strip: pngDataUri(600, 100, [60, 120, 120]), cover: pngDataUri(160, 240, [90, 90, 90]) });
    for (const id of ['root', 'heat', 'water']) Object.assign(data.nodes.find(node => node.id === id), { cover: { asset: 'cover' } });
    const picture = (asset, note) => `<p class="vam-picture-paragraph"><img src="vam-asset:${asset}" alt="${asset}"><br>${note}</p>`;
    const pele = '<svg id="pele-chart" class="pele pele-flowchart" viewBox="0 0 400 120" width="400" height="120" style="height: auto; max-width: 100%;"><rect id="pele-box" x="20" y="20" width="160" height="60" style="fill: var(--pele-surface)"/><text id="pele-label" x="40" y="55" style="fill: var(--pele-fg)">Flow label</text></svg>';
    data.nodes.find(node => node.id === 'heat').detailHtml = `<h3>One</h3>${picture('wide', 'Caption')}<p>Text one. ${KIND_SENTENCE}</p><h3>Two</h3>${picture('tall', 'Caption')}<p>Text two.</p><h3>Three</h3>${picture('sq', 'Caption')}<p>Text three.</p><h3>Four</h3>${picture('thin', 'Caption')}<p>Text four.</p><h3>Five</h3>${picture('strip', 'Caption')}<p>Text five.</p><h3>Six</h3><p><img src="${ATLAS_WEB}" alt="web"></p><p>Text six.</p><h3>Seven</h3><p>Text seven.</p>${pele}<p>Text after the chart.</p>${kindMermaid('mmd-atlas', 700, 80, ['Label'])}`;
    data.nodes.find(node => node.id === 'water').detailHtml = `${picture('tall', 'Caption')}<p>Water text.</p>`;
  });
}
const ATLAS_PICTURES = `(() => ({ vw: innerWidth, vh: innerHeight, scrollW: document.documentElement.scrollWidth, at: !!document.querySelector('main.at'), eb: !!document.querySelector('.eb'), paged: !!document.querySelector('main.at.at-paged'),
  charts: Array.from(document.querySelectorAll('main.at svg')).map(svg => Math.round(svg.getBoundingClientRect().right)),
  images: Array.from(document.querySelectorAll('main.at img')).map(img => { const r = img.getBoundingClientRect(); return { alt: img.alt, web: /^https?:/.test(img.getAttribute('src')), policy: img.getAttribute('referrerpolicy'), fit: getComputedStyle(img).objectFit, nw: img.naturalWidth, nh: img.naturalHeight, w: r.width, h: r.height }; }) }))()`;
for (const [width, height] of [[375, 640], [1280, 800]]) {
  test(`sharing ebook reader: a 圖集 scrolls by default; every picture keeps its own ratio, is not cropped and does not widen the page; a web picture sends no referrer (headless Chrome, ${width}x${height})`, async t => {
    const report = await bookPage(t, `atlas-pictures-${width}`, ['--ebook', '--kind', 'atlas'], width, height, async ({ evaluate }) => { await atlasSettle(evaluate); return evaluate(ATLAS_PICTURES); }, atlasPictureFile());
    if (!report) return;
    const seen = JSON.stringify(report);
    assert.ok(report.at && !report.eb, `the atlas page, not the paged book: ${seen}`);
    assert.equal(report.paged, false, `a 圖集 scrolls by default: ${seen}`);
    const loaded = report.images.filter(image => image.nw > 0);
    assert.ok(loaded.length >= 6, `the pictures are shown: ${seen}`);
    for (const image of report.images) {
      assert.notEqual(image.fit, 'cover', `a picture is never cropped (${image.alt}): ${seen}`);
      if (image.web) assert.equal(image.policy, 'no-referrer', `a web picture sends no referrer: ${seen}`);
    }
    assert.ok(report.images.some(image => image.web), `a web picture is among them: ${seen}`);
    for (const image of loaded) {
      const ratio = image.nw / image.nh;
      // The box has the picture's ratio; only a picture taller than the screen is held at the screen's height, and is then drawn whole inside its box.
      const own = Math.abs(image.w / image.h - ratio) / ratio < 0.03 || (image.fit === 'contain' && Math.abs(image.h - report.vh) <= 4);
      assert.ok(own, `a picture keeps its own ratio (${image.alt}): ${seen}`);
      assert.ok(image.w <= report.vw + 1, `a picture is not wider than the screen (${image.alt}): ${seen}`);
    }
    assert.ok(report.scrollW <= report.vw, `no sideways scroll: ${seen}`);
    for (const right of report.charts) assert.ok(right <= report.vw + 1, `a chart stays on the screen: ${seen}`);
  });
}

test('sharing ebook reader: a flowchart in a 圖集 card has label text that stands clearly out from its box (headless Chrome, 1280x800)', async t => {
  const probe = `(() => { const pen = document.createElement('canvas').getContext('2d'); const rgb = value => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = '#000'; pen.fillStyle = value; pen.fillRect(0, 0, 1, 1); return Array.from(pen.getImageData(0, 0, 1, 1).data).slice(0, 3); };
    const lum = ([r, g, b]) => { const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const box = rgb(getComputedStyle(document.getElementById('pele-box')).fill), label = rgb(getComputedStyle(document.getElementById('pele-label')).fill);
    const [a, b] = [lum(box), lum(label)].sort((x, y) => y - x); return { box, label, contrast: (a + 0.05) / (b + 0.05) }; })()`;
  const report = await bookPage(t, 'atlas-chart-colour', ['--ebook', '--kind', 'atlas'], 1280, 800, async ({ evaluate }) => { await atlasSettle(evaluate); return evaluate(probe); }, atlasPictureFile());
  if (!report) return;
  assert.ok(report.contrast >= 4.5, `the label stands out from the box fill: ${JSON.stringify(report)}`);
});

const ATLAS_SOURCE_WORDS = {
  en: { sources: 'Sources', source: 'Source:', ask: 'Which would you rather keep?', answers: ['The crust.', 'The juice.'], title: 'Heat and food' },
  ja: { sources: '出典', source: '出典：', ask: 'どちらを残しますか。', answers: ['皮。', '汁。'], title: '熱と食べ物' }
};
/** The note of the chapter the credit cases live in; the English and the Japanese text have the same shape, as a translation has. */
function atlasCreditHtml(words, bracket) {
  const { sources, source } = words;
  return `<h2>Opening</h2>`
    + `<p class="vam-picture-paragraph"><img src="${ATLAS_WEB}" alt="alpha"><br>A caption<br>${source}<a href="https://credit.example.test/alpha">Alpha Credit</a></p><p>Text one.</p>`
    + `<p class="vam-picture-paragraph"><img src="${ATLAS_WEB}" alt="beta"><br>${source}Beta Credit</p><p>Text two.</p>`
    + `<p><img src="${ATLAS_WEB}" alt="gamma"></p><p>${source}Gamma Credit</p><p>Text three.</p>`
    + `<p class="vam-picture-paragraph"><img src="${ATLAS_WEB}" alt="delta"><br>${source}<a href="https://article.example.test/delta">Delta Article</a></p>`
    + `<p class="vam-picture-paragraph"><img src="${ATLAS_WEB}" alt="epsilon"><br>${source}<a href="https://list.example.test/epsilon">Epsilon Photo</a></p>`
    + `<p><img src="https://zeta-host.example.test/z.jpg" alt="zeta"></p>`
    + `<p><a href="https://page.example.test/eta"><img src="${ATLAS_WEB}" alt="eta"></a></p><p>${source}Eta Credit</p>`
    + `<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table><p>${source}Theta Credit</p>`
    + (bracket ? `<p>The sky is blue（來源：<a href="https://report.example.test/iota">Iota Report</a>） and the sentence stays.</p>` : '<p>The sky is blue and the sentence stays.</p>')
    + `<blockquote><p>${words.ask}</p><ul>${words.answers.map(answer => `<li>${answer}</li>`).join('')}</ul></blockquote>`
    + `<h2>${sources}</h2><ul><li><a href="https://article.example.test/delta">Delta Article</a></li><li>Picture "epsilon": <a href="https://list.example.test/epsilon">Epsilon Photo</a></li></ul>`;
}
function atlasCreditsFile(language) {
  return variantFile(`atlas-credits-${language}`, data => {
    const set = (id, patch) => Object.assign(data.nodes.find(node => node.id === id), patch);
    set('heat', { detailHtml: atlasCreditHtml(ATLAS_SOURCE_WORDS.en, language === 'en') });
    set('water', { title: '你會說「不要！」，還是沉默？', detailHtml: '<p>Water text.</p><blockquote><p>你會說「不要！」，還是沉默？</p></blockquote>' });
    set('salt', { detailHtml: '<p>Salt text.</p><blockquote><p>Stay hungry, stay foolish.</p></blockquote>', links: ['https://card.example.test/salt'] });
    if (language === 'ja') {
      data.contentLanguage = 'en';
      data.languages = ['en', 'ja'];
      data.defaultLanguage = 'ja';
      data.translations = { ja: { title: data.title } };
      data.nodes.find(node => node.id === 'heat').translations = { ja: { title: ATLAS_SOURCE_WORDS.ja.title, summary: '熱', detailHtml: atlasCreditHtml(ATLAS_SOURCE_WORDS.ja, false) } };
    }
  });
}
/** In-page: what stands before the Sources section and what is in it, and the order of the sections and their questions. */
const ATLAS_CREDITS = `(() => { const main = document.querySelector('main.at'); const end = main.querySelector('.at-sources'); const before = main.cloneNode(true); before.querySelector('.at-sources').remove(); before.querySelectorAll('.at-bar, .at-language').forEach(el => el.remove());
  const hint = el => el ? el.textContent.trim() : null;
  const sections = Array.from(main.children).filter(el => el.tagName === 'SECTION').map(el => ({ kind: el.className.split(' ')[0], id: el.id, text: el.textContent.trim().slice(0, 30), buttons: Array.from(el.querySelectorAll('.at-answers button'), b => b.textContent) }));
  return { lang: document.documentElement.lang, heading: hint(main.querySelector('#heat h2')), before: { text: before.textContent, lines: before.querySelectorAll('.vam-image-source').length, links: Array.from(before.querySelectorAll('a'), a => a.getAttribute('href')).filter(h => !h.startsWith('#')), httpText: /https?:\\/\\//.test(before.textContent) },
    inside: { text: end.textContent, links: Array.from(end.querySelectorAll('a'), a => a.getAttribute('href')) },
    sections, salt: before.querySelector('#salt .at-text blockquote')?.textContent ?? null, saltLinkRow: !!end.querySelector('.vam-inspector-links'),
    waterHeading: main.querySelector('#water h2')?.textContent ?? null, questions: Array.from(main.querySelectorAll('.at-question'), q => q.textContent) }; })()`;
/** The same checks for the original and for a translation: every credit is on the last page, none before it. */
function assertAtlasCredits(report, words, label) {
  const seen = `${label}: ${JSON.stringify(report)}`;
  const before = report.before;
  assert.ok(!/(Source|來源|出處|出典)\s*[:：]/.test(before.text), `no source line before the last page: ${seen}`);
  assert.equal(before.lines, 0, `no automatic source line before the last page: ${seen}`);
  assert.deepEqual(before.links, [], `no source link before the last page: ${seen}`);
  assert.equal(before.httpText, false, `no web address before the last page: ${seen}`);
  const inside = report.inside;
  for (const credit of ['Alpha Credit', 'Beta Credit', 'Gamma Credit', 'Delta Article', 'Epsilon Photo', 'Eta Credit', 'Theta Credit', 'zeta-host.example.test']) assert.ok(inside.text.includes(credit), `${credit} is on the last page: ${seen}`);
  for (const href of ['https://credit.example.test/alpha', 'https://article.example.test/delta', 'https://list.example.test/epsilon', 'https://card.example.test/salt']) assert.ok(inside.links.includes(href), `${href} is on the last page: ${seen}`);
  assert.ok(inside.links.some(href => href.startsWith('https://zeta-host.example.test/')), `the automatic source line of a picture is on the last page: ${seen}`);
  assert.equal(inside.links.filter(href => href === 'https://list.example.test/epsilon').length, 1, `a picture already listed with the same link is not added twice: ${seen}`);
  assert.ok(before.text.includes('The sky is blue') && before.text.includes('the sentence stays'), `the sentence stays: ${seen}`);
}
test('sharing ebook reader: in a 圖集 every picture credit, source line and source link is on the last page and none before it; a question is asked again after the last section; a closing quotation stays; a title keeps its characters (headless Chrome, 1280x800)', async t => {
  const report = await bookPage(t, 'atlas-credits', ['--ebook', '--kind', 'atlas'], 1280, 800, async ({ evaluate }) => {
    await atlasSettle(evaluate);
    const result = await evaluate(ATLAS_CREDITS);
    result.hintBefore = await evaluate(`(() => { const asks = Array.from(document.querySelectorAll('.at-ask')); return asks.map(a => Array.from(a.querySelectorAll('.at-hint')).map(h => h.textContent)); })()`);
    // Choosing at the first question is remembered by the second.
    await evaluate(`document.querySelector('#heat ~ .at-ask .at-answers button:nth-child(2)').click()`);
    result.hintAfter = await evaluate(`(() => { const asks = Array.from(document.querySelectorAll('.at-ask')); return asks.map(a => Array.from(a.querySelectorAll('.at-hint')).map(h => h.textContent)); })()`);
    return result;
  }, atlasCreditsFile('en'));
  if (!report) return;
  assertAtlasCredits(report, ATLAS_SOURCE_WORDS.en, 'en');
  const seen = JSON.stringify(report);
  assert.ok(report.inside.links.includes('https://report.example.test/iota'), `a source link in the text is on the last page: ${seen}`);
  assert.ok(!report.before.text.includes('Iota') && !/來源/.test(report.before.text), `the bracket goes with the link: ${seen}`);
  assert.ok(report.before.text.includes('The sky is blue and the sentence stays.'), `the sentence reads on without the bracket: ${seen}`);
  // The chapter's question: first at its own section, again after the last of its sections and before the next chapter.
  const at = report.sections.findIndex(section => section.id === 'heat');
  const first = report.sections.findIndex((section, i) => i > at && section.kind === 'at-ask');
  const again = report.sections.findIndex(section => section.id === 'water') - 1;
  assert.ok(first > at && again > first && report.sections[again].kind === 'at-ask', `the question is asked again just before the next chapter: ${seen}`);
  assert.ok(report.sections.slice(first + 1, again).some(section => section.kind === 'at-idea'), `the sections of the chapter come between: ${seen}`);
  assert.deepEqual(report.sections[first].buttons, ['The crust', 'The juice'], seen);
  assert.deepEqual(report.sections[again].buttons, ['The crust', 'The juice'], seen);
  const nth = report.hintBefore.map(hints => hints.join('|'));
  assert.ok(nth.some(hints => hints.includes('You did not choose at the start.')), `before choosing, the second question says so: ${seen}`);
  assert.ok(report.hintAfter.flat().some(hint => hint.includes('At the start you chose: The juice')), `the second question names the first choice: ${seen}`);
  assert.ok(report.salt && report.salt.includes('Stay hungry, stay foolish.'), `a closing quotation without a question mark stays in the text: ${seen}`);
  assert.ok(!report.sections.some(section => section.kind === 'at-ask' && section.text.includes('Stay hungry')), `it is not turned into a question: ${seen}`);
  const title = '你會說「不要！」，還是沉默？';
  assert.equal(report.waterHeading, title, `the title keeps all its characters: ${seen}`);
  assert.ok(report.questions.includes(title), `a question keeps all its characters: ${seen}`);
});

test('sharing ebook reader: in a translated 圖集 (ja) the Sources heading, credit lines and question that are written in Japanese are found by their place in the original (headless Chrome, 1280x800)', async t => {
  const report = await bookPage(t, 'atlas-credits-ja', ['--ebook', '--kind', 'atlas'], 1280, 800, async ({ evaluate }) => {
    await evaluate(`(() => { const s = document.querySelector('.at-language'); s.value = 'ja'; s.dispatchEvent(new Event('change')); })()`);
    await atlasSettle(evaluate);
    const result = await evaluate(ATLAS_CREDITS);
    await evaluate(`document.querySelector('#heat ~ .at-ask .at-answers button:nth-child(2)').click()`);
    result.hintAfter = await evaluate(`Array.from(document.querySelectorAll('.at-ask .at-hint'), h => h.textContent)`);
    return result;
  }, atlasCreditsFile('ja'));
  if (!report) return;
  const seen = JSON.stringify(report);
  assert.equal(report.heading, ATLAS_SOURCE_WORDS.ja.title, `the Japanese text is the one shown: ${seen}`);
  assertAtlasCredits(report, ATLAS_SOURCE_WORDS.ja, 'ja');
  assert.ok(!report.before.text.includes('出典'), `the Japanese Sources heading is not before the last page: ${seen}`);
  const at = report.sections.findIndex(section => section.id === 'heat');
  const first = report.sections.findIndex((section, i) => i > at && section.kind === 'at-ask');
  const again = report.sections.findIndex(section => section.id === 'water') - 1;
  assert.ok(first > at && again > first && report.sections[again].kind === 'at-ask', `the question screen shows and is asked again: ${seen}`);
  assert.ok(report.sections[first].text.includes('どちらを残しますか'), `the Japanese question is shown: ${seen}`);
  assert.deepEqual(report.sections[first].buttons, ['皮', '汁'], seen);
  assert.deepEqual(report.sections[again].buttons, ['皮', '汁'], seen);
  assert.ok(report.hintAfter.some(hint => hint.includes('汁')), `the repeat names the first choice: ${seen}`);
});

const ATLAS_STATE = `(() => { const main = document.querySelector('main.at'); const sections = Array.from(main.children).filter(el => el.tagName === 'SECTION');
  return { paged: main.classList.contains('at-paged'), n: sections.length, shown: sections.map((el, i) => [el, i]).filter(([el]) => getComputedStyle(el).display !== 'none').map(([, i]) => i), count: main.querySelector('.at-count').textContent, stored: localStorage.getItem('vam-atlas-mode'), scrollY: Math.round(scrollY),
    contents: sections.findIndex(el => el.classList.contains('at-contents')), water: sections.findIndex(el => el.id === 'water'), size: getComputedStyle(main).fontSize }; })()`;
const ATLAS_TOP = index => `Math.round(Array.from(document.querySelector('main.at').children).filter(el => el.tagName === 'SECTION')[${index}].getBoundingClientRect().top)`;
test('sharing ebook reader: a 圖集 switches to pages: one section shows, the place is kept both ways, arrows and buttons turn, a contents link works again after going back, the mode survives a reload, Aa changes the text size (headless Chrome, 1280x800)', async t => {
  const report = await bookPage(t, 'atlas-pager', ['--ebook', '--kind', 'atlas'], 1280, 800, async ({ evaluate, click, key, reload }) => {
    const wait = () => EB_PAUSE(150);
    const r = {};
    await atlasSettle(evaluate);
    r.start = await evaluate(ATLAS_STATE);
    // Scrolling reads section 3; the switch to pages shows it.
    await evaluate(`Array.from(document.querySelector('main.at').children).filter(el => el.tagName === 'SECTION')[3].scrollIntoView()`);
    await wait();
    await evaluate(`document.querySelector('.at-mode').click()`);
    await wait();
    r.paged = await evaluate(ATLAS_STATE);
    await key('ArrowRight'); await wait();
    r.right = await evaluate(ATLAS_STATE);
    await click('.at-turn[aria-label="Next page"]'); await wait();
    r.next = await evaluate(ATLAS_STATE);
    await click('.at-turn[aria-label="Previous page"]'); await wait();
    r.previous = await evaluate(ATLAS_STATE);
    await key('ArrowLeft'); await wait();
    r.left = await evaluate(ATLAS_STATE);
    // The contents link, used, gone back from and used again.
    r.contents = [];
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 40; i++) {
        const state = await evaluate(ATLAS_STATE);
        if (state.shown[0] === state.contents) break;
        await key('ArrowLeft'); await wait();
      }
      await click('.at-contents a[href="#water"]'); await wait();
      r.contents.push(await evaluate(ATLAS_STATE));
    }
    // A reload keeps the mode; Aa makes the text larger.
    await reload();
    await EB_PAUSE(500);
    r.reloaded = await evaluate(ATLAS_STATE);
    await click('.vam-read-scale'); await wait();
    await click('.vam-read-scale-item[data-scale="1.3"]'); await wait();
    r.size = await evaluate(ATLAS_STATE);
    // Back to scrolling: the section that was shown is at the top.
    const shown = r.size.shown[0];
    await click('.at-mode'); await wait();
    r.scrolled = await evaluate(ATLAS_STATE);
    r.scrolledTop = await evaluate(ATLAS_TOP(shown));
    r.shownBefore = shown;
    await reload();
    await EB_PAUSE(500);
    r.reloadedScroll = await evaluate(ATLAS_STATE);
    return r;
  }, atlasCreditsFile('en'));
  if (!report) return;
  const seen = JSON.stringify(report);
  assert.equal(report.start.paged, false, `scrolling by default: ${seen}`);
  assert.equal(report.start.shown.length, report.start.n, `every section is on the page: ${seen}`);
  assert.equal(report.start.stored, null, seen);
  assert.equal(report.paged.paged, true, seen);
  assert.deepEqual(report.paged.shown, [3], `the section being read is the one shown: ${seen}`);
  assert.equal(report.paged.count, `4 / ${report.paged.n}`, seen);
  assert.equal(report.paged.stored, 'pages', seen);
  assert.deepEqual(report.right.shown, [4], `the right arrow turns: ${seen}`);
  assert.deepEqual(report.next.shown, [5], `the next button turns: ${seen}`);
  assert.deepEqual(report.previous.shown, [4], `the previous button turns: ${seen}`);
  assert.deepEqual(report.left.shown, [3], `the left arrow turns back: ${seen}`);
  assert.equal(report.left.count, `4 / ${report.left.n}`, seen);
  for (const state of report.contents) assert.deepEqual(state.shown, [state.water], `the contents link shows its section, also the second time: ${seen}`);
  assert.equal(report.reloaded.paged, true, `the mode survives a reload: ${seen}`);
  assert.equal(report.reloaded.shown.length, 1, seen);
  assert.ok(Math.abs(parseFloat(report.size.size) / parseFloat(report.reloaded.size) - 1.3) < 0.02, `Aa changes the text size: ${seen}`);
  assert.equal(report.scrolled.paged, false, seen);
  assert.equal(report.scrolled.shown.length, report.scrolled.n, seen);
  assert.ok(Math.abs(report.scrolledTop) <= 2, `switching back scrolls to the section that was shown (${report.shownBefore}): ${seen}`);
  assert.equal(report.reloadedScroll.paged, false, `the scrolling mode survives a reload: ${seen}`);
});
