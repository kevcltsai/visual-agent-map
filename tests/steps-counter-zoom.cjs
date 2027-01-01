// A turn of the wheel on a big map: what it writes, where, and when (counter-zoom.ts, map-camera.ts, card-fit.ts).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { findChrome } = require('./support-sharing-viewer.cjs');
const { onAppPage } = require('./support-app-page.cjs'), { inventoryVault } = require('./support-inventory-map.cjs');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const css = read('styles.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ selector: m[1].trim(), body: m[2] }));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function counterZoom() {
  return require('./support.cjs').load('experiences/visual-map/counter-zoom.ts', {}, { window: { setTimeout, clearTimeout } });
}
const classesOf = text => new Set(text.match(/\.vam-[a-z-]+/g) ?? []);

test('every rule that sizes something by the zoom has its element in the list that gets the zoom', () => {
  const { COUNTER_ZOOMED } = counterZoom();
  const named = classesOf(COUNTER_ZOOMED.map(readers => readers.selector).join(','));
  const readers = rules.filter(({ selector, body }) => /var\(--vam-(own-)?zoom\b/.test(body) && !selector.startsWith('@'));
  assert.ok(readers.length > 15, 'the rules are found');
  // Written on an element, the zoom reaches what is in it too. Not on the map's stage: the page of examples sets a zoom of its own
  // (example-map.ts), and the reading page is never zoomed.
  const notOnStage = /^\.vam-example-reader |\.vam-read-card$/;
  const missed = readers.flatMap(({ selector }) =>
    selector.split(/,(?![^()]*\))/).map(one => one.trim()).flatMap(one => {
      const list = one.match(/^(.*):is\(([^()]*)\)((?:[.:][\w-]+(?:\([^()]*\))?)*)$/);
      return list ? list[2].split(',').map(end => `${list[1]}${end.trim()}`) : [one];
    })
  ).filter(one => !notOnStage.test(one) && ![...classesOf(one)].some(name => named.has(name) && name !== '.vam-node') && !/\.vam-node\[data-trust\]/.test(one));
  assert.deepEqual(missed, [], 'add the element to COUNTER_ZOOMED in counter-zoom.ts');
});

test('whatever a card is built with is either hidden in the overview or meant to stay', () => {
  const hide = rules.find(({ selector, body }) => /^\.vam-viewport\.is-zoom-overview \.vam-node > :is\(\.vam-node-header,/.test(selector) && /visibility:\s*hidden/.test(body));
  assert.ok(hide, 'the rule that hides by name');
  const hidden = classesOf(hide.selector);
  const stays = new Set(['.vam-card-title', '.vam-card-title-input', '.vam-change-tag', '.vam-proof-tag', '.vam-depth-sheets', '.vam-depth-shape', '.vam-done-glow', '.vam-kind-shape']);
  // Only in the window that sets a card's cover frame, which has no zoom.
  const elsewhere = new Set(['.vam-card-frame-width']);
  const dir = path.join(root, 'experiences/visual-map');
  // These build a card of their own (in the chat or the book panel), not one on the map.
  const other = /^(chat-plan-card|book-|cover-editor|growing-map)/;
  const files = fs.readdirSync(dir).filter(name => name.endsWith('.ts') && !/generated/.test(name) && !other.test(name));
  files.push('suggested-cards/selected-card-list.ts');
  const found = new Map();
  for (const file of files)
    for (const [, made] of read(`experiences/visual-map/${file}`).matchAll(/\bcard\.create(?:Div|Span|El)\(([^;]{0,160})/g)) {
      const first = made.match(/["`](vam-[a-z-]+)/);
      if (first) found.set(`.${first[1]}`, file);
    }
  // A button that a helper puts on a card gets its name after it.
  for (const file of files)
    for (const [, name] of read(`experiences/visual-map/${file}`).matchAll(/\bbutton\(card,[\s\S]{0,200}?\.addClass\("(vam-[a-z-]+)"/g)) found.set(`.${name}`, file);
  assert.ok(found.has('.vam-card-error-report'));
  // The cards of 「閱讀」 are made in levels/, each under a name of its own there. This one stands beside the cards.
  const notOnCard = new Set(['.vam-level-small']);
  const levels = fs.readdirSync(path.join(dir, 'levels')).filter(name => name.endsWith('.ts'));
  for (const file of levels)
    for (const [, made] of read(`experiences/visual-map/levels/${file}`).matchAll(/(?:\b(?:el|face|card)|faces\.get\(\w+\)[!?]?)\??\.create(?:Div|Span|El)\(([^;]{0,160})/g)) {
      const first = made.match(/["`](vam-[a-z-]+)/);
      if (first && !notOnCard.has(`.${first[1]}`)) found.set(`.${first[1]}`, `levels/${file}`);
    }
  // Its mark (drawTag), what runs on it (statusOf) and its picture (drawSmallPicture) get their name elsewhere.
  for (const name of ['.vam-planned-tag', '.vam-level-status', '.vam-level-picture']) found.set(name, 'levels/');
  for (const name of ['.vam-level-said', '.vam-level-more', '.vam-level-check', '.vam-planned-more']) assert.ok(found.has(name), name);
  for (const name of ['.vam-card-fade', '.vam-card-more', '.vam-card-cover']) found.set(name, 'card-face.ts / cover-layout.ts');
  assert.ok(found.size >= 20, `the parts are found: ${found.size}`);
  const unknown = [...found].filter(([name]) => !hidden.has(name) && !stays.has(name) && !elsewhere.has(name));
  assert.deepEqual(unknown, [], 'name it in the overview rule in styles.css, or in `stays` here when it is to show in the overview');
});

function element(card = null) {
  const style = {};
  return { style: { setProperty: (name, value) => { style[name] = value; } }, got: style, closest: () => card };
}
function stageWith(rows) {
  return { querySelectorAll: selector => (selector.includes('.vam-card-edge') ? rows : []) };
}

test('the first zoom of a stage goes on the stage; later ones only to what reads it', () => {
  const { CounterZoom } = counterZoom();
  const zoom = new CounterZoom();
  const row = element(), stage = stageWith([row]), fresh = [];
  zoom.show(stage, '0.9', () => true, value => fresh.push(value));
  assert.deepEqual([fresh, row.got], [['0.9'], {}]);
  zoom.show(stage, '0.8', () => true, value => fresh.push(value));
  assert.deepEqual([fresh, row.got], [['0.9'], { '--vam-zoom': '0.8' }]);
  const next = stageWith([element()]);
  zoom.show(next, '0.8', () => true, value => fresh.push(value));
  assert.deepEqual(fresh, ['0.9', '0.8'], 'a redraw makes a new stage');
  zoom.close();
});

test('a card out of sight follows when it comes into sight, and by itself once the wheel rests', async () => {
  const { CounterZoom } = counterZoom();
  const zoom = new CounterZoom();
  const far = element('far'), later = element('later'), stage = stageWith([far, later]);
  let shown = () => false;
  const show = value => zoom.show(stage, value, card => shown(card), () => {});
  show('1');
  show('0.8');
  assert.deepEqual([far.got, later.got], [{}, {}]);
  shown = card => card === 'far';
  show('0.8');
  assert.deepEqual([far.got, later.got], [{ '--vam-zoom': '0.8' }, {}], 'moved into sight without a zoom');
  await wait(320);
  assert.deepEqual(later.got, { '--vam-zoom': '0.8' });
  zoom.close();
});

/** In the page: what shows of each card from afar, besides its title. */
const SHOWN = `(() => [...new Set([...document.querySelectorAll('.vam-stage .vam-node > *, .vam-stage .vam-level-said > *')]
  .filter(el => !(el instanceof SVGElement) && getComputedStyle(el).visibility === 'visible' && getComputedStyle(el).display !== 'none')
  .map(el => '.' + el.classList[0]))].sort())()`;
for (const mapView of ['all', 'levels'])
  test(`from afar a card shows its title and no status, no box and no line: ${mapView}`, { timeout: 120000 }, async t => {
    const chrome = findChrome();
    assert.ok(chrome || !process.env.CI, 'CI has no Chrome to look at the map with');
    if (!chrome) return t.skip('no Chrome on this machine; CI has one');
    const given = await inventoryVault(), directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-afar-'));
    try {
      await onAppPage(chrome, directory, { ...given, settings: { ...given.settings, mapView } }, async ({ evaluate, quiet }) => {
        // One card is researched, one failed, all are to be chosen from.
        await evaluate(`(async () => { const { view } = app.workspace.activeLeaf, { plugin, map } = view, path = id => map.nodes.find(node => node.id === id).path;
          plugin.researchProgress.begin(path('leaf'), 'one', Date.now(), 'claude-sonnet');
          await plugin.mutate(() => plugin.repo.updateNote(path('empty'), { status: 'error', lastError: '〔失敗〕' }));
          view.selectionState.applySelectionChange(view.selection.toggleMultiSelect()); view.selectionState.applySelectionChange(view.selection.setChecked('guess', true)); })()`);
        await quiet();
        const near = await evaluate(SHOWN);
        assert.ok(near.includes(mapView === 'all' ? '.vam-card-error-report' : '.vam-status'), near.join());
        if (mapView === 'levels') assert.ok(near.includes('.vam-level-check'), near.join());
        await evaluate(`(() => { const { view } = app.workspace.activeLeaf; view.mapCamera.zoomBy(0.4 / view.map.viewport.zoom); })()`);
        await quiet();
        const stay = ['.vam-card-title', '.vam-level-title', '.vam-depth-sheets', '.vam-done-glow', '.vam-change-tag', '.vam-proof-tag'];
        assert.deepEqual((await evaluate(SHOWN)).filter(name => !stay.includes(name)), []);
      });
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });
