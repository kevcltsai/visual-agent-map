// A turn of the wheel on a big map: what it writes, where, and when (counter-zoom.ts, map-camera.ts, card-fit.ts).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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
