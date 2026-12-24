// 圖例 at the bottom left of the map (experiences/visual-map/map-legend.ts): what the sheets and the frame colours mean, and when it opens by itself.
const assert = require('node:assert/strict');
const test = require('node:test');
const { load, obsidian } = require('./support.cjs');
const dom = require('./support-dom.cjs');

/** A map view's canvas with one card, a fake clock and a hand-driven MutationObserver. */
function legendHarness({ seen = 0, depth = '1', cardAt = { left: 600, top: 100, right: 800, bottom: 160 } } = {}) {
  const timers = [], watchers = [], levelCards = [];
  class Watch { constructor(run) { this.run = run; this.on = true; watchers.push(this); } observe() {} disconnect() { this.on = false; } }
  const { MapLegend, LEGEND_MARKS, legendFits } = load('experiences/visual-map/map-legend.ts', { obsidian: { ...obsidian, Modal: dom.makeModal(), setIcon: () => {} } }, {
    setTimeout: run => timers.push(run), clearTimeout: id => { timers[id - 1] = null; }
  });
  const plugin = { settings: { legendSeen: seen }, saves: 0, async saveSettings() { this.saves += 1; } };
  const legend = new MapLegend(() => plugin);
  const card = { depth, getBoundingClientRect: () => cardAt };
  let cards = [card], zoomLeft = null;
  const stage = { ownerDocument: { defaultView: { MutationObserver: Watch } }, querySelector: () => (Number(card.depth) > 0 ? card : null), querySelectorAll: () => cards };
  const canvas = { querySelector: name => (name === '.vam-stage' ? stage : name === '.vam-zoom-controls' && zoomLeft !== null ? { getBoundingClientRect: () => ({ left: zoomLeft, top: 650, right: 988, bottom: 690 }) } : null), toggleClass() {}, style: { setProperty() {} }, querySelectorAll: name => (name.includes('.vam-level-card') ? levelCards : []), getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 700 }) };
  let trust = 0, root;
  const at = () => {
    const [y, x] = root.dataset.corner.split('-');
    return { left: x === 'left' ? 12 : 670, right: x === 'left' ? 330 : 988, top: y === 'top' ? 12 : 500, bottom: y === 'top' ? 172 : 660 };
  };
  const mount = () => {
    const controls = dom.element('div');
    const create = controls.createDiv.bind(controls);
    controls.createDiv = options => {
      root = create(options);
      return Object.assign(root, { closest: () => canvas, isConnected: true, offsetParent: canvas, getBoundingClientRect: at });
    };
    legend.mount(controls, () => (trust += 1));
  };
  mount();
  const settle = () => { for (let i = 0; i < timers.length; i++) { const run = timers[i]; timers[i] = null; run?.(); } };
  return {
    plugin, card, LEGEND_MARKS, legendFits, mount, settle,
    moved: () => { watchers.filter(w => w.on).forEach(w => w.run()); settle(); },
    text: () => dom.texts(root).filter(Boolean).join(' '),
key: key => { let stopped = false; root.fire('keydown', { key, stopPropagation() { stopped = true; } }); return stopped; },
    press: name => dom.findAll(root, item => item.tag === 'button' && (item.text ?? '').startsWith(name) || item.attrs?.['aria-label'] === name)[0].click(),
    keepOff: box => legend.keepOff(box && { getBoundingClientRect: () => box }),
    /** 逐層看 draws a card at `box` and the map's own steps back; with none, the map's own card is back, at `own`. */
    view: (box, own = cardAt) => {
      levelCards.splice(0, 9, ...(box ? [{ getBoundingClientRect: () => box }] : []));
      card.depth = box ? '0' : depth;
      cards = box ? [] : [{ getBoundingClientRect: () => own }];
      mount();
      settle();
    },
    zoomFrom: left => { zoomLeft = left; mount(); },
    low: () => root.hasClass('is-low'),
    trust: () => trust,
    corner: () => root.dataset.corner
  };
}

test('it opens by itself once a card has more than a summary, and says both marks', () => {
  const h = legendHarness({ depth: '0' });
  h.settle();
  assert.equal(h.text(), 'Legend', 'only a small button while there is nothing to explain');
  h.card.depth = '1';
  h.moved();
  assert.match(h.text(), /Summary only.*Has text.*Full research.*Low.*Medium.*High/);
  h.press('How to raise trust');
  assert.equal(h.trust(), 1, 'the window with everything else');
});

test('closed once, it stays a button on every map and after a restart; a new kind of mark opens it once more', () => {
  const h = legendHarness();
  h.settle();
  h.press('Close');
  assert.equal(h.text(), 'Legend');
  assert.equal(h.plugin.settings.legendSeen, h.LEGEND_MARKS);
  assert.equal(h.plugin.saves, 1);
  h.mount();
  h.moved();
  h.settle();
  assert.equal(h.text(), 'Legend');
  h.press('Legend');
  assert.match(h.text(), /Summary only/, 'a press brings it back');
  h.mount();
  assert.match(h.text(), /Summary only/, 'and a redraw of the map leaves it open');
  const again = legendHarness({ seen: h.LEGEND_MARKS - 1 });
  again.settle();
  assert.match(again.text(), /Summary only/);
});

test('Esc in the open panel closes the panel alone; on the closed button it is the map\'s', () => {
  const h = legendHarness();
  h.settle();
  assert.equal(h.key('Escape'), true);
  assert.equal(h.text(), 'Legend');
  assert.equal(h.key('Escape'), false);
});

test('it opens in the first corner that is free, and waits for the map to move when there is none', () => {
  const h = legendHarness({ cardAt: { left: 200, top: 520, right: 400, bottom: 600 } });
  h.settle();
  assert.match(h.text(), /Summary only/);
  assert.equal(h.corner(), 'bottom-right', 'the bottom left was taken');
  h.press('Close');
  assert.equal(h.corner(), 'bottom-left', 'the button stands where it always stands');
  const everywhere = { left: 0, top: 0, right: 1000, bottom: 700 };
  const full = legendHarness({ cardAt: everywhere });
  full.settle();
  assert.equal(full.text(), 'Legend');
  assert.equal(full.corner(), 'bottom-left');
  assert.equal(full.plugin.settings.legendSeen, 0, 'not counted as seen');
  Object.assign(everywhere, { left: 500, bottom: 200 });
  full.moved();
  assert.match(full.text(), /Summary only/);
  const canvas = { left: 0, top: 0, right: 300, bottom: 700 };
  assert.equal(h.legendFits({ left: 12, top: 500, right: 330, bottom: 660 }, canvas, []), false, 'nor where the pane is too narrow for it');
});

test('it steps back to its button from under a list of suggested cards, and comes back when the list goes; asked for, it stays', () => {
  const h = legendHarness();
  h.settle();
  h.keepOff({ left: 600, top: 100, right: 800, bottom: 300 });
  assert.match(h.text(), /Summary only/, 'a list elsewhere does not touch it');
  const over = { left: 200, top: 300, right: 500, bottom: 690 };
  h.keepOff(over);
  assert.equal(h.text(), 'Legend');
  assert.equal(h.plugin.settings.legendSeen, 0, 'not counted as closed');
  h.keepOff(over);
  assert.equal(h.text(), 'Legend');
  h.keepOff(null);
  assert.match(h.text(), /Summary only/);
  h.keepOff(over);
  h.press('Legend');
  h.keepOff(over);
  assert.match(h.text(), /Summary only/);
});

test('opened by itself, it leaves a card that the other view draws under it, there and back; asked for, it stays', () => {
  const left = { left: 300, top: 600, right: 500, bottom: 650 };
  const right = { left: 700, top: 600, right: 900, bottom: 650 };
  const opened = legendHarness({ cardAt: left });
  opened.settle();
  assert.equal(opened.corner(), 'bottom-right');
  opened.view(right);
  assert.equal(opened.text(), 'Legend', 'nothing to explain there: the button');
  opened.view(null, right);
  assert.equal(opened.corner(), 'bottom-left');
  assert.match(opened.text(), /Summary only/);
  opened.view({ left: 400, top: 100, right: 500, bottom: 150 });
  assert.match(opened.text(), /Summary only/, 'nothing under it: it stays');
  opened.view(null, left);
  assert.equal(opened.corner(), 'bottom-right', 'back over a card of the map: another corner');
  opened.view(null, right);
  assert.equal(opened.corner(), 'bottom-right', 'the same view, moved under it: it does not jump');
  const asked = legendHarness({ depth: '0' });
  asked.settle();
  asked.press('Legend');
  asked.view(left);
  assert.match(asked.text(), /Summary only/);
});

test('the button stands beside the zoom bar where there is room, above it where there is none', () => {
  const h = legendHarness({ depth: '0' });
  h.zoomFrom(400);
  assert.equal(h.low(), true);
  h.zoomFrom(335);
  assert.equal(h.low(), false);
  h.zoomFrom(400);
  h.press('Legend');
  assert.equal(h.low(), false, 'open it is wider and keeps its place above');
});
