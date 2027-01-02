// Everything can be read in the light and in the dark theme: texts at least 4.5 (large ones 3), lines, arrows and the bars of a chart at least 3
// against what is behind them. The owner, 2026-12-28: 「深淺色問題以後你要確保不會再發生」. Measured in Chrome on every screen, on the exported
// page and on every page of the illustrated book, with the diagrams the newest Obsidian draws (tests/fixtures/sharing/obsidian-diagrams.json; a new Obsidian needs new ones).
// NOT measured: a diagram inside Obsidian, whose colours Obsidian's own page gives, themes from the community, the slices and bars of a
// diagram (their words are), what the code of a figure draws, the hint in an empty field
// (Obsidian's colour), text smaller than 7 pixels, what has to be scrolled to, and the windows in
// tests/fixtures/color/not-opened.json. A new window or a new way to export must be added: the program finds them in the code.
// This file looks at the screens; the diagrams on the exported page and the illustrated book are in steps-screen-contrast-pages.cjs.
const { fs, path, test, assert, root, execFileSync } = require('./support-sharing-viewer.cjs');
const { drawBlocks, tooFaint, THEMES, collector, verdict, chromeOr } = require('./support-contrast.cjs');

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
  // The map page and the illustrated book (its three kinds, in steps-screen-contrast-pages.cjs); each brings its own colours. A figure that can be tried (frame.ts) is
  // an empty sheet with one picture on it, drawn by its own code: what VAM puts around it is on the screen 閱讀：動手試一張圖, which is only there while LIVE_FIGURES is on; the picture is not measured here.
  assert.deepEqual(surfaces().pages, ['experiences/live-figure/frame.ts', 'experiences/sharing/ebook/ebook.css', 'experiences/sharing/share-html.ts', 'experiences/sharing/share-html.ts', 'experiences/sharing/viewer/viewer.css', 'styles.css'],
    'a new page or stylesheet: measure it in steps-screen-contrast-pages.cjs in both themes, then write it here');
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

test('merge gate: the list of what is too faint only gets shorter', async () => {
  const { faintRefusal } = await import('../scripts/merge-pr.mjs'), was = JSON.stringify({ a: [2.3, 2], b: [4, 1] });
  for (const now of [{ a: [2.3, 2], b: [4, 1] }, { a: [2.3, 1] }, { a: [2.5, 2] }, {}]) assert.equal(faintRefusal(was, JSON.stringify(now)), '', JSON.stringify(now));
  assert.match(faintRefusal(was, JSON.stringify({ a: [2.3, 2], c: [4, 1] })), /1 line\(s\).*c: 4,1/s);
  assert.match(faintRefusal(was, JSON.stringify({ a: [1.1, 2], b: [4, 2], c: null })), /3 line/);
  assert.match(faintRefusal(was, null), /removes/);
  assert.equal(faintRefusal(null, was), '', 'the change that made the list');
});
