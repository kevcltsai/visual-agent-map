// map-images P4a: a card shows a fixed-height cover frame from the first local image; remote, missing or unresolved
// covers add no frame and no error; images load lazily through a view-owned observer that is disconnected on redraw and close.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sawHeights } = require('./support-heights.cjs');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support.cjs');
const replay = require('./support-replay.cjs');
const dom = require('./support-dom.cjs');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const observers = [];
class FakeObserver {
  constructor(callback) { this.callback = callback; this.observed = new Set(); this.disconnected = 0; observers.push(this); }
  observe(el) { this.observed.add(el); }
  unobserve(el) { this.observed.delete(el); }
  disconnect() { this.disconnected++; this.observed.clear(); }
}
const errors = [];
const framesDue = [];
const nextFrame = () => { for (const run of framesDue.splice(0)) run(); };
const { VisualAgentMapView } = replay.load(
  'experiences/visual-map/view.ts',
  { obsidian: { ...S.obsidian, Component: class {}, MarkdownRenderChild: class {} } },
  {
    window: { setTimeout, clearTimeout, requestAnimationFrame: run => framesDue.push(run) }, CSS: { escape: s => s }, IntersectionObserver: FakeObserver,
    createDiv: o => dom.element('div', o), createEl: (tag, o) => dom.element(tag, o),
    console: { ...console, error: (...a) => errors.push(a), warn: (...a) => errors.push(a) }
  }
);
const files = new Set(['img/a.png', 'img/b.jpg', 'img/tall.png', 'img/bad.png', 'img/redraw.png', 'img/share-ring.png']);
const make = (cache, extra = {}) => {
  const note = new S.obsidian.TFile('Topics/n.md');
  const view = Object.assign(Object.create(VisualAgentMapView.prototype), {
    app: {
      vault: {
        getAbstractFileByPath: p => (p === note.path ? note : files.has(p) ? new S.obsidian.TFile(p) : null),
        getResourcePath: f => `app://res/${f.path}`
      },
      metadataCache: {
        getFileCache: () => cache,
        getFirstLinkpathDest: link => (files.has(link) ? new S.obsidian.TFile(link) : null)
      }
    },
    selection: new (S.load('experiences/visual-map/topic-selection.ts').TopicSelection)(),
    coverObserver: null, coverGeneration: 0, coverPending: new WeakSet(), ...extra
  });
  // A view that has drawn no cards (the constructor did not run).
  view.mapCanvas.cardEls = undefined;
  return view;
};
const card = () => { const c = dom.element('div'); c.createEl('h3', { cls: 'vam-card-title' }); c.createEl('p', { cls: 'vam-card-summary' }); return c; };
const frames = c => dom.findAll(c, i => dom.hasCls(i, 'vam-card-cover'));
const withGet = el => Object.assign(el, { getAttribute(name) { return this.attrs[name] ?? null; } });
const imgs = c => dom.findAll(c, i => i.tag === 'img').map(withGet);
const before = () => { observers.length = 0; errors.length = 0; framesDue.length = 0; };

test('a local embedded image gives one decorative lazy frame placed before the title', () => {
  before();
  const view = make({ frontmatter: { 'topic-cover': '[[img/a.png]]' } }), c = card();
  view.cardCoverLayer.paintCover(c, 'Topics/n.md');
  assert.equal(frames(c).length, 1);
  assert.equal(c.children[0], frames(c)[0], 'the frame comes before the title and summary');
  const [img] = imgs(c);
  assert.equal(img.attrs.alt, '');
  assert.equal(img.attrs['data-src'], 'app://res/img/a.png');
  assert.equal(img.attrs.loading, 'lazy');
  assert.equal(img.attrs.decoding, 'async');
  assert.equal(img.attrs.src, undefined, 'no src until the frame is in view');
  assert.ok(observers[0].observed.has(img));
  observers[0].callback([{ target: img, isIntersecting: false }]);
  assert.equal(img.attrs.src, undefined);
  observers[0].callback([{ target: img, isIntersecting: true }]);
  assert.equal(img.attrs.src, 'app://res/img/a.png');
  assert.ok(!observers[0].observed.has(img), 'a loaded image is no longer observed');
});

test('topic-cover wins over the embed, and painting again replaces the frame', () => {
  before();
  const view = make({ frontmatter: { 'topic-cover': '[[img/b.jpg]]' }, embeds: [{ link: 'img/a.png' }] }), c = card();
  view.cardCoverLayer.paintCover(c, 'Topics/n.md');
  view.cardCoverLayer.paintCover(c, 'Topics/n.md');
  assert.equal(frames(c).length, 1);
  assert.equal(imgs(c)[0].attrs['data-src'], 'app://res/img/b.jpg');
});

test('obsolete cover callbacks cannot load, remove or resize a replacement cover', () => {
  before();
  const view = make({ frontmatter: { 'topic-cover': '[[img/redraw.png]]' } });
  const c = card();
  let resized = 0;
  view.cardCoverLayer.afterCoverSized = () => { resized++; };
  view.cardCoverLayer.paintCover(c, 'Topics/n.md');
  const [old] = imgs(c), observer = observers[0];
  view.cardCoverLayer.paintCover(c, 'Topics/n.md');
  const [fresh] = imgs(c);
  observer.callback([{ target: old, isIntersecting: true }]);
  assert.equal(old.attrs.src, undefined, 'queued observation of a replaced cover is ignored');
  old.naturalWidth = 400; old.naturalHeight = 200;
  old.fire('load'); old.fire('error');
  assert.equal(resized, 0);
  assert.equal(imgs(c)[0], fresh);
  observer.callback([{ target: fresh, isIntersecting: true }]);
  assert.equal(fresh.attrs.src, 'app://res/img/redraw.png');
  view.cardCoverLayer.releaseCovers();
  view.cardCoverLayer.paintCover(c, 'Topics/n.md');
  const [newest] = imgs(c);
  observer.callback([{ target: newest, isIntersecting: true }]);
  assert.equal(newest.attrs.src, undefined, 'an old observer cannot load a new generation');
  fresh.naturalWidth = 400; fresh.naturalHeight = 200;
  fresh.fire('load'); fresh.fire('error');
  assert.equal(resized, 0);
  assert.equal(imgs(c)[0], newest);
  view.cardCoverLayer.releaseCardCover(c);
  assert.equal(observers[1].observed.has(newest), false);
  observers[1].callback([{ target: newest, isIntersecting: true }]);
  assert.equal(newest.attrs.src, undefined, 'a replaced card has no pending observer');
});

test('counterexample 1: a cover file that does not exist adds no frame, no image and no console error', () => {
  before();
  // A declared topic-cover that is missing shows a placeholder instead (V3.3 P1.2, next test).
  for (const cache of [{ embeds: [{ link: 'gone.png' }] }, null, undefined]) {
    const c = card(), count = c.children.length;
    make(cache).cardCoverLayer.paintCover(c, 'Topics/n.md');
    assert.equal(frames(c).length, 0);
    assert.equal(c.children.length, count, 'the card is as it was');
  }
  assert.equal(errors.length, 0);
});

test('counterexample 1b: a lookup that throws, or a missing note file, leaves the card alone', () => {
  before();
  const view = make({ frontmatter: { 'topic-cover': '[[img/a.png]]' } });
  view.app.metadataCache.getFileCache = () => { throw new Error('boom'); };
  const c = card();
  view.cardCoverLayer.paintCover(c, 'Topics/n.md');
  make({ frontmatter: { 'topic-cover': '[[img/a.png]]' } }).cardCoverLayer.paintCover(c, 'Topics/other.md');
  assert.equal(frames(c).length, 0);
  assert.equal(errors.length, 0);
});

test('counterexample 2: a URL cover or URL embed builds no img', () => {
  before();
  for (const cache of [
    { frontmatter: { 'topic-cover': 'https://example.com/x.png' } },
    { embeds: [{ link: 'https://example.com/x.png' }, { link: 'http://a/b.png' }] },
    { frontmatter: { 'topic-cover': 'none' }, embeds: [{ link: 'img/a.png' }] }
  ]) {
    const c = card();
    make(cache).cardCoverLayer.paintCover(c, 'Topics/n.md');
    assert.equal(imgs(c).length, 0);
    assert.equal(frames(c).length, 0);
  }
});

test('V3.3 P1.2: a declared topic-cover whose file is missing leaves a dashed placeholder naming the file, before the title, with no img', () => {
  before();
  const c = card();
  const view = make({ frontmatter: { 'topic-cover': '[[pics/gone.png]]' }, embeds: [{ link: 'img/a.png' }] });
  view.cardCoverLayer.paintCover(c, 'Topics/n.md');
  const [frame] = frames(c);
  assert.ok(frame && dom.hasCls(frame, 'is-missing'), 'a missing-picture placeholder');
  assert.equal(c.children[0], frame, 'in the cover place, before the title');
  assert.ok(dom.texts(frame).join(' ').includes('gone.png'), dom.texts(frame).join(' '));
  assert.equal(imgs(c).length, 0, 'nothing to load');
  view.cardCoverLayer.paintCover(c, 'Topics/n.md');
  assert.equal(frames(c).length, 1, 'painting again replaces the placeholder');
  assert.equal(errors.length, 0);
});

test('V3.3 P1.2: an image that fails to load becomes the same placeholder (file name, no img) and is no longer a pending cover', () => {
  before();
  const c = card();
  make({ frontmatter: { 'topic-cover': '[[img/a.png]]' } }).cardCoverLayer.paintCover(c, 'Topics/n.md');
  imgs(c)[0].fire('error');
  const [frame] = frames(c);
  assert.equal(frames(c).length, 1);
  assert.ok(dom.hasCls(frame, 'is-missing'));
  assert.ok(dom.texts(frame).join(' ').includes('a.png'), dom.texts(frame).join(' '));
  assert.equal(imgs(c).length, 0);
  assert.equal(errors.length, 0);
});

test('counterexample 3: releasing covers (redraw or close) disconnects the observer', () => {
  before();
  const view = make({ frontmatter: { 'topic-cover': '[[img/a.png]]' } });
  view.cardCoverLayer.paintCover(card(), 'Topics/n.md');
  const observer = observers[0];
  view.cardCoverLayer.releaseCovers();
  assert.equal(observer.disconnected, 1);
  assert.equal(view.cardCoverLayer.coverObserver, null);
  view.cardCoverLayer.releaseCovers();
  view.cardCoverLayer.paintCover(card(), 'Topics/n.md');
  assert.equal(observers.length, 2, 'a new observer after a release');
  const source = read('experiences/visual-map/view.ts');
  const render = source.match(/this\.mapCanvas\.cardEls\.clear\(\);[\s\S]{0,80}/)[0];
  assert.ok(source.includes('this.cardCoverLayer.releaseCovers();'), 'render and close call releaseCovers');
  assert.ok((source.match(/this\.cardCoverLayer\.releaseCovers\(\)/g) ?? []).length >= 2, render);
  const close = source.match(/async onClose\(\)[\s\S]*?\n  }\n/)[0];
  assert.match(close, /this\.cardCoverLayer\.releaseCovers\(\)/);
});

test('without IntersectionObserver the image loads at once', () => {
  before();
  const c = card(), view = make({ frontmatter: { 'topic-cover': '[[img/a.png]]' } });
  const saved = globalThis.IntersectionObserver;
  // The view module reads its own global; the stand-in context has none after removal.
  const { VisualAgentMapView: Plain } = replay.load('experiences/visual-map/view.ts', { obsidian: { ...S.obsidian, Component: class {}, MarkdownRenderChild: class {} } }, { window: { setTimeout, clearTimeout }, CSS: { escape: s => s }, createDiv: o => dom.element('div', o), createEl: (tag, o) => dom.element(tag, o) });
  Object.setPrototypeOf(view, Plain.prototype);
  view.cardCoverLayer.paintCover(c, 'Topics/n.md');
  assert.equal(imgs(c)[0].attrs.src, 'app://res/img/a.png');
  globalThis.IntersectionObserver = saved;
});

test('renderNode paints the cover before the title; the colour call is untouched', () => {
  const source = read('experiences/visual-map/view.ts');
  const body = source.match(/private renderNode\([\s\S]*?\n  }\n/)[0];
  assert.match(body, /this\.cardCoverLayer\.paintCover\(card, node\.path\)/);
  assert.ok(body.indexOf('this.cardCoverLayer.paintCover(') < body.indexOf('cls: "vam-card-title"'));
  assert.ok(body.includes('this.cardMarks.paintCardColor('));
  assert.match(source, /\.on\("changed"/);
});

test('the frame shows the whole picture: 96px placeholder, then the picture ratio, never object-fit cover', () => {
  const css = read('styles.css');
  const frame = css.split('\n').find(line => line.startsWith('.vam-card-cover {'));
  assert.ok(frame);
  assert.match(frame, /height: 96px/, 'placeholder before the picture is measured');
  const sized = css.split('\n').find(line => line.startsWith('.vam-card-cover.is-sized'));
  assert.match(sized, /height: auto/);
  const image = css.split('\n').find(line => line.startsWith('.vam-card-cover img'));
  assert.match(image, /object-fit: contain/);
  assert.doesNotMatch(css.split('\n').filter(l => l.includes('.vam-card-cover')).join('\n'), /object-fit: cover/);
});

test('coverFrameRatio: portrait, landscape and square keep their shape; a very tall picture is held at 1.5x the width', () => {
  const { coverFrameRatio, COVER_MAX_HEIGHT_RATIO } = S.load('experiences/visual-map/view.ts', { obsidian: { ...S.obsidian, Component: class {}, MarkdownRenderChild: class {} } }, { window: { setTimeout, clearTimeout }, CSS: { escape: s => s } });
  assert.equal(COVER_MAX_HEIGHT_RATIO, 1.5);
  assert.equal(coverFrameRatio(300, 100), 3);
  assert.equal(coverFrameRatio(100, 100), 1);
  assert.equal(coverFrameRatio(200, 300), 2 / 3);
  assert.equal(coverFrameRatio(100, 1000), 2 / 3, 'taller than 1.5x is capped');
  for (const bad of [[0, 10], [10, 0], [NaN, 10], [-1, 5]]) assert.equal(coverFrameRatio(...bad), null);
});

test('a loaded picture sizes its frame once and relays the card out once; a redraw sizes at once from the remembered shape', () => {
  before();
  const view = make({ frontmatter: { 'topic-cover': '[[img/b.jpg]]' } });
  const calls = [];
  view.cardFit.fitKindShape = (c, k) => calls.push(['fit', k]);
  Object.assign(view, { map: { nodes: [] } }); view.edgeLayer.drawEdges = () => calls.push(['edges']);
  view.cardContext.topicKindOf = () => 'topic';
  const c = card();
  c.dataset.nodeId = 'n1';
  view.cardCoverLayer.paintCover(c, 'Topics/n.md');
  const frame = frames(c)[0], img = imgs(c)[0];
  assert.equal(frame.style['aspect-ratio'], undefined, 'unknown shape: placeholder');
  img.naturalWidth = 200; img.naturalHeight = 1000;
  img.fire('load');
  img.fire('load');
  nextFrame();
  assert.equal(frame.style['aspect-ratio'], String(2 / 3));
  assert.ok(frame.classes.includes('is-sized'));
  assert.deepEqual(calls, [['fit', 'topic'], ['edges']], 'one relayout and one edge redraw, not two');
  const again = card();
  view.cardCoverLayer.paintCover(again, 'Topics/n.md');
  assert.equal(frames(again)[0].style['aspect-ratio'], String(2 / 3), 'a redraw does not jump');
});

test('counterexample: a picture that cannot be measured keeps the placeholder and does not relayout', () => {
  before();
  const view = make({ frontmatter: { 'topic-cover': '[[img/a.png]]' } });
  const calls = [];
  view.cardFit.fitKindShape = () => calls.push('fit');
  Object.assign(view, { map: { nodes: [] } }); view.edgeLayer.drawEdges = () => calls.push('edges');
  view.cardContext.topicKindOf = () => 'topic';
  const c = card();
  c.dataset.nodeId = 'n1';
  view.cardCoverLayer.paintCover(c, 'Topics/n.md');
  imgs(c)[0].naturalWidth = 0; imgs(c)[0].naturalHeight = 0;
  imgs(c)[0].fire('load');
  nextFrame();
  assert.equal(frames(c)[0].style['aspect-ratio'], undefined);
  assert.deepEqual(calls, []);
});

// ---- cover frame: the card shows only the framed part of the picture (a mask, not a cropped file) -----------------------
// Card editor 01 display rule: the cover box is D (content width) wide and as tall as the mask window, so a frame changes
// the box's height only (hiding the top or bottom), never its width.
test('coverFrameRatio with a frame: D wide and as tall as the region, capped like the whole picture', () => {
  const { coverFrameRatio } = S.load('experiences/visual-map/view.ts', { obsidian: { ...S.obsidian, Component: class {}, MarkdownRenderChild: class {} } }, { window: { setTimeout, clearTimeout }, CSS: { escape: s => s } });
  // The Rewire case: a 2:3 portrait, a band 100% wide and 1/3 tall -> 2 : 1.
  assert.equal(coverFrameRatio(200, 300, { x: 0, y: 0.4, w: 1, h: 1 / 3 }), 2);
  assert.equal(coverFrameRatio(200, 300, { x: 0, y: 0, w: 1, h: 1 }), 2 / 3, 'the whole picture is the same as no frame');
  assert.equal(coverFrameRatio(100, 100, { x: 0, y: 0, w: 0.1, h: 1 }), 1, 'hiding the sides keeps the height of the picture');
  assert.equal(coverFrameRatio(100, 300, { x: 0, y: 0, w: 0.1, h: 1 }), 2 / 3, 'a very tall region is held at 1.5x the width');
  assert.equal(coverFrameRatio(0, 100, { x: 0, y: 0, w: 1, h: 1 }), null);
});

// Picture shapes are remembered by path for the whole run, so each measured test uses its own picture.
const framed = (frontmatter, link = 'img/a.png') => make({ frontmatter: { 'topic-cover': `[[${link}]]`, ...frontmatter } });
const windows = c => dom.findAll(c, i => dom.hasCls(i, 'vam-card-cover-window'));
const relay = view => {
  view.cardFit.fitKindShape = () => {};
  Object.assign(view, { map: { nodes: [] } }); view.edgeLayer.drawEdges = () => {};
  view.cardContext.topicKindOf = () => 'topic';
  return view;
};

test('a valid frame: the box is D wide and as tall as the region; the window sits at x·D and shows only the region', () => {
  before();
  const view = relay(framed({ 'topic-cover-frame': '0.1 0.4 0.8 0.2' })), c = card();
  c.dataset.nodeId = 'n1';
  view.cardCoverLayer.paintCover(c, 'Topics/n.md');
  const [frame] = frames(c), [img] = imgs(c), [win] = windows(c);
  assert.ok(win, 'a window holds the picture');
  assert.equal(win.children[0], img);
  img.naturalWidth = 400; img.naturalHeight = 300;
  img.fire('load');
  // D wide, 0.2 x 300/400 x D tall.
  assert.equal(frame.style['aspect-ratio'], String(400 / 300 / 0.2));
  assert.equal(win.style.left, `${0.1 * 100}%`, 'the window starts 0.1 D from the left: hiding the left does not move the rest');
  assert.equal(win.style.width, `${0.8 * 100}%`, 'and is 0.8 D wide: the region keeps its scale');
  assert.ok(frame.classes.includes('is-sized') && frame.classes.includes('is-framed'));
  assert.equal(win.style['aspect-ratio'], String((400 * 0.8) / (300 * 0.2)), 'the window keeps the region shape');
  assert.equal(img.style.width, `${100 / 0.8}%`);
  assert.equal(img.style.height, `${100 / 0.2}%`);
  assert.equal(img.style.left, `${(-0.1 / 0.8) * 100}%`);
  assert.equal(img.style.top, `${(-0.4 / 0.2) * 100}%`);
  assert.equal(img.attrs['data-src'], 'app://res/img/a.png', 'the original file is shown as it is');
});

test('a region taller than 1.5 D is scaled down whole to that height, centred on its own place (masked, not cropped, not stretched)', () => {
  before();
  const view = relay(framed({ 'topic-cover-frame': '0 0 0.5 1' }, 'img/tall.png')), c = card();
  c.dataset.nodeId = 'n1';
  view.cardCoverLayer.paintCover(c, 'Topics/n.md');
  const [img] = imgs(c), [win] = windows(c), [frame] = frames(c);
  img.naturalWidth = 100; img.naturalHeight = 400;
  img.fire('load');
  // Unscaled the window would be 0.5 D x 4 D; the cap makes it 1.5 D tall, scale 0.375 -> 0.1875 D wide, centred on 0.25 D.
  assert.equal(frame.style['aspect-ratio'], String(2 / 3));
  assert.equal(win.style.width, `${0.1875 * 100}%`);
  assert.equal(win.style.left, `${0.15625 * 100}%`);
  assert.equal(win.style['aspect-ratio'], String(0.5 / 4), 'the window keeps the region shape');
  assert.equal(img.style.width, '200%', 'the picture inside is scaled with the window, not stretched');
  assert.equal(img.style.height, '100%');
});

test('counter-example: an invalid frame shows the whole picture with no window and no error', () => {
  for (const bad of ['0.1 0.2 0.3', '0 0 1.5 1', '0.8 0 0.5 1', '0 0 0 1', 'x y z w']) {
    before();
    const view = relay(framed({ 'topic-cover-frame': bad }, 'img/bad.png')), c = card();
    c.dataset.nodeId = 'n1';
    view.cardCoverLayer.paintCover(c, 'Topics/n.md');
    assert.equal(frames(c).length, 1, bad);
    assert.equal(windows(c).length, 0, bad);
    const [img] = imgs(c), [frame] = frames(c);
    img.naturalWidth = 200; img.naturalHeight = 300;
    img.fire('load');
    assert.equal(frame.style['aspect-ratio'], String(2 / 3), `${bad}: the whole picture's shape`);
    assert.ok(!frame.classes.includes('is-framed'), bad);
    assert.equal(img.style.width, undefined, bad);
    assert.equal(errors.length, 0);
  }
});

test('counter-example: topic-cover none beats a valid frame (no cover at all)', () => {
  before();
  const c = card();
  make({ frontmatter: { 'topic-cover': 'none', 'topic-cover-frame': '0.1 0.2 0.5 0.5' }, embeds: [{ link: 'img/a.png' }] }).cardCoverLayer.paintCover(c, 'Topics/n.md');
  assert.equal(frames(c).length, 0);
});

test('a framed picture that fails to load becomes the missing-picture placeholder like any cover', () => {
  before();
  const c = card();
  relay(framed({ 'topic-cover-frame': '0.1 0.2 0.5 0.5' })).cardCoverLayer.paintCover(c, 'Topics/n.md');
  imgs(c)[0].fire('error');
  // V3.3 P1.2: the frame becomes the plain missing-picture placeholder (no window, no mask).
  assert.equal(frames(c).length, 1);
  assert.ok(dom.hasCls(frames(c)[0], 'is-missing'));
  assert.equal(dom.findAll(c, i => dom.hasCls(i, 'vam-card-cover-window')).length, 0);
  assert.equal(errors.length, 0);
});

test('a redraw of a framed cover sizes at once from the remembered picture shape', () => {
  before();
  const view = relay(framed({ 'topic-cover-frame': '0 0 0.5 0.5' }, 'img/redraw.png'));
  const c = card();
  c.dataset.nodeId = 'n1';
  view.cardCoverLayer.paintCover(c, 'Topics/n.md');
  imgs(c)[0].naturalWidth = 300; imgs(c)[0].naturalHeight = 100;
  imgs(c)[0].fire('load');
  const again = card();
  view.cardCoverLayer.paintCover(again, 'Topics/n.md');
  assert.equal(frames(again)[0].style['aspect-ratio'], String(6), 'no jump (D wide, half the picture tall)');
  assert.equal(imgs(again)[0].style.width, '200%');
});

test('the stylesheet gives the framed cover a positioned window and uses no CSS variable of its own', () => {
  const lines = read('styles.css').split('\n').filter(l => /\.vam-card-cover/.test(l));
  const text = lines.join('\n');
  assert.match(text, /\.vam-card-cover\.is-framed[^{]*\{[^}]*position: relative/);
  assert.match(text, /\.vam-card-cover-window[^{]*\{[^}]*position: absolute[^}]*overflow: hidden/);
  // Card editor 01: the window is placed by the view (left and width inline), starts at the top of the cover and takes its
  // height from its own aspect-ratio, so a card clipped short cuts it from its bottom and never stretches it.
  const windowRule = lines.find(l => /^\.vam-card-cover-window \{/.test(l));
  assert.match(windowRule, /top: 0/);
  assert.match(windowRule, /height: auto/);
  assert.doesNotMatch(windowRule, /translateX|left: 50%|height: 100%/);
  assert.match(text, /\.vam-card-cover\.is-framed\.is-sized \{[^}]*background: transparent/, 'hidden sides are empty card, not frame colour');
  assert.match(text, /is-framed:not\(\.is-sized\)[^{]*\{[^}]*visibility: hidden/);
});

// map-images P4b: the topic menu turns a topic's cover off or on again as one undoable rewriteNote transaction.
const { begin } = S.load('experiences/visual-map/map-transaction.ts', { obsidian: S.obsidian });
const NOTE = 'Topics/m.md';
async function coverHarness(text, { cache } = {}) {
  const { repo, app, contents } = S.fixture('en', { linkIndex: true });
  await app.vault.create(NOTE, text);
  await app.vault.create('Topics/Map.md', S.core.serializeMap({ id: 'map-u', title: 'map-u', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }));
  const view = make(null);
  view.app = app;
  const read = () => {
    const m = /^---\n([\s\S]*?)\n---/.exec(contents.get(NOTE));
    return /^topic-cover:\s*"?none"?\s*$/m.test(m?.[1] ?? '') ? { 'topic-cover': 'none' } : {};
  };
  app.metadataCache = { getFileCache: () => ({ frontmatter: read() }), getFirstLinkpathDest: () => null };
  Object.assign(view, {
    plugin: { repo }, map: { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, path: 'Topics/Map.md', history: { push() {} },
    
    
  }); Object.assign(view.mapWrite ??= {}, { beginMapTransaction: () => begin({ repo, rebuildDerivedData: async () => {}, onApplied: () => {}, checkConflict: async () => {} }), refreshAfterSavedChange: async () => {} });
  return { view, contents };
}
const TEXT = '---\ntype: topic\ntitle: M\ntopic-color: red\n---\n\nBody line\n';

test('P4b: turning the cover off writes topic-cover none; undo restores the note byte for byte, redo writes it again', async () => {
  const h = await coverHarness(TEXT);
  const entry = await h.view.cardCoverLayer.changeTopicCover({ id: 'm', path: NOTE });
  assert.ok(entry, 'one history entry');
  assert.match(h.contents.get(NOTE), /topic-cover: "?none"?/);
  assert.match(h.contents.get(NOTE), /topic-color: red\ntopic-cover: "none"\n---\n\nBody line\n$/);
  await entry.undo();
  assert.equal(h.contents.get(NOTE), TEXT, 'undo is byte-identical');
  await entry.redo();
  assert.match(h.contents.get(NOTE), /topic-cover: "?none"?/);
  await entry.undo();
  assert.equal(h.contents.get(NOTE), TEXT);
});

test('P4b: turning it back on removes the key; undo of that restores the none line byte for byte', async () => {
  const off = '---\ntype: topic\ntitle: M\ntopic-cover: "none"\n---\n\nBody\n';
  const h = await coverHarness(off);
  const entry = await h.view.cardCoverLayer.changeTopicCover({ id: 'm', path: NOTE });
  assert.doesNotMatch(h.contents.get(NOTE), /topic-cover/);
  await entry.undo();
  assert.equal(h.contents.get(NOTE), off);
});

test('P4b: the topic panel offers the cover toggle, aria-pressed while the cover is off; the topic menu no longer has it', async () => {
  const source = read('experiences/visual-map/view.ts');
  const menu = read('experiences/visual-map/card-menu.ts').match(/\n  fillAddMenu\([\s\S]*?\n  }\n/)[0];
  assert.doesNotMatch(menu, /changeTopicCover|topic_cover/, 'the add menu is for adding topics only');
  // Card settings (2026-11-26): the cover switch sits in the first view of the card window, not in the folded "More" group.
  assert.match(source, /this\.cardCoverLayer\.renderCoverSection\(panel, node\);/, 'the cover switch is in the first view');
  assert.doesNotMatch(source, /this\.cardCoverLayer\.renderCoverSection\((more|look), node\)/, 'not inside the folded group');
  const panelOf = async (text, editable = true) => {
    const h = await coverHarness(text);
    const calls = [];
    h.view.mapQueue.enqueue = fn => fn();
    h.view.cardCoverLayer.changeTopicCover = async node => { calls.push(node.id); return {}; };
    if (!editable) h.view.selection.toggleMultiSelect();
    h.view.map = { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
    const panel = dom.element('div');
    h.view.cardCoverLayer.renderCoverSection(panel, { id: 'm', path: NOTE });
    return { ...h, panel, calls };
  };
  const toggle = panel => dom.findAll(panel, i => i.tag === 'button' && i.attrs['aria-pressed'] !== undefined)[0];
  const on = await panelOf(TEXT);
  assert.equal(toggle(on.panel).attrs['aria-pressed'], 'false', 'cover shown: not pressed');
  toggle(on.panel).click();
  await dom.tick();
  assert.deepEqual(on.calls, ['m'], 'a click runs changeTopicCover for this card');
  assert.equal(toggle(on.panel).attrs['aria-pressed'], 'true', 'the section repaints without closing the panel');
  const off = await panelOf('---\ntype: topic\ntitle: M\ntopic-cover: "none"\n---\n\nBody\n');
  assert.equal(toggle(off.panel).attrs['aria-pressed'], 'true', 'cover off: pressed');
  assert.equal(dom.findAll((await panelOf(TEXT, false)).panel, i => i.tag === 'button').length, 0, 'not editable: no section');
  for (const lang of ['en', 'zh-TW', 'zh-CN']) {
    const text = read(`i18n/${lang}.ts`);
    for (const key of ['ui.topic_cover_off', 'ui.topic_cover']) assert.ok(text.includes(`"${key}"`), `${lang} ${key}`);
  }
});

test('P4b: changeTopicCover refuses a topic that is not editable', async () => {
  const h = await coverHarness(TEXT);
  h.view.selection.toggleMultiSelect();
  assert.equal(await h.view.cardCoverLayer.changeTopicCover({ id: 'm', path: NOTE }), null);
  assert.equal(h.contents.get(NOTE), TEXT);
});

// Obsidian core `.workspace-leaf-content img:not([width])` is (0,2,1) and would cap the width of the oversized picture inside the window.
function specificity(selector) {
  const sel = selector.replace(/:not\(([^)]*)\)/g, ' $1 ');
  const ids = (sel.match(/#[\w-]+/g) || []).length;
  const classes = (sel.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) || []).length;
  const tags = (sel.replace(/\[[^\]]*\]/g, '').match(/(^|[\s>+~])[a-z][\w-]*/gi) || []).length;
  return [ids, classes, tags];
}
const beats = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]; return false; };

test('counter-example: the window picture rule out-specifies Obsidian core img:not([width]) (0,2,1)', () => {
  assert.deepEqual(specificity('.workspace-leaf-content img:not([width])'), [0, 2, 1], 'the helper reads the core rule');
  const rule = read('styles.css').split('\n').find(l => /vam-card-cover-window img \{/.test(l));
  assert.ok(rule, 'rule exists');
  assert.match(rule, /max-width: none/);
  const selector = rule.slice(0, rule.indexOf('{')).trim();
  assert.ok(beats(specificity(selector), [0, 2, 1]), `${selector} -> ${specificity(selector)}`);
});

// Card editor 02: `topic-cover-size` narrows the map card's cover box (centred); the mask stays the same region.
test('picture size: the map card cover is k of the content width, centred, with or without a mask; invalid is full width', () => {
  for (const [frontmatter, width] of [[{ 'topic-cover-size': '0.45' }, '45%'], [{ 'topic-cover-size': 0.5, 'topic-cover-frame': '0.1 0.1 0.5 0.5' }, '50%'], [{ 'topic-cover-size': 'huge' }, undefined], [{}, undefined]]) {
    before();
    const c = card();
    relay(framed(frontmatter)).cardCoverLayer.paintCover(c, 'Topics/n.md');
    const [frame] = frames(c);
    assert.equal(frame.style.width, width, JSON.stringify(frontmatter));
    assert.equal(frame.classes.includes('is-resized'), Boolean(width));
  }
});

// Card editor 03: `topic-cover-position` places the map card's cover once the card is built.
test('picture position: bottom follows the summary, left and right make a picture column with the text beside it; a repaint keeps one row', () => {
  for (const [position, shape] of [['bottom', ['vam-card-title', 'vam-card-summary', 'vam-card-cover']], ['left', ['vam-card-side']], ['right', ['vam-card-side']], ['middle', ['vam-card-cover', 'vam-card-title', 'vam-card-summary']]]) {
    before();
    const view = relay(framed({ 'topic-cover-position': position, 'topic-cover-size': '0.4' }));
    const c = card();
    view.cardCoverLayer.paintCover(c, 'Topics/n.md');
    assert.deepEqual(c.children.map(x => x.cls.split(' ')[0]), shape, position);
    const [frame] = frames(c);
    assert.equal(frame.style.width, '40%', `${position}: the size still applies`);
    assert.equal(frame.classes.includes('is-resized'), position === 'bottom' || position === 'middle', `${position}: centred only on top and bottom`);
    if (position === 'left') {
      view.cardCoverLayer.paintCover(c, 'Topics/n.md');
      assert.equal(dom.findAll(c, i => dom.hasCls(i, 'vam-card-side')).length, 1, 'a repaint does not nest rows');
      const before = c.children.length;
      view.app.metadataCache.getFileCache = () => ({ frontmatter: { 'topic-cover': 'none' } });
      view.cardCoverLayer.paintCover(c, 'Topics/n.md');
      assert.deepEqual(c.children.map(x => x.cls.split(' ')[0]), ['vam-card-title', 'vam-card-summary'], 'cover off: the row is taken apart');
      assert.ok(c.children.length > 0 && before > 0);
    }
  }
  const source = read('experiences/visual-map/view.ts');
  const render = source.match(/private renderNode\([\s\S]*?\n  }\n/)[0];
  assert.ok(render.indexOf('this.cardCoverLayer.arrangeCardCover(card)') > render.indexOf('cls: "vam-card-summary"'), 'renderNode places the cover after the text is built');
});

test('picture position: a side cover with the default size is the full column width (set, not left to the stylesheet)', () => {
  before();
  const c = card();
  relay(framed({ 'topic-cover-position': 'left' })).cardCoverLayer.paintCover(c, 'Topics/n.md');
  assert.equal(frames(c)[0].style.width, '100%');
});

// share-match-map F4: the share snapshot measures ring cards only after their lazy covers are loaded; unmeasured means no heights at all.
const shareView = () => {
  const view = make({ frontmatter: { 'topic-cover': '[[img/share-ring.png]]' } });
  const ids = ['a', 'b'];
  const nodes = ids.map((id, index) => ({ id, path: 'Topics/n.md', parentId: null, x: index * 300, y: 0, collapsed: false }));
  const items = [{ id: 'img', kind: 'annotated-image', path: 'img.png', x: 0, y: 300, w: 400, h: 300,
    anchors: ids.map((id, index) => ({ id: `an${id}`, at: { kind: 'image-2d', x: 0.2 + index * 0.4, y: 0.5 } })),
    relations: ids.map(id => ({ kind: 'related', from: `an${id}`, to: id, ring: true })) }];
  const cardA = card(), cardB = card();
  Object.assign(cardA, { offsetHeight: 96 });
  Object.assign(cardB, { offsetHeight: 200 });
  view.cardCoverLayer.paintCover(cardA, 'Topics/n.md');
  const cover = dom.findAll(cardA, i => dom.hasCls(i, 'vam-card-cover'))[0];
  const img = Object.assign(imgs(cardA)[0], { setAttribute(name, value) { this.attrs[name] = value; } });
  const writes = [];
  Object.assign(view, { map: { version: 1, id: 'm', title: 'M', nodes, canvasItems: items, viewport: { x: 0, y: 0, zoom: 1 } }, path: 'M/Map.md', notes: new Map(), closed: false, plugin: { settings: { previewScale: 120 }, mutate: async work => { writes.push('queue'); await work(); } } });
  Object.assign(view.mapCanvas ??= {}, { cardEls: new Map([['a', cardA], ['b', cardB]]) });
  return { view, cardA, cover, img, writes };
};

test('share snapshot: ring heights are read after the covers load, not while they are 96 px placeholders', async () => {
  before();
  const { view, cardA, cover, img, writes } = shareView();
  assert.equal(view.mapExport.shareSnapshot().ringHeights, undefined, 'a ring card still on its placeholder: no heights at all, not a partial set');
  let done = false;
  const pending = view.mapExport.prepareShare(2000).then(() => { done = true; });
  await Promise.resolve();
  assert.equal(img.attrs.src, 'app://res/img/share-ring.png', 'the lazy picture is told to load now');
  assert.equal(img.loading, 'eager', 'loading="lazy" keeps an off-screen picture from loading even with a src, so the wait would always time out');
  assert.equal(done, false, 'it waits for the picture');
  cover.addClass('is-sized'); cardA.offsetHeight = 425; img.fire('load');
  await pending;
  assert.equal(done, true);
  assert.deepEqual(writes, ['queue'], 'then it waits for the write queue so a tidy the load caused is on the map');
  assert.equal(JSON.stringify([...view.mapExport.shareSnapshot().ringHeights]), JSON.stringify([['a', 425], ['b', 200]]));
});

test('share snapshot: a picture that never arrives times out and writes no ring heights; a failed picture counts as measured', async () => {
  before();
  const slow = shareView();
  const listeners = name => (slow.img.listeners[name] ?? []).length;
  const beforeWait = [listeners('load'), listeners('error')];
  await slow.view.mapExport.prepareShare(30);
  assert.deepEqual([listeners('load'), listeners('error')], beforeWait, 'timeout releases the temporary listeners');
  assert.equal(slow.view.mapExport.shareSnapshot().ringHeights, undefined);
  const failed = shareView();
  const pending = failed.view.mapExport.prepareShare(2000);
  await Promise.resolve();
  failed.img.fire('error');
  await pending;
  assert.equal(JSON.stringify([...failed.view.mapExport.shareSnapshot().ringHeights]), JSON.stringify([['a', 96], ['b', 200]]), 'the error branch removes the frame, its height is final');
});

test('book flicker: a redraw moves the already loaded picture into the new card (no blank lazy reload); a picture not loaded yet is still lazy', () => {
  before();
  files.add('img/flicker.png'); // a picture no other test has measured
  const view = make({ frontmatter: { 'topic-cover': '[[img/flicker.png]]' } });
  view.cardFit.fitKindShape = () => {};
  Object.assign(view, { map: { nodes: [] } }); view.edgeLayer.drawEdges = () => {};
  view.cardContext.topicKindOf = () => 'topic';
  const first = card();
  view.cardCoverLayer.paintCover(first, 'Topics/n.md');
  const img = imgs(first)[0];
  // Not loaded yet: the next card gets its own lazy picture.
  const early = card();
  view.cardCoverLayer.paintCover(early, 'Topics/n.md');
  assert.notEqual(imgs(early)[0], img);
  assert.equal(imgs(early)[0].attrs.src, undefined);
  observers.at(-1).callback([{ target: imgs(early)[0], isIntersecting: true }]);
  const shown = imgs(early)[0];
  Object.assign(shown, { naturalWidth: 300, naturalHeight: 200, complete: true });
  shown.fire('load');
  first.children.length = 0; early.children.length = 0; // the old cards left the page with the redraw
  const again = card();
  view.cardCoverLayer.paintCover(again, 'Topics/n.md');
  assert.equal(imgs(again)[0], shown, 'the same, already decoded picture element is reused');
  assert.equal(shown.attrs.src, 'app://res/img/flicker.png', 'it keeps its source: nothing to load again');
  assert.equal(frames(again)[0].style['aspect-ratio'], String(3 / 2), 'sized at once');
  assert.ok(!observers.some(o => o.observed.has(shown)), 'not waiting for the lazy observer');
});

test('book flicker: two cards showing the same picture each get one of the loaded pictures back on a redraw', () => {
  before();
  files.add('img/shared.png');
  const view = make({ frontmatter: { 'topic-cover': '[[img/shared.png]]' } });
  view.cardFit.fitKindShape = () => {};
  Object.assign(view, { map: { nodes: [] } }); view.edgeLayer.drawEdges = () => {};
  view.cardContext.topicKindOf = () => 'topic';
  const loadedIn = () => { const c = card(); view.cardCoverLayer.paintCover(c, 'Topics/n.md'); const img = imgs(c)[0]; observers.at(-1).callback([{ target: img, isIntersecting: true }]); Object.assign(img, { naturalWidth: 10, naturalHeight: 10, complete: true, isConnected: true }); img.fire('load'); return img; };
  const one = loadedIn(), two = loadedIn();
  one.isConnected = false; two.isConnected = false; // the redraw took both old cards off the page
  const a = card(), b = card();
  view.cardCoverLayer.paintCover(a, 'Topics/n.md');
  imgs(a)[0].isConnected = true;
  view.cardCoverLayer.paintCover(b, 'Topics/n.md');
  assert.deepEqual(new Set([imgs(a)[0], imgs(b)[0]]), new Set([one, two]), 'both cards reuse a loaded picture, none loads again');
});

test('pictures that load in one frame redraw the lines and settle the heights once, for the cards as they are drawn now', () => {
  before();
  const view = make({ frontmatter: { 'topic-cover': '[[img/a.png]]' } });
  const calls = [];
  view.cardFit.fitKindShape = () => calls.push('fit');
  view.edgeLayer.drawEdges = () => calls.push('edges');
  view.cardFit.settleCardHeights = (sized, opened) => calls.push(['settle', [...sized], [...opened.keys()]]);
  view.cardContext.topicKindOf = () => 'topic';
  Object.assign(view, { map: { id: 'm', nodes: [] }, plugin: {} });
  const cards = new Map(['a', 'b', 'c'].map(id => { const c = card(); c.dataset.nodeId = id; c.offsetHeight = 300; return [id, c]; }));
  view.mapCanvas.cardEls = cards;
  sawHeights(view, { a: 100, b: 100, c: 100 });
  view.cardCoverLayer.openingCovers = new Set(['b']);
  for (const each of cards.values()) view.cardCoverLayer.afterCoverSized(each);
  assert.equal(view.cardFit.heights.seenHeight('b'), 300, 'the height of a first-look picture is recorded at once, so no repaint takes it for growth');
  assert.equal(view.cardFit.heights.seenHeight('a'), 100);
  // A repaint before the frame: card c is drawn again, card a is folded away.
  const again = card(); again.dataset.nodeId = 'c'; cards.set('c', again); cards.delete('a');
  nextFrame();
  assert.deepEqual(calls.slice(0, 4), ['fit', 'fit', 'fit', 'edges']);
  assert.equal(calls.length, 5);
  assert.equal(calls[4][1].length, 2); assert.equal(calls[4][1][0], cards.get('b')); assert.equal(calls[4][1][1], again);
  assert.deepEqual(calls[4][2], ['b']);
  // Another map took the view before the frame: nothing of the old one is settled.
  calls.length = 0;
  view.cardCoverLayer.afterCoverSized(again);
  view.map = { id: 'other', nodes: [] };
  nextFrame();
  assert.deepEqual(calls, ['fit']);
});

test('a share waits for the room its pictures need: a picture it loads itself is settled as it loads, not a frame later', async () => {
  before();
  files.add('img/share-tidy.png');
  const { view, cardA } = shareView();
  view.app.metadataCache.getFileCache = () => ({ frontmatter: { 'topic-cover': '[[img/share-tidy.png]]' } });
  cardA.dataset.nodeId = 'a';
  view.cardCoverLayer.paintCover(cardA, 'Topics/n.md');
  view.cardFit.fitKindShape = () => {}; view.edgeLayer.drawEdges = () => {}; view.cardContext.topicKindOf = () => 'topic';
  const log = [];
  view.cardFit.settleCardHeights = () => log.push('settle');
  view.plugin.mutate = async work => { log.push('queue'); await work(); };
  const img = Object.assign(imgs(cardA)[0], { setAttribute(name, value) { this.attrs[name] = value; }, naturalWidth: 200, naturalHeight: 100 });
  const pending = view.mapExport.prepareShare(2000);
  await Promise.resolve();
  img.fire('load');
  await pending;
  assert.deepEqual(log, ['settle', 'queue']);
});

test('the loaded pictures of a map are let go when another map is drawn or the view closes, and kept over its own repaints', () => {
  before();
  files.add('img/kept.png');
  const view = relay(make({ frontmatter: { 'topic-cover': '[[img/kept.png]]' } }));
  view.map = { id: 'm1', nodes: [] };
  const layer = view.cardCoverLayer;
  const show = () => { layer.releaseCovers(); const c = card(); layer.paintCover(c, 'Topics/n.md'); return imgs(c)[0]; };
  const loadIt = img => { observers.at(-1).callback([{ target: img, isIntersecting: true }]); Object.assign(img, { naturalWidth: 10, naturalHeight: 10 }); img.fire('load'); return img; };
  const first = loadIt(show());
  assert.equal(show(), first, 'a repaint of the same map shows it again');
  view.map = { id: 'm2', nodes: [] };
  assert.notEqual(show(), first, 'the other map does not hold it');
  assert.equal(layer.loadedCovers?.size ?? 0, 0);
  const second = loadIt(show());
  assert.equal(layer.loadedCovers.size, 1);
  view.closed = true;
  layer.releaseCovers();
  assert.equal(layer.loadedCovers, undefined);
  assert.ok(second);
});

test('share snapshot: cover and preview pictures gone from the vault are counted, so the dialog can warn; found, switched-off, Detail and Prompt pictures are not', () => {
  const lostOf = (cache, note) => make(cache).cardCoverLayer.lostPictures({ id: 'a', path: 'Topics/n.md' }, note);
  const gone = { embeds: [{ link: 'img/gone-for-good.png' }] };
  assert.equal(lostOf({ frontmatter: { 'topic-cover': '[[img/gone-for-good.png]]' } }), 1);
  assert.equal(lostOf(gone, { detail: 'text' }), 1, 'a picture in the preview');
  assert.equal(lostOf({ frontmatter: { 'topic-cover': '[[img/gone-for-good.png]]' }, ...gone }), 1, 'the same picture counts once');
  assert.equal(lostOf(gone, { detail: '![[img/gone-for-good.png]]' }), 0, 'the Detail is counted when it renders');
  const spaced = { embeds: [{ link: '../圖片/not there.png' }] };
  for (const path of ['../圖片/not%20there.png', encodeURI('../圖片/not there.png'), '<../圖片/not there.png>']) assert.equal(lostOf(spaced, { detail: `![](${path})` }), 0, `counted with the Detail: ${path}`);
  assert.equal(lostOf(gone, { detail: '', prompt: '![[img/gone-for-good.png]]' }), 0, 'the Prompt never travels');
  assert.equal(lostOf({ embeds: [{ link: 'img/share-ring.png' }] }), 0);
  assert.equal(lostOf({ embeds: [{ link: 'Other note' }] }), 0);
  assert.equal(lostOf({ frontmatter: { 'topic-cover': 'none' } }), 0);
});
