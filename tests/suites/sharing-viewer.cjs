// Sharing P1 (Worker B): the share viewer, its stylesheet, and the pure HTML assembly. No Obsidian and no browser needed.
const {
  assert,
  fs,
  os,
  path,
  execFileSync,
  spawn,
  pathToFileURL,
  test,
  load,
  root,
  plain,
  reapIfOrphaned,
  buildSync,
  releaseBuild,
  html,
  bundle,
  text,
  uiModule,
  scan,
  edge,
  parseMap,
  language,
  viewerDetail,
  topicLinks,
  dictionaries,
  build,
  cssTools,
  read,
  payload,
  levelOnePayload,
  writeLevelOne,
  LANGUAGES,
  INSTALL_URL,
  SVG_NAMESPACE,
  forbiddenFor,
  pick,
  settled,
  dumpDomLight,
  findChrome,
  pageTools,
  depthsOf,
  TOGGLE,
  CONTRAST_PROBE,
  imageData,
  zlib,
  pngDataUri,
  NODE_BASE,
  ringPayload,
  pageOf,
  withChrome,
  BOXES,
  rootedPayload,
  ROOTED_STATE,
  ROOTED_COLOURS,
  nestedPayload,
  NESTED_STATE,
  TITLE_FIT,
  BAR_PARTS,
  TITLE_FIT_MESSAGE,
  onlyVamCustomProperties,
  ringFixture,
  RING_ROOT,
  ringSample,
  runRingSample,
  ringShape,
  driveRingSample,
  mapAnswer,
  near,
  assertRingSample,
  coverFoldPayload,
  OVERLAPS,
  ACT_THEN_SNAPSHOT,
  scaleOf,
  SCREEN_RECT,
  MENU_ITEM,
  drift,
  VNode,
  videoFixture,
  PHONE_BAR,
  PHONE_NOTE,
  BOOK_ORDER,
  BOOK_TITLES,
  READING_AUDIT,
  READING_STATE,
  MAP_STATE,
  bookPage,
  variantFile,
  NARROW_BAR,
  assertNarrowBar,
  READ_POSITION,
  BROKEN_STORAGE,
  SCALE_STATE,
  PANEL_SCALE,
  svgData,
  round2Book,
  NOTE,
  LIGHTBOX,
  ebookPage,
  EB_PAUSE,
  EB_FOLIO,
  EB_WIN_JS,
  EB_INDENT_JS,
  ebShow,
  EB_ON_PAGE,
  ebWalk,
  EB_LINES_JS,
  EB_SPLITS,
  ebookBook,
  EB_TOP,
  EB_STATE,
  EB_STRUCTURE,
  ebookPagesBook,
  EB_PAGE_AUDIT,
  EB_MATTER,
  kindPicture,
  KIND_SENTENCE,
  KIND_FIGURE,
  KIND_CHART,
  kindBookFile,
  EB_SNAP,
  EB_SETTLED,
  EB_LAYOUT,
  ebSettle,
  ebSnapshot,
  EB_GROUP_SIZES,
  EB_GROUP_PAGE,
  ebGroups,
  kindMermaid,
  kindPele,
  kindChartFile,
  CHART_PROBE,
  kindPortraitFile,
  EB_PICTURE_RATIOS,
  EB_HEADED_GROUPS,
  kindHeadedFile,
  kindTallFile,
  EB_TALL,
  EB_TALL_PAGES,
  ATLAS_WEB,
  atlasSettle,
  atlasPictureFile,
  ATLAS_PICTURES,
  ATLAS_SOURCE_WORDS,
  atlasCreditHtml,
  atlasCreditsFile,
  ATLAS_CREDITS,
  assertAtlasCredits,
  ATLAS_STATE,
  ATLAS_TOP
} = require('../support-sharing-viewer.cjs');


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
  const view = read('experiences/visual-map/view.ts');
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
