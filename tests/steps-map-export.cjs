// Map export builders (map-images P2): SVG whitelist, limits and outline.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const ex = load('experiences/visual-map/map-export.ts');
const { obsidian } = require('./support.cjs');
const imp = load('experiences/visual-map/outline-import.ts', { obsidian });
const plain = value => JSON.parse(JSON.stringify(value));
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const base = { width: 400, height: 300, title: 'Map', theme: { background: '#fff', text: '#111' } };

function assertSafe(svg) {
  assert.ok(!/<script/i.test(svg), 'script');
  assert.ok(!/foreignObject/i.test(svg), 'foreignObject');
  assert.ok(!/style/i.test(svg), 'style');
  assert.ok(!/\son\w+\s*=/i.test(svg), 'on*=');
  assert.ok(!/url\(/i.test(svg), 'url(');
  for (const m of svg.matchAll(/href="([^"]*)"/g)) assert.match(m[1], /^data:image\/(png|jpeg|gif|webp);base64,/);
  const tags = new Set([...svg.matchAll(/<([a-zA-Z][\w-]*)/g)].map(m => m[1]));
  for (const tag of tags) assert.ok(['svg', 'g', 'rect', 'path', 'line', 'text', 'image', 'title'].includes(tag), tag);
}

test('a normal scene produces only whitelisted elements and an embedded image', () => {
  const svg = ex.buildMapSvg({ ...base, cards: [{ x: 10, y: 10, w: 100, h: 60, title: 'Hello', cover: { x: 10, y: 10, w: 100, h: 30, href: PNG } }], edges: [{ d: 'M 0 0 C 10 10, 20 20, 30 30' }], images: [{ x: 5, y: 5, w: 20, h: 20, href: PNG }], boundaries: [{ x: 0, y: 0, w: 50, h: 50, label: 'Group' }] });
  assertSafe(svg);
  assert.equal([...svg.matchAll(/<image /g)].length, 2);
  assert.match(svg, />Hello</);
});

test('counter-example 3: a title with <script> is only escaped text', () => {
  const evil = '<script>alert(1)</script><img src=x>"onload=x\'';
  const svg = ex.buildMapSvg({ ...base, title: evil, cards: [{ x: 0, y: 0, w: 100, h: 50, title: evil }], boundaries: [{ x: 0, y: 0, w: 50, h: 50, label: evil }] });
  assertSafe(svg);
  assert.ok(svg.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

test('ticket 31: a frame label is drawn after every card, on a chip over the frame top edge', () => {
  const svg = ex.buildMapSvg({ ...base, cards: [{ x: 0, y: 0, w: 200, h: 50, title: 'Above' }], boundaries: [{ x: 0, y: 20, w: 300, h: 100, label: 'Team A' }] });
  const label = svg.indexOf('>Team A<');
  assert.ok(label > 0);
  assert.ok(label > svg.indexOf('>Above<'), 'the label comes after the card it could be covered by');
  assert.match(svg, /<rect x="12" y="10" width="\d+" height="20" rx="10" fill="#fff"/, 'chip centred on the top edge (y 20)');
});

test('counter-example 4: http: and file: image hrefs skip that image only', () => {
  const hrefs = ['http://example.com/a.png', 'file:///etc/passwd', 'https://x/y.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,PGI+', 'javascript:alert(1)', PNG + '" onload="x'];
  const svg = ex.buildMapSvg({ ...base, images: [...hrefs.map(href => ({ x: 0, y: 0, w: 10, h: 10, href })), { x: 0, y: 0, w: 10, h: 10, href: PNG }], cards: [{ x: 0, y: 0, w: 50, h: 50, title: 'c', cover: { x: 0, y: 0, w: 5, h: 5, href: hrefs[0] } }] });
  assertSafe(svg);
  assert.equal([...svg.matchAll(/<image /g)].length, 1);
  assert.match(svg, />c</);
});

test('unsafe colours, path data and non-finite numbers are dropped, not written', () => {
  const svg = ex.buildMapSvg({ ...base, theme: { background: 'url(http://x)', text: 'red;}</style>' }, edges: [{ d: 'M 0 0 <script>' }, { d: 'M 0 0 L 5 5', stroke: 'url(#x)' }], cards: [{ x: NaN, y: 0, w: 10, h: 10, title: 'bad' }, { x: 0, y: 0, w: 10, h: 10, title: 'ok', fill: 'red" onload="x' }] });
  assertSafe(svg);
  assert.ok(!svg.includes('bad'));
  assert.ok(svg.includes('>ok<'));
  assert.equal([...svg.matchAll(/<path /g)].length, 1);
  assert.equal(ex.buildMapSvg({ width: Infinity, height: 10 }), '');
});

test('counter-example 5: over the limits exportLimits returns scaleDown or refuse', () => {
  assert.deepEqual(plain(ex.exportLimits({ width: 4000, height: 3000 })), { action: 'ok', scale: 1 });
  const down = plain(ex.exportLimits({ width: 12000, height: 2000 }));
  assert.equal(down.action, 'scaleDown');
  assert.equal(down.scale, 8192 / 12000);
  assert.deepEqual(plain(ex.exportLimits({ width: 9000, height: 9000 })), { action: 'refuse', reason: 'pixels' });
  const big = 'data:image/png;base64,' + 'A'.repeat(Math.ceil((50 * 1024 * 1024 + 8) * 4 / 3));
  assert.deepEqual(plain(ex.exportLimits({ width: 100, height: 100, images: [{ x: 0, y: 0, w: 1, h: 1, href: big }] })), { action: 'refuse', reason: 'embedded' });
  assert.deepEqual(plain(ex.exportLimits({ width: 100, height: 100, cards: [{ x: 0, y: 0, w: 1, h: 1, title: 'c', cover: { x: 0, y: 0, w: 1, h: 1, href: big } }] })), { action: 'refuse', reason: 'embedded' });
  assert.deepEqual(plain(ex.exportLimits({ width: 0, height: 10 })), { action: 'refuse', reason: 'size' });
});

test('counter-example 6: the outline writes collapsed branches in full', () => {
  const nodes = [{ id: 'r', parentId: null, collapsed: true }, { id: 'a', parentId: 'r', collapsed: true }, { id: 'a1', parentId: 'a' }, { id: 'b', parentId: 'r' }];
  const titles = { r: 'Root', a: 'A\nline', a1: 'A1', b: 'B' };
  assert.equal(ex.mapOutline(nodes, id => titles[id]), '# Root\n## A line\n### A1\n## B');
  assert.equal(ex.mapOutline([{ id: 'x', parentId: 'y' }, { id: 'y', parentId: 'x' }], id => id), '');
});

test('UI batch 5 G-3: the PNG plumbing makes detached img and canvas elements with the global createEl', async () => {
  const made = [];
  const createEl = tag => {
    const el = { tag, width: 0, height: 0, getContext: () => ({}), toBlob: cb => cb('blob') };
    if (tag === 'img') Object.defineProperty(el, 'src', { set() { el.onload(); } });
    made.push(el);
    return el;
  };
  const env = load('experiences/visual-map/map-export.ts', {}, { createEl }).browserPngEnv({ createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
  (await env.load('<svg/>')).release();
  const canvas = env.canvas(4, 3);
  assert.equal(await canvas.toBlob(), 'blob');
  assert.deepEqual(made.map(el => [el.tag, el.width]), [['img', 0], ['canvas', 4]]);
});

test('summary-bracket: a bracket is a path and escaped text lines; hostile path data and text stay inert', () => {
  const svg = ex.buildMapSvg({
    ...base,
    summaries: [
      { d: 'M 10 0 Q 10 12 22 12 L 30 12', x: 40, y: 60, side: 'right', text: ['<script>alert(1)</script>', 'two'], stroke: '#888' },
      { d: 'M 0 0 L url(javascript:1)', x: 1, y: 1, side: 'left', text: 'dropped' },
      { d: 'M 0 0 L 5 5', x: Infinity, y: 1, side: 'down', text: 'dropped too' }
    ]
  });
  assertSafe(svg);
  assert.equal((svg.match(/<path /g) ?? []).length, 1);
  assert.match(svg, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(svg, /text-anchor="start"/);
  assert.ok(!svg.includes('dropped'));
  const left = ex.buildMapSvg({ ...base, summaries: [{ d: 'M 0 0 L 5 5', x: 50, y: 50, side: 'left', text: 'a' }, { d: 'M 0 0 L 5 5', x: 50, y: 50, side: 'down', text: 'b' }] });
  assert.match(left, /text-anchor="end"/);
  assert.match(left, /text-anchor="middle"/);
  assert.equal(ex.buildMapSvg(base), ex.buildMapSvg({ ...base, summaries: [] }), 'no summaries leaves the bytes unchanged');
});

test('card-style export: a styled card and edge carry size, weight and widths; an unstyled scene is unchanged', () => {
  const card = { x: 0, y: 0, w: 200, h: 80, title: 'Hello' };
  const plainSvg = ex.buildMapSvg({ ...base, cards: [card], edges: [{ d: 'M 0 0 L 5 5' }] });
  assert.ok(!/font-weight|stroke-width="(3|4)"/.test(plainSvg));
  assert.ok(plainSvg.includes('font-size="13"') && plainSvg.includes('stroke-width="1.5"'));
  const svg = ex.buildMapSvg({ ...base, cards: [{ ...card, titleSize: 17, titleWeight: 800, strokeWidth: 3 }], edges: [{ d: 'M 0 0 L 5 5', width: 4 }] });
  assert.ok(svg.includes('font-size="17"') && svg.includes('font-weight="800"'));
  assert.ok(svg.includes('stroke-width="3"') && svg.includes('stroke-width="4"'));
  const hostile = ex.buildMapSvg({ ...base, cards: [{ ...card, titleSize: '9" onload="x', titleWeight: NaN, strokeWidth: Infinity }], edges: [{ d: 'M 0 0 L 5 5', width: 'x' }] });
  assert.ok(!hostile.includes('onload') && hostile.includes('font-size="13"') && hostile.includes('stroke-width="1.5"'));
});

test('card-height export: a clipped card ends its last drawn line with an ellipsis; a scene without clipped is byte-identical', () => {
  const lines = ['one', 'two', 'three', 'four', 'five'];
  const card = { x: 0, y: 0, w: 200, h: 60, title: lines };
  const before = ex.buildMapSvg({ ...base, cards: [card] });
  assert.equal(ex.buildMapSvg({ ...base, cards: [{ ...card, clipped: false }] }), before, 'clipped false changes nothing');
  assert.equal(ex.buildMapSvg({ ...base, cards: [{ ...card, clipped: 'yes' }] }), before, 'only the boolean true counts');
  assert.ok(!before.includes('…'));
  const svg = ex.buildMapSvg({ ...base, cards: [{ ...card, clipped: true }] });
  const drawn = [...svg.matchAll(/<text [^>]*font-size="13"[^>]*>([^<]*)<\/text>/g)].map(m => m[1]).filter(text => lines.some(line => text.startsWith(line)));
  assert.deepEqual(drawn, ['one', 'two…'], 'a 60px card fits two lines and only the last drawn one is marked');
  assert.ok(!svg.includes('three') && !svg.includes('four'), 'the cut lines are not drawn');
  assertSafe(svg);
});

test('card-height export: a clipped card whose lines all fit still ends with an ellipsis (the cut text is the summary); an empty title draws nothing', () => {
  const svg = ex.buildMapSvg({ ...base, cards: [{ x: 0, y: 0, w: 200, h: 200, title: ['short'], clipped: true }] });
  assert.match(svg, />short…</);
  const none = ex.buildMapSvg({ ...base, cards: [{ x: 0, y: 0, w: 200, h: 200, title: [], clipped: true }] });
  assert.ok(!none.includes('…'));
});

test('a card that grows with its summary draws every summary line, none ends in an ellipsis (measured: card 80..203, summary top 149, 3 lines of 17px at size 11)', () => {
  const summary = { lines: ['line one', 'line two', 'line three'], x: 14, y: 69, size: 11 };
  const grown = ex.buildMapSvg({ ...base, cards: [{ x: 0, y: 80, w: 280, h: 123, title: ['T'], summary: { ...summary, y: 149 } }] });
  for (const line of summary.lines) assert.match(grown, new RegExp(`>${line}<`));
  assert.ok(!grown.includes('…'), 'no ellipsis');
  // The same lines on a short card still all appear: a card is as tall as its text, so nothing is cut.
  const tall = ex.buildMapSvg({ ...base, cards: [{ x: 0, y: 0, w: 280, h: 60, title: ['T'], summary }] });
  assert.match(tall, />line three</);
});

test('a fixed-height (clipped) card keeps cutting its summary at the frame; the last line that fits is counted exactly', () => {
  const card = { x: 0, y: 80, w: 280, h: 123, title: ['T'], clipped: true, summary: { lines: ['one', 'two', 'three'], x: 14, y: 149, size: 11 } };
  const fits = ex.buildMapSvg({ ...base, cards: [card] });
  assert.match(fits, />three</, 'the third baseline (149+11+34=194) is inside the frame (203-8)');
  const cut = ex.buildMapSvg({ ...base, cards: [{ ...card, h: 100 }] });
  assert.ok(!cut.includes('>three<') && cut.includes('…'), 'a shorter frame cuts and ends in an ellipsis');
});

test('persona 15: the outline carries each summary and imports back with the same structure (round trip)', () => {
  const nodes = [{ id: 'r', parentId: null }, { id: 'a', parentId: 'r' }, { id: 'a1', parentId: 'a' }, { id: 'b', parentId: 'r' }];
  const titles = { r: 'Root', a: 'Alpha', a1: 'Deep', b: 'Beta' };
  const summaries = { r: 'The goal', a: 'Line one\n# not a heading\n```', b: '' };
  const md = ex.mapOutline(nodes, id => titles[id], id => summaries[id] ?? '');
  assert.ok(md.includes('> The goal') && md.includes('> Line one # not a heading ```'), md);
  const parsed = imp.parseOutline(md);
  assert.deepEqual(plain(parsed.errors), []);
  assert.deepEqual(plain(parsed.nodes.map(n => [n.title, n.parent, n.level])), [['Root', null, 1], ['Alpha', 0, 2], ['Deep', 1, 3], ['Beta', 0, 2]]);
});

test('persona 15: several roots go under one map-title heading so the import accepts them; depth is capped at six', () => {
  const md = ex.mapOutline([{ id: 'x', parentId: null }, { id: 'y', parentId: null }], id => id.toUpperCase(), () => '', 'My map');
  assert.equal(md, '# My map\n## X\n## Y');
  assert.deepEqual(plain(imp.parseOutline(md).errors), []);
  const chain = Array.from({ length: 8 }, (_, i) => ({ id: `n${i}`, parentId: i ? `n${i - 1}` : null }));
  assert.ok(ex.mapOutline(chain, id => id).split('\n').every(line => !line.startsWith('#######')));
});

test('image question 3A: a line from an anchor is drawn over the picture, an ordinary line under it', () => {
  const svg = ex.buildMapSvg({ ...base, images: [{ x: 0, y: 0, w: 100, h: 100, href: PNG }], edges: [{ d: 'M1 1 L2 2', stroke: '#111' }], topEdges: [{ d: 'M3 3 L4 4', stroke: '#111' }] });
  const at = text => svg.indexOf(text);
  assert.ok(at('M1 1') < at('<image') && at('<image') < at('M3 3'), 'under, picture, over');
});
