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

test('sharing viewer: every rule of styles.css is in the page unless the list says why not, and the generated file is current', async () => {
  const tools = await cssTools;
  const styles = read('styles.css');
  const rules = tools.extractViewerRules(styles);
  const known = tools.allRuleTexts(styles);
  assert.ok(rules.length > 40, 'the extraction keeps the card, canvas and panel rules');
  // A rule keeps its declarations; of its selectors only those of things that are not in the page (edit, AI) are left out.
  const bodyOf = rule => rule.slice(rule.indexOf('{'));
  const bodies = new Set([...known].map(bodyOf));
  for (const item of rules) for (const rule of item.rules) assert.ok(bodies.has(bodyOf(rule)), `not a rule of styles.css: ${rule.slice(0, 80)}`);
  const wanted = ['.vam-view, .vam-stage', '.vam-node {', '.vam-node:hover {', '.vam-node.is-selected {', '.vam-edge {', '.vam-card-title {', '.vam-card-summary {', '.vam-inspector {', '.vam-toolbar {', '.vam-viewport {', '.vam-stage {', '.vam-zoom-controls {'];
  const flat = rules.flatMap(item => item.rules);
  for (const start of wanted) assert.ok(flat.some(rule => rule.startsWith(start)), `${start} must be taken from styles.css`);
  // The rules appear in the shipped stylesheet byte for byte.
  for (const rule of flat) assert.ok(bundle.SHARE_VIEWER_CSS.includes(rule), `missing in the viewer stylesheet: ${rule.slice(0, 80)}`);
  assert.equal(bundle.SHARE_VIEWER_CSS, tools.composeViewerCss(read('experiences/sharing/viewer/viewer.css'), styles), 'run npm run build: viewer-bundle.generated.ts is stale');
  // Rules about fields the viewer must not carry are not extracted.
  assert.doesNotMatch(bundle.SHARE_VIEWER_CSS, /vam-aim-(?!hidden)|marquee|relevance-goal/);
  // P1.10b: the relevance tag, the side tier and the removed markers have no rule left.
  assert.doesNotMatch(bundle.SHARE_VIEWER_CSS, /vam-relevance-tag|data-relevance|vam-edge-side|flag-red|is-segmented/);
});
test('sharing viewer: every CSS variable the stylesheet uses is defined', () => {
  const css = bundle.SHARE_VIEWER_CSS;
  const defined = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map(match => match[1]));
  const used = new Set([...css.matchAll(/var\((--[a-z0-9-]+)/g)].map(match => match[1]));
  // The program sets this one on a card, as the map does (map-look.ts holdHeights).
  assert.match(read('experiences/sharing/viewer/map-look.ts'), /setProperty\("--vam-held-height"/);
  // And these on a preview (hover-preview.ts), from the function the map uses.
  const { previewMetrics, previewProperties } = load('ui/preview-utils.ts');
  for (const name of Object.keys(previewProperties(previewMetrics(120)))) defined.add(name);
  // And this one on the words of frames, brackets and text blocks.
  assert.match(read('experiences/visual-map/text-blocks.ts'), /setProperty\("--vam-grow"/);
  defined.add('--vam-grow');
  // And these are set by the reading view, whose code the page shares with the map.
  const byLevels = fs.readdirSync(path.join(root, 'experiences/visual-map/levels')).map(name => read(`experiences/visual-map/levels/${name}`)).join('\n') + read('experiences/sharing/viewer/legend.ts');
  for (const [, name] of byLevels.matchAll(/["'](--vam-[a-z-]+)["']/g)) defined.add(name);
  // Only the map sets this one, on a card alone (counter-zoom.ts); the page sets the zoom on its stage, which every rule falls back to.
  assert.ok(css.includes('var(--vam-own-zoom, var(--vam-zoom'));
  assert.doesNotMatch(css.replaceAll('var(--vam-own-zoom, var(--vam-zoom', ''), /var\(--vam-own-zoom/, 'never without the fallback');
  defined.add('--vam-own-zoom');
  const missing = [...used].filter(name => !defined.has(name) && name !== '--vam-held-height');
  assert.deepEqual(missing, []);
  assert.match(css, /@media \(prefers-color-scheme: dark\)/);
  assert.match(css, /\.theme-dark \.vam-node/);
});
test('sharing viewer: the bundle is built from the plugin\'s own layout and nothing from Obsidian', () => {
  const result = buildSync({ entryPoints: [path.join(root, 'experiences/sharing/viewer/index.ts')], platform: 'browser', format: 'iife', metafile: true, external: [] });
  const inputs = Object.keys(result.metafile.inputs).map(file => path.relative(root, path.resolve(process.cwd(), file)).split(path.sep).join('/')).sort();
  assert.deepEqual(inputs, ['core/book-tree.ts', 'core/deep-summary.ts', 'core/is-record.ts', 'core/map-chat-prefix.ts', 'core/plain-language/picture-tabs.ts', 'core/plain-language/tabs.ts',
    'core/plain-trim.ts', 'core/relation-direction.ts', 'core/social-video.ts', 'experiences/sharing/share-translate-compact.ts', 'experiences/sharing/share-translate-plan.ts', 'experiences/sharing/share-translate-segments.ts', 'experiences/sharing/share-viewer-ui.ts', 'experiences/sharing/viewer/anchors.ts', 'experiences/sharing/viewer/bounds.ts', 'experiences/sharing/viewer/brackets.ts', 'experiences/sharing/viewer/card-drag.ts', 'experiences/sharing/viewer/cover-dom.ts', 'experiences/sharing/viewer/detail.ts', 'experiences/sharing/viewer/dom.ts', 'experiences/sharing/viewer/fold.ts', 'experiences/sharing/viewer/hover-preview.ts', 'experiences/sharing/viewer/icons.ts', 'experiences/sharing/viewer/image-data.ts', 'experiences/sharing/viewer/index.ts', 'experiences/sharing/viewer/language.ts', 'experiences/sharing/viewer/legend.ts', 'experiences/sharing/viewer/level-texts.ts', 'experiences/sharing/viewer/levels.ts', 'experiences/sharing/viewer/main.ts', 'experiences/sharing/viewer/map-lines.ts', 'experiences/sharing/viewer/map-look.ts', 'experiences/sharing/viewer/map-words.ts', 'experiences/sharing/viewer/math.ts', 'experiences/sharing/viewer/obsidian-dom.ts', 'experiences/sharing/viewer/page-bar.ts', 'experiences/sharing/viewer/page-history.ts', 'experiences/sharing/viewer/page-places.ts', 'experiences/sharing/viewer/page-scroll.ts', 'experiences/sharing/viewer/page-swipe.ts', 'experiences/sharing/viewer/pan.ts', 'experiences/sharing/viewer/picture-reading.ts', 'experiences/sharing/viewer/reading.ts', 'experiences/sharing/viewer/relation-data.ts', 'experiences/sharing/viewer/scale-control.ts', 'experiences/sharing/viewer/take-places.ts', 'experiences/sharing/viewer/text-data.ts', 'experiences/sharing/viewer/text-nodes.ts', 'experiences/sharing/viewer/tones.ts', 'experiences/sharing/viewer/topic-shapes.ts', 'experiences/sharing/viewer/ui-text.ts', 'experiences/sharing/viewer/video.ts', 'experiences/visual-map/anchor-hide.ts', 'experiences/visual-map/branch-split/split-ref.ts', 'experiences/visual-map/canvas-items.ts', 'experiences/visual-map/card-face.ts', 'experiences/visual-map/cover-layout.ts', 'experiences/visual-map/depth-sheets.ts', 'experiences/visual-map/folded-branch.ts', 'experiences/visual-map/image-ring.ts', 'experiences/visual-map/image-root.ts', 'experiences/visual-map/levels/card-parts.ts', 'experiences/visual-map/levels/flow-layout.ts', 'experiences/visual-map/levels/level-face.ts', 'experiences/visual-map/levels/level-lines.ts', 'experiences/visual-map/levels/level-motion.ts', 'experiences/visual-map/levels/level-originals.ts', 'experiences/visual-map/levels/level-picture.ts', 'experiences/visual-map/levels/level-place.ts', 'experiences/visual-map/levels/level-switch.ts', 'experiences/visual-map/levels/level-tree.ts', 'experiences/visual-map/levels/level-view.ts', 'experiences/visual-map/levels/level-words.ts', 'experiences/visual-map/levels/map-levels.ts', 'experiences/visual-map/levels/menu-layout.ts', 'experiences/visual-map/levels/page-turns.ts', 'experiences/visual-map/levels/picture-pane.ts', 'experiences/visual-map/levels/picture-reader.ts', 'experiences/visual-map/levels/picture-switch.ts', 'experiences/visual-map/levels/picture-tree.ts', 'experiences/visual-map/levels/planned-cards.ts', 'experiences/visual-map/levels/point-list.ts', 'experiences/visual-map/levels/point-name.ts', 'experiences/visual-map/levels/reading-flow.ts', 'experiences/visual-map/levels/reading-page.ts', 'experiences/visual-map/levels/reading-place.ts', 'experiences/visual-map/levels/reading-way.ts', 'experiences/visual-map/levels/tree-column.ts', 'experiences/visual-map/levels/trunk.ts', 'experiences/visual-map/levels/whole-layout.ts', 'experiences/visual-map/levels/whole-measure.ts', 'experiences/visual-map/link-lines.ts', 'experiences/visual-map/picture-tone-places.ts', 'experiences/visual-map/plain-tab-column.ts', 'experiences/visual-map/plain-tab-place.ts', 'experiences/visual-map/presentation-order.ts', 'experiences/visual-map/push-hints.ts', 'experiences/visual-map/ref-cards.ts', 'experiences/visual-map/relation-geometry.ts', 'experiences/visual-map/summary-bracket-geometry.ts', 'experiences/visual-map/summary-brackets.ts', 'experiences/visual-map/summary-text-box.ts', 'experiences/visual-map/tab-trees.ts', 'experiences/visual-map/text-blocks.ts', 'experiences/visual-map/tree-edge-rules.ts', 'experiences/visual-map/tree-lines.ts', 'experiences/visual-map/tree-zones.ts', 'experiences/visual-map/trust-frame.ts', 'experiences/visual-map/viewport-inset.ts', 'experiences/visual-map/visible-descendants.ts', 'experiences/visual-map/wrap-text.ts', 'experiences/visual-map/zoom-tier.ts', 'layouts/balanced.ts', 'layouts/compose.ts', 'layouts/fishbone.ts', 'layouts/push.ts', 'layouts/radial.ts', 'layouts/timeline.ts', 'layouts/vertical.ts', 'map-graph.ts', 'map-layout-text.ts', 'map-layout.ts', 'note-values.ts', 'topic-colors.ts', 'topic-markers.ts', 'ui/preview-utils.ts']);
  // share-match-map: the map's own pure layout, ring, line and cover geometry joined the bundle; the view itself (which binds to Obsidian) never does.
  assert.ok(!inputs.some(file => /node_modules|visual-map\/view\.ts|share-exporter|share-format\.ts/.test(file)), 'no Obsidian-bound module is in the viewer bundle');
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
    assert.deepEqual([...new Set(urls)].sort(), [INSTALL_URL, SVG_NAMESPACE, `https://github.com/kevcltsai/visual-agent-map/archive/refs/tags/${version}.tar.gz`, 'https://www.youtube-nocookie.com', 'https://www.youtube-nocookie.com/embed/', 'https://www.youtube.com/watch',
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
  assert.equal(INSTALL_URL, 'https://obsidian.md/plugins?id=visual-agent-map&ref=share');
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
    assert.ok(output.includes(`archive/refs/tags/${version}.tar.gz`));
    // The plugin bundle keeps its channel banner; the shared file never says "UNRELEASED" to a reader.
    const channelMarker = isRelease
      ? index === 0
        ? `Visual Agent Map release ${version}`
        : `Corresponding Source for release ${version}`
      : index === 0
        ? `UNRELEASED CANDIDATE ${version}`
        : `Corresponding Source for version ${version}`;
    assert.ok(output.includes(channelMarker));
    if (index === 1) assert.ok(!/UNRELEASED/.test(output), 'a shared file never says UNRELEASED');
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
  const sources = ['main.ts', 'detail.ts', 'legend.ts', 'map-lines.ts', 'map-look.ts', 'ui-text.ts', 'index.ts', 'cover-dom.ts', 'image-data.ts', 'video.ts', 'reading.ts'].map(name => read(`experiences/sharing/viewer/${name}`));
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
    for (const [key, value] of Object.entries(ui).flatMap(([k, v]) => v && typeof v === 'object' ? Object.entries(v).map(([id, name]) => [`${k}.${id}`, name]) : [[k, v]])) assert.ok(typeof value === 'string' && value.trim(), `${lang}.${key}`);
    for (const key of ['expandToLevel', 'zoomReset', 'expandCount', 'imageSource']) assert.match(ui[key], /\{0\}/, `${lang}.${key}`);
    assert.ok(!/\{[1-9]\}/.test(JSON.stringify({ ...ui, hypothesisTag: '' })));
    assert.match(ui.hypothesisTag, /\{0\}.*\{1\}/);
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
  assert.ok(bundle.SHARE_VIEWER_CSS.includes(':is(.vam-sample-detail, .vam-hover-markdown) .vam-image-source'));
});
test('sharing viewer: at phone width the side panel covers the whole workspace and the map is not squeezed', () => {
  const css = bundle.SHARE_VIEWER_CSS;
  assert.match(css, /@media \(max-width: 600px\) \{ \.vam-inspector \{ width: 100%;/);
  assert.doesNotMatch(css, /\.has-inspector > \.vam-canvas-overlay \{ right: [1-9]/, 'what lies over the map keeps the whole width');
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
    for (const [key, value] of Object.entries(ui).flatMap(([k, v]) => v && typeof v === 'object' ? Object.entries(v).map(([id, name]) => [`${k}.${id}`, name]) : [[k, v]])) assert.ok(typeof value === 'string' && value.trim(), `${code}.${key}`);
    for (const key of ['expandToLevel', 'zoomReset', 'expandCount', 'imageSource', 'aiTranslated']) assert.match(ui[key], /\{0\}/, `${code}.${key}`);
    assert.ok(!/\{[1-9]\}/.test(JSON.stringify({ ...ui, hypothesisTag: '' })));
    assert.match(ui.hypothesisTag, /\{0\}.*\{1\}/);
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
    // The held heights of the title-only view and the zoom follow the font of the computer too.
    const clean = value => value.replace(/transform: translate\([^)]*\) scale\([^)]*\);/, 'transform: T;').replace(/--vam-zoom: [\d.]+/, '--vam-zoom: Z').replace(/height: \d+px/g, 'height: H').replace(/Zoom \d+%/, 'Zoom Z').replace(/>\d+%</, '>Z<');
    // A line ends at offsetTop + offsetHeight / 2, and the card height follows the font (one wrapped line more or less per OS): the golden keeps the x of every line and the pixel y is checked against the cards below.
    const noLineY = value => value.replace(/(<path d=")([^"]*)(" class="vam-edge)/g, (_, a, d, c) => a + d.replace(/-?\d+(?:\.\d+)?/g, (n, i, all) => (all.slice(0, i).match(/-?\d+(?:\.\d+)?/g) ?? []).length % 2 ? 'Y' : n) + c);
    const app = dom.slice(dom.indexOf('<div id="vam-app"'), dom.indexOf('<footer id="vam-license-notice">')).trimEnd() + '\n';
    assert.equal(noLineY(clean(app)), noLineY(clean(read('tests/fixtures/sharing/viewer-p1-app.html'))), 'cards, text and line x match the golden (made with the demo payload; a changed look of the map changes it)');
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
    data.textNodes = [{ id: 'far', text: 'Far away note', x: 1200, y: 30000 }];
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
    assert.equal(report.first, false, 'the first view keeps to a size one can read');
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
    const report = await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => (await send('Runtime.evaluate', { expression: `(() => ({ refs: [...document.querySelectorAll('.vam-knowledge-ref')].map(e => ({ text: e.textContent, unavailable: e.classList.contains('is-unavailable'), markup: e.querySelector('b') !== null })), cards: document.querySelectorAll('.vam-node').length }))()`, returnByValue: true })).result.value);
    assert.equal(report.refs.length, 2, 'both references are drawn');
    assert.equal(report.refs[0].unavailable, false);
    assert.match(report.refs[0].text, /Original <b>card<\/b>/, 'the title is text, not markup');
    assert.equal(report.refs[0].markup, false);
    assert.equal(report.refs[1].unavailable, true);
    assert.match(report.refs[1].text, /Original card unavailable/);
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
  const block = read('experiences/sharing/viewer/brackets.ts');
  assert.ok(block.includes('label.textContent = summary.text'));
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment/.test(block));
});
test('sharing viewer collapse: a folded card always says what it hides, an open one folds from its own buttons, and both work by mouse and keyboard, then pan and zoom still work (headless Chrome)', async t => {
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
      await focusCard('root');
      await new Promise(resolve => setTimeout(resolve, 400));
      result.focusedOpacity = await evaluate(`getComputedStyle(document.querySelector('[data-node-id="root"] .vam-node-tools')).opacity`);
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
      await focusCard('root');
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
    assert.deepEqual(report.rootButton, { inHeader: false, inTools: true, opacity: '1', label: 'Collapse', title: 'Collapse', text: 'Collapse' }, 'an open card has its fold button among its own buttons, as on the map');
    assert.equal(report.focusedOpacity, '1', 'the buttons show once the card is chosen');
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
      const { evaluate, openOutline, click, key, reload, row, focusedRow, visibleRows, cardCount, transformOf, current, panelHidden } = pageTools(send);
      const result = {};
      result.closedAtStart = await evaluate(`document.querySelector('.vam-outline').hidden`);
      await openOutline();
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
      const { evaluate, openOutline, click, row, visibleRows } = pageTools(send);
      await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__errors = []; window.addEventListener('error', e => window.__errors.push(String(e.message))); Storage.prototype.getItem = function () { throw new Error('blocked'); }; Storage.prototype.setItem = function () { throw new Error('blocked'); };` });
      await send('Page.reload');
      await new Promise(resolve => setTimeout(resolve, 1800));
      const result = {};
      await openOutline();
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
  assert.match(main, /speak\(doc, code, /);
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
      const { evaluate, openOutline, click, reload, row } = pageTools(send);
      await openOutline();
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
        const need = name === 'twist' ? 3 : 4.5;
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
    data.nodes.find(node => node.id === 'heat').collapsed = true;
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
    assert.ok(report.before.summary.h < report.before.summary.scroll && report.before.title.h === report.before.title.scroll, `the summary is the first to shrink: ${JSON.stringify(report.before)}`);
    console.log(JSON.stringify(report)); // At the 80px minimum the header and padding leave about one line, so the title may be partly cut, but it is the last thing to go.
    assert.ok(report.before.title.h > 0, 'the title is still visible');
    // A real cover frame is 96px and the card 80px: the cover gives way and the title stays whole.
    assert.ok(report.cover.h < 96 && report.title.h === report.title.scroll, `the cover shrinks before the title: ${JSON.stringify(report)}`);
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
  assert.deepEqual(image.links, [{ anchor: 'a1', topic: 't1', ring: true, toAnchor: false, description: '' }, { anchor: 'a2', topic: 't2', ring: false, toAnchor: false, description: '' }]);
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
      result.folded = await evaluate(`({ nodes: [...document.querySelectorAll('.vam-node')].map(n => n.dataset.nodeId).sort(), picture: !!document.querySelector('.vam-canvas-image'), bar: !!document.querySelector('[data-node-id="rt"]'), dashed: document.querySelectorAll('.vam-image-part-line').length, edges: document.querySelectorAll('.vam-edges path.vam-edge').length, anchorLines: document.querySelectorAll('.vam-relation').length })`);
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
        return (await send('Runtime.evaluate', { returnByValue: true, expression: `({ oldBar: document.querySelectorAll('.vam-annotated-bar').length, roots: document.querySelectorAll('.is-image-root').length, dashed: document.querySelectorAll('.vam-image-part-line').length, anchorLines: document.querySelectorAll('.vam-relation').length, pictures: document.querySelectorAll('.vam-canvas-image').length, nan: [...document.querySelectorAll('.vam-edges path')].filter(p => /NaN|undefined/.test(p.getAttribute('d'))).length })` })).result.value;
      });
      const expected = { unknown: [1, 0, 0, 2], noRoot: [1, 0, 0, 2], noParts: [0, 1, 0, 0], oldFile: [1, 0, 0, 2] }[name];
      assert.deepEqual([report.oldBar, report.roots, report.dashed, report.anchorLines], expected, name);
      assert.deepEqual([report.pictures, report.nan], [1, 0], `${name}: the picture is drawn and no line is broken`);
    }
  });
});
test('sharing viewer images: the --vam-* only exception does not let an ordinary .vam-view declaration through', () => {
  assert.equal(onlyVamCustomProperties('.vam-view, .vam-stage { --vam-space-1: 4px; --vam-surface: var(--background-primary); }'), true);
  assert.equal(onlyVamCustomProperties('.vam-view, .vam-stage { --vam-space-1: 4px; color: red; }'), false);
  assert.equal(onlyVamCustomProperties('.vam-view { color: red; }'), false);
  assert.equal(onlyVamCustomProperties('.vam-view { --other-token: 1px; }'), false);
});
test('sharing viewer images: the picture, bar and anchor rules of the map are taken and the placing mode is not; the viewer stylesheet lets a press pan', async () => {
  const tools = await cssTools;
  const styles = read('styles.css');
  const rules = tools.extractViewerRules(styles).flatMap(item => item.rules);
  const viewRules = rules.filter(rule => /^(?:\.theme-dark\s+)?\.vam-view\b/.test(rule));
  assert.ok(viewRules.length >= 10, 'the annotated image, bar and anchor rules are in');
  for (const start of ['.vam-view .vam-canvas-image.is-annotated {', '.vam-view .vam-annotated-bar {', '.vam-view .vam-anchor {', '.vam-view .vam-anchor.is-linked {']) assert.ok(viewRules.some(rule => rule.startsWith(start)), `${start} must be taken`);
  assert.ok(!rules.some(rule => /\.vam-view\s+\.is-placing/.test(rule)));
  // The one other .vam-view rule is the design-token rule (V3.3 P1.1): its .vam-stage selector is how the viewer gets the tokens.
  const css = read('experiences/sharing/viewer/viewer.css');
  assert.match(css, /\.vam-view \.vam-canvas-image \{[^}]*cursor: inherit/);
  assert.match(css, /\.vam-view \.vam-canvas-image img \{ pointer-events: none/);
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
  assert.equal(text.shareViewerUiFor('zh-TW').annotatedImage, '圖片');
  // The tree-line rules (direction per branch, line kind, depth) live in one module that the map view imports, so the two cannot drift.
  const view = read('experiences/visual-map/view.ts') + read('experiences/visual-map/topic-move.ts');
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
      return evaluate(`({ images: document.querySelectorAll('.vam-canvas-image').length, layer: document.querySelectorAll('.vam-canvas-items').length, covers: document.querySelectorAll('.vam-card-cover, .vam-card-side').length, lines: document.querySelectorAll('.vam-relation').length, anchors: document.querySelectorAll('.vam-anchor').length, stage: document.querySelector('.vam-stage').className })`);
    });
    assert.deepEqual(report, { images: 0, layer: 0, covers: 0, lines: 0, anchors: 0, stage: 'vam-stage' });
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
      result.picture = await evaluate(`(() => { const el = document.querySelector('.vam-canvas-image'); const v = document.querySelector('.vam-viewport').getBoundingClientRect(); const r = el.getBoundingClientRect(); const bar = el.querySelector('.vam-annotated-bar').getBoundingClientRect(); const img = el.querySelector('img'); return { classes: el.className, role: el.getAttribute('role'), label: el.getAttribute('aria-label'), pill: el.querySelector('.vam-annotated-pill').textContent, note: el.querySelector('.vam-annotated-note').textContent, count: el.querySelector('.vam-annotated-count').textContent, src: img?.src.slice(0, 22), missing: el.classList.contains('is-missing'), inView: r.left >= v.left - 1 && r.right <= v.right + 1 && r.top >= v.top - 1 && r.bottom <= v.bottom + 1, barInView: bar.top >= v.top - 1, overStage: !!el.closest('.vam-view .vam-stage'), layerZ: getComputedStyle(el.parentElement).zIndex }; })()`);
      result.anchors = await evaluate(`[...document.querySelectorAll('.vam-anchor')].map(a => ({ id: a.dataset.anchorId, left: a.style.left, top: a.style.top, linked: a.classList.contains('is-linked'), label: a.getAttribute('aria-label'), tip: a.querySelector('.vam-anchor-tip-note')?.textContent ?? null, tipChildren: a.querySelector('.vam-anchor-tip-note')?.children.length ?? null, tag: a.tagName }))`);
      result.lines = await evaluate(`[...document.querySelectorAll('.vam-relation')].map(p => p.getAttribute('d'))`);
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
      result.lineCountAfter = await evaluate(`document.querySelectorAll('.vam-relation').length`);
      return result;
    });
    // Opening: nothing was arranged or folded; offsetLeft/Top are the saved x/y.
    for (const node of data.nodes.filter(node => !['c1', 'c2'].includes(node.id))) assert.deepEqual(plain({ x: report.opened.cards[node.id].x, y: report.opened.cards[node.id].y }), { x: node.x, y: node.y }, `${node.id} stays where it was saved`);
    assert.deepEqual(Object.keys(report.opened.cards).sort(), ['t1', 't2', 't3'], 'the folded topic keeps its children hidden');
    assert.equal(report.t1, 'false', 'the saved fold is kept (no expand-to-level-1)');
    assert.deepEqual(plain({ x: report.opened.pictures.img1.x, y: report.opened.pictures.img1.y, w: report.opened.pictures.img1.w, h: report.opened.pictures.img1.h }), { x: 500, y: 400, w: 400, h: 300 });
    assert.equal(report.picture.classes, 'vam-canvas-image is-annotated');
    assert.equal(report.picture.role, 'group');
    assert.equal(report.picture.label, 'Image: Beef chart');
    assert.deepEqual([report.picture.pill, report.picture.note, report.picture.count], ['Image', 'Beef chart', '4 anchors']);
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
        lines: document.querySelectorAll('.vam-relation').length,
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
      await page.evaluate(`document.querySelector('[data-node-id="a"] .vam-collapse-button').click()`);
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
