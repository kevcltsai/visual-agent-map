// Beginner tips, step 1a: after the first map is made, one sentence and a ring on the first card. When it starts, what ends it, that
// it is remembered from the moment it shows, and that the ring leaves the card's own border, outline and box-shadow alone.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support.cjs');
const dom = require('./support-dom.cjs');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const guide = S.load('tests/fixtures/entries/first-card-guide.ts');
const mod = guide;
const ringMod = S.load('experiences/visual-map/first-card-ring.ts');
const fresh = () => guide.normalizeBeginnerGuide(undefined);

test('rule: only for a reply that made every card of the map, not seen before, tips on', () => {
  const shows = (state, created, mapNodeIds) => guide.showFirstCardGuide(state, { created, mapNodeIds });
  assert.equal(shows(fresh(), ['a', 'b'], ['a', 'b']), true);
  assert.equal(shows(fresh(), ['a'], ['a']), true, 'one card is a first map too');
  assert.equal(shows(fresh(), ['a', 'gone'], ['a']), true, 'a card made and removed in the same reply does not matter');
  assert.equal(shows(fresh(), ['b'], ['a', 'b']), false, 'the map had a card');
  assert.equal(shows(fresh(), [], []), false, 'nothing was made');
  assert.equal(shows({ ...fresh(), off: true }, ['a'], ['a']), false, 'the switch is off');
  const seen = fresh(); seen.seen.ring = true; assert.equal(shows(seen, ['a'], ['a']), false, 'shown once already');
});

// `closest` over the stand-in's parents: enough for the class selectors the guide asks for.
const withClosest = el => { el.closest = selector => { let at = el; while (at && !dom.hasCls(at, selector.slice(1))) at = at.parent; return at ?? null; }; return el; };
const setup = ({ off = false, ring = false, selecting = false, nodes = ['r', 'c'] } = {}) => {
  const viewEl = withClosest(dom.element('div', 'vam-view'));
  const make = (parent, cls, tag = 'div') => withClosest(parent.createEl(tag, { cls }));
  const chat = make(viewEl, 'vam-map-chat'); const log = make(chat, 'vam-map-chat-log'); const input = make(chat, 'vam-map-chat-input', 'textarea');
  const canvas = make(viewEl, 'vam-canvas'); const viewport = make(canvas, 'vam-viewport');
  const cards = nodes.map(id => { const card = make(viewport, 'vam-node'); card.dataset.nodeId = id; return card; });
  const controls = make(canvas, 'vam-canvas-controls'); controls.parentElement = canvas; const zoom = make(controls, 'vam-zoom-controls');
  let saves = 0;
  const plugin = { settings: { beginnerGuide: { ...fresh(), off, seen: { example: true, ring, ready: false } } }, saveSettings: async () => { saves++; } };
  const session = { map: { id: 'm', nodes: nodes.map(id => ({ id })) }, ringedCardId: null };
  const state = { selecting };
  const first = new mod.FirstCardGuide({ plugin: () => plugin, session: () => session, selecting: () => state.selecting, canvasControlsEl: () => controls });
  const tip = () => dom.find(controls, i => dom.hasCls(i, 'vam-first-card-tip')); const rings = () => dom.findAll(viewEl, i => dom.hasCls(i, 'vam-first-card-ring'));
  return { viewEl, log, input, canvas, viewport, cards, controls, zoom, plugin, session, state, first, tip, rings, saves: () => saves, use: (type, target, extra = {}) => viewEl.fire(type, { type, target, ...extra }) };
};
const shown = options => { const h = setup(options); h.first.arm(['r', 'c'], 'r'); return h; };
const gone = (h, why) => { assert.equal(h.tip(), undefined, why); assert.equal(h.rings().length, 0, why); assert.equal(h.session.ringedCardId, null, why); assert.equal(h.canvas.hasClass('has-first-card-tip'), false, why); assert.equal(Object.values(h.viewEl.listeners).flat().length, 0, `${why}: no listener stays`); };

test('it shows one sentence and one ring on the first card, and is saved as seen at that moment', () => {
  const h = shown();
  assert.match(dom.texts(h.tip()).join(' '), /^Start with the highlighted card\. To go further, type in the chat box on the left\. ✕$/);
  assert.equal(h.rings().length, 1); assert.equal(h.rings()[0].parent, h.cards[0]); assert.equal(h.rings()[0].attrs['aria-hidden'], 'true');
  assert.equal(h.plugin.settings.beginnerGuide.seen.ring, true); assert.equal(h.plugin.settings.beginnerGuide.seen.example, true, 'the other marks are kept'); assert.equal(h.saves(), 1);
  assert.equal(h.canvas.hasClass('has-first-card-tip'), true, 'the gesture hint is hidden meanwhile: one tip at a time');
  h.first.draw(); h.first.draw(); assert.equal(dom.findAll(h.controls, i => dom.hasCls(i, 'vam-first-card-tip')).length, 1, 'a repaint draws it again, never twice');
  h.first.clear(); h.first.arm(['r', 'c'], 'r'); gone(h, 'never a second time');
});

test('it does not start: switch off, seen, a map that had cards, topic selection mode', () => {
  for (const options of [{ off: true }, { ring: true }, { nodes: ['r', 'c', 'old'] }, { selecting: true }]) { const h = shown(options); gone(h, JSON.stringify(options)); assert.equal(h.saves(), 0); }
});

test('each thing the user does next ends it', () => {
  const ends = {
    'a press on a card': h => h.use('pointerdown', h.cards[1]), 'a press on the empty canvas (also the start of a pan)': h => h.use('pointerdown', h.viewport), 'a wheel zoom or pan': h => h.use('wheel', h.viewport),
    'a zoom button': h => h.use('pointerdown', h.zoom), 'a key on the canvas': h => h.use('keydown', h.viewport, { key: 'ArrowRight' }), 'a press in the message field': h => h.use('pointerdown', h.input), 'typing a message': h => h.use('input', h.input),
    'the close key': h => dom.byLabel(h.controls, 'Dismiss this tip').click(), 'turning the switch off': () => guide.closeTipsOnScreen(), 'leaving the map': h => h.first.clear(),
    'another map in the same view': h => { h.session.map = { id: 'other', nodes: [] }; h.first.draw(); }, 'topic selection mode': h => { h.state.selecting = true; h.first.draw(); }
  };
  for (const [why, act] of Object.entries(ends)) { const h = shown(); assert.ok(h.tip(), why); act(h); gone(h, why); }
  assert.equal(guide.tipsOnScreen.size, 0);
});

test('what is not the user moving on keeps it: reading the reply, a bare modifier or Tab, the focus the panel moves itself', () => {
  const h = shown();
  for (const [type, target, extra] of [['pointerdown', h.log], ['wheel', h.log], ['keydown', h.log, { key: 'PageDown' }], ['keydown', h.viewport, { key: 'Shift' }], ['keydown', h.viewport, { key: 'Tab' }], ['focus', h.input], ['focusin', h.input]]) { h.use(type, target, extra); assert.ok(h.tip(), `${type} ${extra?.key ?? ''}`); }
  assert.equal(h.rings().length, 1); h.first.clear();
});

test('a chat window laid over the canvas does not cover the sentence', () => {
  const h = setup(); h.viewEl.querySelector = selector => selector === '.vam-map-chat.is-overlay' ? { getBoundingClientRect: () => ({ right: 320 }) } : null; h.controls.getBoundingClientRect = () => ({ left: 28 });
  h.first.arm(['r', 'c'], 'r'); assert.equal(h.tip().style.left, '304px'); assert.equal(h.tip().style.right, '12px'); h.first.clear();
});

test('the ring is painted once per card and is told apart from the sentence', () => {
  const card = dom.element('div'); ringMod.paintFirstCardRing(card); ringMod.paintFirstCardRing(card);
  assert.equal(card.children.length, 1);
  assert.match(read('experiences/visual-map/card-body.ts'), /ringedCardId === node\.id\) paintFirstCardRing\(card\)/, 'a repainted card gets it back');
});

test('styles: the ring is its own element and no rule of it touches the card; solid purple, outside the card, no overflow', () => {
  const css = read('styles.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]*vam-first-card-ring[^{}]*)\{([^}]*)\}/g)];
  assert.equal(rules.length, 2, 'light and dark');
  for (const [, selector] of rules) assert.match(selector.trim(), /^(?:\.theme-dark )?\.vam-view \.vam-first-card-ring$/, 'only the ring element');
  assert.match(rules[0][2], /outline: calc\(2px [^;]*solid #7c5ce6;/); assert.match(rules[0][2], /outline-offset: calc\(8px /); assert.match(rules[0][2], /pointer-events: none/); assert.match(rules[0][2], /inset: 0;/, 'nothing hangs out of the card box: card-fit.ts measures scrollHeight');
  assert.doesNotMatch(rules.map(r => r[2]).join(), /box-shadow|border(?!-radius)|dashed/);
});

test('the tip never sends, asks an AI or shows a money amount', () => {
  for (const file of ['experiences/visual-map/first-card-guide.ts', 'experiences/visual-map/first-card-ring.ts']) assert.doesNotMatch(read(file).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, ''), /send|\.repo\b|vault|mapChat|\$\s?\d/i, file);
});
