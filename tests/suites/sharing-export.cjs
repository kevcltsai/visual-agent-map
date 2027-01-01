// Sharing P1 (Worker C): the Obsidian-side export pieces that can run without Obsidian: DOM scrub, build lifecycle,
// size advice, save fallback, and the share dialog's stale/cancel behaviour against a test-double exporter.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test, load, obsidian, plain, root: repoRoot, withFigures } = require('../support.cjs');

const dom = load('experiences/sharing/share-dom.ts');
const build = load('experiences/sharing/share-build.ts');
const save = load('experiences/sharing/share-save.ts');

class FakeEl {
  constructor(tag, attrs = {}, children = [], text = '') {
    this.localName = tag; this.attrs = new Map(Object.entries(attrs)); this.children = []; this.parent = null; this.textContent = text;
    this.ownerDocument = { createElement: name => new FakeEl(name) };
    this.append(...children);
  }
  getAttributeNames() { return [...this.attrs.keys()]; }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  setAttribute(name, value) { this.attrs.set(name, value); }
  removeAttribute(name) { this.attrs.delete(name); }
  get childNodes() { return this.children; }
  append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
  remove() { if (this.parent) { this.parent.children = this.parent.children.filter(child => child !== this); this.parent = null; } }
  replaceWith(node) { const parent = this.parent; parent.children[parent.children.indexOf(this)] = node; node.parent = parent; this.parent = null; }
}
const el = (tag, attrs, children, text) => new FakeEl(tag, attrs, children, text);
const tags = root => root.children.flatMap(child => [child.localName, ...tags(child)]);

const shareBook = load('experiences/sharing/share-book.ts');
test('share dom: scrub removes script-capable elements, handlers, private URLs and Obsidian chrome; keeps safe content', () => {
  const root = el('div', {}, [
    el('script'), el('iframe', { src: 'https://x.example' }), el('object'), el('form'),
    el('p', { onclick: 'x()', 'data-href': 'Private Note', class: 'a' }),
    el('a', { href: 'https://example.org/a', rel: 'noopener' }), el('a', { href: ' JaVa\nScript:alert(1)' }),
    el('a', { href: 'obsidian://open?vault=V' }), el('a', { href: '#section' }), el('a', { href: 'mailto:a@b.c' }),
    el('img', { src: 'vam-asset:image-1', alt: 'ok' }), el('img', { src: 'app://abc/photo.png' }), el('img', { src: 'file:///Users/x/p.png' }),
    el('img', { src: 'https://example.org/p.jpg', srcset: 'a.png 1x' }), el('img', { src: 'data:image/png;base64,AAAA' }), el('img', { src: 'data:image/svg+xml;base64,AAAA' }),
    el('div', { class: 'callout', 'data-callout': 'note', 'data-line': '3' }),
    el('button', { class: 'copy-code-button' }), el('div', { class: 'x copy-code-button' }),
    el('input', { type: 'checkbox', class: 'task-list-item-checkbox' }), el('input', { type: 'text' }),
    el('span', { style: 'background:url(app://x/y.png)' }), el('span', { style: 'color:red' }),
    el('video'), el('link', { href: 'style.css' }), el('style', {}, [], 'p{}')
  ]);
  const report = dom.scrubShareTree(root);
  const kept = root.children.map(child => `${child.localName}${child.getAttribute('src') ?? child.getAttribute('href') ?? ''}`);
  assert.deepEqual(plain(kept), [
    'p', 'ahttps://example.org/a', 'a', 'a', 'a#section', 'amailto:a@b.c',
    'imgvam-asset:image-1', 'imghttps://example.org/p.jpg', 'imgdata:image/png;base64,AAAA', 'div', 'input', 'span', 'span'
  ]);
  const paragraph = root.children[0];
  assert.deepEqual(plain(paragraph.getAttributeNames()), ['class']);
  assert.equal(root.children[1].getAttribute('srcset'), null);
  assert.equal(root.children[2].getAttribute('href'), null, 'javascript: URL with hidden whitespace is dropped');
  assert.equal(root.children[3].getAttribute('href'), null, 'obsidian:// is dropped');
  const callout = root.children[9];
  assert.deepEqual(plain(callout.getAttributeNames().sort()), ['class', 'data-callout']);
  assert.equal(root.children[10].getAttribute('disabled'), '', 'task checkboxes stay as read-only boxes');
  assert.equal(root.children[11].getAttribute('style'), null);
  assert.equal(root.children[12].getAttribute('style'), 'color:red');
  assert.ok(report.elements >= 10 && report.attributes >= 6);
  assert.ok(!tags(root).some(tag => ['script', 'iframe', 'object', 'form', 'video', 'link', 'style', 'button'].includes(tag)));
});

test('share dom: a shared page keeps only styles that stay inside the page', () => {
  const inert = dom.cssIsInert, T = 'https://example.org/x.png';
  for (const css of ['fill:url(#g)', 'fill:url( "#g" )', 'font-family:var(--f,"trebuchet ms")', 'background:linear-gradient(90deg,#fde,rgba(1,2,3,.5))', 'a:not([x="y"]){color:red}', '@media (max-width:9px){a{width:calc(1px + 2em)}}', 'clip-path:path("M0 0")', '/* note */color:red', 'content:"\\201C"', 'translate(3,4)', 'background:-moz-linear-gradient(top,#fff,#000);background:-webkit-repeating-linear-gradient(red,blue 9px)', 'width:calc(1px*sin(1))', ''])
    assert.equal(inert(css), true, css);
  const outside = [
    `background:url(${T})`, `background:url("${T}")`, `background:url(${T}`, `background:url("${T}`, `b:url("${T}?a='b'(c)")`, `b:URL(${T})`, 'b:url()', `b:/**/url(${T})`,
    `background:\\75 rl(${T})`, 'b:url(\\68ttps://example.org/x)', `@\\69mport "${T}"`, `@import "${T}"`, `b:image-set("${T}" 1x)`, `b:image\\2d set("${T}" 1x)`,
    `--a:"${T}";b:image-set(var(--a) 1x)`, `b:-webkit-cross-fade(url(#a),"${T}",1)`, `b:src("${T}")`, `b:filter("${T}",blur(1px))`, `b:\u00d7url(${T})`, `a{}/*" */b{c:url(//example.org/x)}`, `b:"a\nurl(${T})`,
    // Where a browser ends a comment, a text or a name makes no difference, and a name nobody has seen yet is not kept.
    `#url(#/*)"*/);b:url(${T});x:"`, `@url(#/*)"*/);b:url(${T});x:"`, `<!--url(/*);b:url(${T})`, `/* url(${T}) */color:red`, `content:"url(${T})"`, `b:later("${T}")`, '@later x;',
    // What was refused before this reading.
    `b:url( '${T}' )`, 'b:expression(1)', 'behavior:x', '-moz-binding:x', 'b:javascript:x', 'b:app://x', 'b:url()'
  ];
  for (const css of outside) assert.equal(inert(css), false, css);
});

test('share dom: a very long word or a long row of signs in a style is read as fast as an ordinary style of that length', () => {
  const long = 100000, timed = css => { const start = performance.now(), kept = dom.cssIsInert(css); return [kept, performance.now() - start]; };
  const ordinary = Math.max(1, timed('color:rgb(1,2,3);'.repeat(long / 17))[1]);
  for (const [css, kept] of [[`--a:${'a'.repeat(long)}`, true], ['-'.repeat(long), true], [`b:url(#${'a'.repeat(long)}`, false], [`b:url(${' '.repeat(long)}`, false], ['\\61 '.repeat(long / 4), true], ['b:url(#a);'.repeat(long / 10), true]]) {
    const [was, ms] = timed(css);
    assert.equal(was, kept, css.slice(0, 12));
    assert.ok(ms < ordinary * 50, `${css.slice(0, 12)} took ${Math.round(ms)} ms, an ordinary style ${Math.round(ordinary)} ms`);
  }
});

test('share dom: a drawing opens no address by itself, a link and a picture of the note stay', () => {
  const T = 'https://example.org/x', html = el('div', {}, [
    el('a', { href: T }), el('img', { src: `${T}.png`, alt: 'f(x) = url(y)' }), el('blockquote', { cite: T }),
    el('svg', {}, [el('image', { href: `${T}.png` }), el('use', { 'xlink:href': `${T}#a` }), el('use', { href: '#a' }), el('rect', { fill: 'url(#g)' }), el('rect', { fill: `url(${T})` }), el('rect', { cursor: `url(${T}),auto` }), el('g', { transform: 'translate(3,4)' })]),
    el('input', { src: T }), el('p', { title: 'url(https://example.org)', style: `background:\\75 rl(${T})` })
  ]);
  dom.scrubShareTree(html);
  const walk = node => node.children.flatMap(child => [[child.localName, Object.fromEntries(child.attrs)], ...walk(child)]);
  const all = walk(html), of = tag => plain(all.filter(([name]) => name === tag).map(([, attributes]) => attributes));
  assert.deepEqual([of('a'), of('img'), of('blockquote')], [[{ href: T }], [{ src: `${T}.png`, alt: 'f(x) = url(y)' }], [{ cite: T }]]);
  assert.deepEqual(of('use'), [{}, { href: '#a' }]);
  assert.deepEqual(of('rect'), [{ fill: 'url(#g)' }, {}, {}]);
  assert.deepEqual(of('g'), [{ transform: 'translate(3,4)' }]);
  assert.deepEqual(of('p'), [{ title: 'url(https://example.org)' }]);
  for (const [tag, attributes] of all) if (!['a', 'img', 'blockquote', 'p'].includes(tag)) assert.ok(!Object.values(attributes).some(value => value.includes('example.org')), tag);
});

test('share dom: internal links become plain spans, web and mail links stay', () => {
  const root = el('div', {}, [
    el('p', {}, [el('a', { class: 'internal-link', href: 'Private', 'data-href': 'Private' }, [el('b', {}, [], 'text')])]),
    el('a', { href: 'https://example.org' }), el('a', { href: 'relative/page.md' }), el('a', { href: '#x' }), el('a', { href: 'mailto:a@b.c' })
  ]);
  assert.equal(dom.unwrapLocalLinks(root, () => new FakeEl('span')), 2);
  assert.deepEqual(plain(root.children.map(child => child.localName)), ['p', 'a', 'span', 'a', 'a']);
  assert.equal(root.children[0].children[0].localName, 'span');
  assert.equal(root.children[0].children[0].children[0].localName, 'b', 'link children are kept');
  assert.equal(root.children[2].getAttribute('href'), null);
});

test('share dom: a mermaid SVG keeps its inert style and label markup, and loses scripts, handlers and external references', () => {
  const svg = el('svg', { id: 'm1', viewBox: '0 0 10 10', xmlns: 'http://www.w3.org/2000/svg' }, [
    el('style', {}, [], '#m1{font-family:var(--font-mermaid);fill:#333}#m1 .a{marker-end:url(#arrow)}'),
    el('g', {}, [el('foreignObject', {}, [el('div', { xmlns: 'http://www.w3.org/1999/xhtml', style: 'display:table-cell' }, [el('span', { class: 'nodeLabel' }, [], 'Start')])])]),
    el('script'), el('a', { 'xlink:href': 'https://example.org', onclick: 'x()' }), el('image', { href: 'data:image/png;base64,AAAA' }),
    el('use', { href: '#sym' }), el('use', { href: 'other.svg#sym' })
  ]);
  assert.equal(dom.scrubMermaidSvg(svg), true);
  const names = tags(svg);
  assert.ok(names.includes('style') && names.includes('foreignObject') && names.includes('span'));
  assert.ok(!names.includes('script') && !names.includes('image'));
  assert.equal(svg.children.filter(child => child.localName === 'use').length, 2);
  assert.equal(svg.children.at(-2).getAttribute('href'), '#sym');
  assert.equal(svg.children.at(-1).getAttribute('href'), null, 'only in-document references survive');
  const link = svg.children.find(child => child.localName === 'a');
  assert.equal(link.getAttribute('onclick'), null);

  const hostile = el('svg', {}, [el('style', {}, [], '@import url(https://evil.example/x.css);')]);
  assert.equal(dom.scrubMermaidSvg(hostile), true);
  assert.equal(tags(hostile).includes('style'), false, 'style that loads anything is dropped');
  assert.equal(dom.scrubMermaidSvg(el('div')), false, 'not an svg');
  assert.equal(dom.cssIsInert('a{background:url("app://x/y.png")}'), false);
  assert.equal(dom.cssIsInert('a{fill:url(#g)}'), true);
});

test('share dom D-110: countLocalReferences counts internal links and non-web hrefs, and nothing else', () => {
  const count = (...children) => dom.countLocalReferences(el('div', {}, [el('p', {}, children)]));
  assert.equal(count(el('a', { class: 'internal-link', 'data-href': 'Diary/secret', href: 'Diary/secret' })), 1);
  assert.equal(count(el('a', { class: 'internal-link', 'data-href': 'Diary/secret' })), 1, 'data-href alone');
  assert.equal(count(el('a', { class: 'internal-link', href: 'Diary/secret' })), 1, 'href alone');
  assert.equal(count(el('a', { href: 'Diary/x.md' })), 1);
  assert.equal(count(el('a', { href: 'app://abc/x.md' })), 1);
  assert.equal(count(el('a', { href: 'obsidian://open?vault=V' })), 1);
  assert.equal(count(el('a', { href: ' JaVa\nScript:alert(1)' })), 1);
  assert.equal(count(el('a', { 'xlink:href': 'Diary/x' })), 1, 'svg anchors');
  assert.equal(count(el('span', {}, [el('a', { href: 'Diary/x.md' })])), 1, 'nested');
  assert.equal(count(el('a', { class: 'internal-link', 'data-href': 'Diary/secret' }), el('a', { href: 'Diary/y' })), 2);
  // not counted
  assert.equal(count(el('a', { class: 'internal-link', 'data-href': '#heading', href: '#heading' })), 0, 'in-page heading link');
  assert.equal(count(el('a', { class: 'tag', href: '#tag' })), 0);
  assert.equal(count(el('a', { class: 'footnote-link', href: '#fn-1-abc' })), 0);
  assert.equal(count(el('a', { class: 'external-link', href: 'https://example.org/a' })), 0);
  assert.equal(count(el('a', { href: 'HTTP://example.org' })), 0);
  assert.equal(count(el('a', { href: 'mailto:a@b.c' })), 0);
  assert.equal(count(el('a', { name: 'anchor' })), 0, 'no href');
  assert.equal(count(el('a', { href: '' })), 0, 'empty href');
  assert.equal(count(el('img', { src: 'vam-asset:image-1' })), 0);
  assert.equal(count(el('img', { src: 'Diary/secret.png' })), 0, 'images are not links (the scrub drops unknown sources)');
  assert.equal(dom.countLocalReferences(el('div')), 0);
});

test('share dom D-110: the scrub removes comment nodes, in the tree and inside an SVG', () => {
  const comment = () => ({ nodeType: 8, parent: null, remove() { this.parent.children = this.parent.children.filter(c => c !== this); } });
  // FakeEl keeps children and childNodes together, so a comment node can sit beside the elements.
  const root = el('div', {}, [el('p')]);
  const c1 = comment(); root.append(c1);
  const inner = el('p'); const c2 = comment(); inner.append(c2); root.append(inner);
  const svg = el('svg'); const c3 = comment(); svg.append(c3);
  dom.scrubShareTree(root);
  assert.equal(root.children.includes(c1), false);
  assert.equal(inner.children.includes(c2), false);
  dom.scrubMermaidSvg(svg);
  assert.equal(svg.children.includes(c3), false);
});

test('share build D-110: images only a hidden comment used are not among the note html assets', () => {
  assert.deepEqual(plain(build.assetNamesInHtml('<p><img src="vam-asset:image-1" alt="a"> <img alt="b" src="vam-asset:image-3"><img src="https://x.example/p.png"></p>')), ['image-1', 'image-3']);
  assert.deepEqual(plain(build.assetNamesInHtml('<p>%% ![](vam-asset:image-2) %%</p>')), []);
});

test('share build D-110: any rendered note with a local link blocks a file that carries notes, with the wikilink category', () => {
  const none = [{ localRefs: 0 }, { localRefs: 0 }];
  assert.deepEqual(plain(build.renderedLeakCategories(none, { includeDetail: true })), []);
  assert.deepEqual(plain(build.renderedLeakCategories([{ localRefs: 0 }, { localRefs: 3 }], { includeDetail: true })), ['wikilink']);
  assert.deepEqual(plain(build.renderedLeakCategories(new Map([['a', { localRefs: 1 }]]).values(), { includeDetail: true })), ['wikilink']);
  assert.deepEqual(plain(build.renderedLeakCategories([{ localRefs: 5 }], { includeDetail: false })), [], 'structure-only files carry no note HTML');
  assert.deepEqual(plain(build.renderedLeakCategories([], { includeDetail: true })), []);
});

test('share dom F-D: fallback source comes from the diagram DOM candidates only, in order, blank ones skipped', () => {
  assert.equal(dom.pickMermaidFallbackSource(['graph TD\n  A-->B\n', 'other']), 'graph TD\n  A-->B');
  assert.equal(dom.pickMermaidFallbackSource([null, '  \n', 'graph TD\n  C-->D']), 'graph TD\n  C-->D');
});

test('share dom F-D: no source in the DOM gives an empty string (note only, never Markdown text)', () => {
  assert.equal(dom.pickMermaidFallbackSource([]), '');
  assert.equal(dom.pickMermaidFallbackSource([null, undefined, '']), '');
});

test('share dom F-D: a %% / <!-- --> hidden fence cannot leak: the visible guarded diagram keeps its own source', () => {
  // Models what the exporter does per diagram: the DOM has one visible diagram (guard source "graph TD\n  A-->B");
  // the hidden fence containing PRIVATE_SALARY never reaches the DOM, so it cannot be a candidate.
  const visible = dom.pickMermaidFallbackSource(['graph TD\n  A-->B']);
  assert.equal(visible.includes('PRIVATE_SALARY'), false);
  const callout = dom.pickMermaidFallbackSource(['graph TD\n  inside-callout']);
  assert.equal(callout, 'graph TD\n  inside-callout');
});

test('share exporter F-D: exporter no longer derives mermaid source from Markdown', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../experiences/sharing/share-exporter.ts'), 'utf8');
  assert.equal(/extractMermaidSources/.test(src), false);
  assert.equal(/sources\[/.test(src), false);
});

test('share build: a new build aborts the previous one; cancel makes every ticket stale', async () => {
  const controller = new build.BuildController();
  const first = controller.begin();
  assert.equal(first.isCurrent(), true);
  const waiting = build.pause(first, 5000);
  const second = controller.begin();
  assert.equal(first.isCurrent(), false);
  assert.equal(first.signal.aborted, true);
  assert.equal(second.isCurrent(), true);
  await assert.rejects(waiting, error => build.isStaleBuild(error));
  assert.throws(() => build.assertCurrent(first), error => build.isStaleBuild(error));
  controller.cancel();
  assert.equal(second.isCurrent(), false);
  assert.equal(second.signal.aborted, true);
  await assert.rejects(build.pause(second, 1), error => build.isStaleBuild(error));
  const third = controller.begin();
  assert.equal(third.isCurrent(), true);
  await build.pause(third, 1);
});

test('share build: size advice follows the thresholds, and only suggests dropping images when they are in', () => {
  const limits = { warn: 100, large: 200 };
  assert.deepEqual(plain(build.sizeAdvice(100, true, limits)), { level: 'ok', suggestNoImages: false });
  assert.deepEqual(plain(build.sizeAdvice(101, true, limits)), { level: 'warn', suggestNoImages: false });
  assert.deepEqual(plain(build.sizeAdvice(201, true, limits)), { level: 'large', suggestNoImages: true });
  assert.deepEqual(plain(build.sizeAdvice(201, false, limits)), { level: 'large', suggestNoImages: false });
  assert.equal(build.sizeAdvice(10 * 1024 * 1024 + 1, true).level, 'warn');
  assert.equal(build.sizeAdvice(20 * 1024 * 1024 + 1, true).level, 'large');
  assert.equal(build.formatBytes(512), '512 B');
  assert.equal(build.formatBytes(1536), '1.5 KB');
  assert.equal(build.formatBytes(3 * 1024 * 1024), '3.0 MB');
});

test('share build: image references, relative paths, wikilinks in plain text and file names', () => {
  const md = 'a ![x](vam-asset:image-1) b ![y](vam-asset:image-2) ![web](https://example.org/p.png)';
  assert.deepEqual(plain(build.assetNamesIn(md)), ['image-1', 'image-2']);
  assert.equal(build.replaceAssetRefs(md, new Set(['image-2']), '[gone]'), 'a ![x](vam-asset:image-1) b [gone] ![web](https://example.org/p.png)');
  const html = '<p><img alt="x" src="vam-asset:image-1" referrerpolicy="no-referrer"><img src="vam-asset:image-2"><img src="https://example.org/p.png"></p>';
  assert.equal(build.omitAssetImages(html, null, '[n/a <b>]'), '<p><span class="vam-image-omitted">[n/a &lt;b&gt;]</span><span class="vam-image-omitted">[n/a &lt;b&gt;]</span><img src="https://example.org/p.png"></p>');
  assert.equal(build.omitAssetImages(html, new Set(['image-2']), 'X').match(/vam-image-omitted/g).length, 1);
  assert.equal(build.omitAssetImages(html, new Set(), 'X'), html);
  assert.equal(build.resolveRelative('A/B/Notes', '../Attachments/p.png'), 'A/B/Attachments/p.png');
  assert.equal(build.resolveRelative('', 'Attachments/p.png'), 'Attachments/p.png');
  assert.equal(build.resolveRelative('A', '../../p.png'), null);
  assert.equal(build.plainWikilinks('See [[Folder/Note|the note]] and [[Other#Part]] and [[Plain]]'), 'See the note and Other and Plain');
  assert.equal(build.shareFileName('Plan: A/B?'), 'Plan A B.html');
  assert.equal(build.shareFileName('  '), 'map.html');
  assert.equal(build.shareFileName('..hidden'), 'hidden.html');
  assert.equal(build.shareFileName('咖啡: 從種子/到杯子?.  '), '咖啡 從種子 到杯子.html');
});

const saveEnv = overrides => {
  const log = { written: [], downloads: [], revoked: [] };
  const env = {
    triggerDownload: (url, name) => log.downloads.push({ href: url, name }),
    createObjectURL: () => 'blob:test', revokeObjectURL: url => log.revoked.push(url), setTimeout: handler => handler(),
    ...overrides
  };
  return { env, log };
};
const picker = log => async options => { log.picked = options; return { createWritable: async () => ({ async write(blob) { log.written.push(await blob.text()); }, async close() { log.closed = true; } }) }; };

test('share save: the system dialog is used first; a cancelled dialog writes nothing; other refusals fall back to a download', async () => {
  let { env, log } = saveEnv({});
  env.showSaveFilePicker = picker(log);
  assert.equal(await save.saveShareFile('<html>1</html>', 'a.html', () => true, env), 'saved');
  assert.deepEqual(plain(log.written), ['<html>1</html>']);
  assert.equal(log.picked.suggestedName, 'a.html');
  assert.equal(log.closed, true);

  ({ env, log } = saveEnv({}));
  env.showSaveFilePicker = async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); };
  assert.equal(await save.saveShareFile('x', 'a.html', () => true, env), 'cancelled');
  assert.deepEqual(plain(log.downloads), []);

  ({ env, log } = saveEnv({}));
  env.showSaveFilePicker = async () => { throw Object.assign(new Error('Must be handling a user gesture'), { name: 'SecurityError' }); };
  assert.equal(await save.saveShareFile('x', 'a.html', () => true, env), 'downloaded');
  assert.deepEqual(plain(log.downloads), [{ href: 'blob:test', name: 'a.html' }]);
  assert.deepEqual(plain(log.revoked), ['blob:test']);

  ({ env, log } = saveEnv({}));
  assert.equal(await save.saveShareFile('x', 'b.html', () => true, env), 'downloaded', 'no picker at all');
});

test('share save: a write that fails after the place was picked leaves no half-written file there, and the file is still downloaded', async () => {
  for (const step of ['write', 'close']) {
    const { env, log } = saveEnv({});
    let aborted = 0;
    const failing = { write: async () => {}, close: async () => {}, abort: async () => { aborted++; throw new Error('already closed'); } };
    failing[step] = async () => { throw Object.assign(new Error('disk full'), { name: 'QuotaExceededError' }); };
    env.showSaveFilePicker = async () => ({ createWritable: async () => failing });
    assert.equal(await save.saveShareFile('x', 'a.html', () => true, env), 'downloaded', step);
    assert.equal(aborted, 1, step);
    assert.deepEqual(plain(log.downloads), [{ href: 'blob:test', name: 'a.html' }]);
  }
});

test('share save: nothing is written when the dialog was closed while the system dialog was open', async () => {
  let { env, log } = saveEnv({});
  env.showSaveFilePicker = picker(log);
  assert.equal(await save.saveShareFile('x', 'a.html', () => false, env), 'cancelled');
  assert.deepEqual(plain(log.written), []);
  ({ env, log } = saveEnv({}));
  assert.equal(await save.saveShareFile('x', 'a.html', () => false, env), 'cancelled');
  assert.deepEqual(plain(log.downloads), []);
});

test('share save: a file at a chosen place is swapped in whole; a write that fails leaves the old one and no remains', async () => {
  const fs = require('node:fs'), path = require('node:path');
  const folder = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'vam-share-'));
  const file = path.join(folder, 'trip.html');
  try {
    fs.writeFileSync(file, 'old');
    await save.writeWhole(file, '<p>新</p>');
    assert.equal(fs.readFileSync(file, 'utf8'), '<p>新</p>');
    fs.mkdirSync(path.join(folder, 'taken.html', 'x'), { recursive: true });
    await assert.rejects(save.writeWhole(path.join(folder, 'taken.html'), 'x'));
    assert.deepEqual(fs.readdirSync(folder).sort(), ['taken.html', 'trip.html']);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

// ---- the dialog ----

function modalHarness({ exporter, thresholds, saveEnvironment, writeClipboard } = {}) {
  const element = (tag, options = {}) => ({
    tag, text: options.text ?? '', cls: options.cls ?? '', disabled: false, children: [], listeners: {},
    createDiv(value) { const c = element('div', typeof value === 'string' ? { cls: value } : value); this.children.push(c); return c; },
    createEl(name, value = {}) { const c = element(name, typeof value === 'string' ? { cls: value } : value); this.children.push(c); return c; },
    createSpan(value = {}) { const c = element('span', value); this.children.push(c); return c; },
    empty() { this.children = []; this.text = ''; }, setText(value) { this.text = value; }, setAttr() {}, addClass() {}, addEventListener(name, fn) { this.listeners[name] = fn; }
  });
  const find = (root, predicate) => predicate(root) ? root : root.children.map(c => find(c, predicate)).find(Boolean);
  const all = (root, predicate) => [...(predicate(root) ? [root] : []), ...root.children.flatMap(c => all(c, predicate))];
  const notices = [];
  class Modal { constructor(app) { this.app = app; this.titleEl = element('title'); this.contentEl = element('content'); this.modalEl = element('modal'); this.modalEl.children.push(this.contentEl); }
    open() { this.onOpen(); } close() { this.onClose(); } }
  class Setting {
    constructor(parent) { this.row = parent.createDiv('setting'); Setting.all.push(this); this.disabled = false; }
    setName(v) { this.name = v; return this; } setDesc() { return this; } setDisabled(v) { this.disabled = v; return this; }
    addToggle(cb) { const input = { disabled: false }; const toggle = { value: false, input, off: false, toggleEl: { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, querySelector: () => input }, setDisabled(v) { this.off = v; return this; }, setValue(v) { this.value = v; return this; }, onChange(fn) { this.fn = fn; return this; } }; this.toggle = toggle; cb(toggle); return this; }
  }
  Setting.all = [];
  class Notice { constructor(text) { notices.push(text); } }
  const mod = load('experiences/sharing/share-modal.ts', { obsidian: { ...obsidian, Modal, Setting, Notice } });
  const source = { map: { id: 'm', title: 'My: Map', nodes: [{ id: 'a' }, { id: 'b' }] }, notes: new Map(), mapPath: 'Folder/Map.md' };
  const modal = new mod.ShareModal({}, { source, vamVersion: '0.25.0', language: 'en', sizeThresholds: thresholds, saveEnvironment, writeClipboard, createExporter: () => exporter });
  const button = text => find(modal.modalEl, i => i.tag === 'button' && i.text === text);
  const text = () => all(modal.contentEl, i => i.text).map(i => i.text).concat(all(modal.modalEl, i => i.text).map(i => i.text)).join(' | ');
  return { modal, Setting, button, text, notices, find, all };
}
const tick = () => new Promise(resolve => setTimeout(resolve, 8));
const stale = load('experiences/sharing/share-build.ts');
const okResult = (overrides = {}) => ({ payload: {}, html: '<html>file</html>', bytes: 1536, counts: { topics: 2, notesWithContent: 1, images: 1 }, leakCategories: [], leakTopics: [], failedImages: 0, mermaidUndrawn: 0, mermaidBlocked: 0, ...overrides });
function fakeExporter({ results = [], gate } = {}) {
  const calls = { render: 0, images: 0, assemble: [], disposed: 0 };
  const exporter = {
    calls,
    async ensureRendered(ticket) { calls.render++; if (gate) await gate(); if (!ticket.isCurrent()) throw new stale.StaleBuildError(); },
    async ensureImages(ticket) { calls.images++; if (gate) await gate(); if (!ticket.isCurrent()) throw new stale.StaleBuildError(); },
    assemble(options) { calls.assemble.push(plain(options)); return results.shift() ?? okResult(); },
    dispose() { calls.disposed++; }
  };
  return exporter;
}

test('share dialog: builds the file without telling counts or size, defaults to full notes with images, and saves the exact file text', async () => {
  const log = { written: [] };
  const { env } = saveEnv({});
  env.showSaveFilePicker = picker(log);
  const exporter = fakeExporter();
  const h = modalHarness({ exporter, saveEnvironment: env });
  h.modal.open();
  assert.equal(h.button('Save as a file').disabled, true, 'nothing to save while the build runs');
  await tick(); await tick();
  assert.deepEqual(exporter.calls.assemble, [{ includeDetail: true, includeImages: true }]);
  assert.doesNotMatch(h.text(), /2 cards|File size|1\.5 KB/);
  assert.match(h.text(), /Some email services block HTML attachments/);
  assert.equal(h.button('Save as a file').disabled, false);
  h.button('Save as a file').listeners.click();
  await tick(); await tick();
  assert.deepEqual(plain(log.written), ['<html>file</html>']);
  assert.deepEqual(plain(h.notices), ['Saved My Map.html (1.5 KB)']);
  assert.ok(h.button('Close'), 'the Cancel button becomes Close after saving');
});

test('share dialog: web pictures the file only links to get their own line (they need a connection to show)', async () => {
  const exporter = fakeExporter({ results: [okResult({ counts: { topics: 2, notesWithContent: 1, images: 1, webImages: 7 } })] });
  const h = modalHarness({ exporter });
  h.modal.open();
  await tick(); await tick();
  assert.match(h.text(), /7 more pictures are links to the web: they show only with an internet connection\./);
  const none = modalHarness({ exporter: fakeExporter() });
  none.modal.open();
  await tick(); await tick();
  assert.doesNotMatch(none.text(), /links to the web/);
  // One web picture reads in the singular.
  const one = modalHarness({ exporter: fakeExporter({ results: [okResult({ counts: { topics: 2, notesWithContent: 1, images: 1, webImages: 1 } })] }) });
  one.modal.open();
  await tick(); await tick();
  assert.match(one.text(), /1 more picture is a link to the web: it shows only with an internet connection\./);
  assert.doesNotMatch(one.text(), /1 more pictures/);
});

test('share counts: the web pictures of the translated text are counted too, each address once', () => {
  const { webImageCount } = load('experiences/sharing/share-exporter.ts', { obsidian });
  const img = url => `<p><img src="${url}"></p>`;
  const nodes = [
    { detailHtml: img('https://a.example/1.jpg'), translations: { en: { title: 'T', summary: '', detailHtml: img('https://a.example/1.jpg') + img('https://b.example/2.jpg') } } },
    { translations: { ja: { title: 'T', summary: '', detailHtml: img('https://c.example/3.jpg') } } }
  ];
  assert.deepEqual(plain(webImageCount(nodes)), { webImages: 3 });
  assert.deepEqual(plain(webImageCount([{ detailHtml: '<p>x</p>' }])), {});
});

test('share dialog: flipping a switch starts a new build and the older build never shows its result', async () => {
  let release;
  const gate = () => new Promise(resolve => { release = resolve; });
  const exporter = fakeExporter({ results: [okResult({ bytes: 2048 }), okResult({ bytes: 4096 })], gate });
  const h = modalHarness({ exporter });
  h.modal.open();
  await tick();
  const firstRelease = release;
  const imagesToggle = h.Setting.all[1].toggle;
  imagesToggle.fn(false);
  await tick();
  firstRelease();
  await tick();
  release();
  await tick(); await tick();
  assert.deepEqual(exporter.calls.assemble, [{ includeDetail: true, includeImages: false }], 'the first build was dropped before it assembled anything');
  assert.equal(h.button('Save as a file').disabled, false, 'the newer build can be saved');
  h.Setting.all[0].toggle.fn(false);
  await tick(); await tick();
  assert.deepEqual(exporter.calls.assemble.at(-1), { includeDetail: false, includeImages: false });
  assert.equal(h.Setting.all[1].disabled, true, 'images switch is off-limits without notes');
});

test('share dialog: closing during a build cancels it, removes the exporter and writes nothing', async () => {
  const log = { written: [] };
  const { env } = saveEnv({});
  env.showSaveFilePicker = picker(log);
  let release;
  const exporter = fakeExporter({ gate: () => new Promise(resolve => { release = resolve; }) });
  const h = modalHarness({ exporter, saveEnvironment: env });
  h.modal.open();
  await tick();
  h.modal.close();
  release();
  await tick(); await tick();
  assert.equal(exporter.calls.disposed, 1);
  assert.deepEqual(exporter.calls.assemble, [], 'a build that finishes after close does not assemble');
  assert.deepEqual(plain(log.written), []);
  assert.deepEqual(plain(h.notices), []);
});

test('share dialog: closing while the system save dialog is open writes nothing', async () => {
  const log = { written: [] };
  let answer;
  const { env } = saveEnv({});
  env.showSaveFilePicker = () => new Promise(resolve => { answer = () => resolve({ createWritable: async () => ({ async write(blob) { log.written.push(await blob.text()); }, async close() {} }) }); });
  const h = modalHarness({ exporter: fakeExporter(), saveEnvironment: env });
  h.modal.open();
  await tick(); await tick();
  h.button('Save as a file').listeners.click();
  await tick();
  h.modal.close();
  answer();
  await tick(); await tick();
  assert.deepEqual(plain(log.written), []);
  assert.deepEqual(plain(h.notices), []);
});

test('share dialog: a leak hit blocks saving, names only the category, and tells no size', async () => {
  const exporter = fakeExporter({ results: [okResult({ html: undefined, bytes: 0, leakCategories: ['vault-path', 'note-path'] })] });
  const h = modalHarness({ exporter });
  h.modal.open();
  await tick(); await tick();
  assert.match(h.text(), /Not saved: the file would contain private information \(the vault's location on this computer, a note's file path\)\. Remove that content from the source notes/, 'the reason, and the next step (the copy changed with share-error-no-reason-no-next-step)');
  assert.doesNotMatch(h.text(), /vault-path|note-path/, 'category ids are localized, never shown raw');
  assert.doesNotMatch(h.text(), /File size/);
  assert.equal(h.button('Save as a file').disabled, true);
});

test('share dialog: size notices appear at the injected thresholds, the no-images tip only while images are in', async () => {
  const thresholds = { warn: 1000, large: 2000 };
  const exporter = fakeExporter({ results: [okResult({ bytes: 1500 }), okResult({ bytes: 2500 }), okResult({ bytes: 2500 })] });
  const h = modalHarness({ exporter, thresholds });
  h.modal.open();
  await tick(); await tick();
  assert.match(h.text(), /larger than 1000 B/);
  assert.doesNotMatch(h.text(), /Turning off Include images/);
  h.Setting.all[0].toggle.fn(true);
  await tick(); await tick();
  assert.match(h.text(), /Turning off Include images makes it much smaller/);
  h.Setting.all[1].toggle.fn(false);
  await tick(); await tick();
  assert.doesNotMatch(h.text(), /Turning off Include images/);
  assert.match(h.text(), /larger than 1000 B/);
});

test('share dialog: image and diagram problems are reported, and a failed build says so without details', async () => {
  const exporter = fakeExporter({ results: [okResult({ failedImages: 2, mermaidBlocked: 1, mermaidUndrawn: 3 })] });
  const h = modalHarness({ exporter });
  h.modal.open();
  await tick(); await tick();
  assert.match(h.text(), /2 images could not be read/);
  assert.match(h.text(), /1 diagrams are shown as source text because Mermaid is not allowed/);
  assert.match(h.text(), /3 diagrams were not finished/);

  const broken = fakeExporter();
  broken.assemble = () => { throw new Error('/Users/someone/private/path'); };
  const h2 = modalHarness({ exporter: broken });
  h2.modal.open();
  await tick(); await tick();
  assert.match(h2.text(), /The file could not be prepared/);
  assert.doesNotMatch(h2.text(), /someone/);
  assert.equal(h2.button('Save as a file').disabled, true);
});

test('share dom: foreignObject content in a mermaid SVG loses scripts, frames, handlers, script URLs and remote loads', () => {
  const svg = el('svg', { viewBox: '0 0 10 10' }, [
    el('g', {}, [el('foreignObject', { onload: 'x()' }, [
      el('div', { xmlns: 'http://www.w3.org/1999/xhtml', onmouseover: 'x()' }, [
        el('span', { class: 'nodeLabel' }, [], 'Start'),
        el('script'), el('iframe', { src: 'https://evil.example' }), el('object', { data: 'https://evil.example' }), el('embed', { src: 'https://evil.example' }),
        el('img', { src: 'https://tracker.example/p.gif', onerror: 'x()' }), el('img', { src: 'javascript:alert(1)' }), el('img', { src: 'data:image/png;base64,AAAA' }),
        el('a', { href: 'javascript:alert(1)' }), el('a', { href: 'https://example.org' }, [], 'ok'),
        el('div', { style: 'background:url(https://evil.example/x.png)' }),
        el('svg', {}, [el('use', { href: 'https://evil.example/s.svg#a' }), el('script'), el('animate', { href: '#x' })])
      ])
    ])])
  ]);
  assert.equal(dom.scrubMermaidSvg(svg), true);
  const names = tags(svg);
  for (const banned of ['script', 'iframe', 'object', 'embed', 'animate']) assert.ok(!names.includes(banned), banned);
  assert.ok(names.includes('foreignObject') && names.includes('span'), 'labels survive');
  const find = (root, tag) => root.children.flatMap(c => [...(c.localName === tag ? [c] : []), ...find(c, tag)]);
  assert.equal(find(svg, 'foreignObject')[0].getAttribute('onload'), null);
  assert.equal(find(svg, 'div')[0].getAttribute('onmouseover'), null);
  const images = find(svg, 'img');
  assert.equal(images.length, 1, 'remote and script images are removed');
  assert.match(images[0].getAttribute('src'), /^data:image\/png/);
  const links = find(svg, 'a');
  assert.equal(links[0].getAttribute('href'), null);
  assert.equal(links[1].getAttribute('href'), 'https://example.org', 'plain web links stay clickable');
  assert.equal(find(svg, 'div')[1].getAttribute('style'), null, 'style that fetches is dropped');
  assert.equal(find(svg, 'use')[0].getAttribute('href'), null, 'no remote use reference');
});

test('share build: problem counts follow the chosen mode', () => {
  const raw = { notesWithContent: 4, failedImages: 2 };
  assert.deepEqual(plain(build.scopeCountsToMode({ includeDetail: true, includeImages: true }, raw)), raw);
  assert.deepEqual(plain(build.scopeCountsToMode({ includeDetail: true, includeImages: false }, raw)), { notesWithContent: 4, failedImages: 0 });
  assert.deepEqual(plain(build.scopeCountsToMode({ includeDetail: false, includeImages: true }, raw)), { notesWithContent: 0, failedImages: 0 });
});

test('share dialog: with full notes off the Include images switch is really disabled, not just styled', async () => {
  const exporter = fakeExporter();
  const h = modalHarness({ exporter });
  h.modal.open();
  await tick(); await tick();
  const images = h.Setting.all[1];
  assert.equal(images.toggle.input.disabled, false);
  assert.equal(images.toggle.off, false);
  h.Setting.all[0].toggle.fn(false);
  await tick(); await tick();
  assert.equal(images.disabled, true);
  assert.equal(images.toggle.off, true);
  assert.equal(images.toggle.input.disabled, true, 'the checkbox input itself is disabled');
  assert.equal(images.toggle.toggleEl.attrs.tabindex, '-1', 'disabled switch is out of the Tab order');
  h.Setting.all[0].toggle.fn(true);
  await tick(); await tick();
  assert.equal(images.toggle.input.disabled, false);
  assert.equal(images.toggle.toggleEl.attrs.tabindex, '0', 'Tab order restored when enabled again');
});

test('share dialog: the download fallback does not claim where the file went', async () => {
  const { env } = saveEnv({});
  const exporter = fakeExporter();
  const h = modalHarness({ exporter, saveEnvironment: env });
  h.modal.open();
  await tick(); await tick();
  h.button('Save as a file').listeners.click();
  await tick(); await tick();
  const message = h.notices.at(-1);
  assert.match(message, /My Map\.html/);
  assert.doesNotMatch(message, /downloads? folder/i);
  assert.match(message, /save window/i);
  for (const lang of ['zh-TW', 'zh-CN']) assert.doesNotMatch(load('i18n.ts').translate(lang, 'share.downloaded_0_1', 'a', 'b'), /下載資料夾|下载文件夹/);
});

// ---- W-E: copy the "publish to GitHub" instructions (D-2026-10-117) ----
const publishCopy = 'Copy the GitHub publishing instructions';
async function savedHarness(extra = {}) {
  const { env } = saveEnv({});
  const h = modalHarness({ exporter: fakeExporter(), saveEnvironment: env, ...extra });
  h.modal.open();
  await tick(); await tick();
  return h;
}
const saveNow = async h => { h.button('Save as a file').listeners.click(); await tick(); await tick(); };

test('share publish: no copy button before saving, one after (download path)', async () => {
  const h = await savedHarness();
  assert.equal(h.button(publishCopy), undefined);
  await saveNow(h);
  assert.ok(h.button(publishCopy));
  assert.match(h.text(), /VAM does not go online or upload anything/);
});

test('share publish: also present after the system-dialog save path', async () => {
  const log = { written: [] };
  const { env } = saveEnv({});
  env.showSaveFilePicker = picker(log);
  const h = modalHarness({ exporter: fakeExporter(), saveEnvironment: env });
  h.modal.open(); await tick(); await tick();
  assert.equal(h.button(publishCopy), undefined);
  await saveNow(h);
  assert.equal(log.written.length, 1);
  assert.ok(h.button(publishCopy));
});

test('share publish: a cancelled save shows no copy button', async () => {
  const { env } = saveEnv({});
  env.showSaveFilePicker = async () => { const e = new Error('x'); e.name = 'AbortError'; throw e; };
  const h = modalHarness({ exporter: fakeExporter(), saveEnvironment: env });
  h.modal.open(); await tick(); await tick();
  await saveNow(h);
  assert.equal(h.button(publishCopy), undefined);
});

test('share publish: copying writes the i18n instructions with the path placeholder kept (the path is never known), and notices', async () => {
  const written = [];
  const h = await savedHarness({ writeClipboard: async text => { written.push(text); } });
  await saveNow(h);
  h.button(publishCopy).listeners.click();
  await tick();
  assert.deepEqual(written, [load('i18n.ts').translate('en', 'share.publish_instructions', '[path]')]);
  assert.match(written[0], /Share file path: \[path\]/);
  assert.equal(h.notices.at(-1), 'Instructions copied. Paste them into your own Claude Code or Codex.');
});

test('share publish: clipboard failure tells the user and falls back to a selectable text block', async () => {
  const h = await savedHarness({ writeClipboard: async () => { throw new Error('denied'); } });
  await saveNow(h);
  assert.equal(h.all(h.modal.modalEl, i => i.tag === 'textarea').length, 0);
  h.button(publishCopy).listeners.click();
  await tick();
  assert.match(h.notices.at(-1), /Could not copy automatically/);
  const area = h.all(h.modal.modalEl, i => i.tag === 'textarea');
  assert.equal(area.length, 1);
  assert.equal(area[0].text, load('i18n.ts').translate('en', 'share.publish_instructions', '[path]'));
});

test('share publish: a known path is filled in; unknown stays a placeholder (helper)', () => {
  const { publishInstructions } = load('experiences/sharing/share-publish.ts');
  assert.match(publishInstructions('/Users/me/Desktop/My Map.html'), /Share file path: \/Users\/me\/Desktop\/My Map\.html\n/);
  assert.match(publishInstructions(), /Share file path: \[path\]\n/);
  assert.match(publishInstructions('   '), /Share file path: \[path\]\n/);
});

test('share publish: instructions per language, zh-TW is the owner baseline verbatim, nothing hard-coded to an account', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const i18n = load('i18n.ts');
  const baseline = fs.readFileSync(path.resolve(__dirname, '../fixtures/sharing/publish-instructions.zh-TW.txt'), 'utf8');
  assert.equal(i18n.translate('zh-TW', 'share.publish_instructions', '<路徑>'), baseline);
  for (const lang of ['en', 'zh-TW', 'zh-CN']) {
    const text = i18n.translate(lang, 'share.publish_instructions', 'P');
    assert.doesNotMatch(text, /kevcltsai/i, lang);
    assert.match(text, /gh api -X POST repos\/[<\[][^>\]]+[>\]]\/vam-shared-maps\/pages -f "source\[branch\]=main" -f "source\[path\]=\/"/, lang);
    assert.match(text, /\.nojekyll/, lang);
    assert.match(text, /maps\//, lang);
    assert.match(text, /https:\/\/[<\[][^>\]]+[>\]]\.github\.io\/vam-shared-maps\/maps\/[<\[]/, lang);
    assert.match(text, /\bP\n/, lang);
    assert.notEqual(i18n.translate(lang, 'share.publish_note'), i18n.translate(lang === 'en' ? 'zh-TW' : 'en', 'share.publish_note'));
  }
  assert.match(i18n.translate('zh-TW', 'share.publish_instructions', 'P'), /<我的帳號>/);
});

// Ticket 33 P4: the exporter hands the note's markers to the payload.
test('share exporter assemble: a note\'s markers reach the payload node, a note without markers adds no key', () => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const map = { id: 'map-1', title: 'Map', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [{ id: 'a', path: 'Folder/A.md', parentId: null, x: 0, y: 0, collapsed: false }, { id: 'b', path: 'Folder/B.md', parentId: 'a', x: 0, y: 0, collapsed: false }] };
  const notes = new Map([['a', { title: 'A', summary: 'S', status: 'idea', model: '', markers: ['done', 'priority-2'] }], ['b', { title: 'B', summary: 'S', status: 'idea', model: '' }]]);
  const exporter = new module.ShareExporter({ vault: { adapter: new FileSystemAdapter(), getName: () => 'V' } }, { map, notes, mapPath: 'Folder/Map.md' }, { vamVersion: '1', language: 'en' });
  const result = exporter.assemble({ includeDetail: false, includeImages: false });
  assert.deepEqual(plain(result.leakCategories), []);
  assert.deepEqual(plain(result.payload.nodes[0].markers), ['done'], 'P1.10b: a removed marker id is not exported');
  assert.equal('markers' in result.payload.nodes[1], false);
  assert.equal(result.payload.version, 1);
});

test('share exporter assemble: bookOpen reaches the payload only for an illustrated book', () => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const map = { id: 'map-1', title: 'Map', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [{ id: 'a', path: 'Folder/A.md', parentId: null, x: 0, y: 0, collapsed: false }] };
  const notes = new Map([['a', { title: 'A', summary: 'S', status: 'idea', model: '' }]]);
  const run = (m, extra) => new module.ShareExporter({ vault: { adapter: new FileSystemAdapter(), getName: () => 'V' } }, { map: m, notes, mapPath: 'Folder/Map.md' }, { vamVersion: '1', language: 'en' }).assemble({ includeDetail: true, includeImages: false, ...extra });
  assert.equal('book' in run(map, { bookOpen: 'read' }).payload, false, 'an ordinary map never carries book');
  assert.deepEqual(plain(run({ ...map, bookPipeline: {} }, { bookOpen: 'map' }).payload.book), { open: 'map' });
  assert.equal('book' in run({ ...map, bookPipeline: {} }, {}).payload, false);
});

test('share exporter assemble: an illustrated book is titled by its root card, an ordinary map and an untitled root keep the map name', () => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const map = { id: 'map-1', title: 'New mind map', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [{ id: 'a', path: 'Folder/A.md', parentId: null, x: 0, y: 0, collapsed: false }] };
  const notesOf = title => new Map([['a', { title, summary: 'S', status: 'idea', model: '' }]]);
  const run = (m, notes) => new module.ShareExporter({ vault: { adapter: new FileSystemAdapter(), getName: () => 'V' } }, { map: m, notes, mapPath: 'Folder/Map.md' }, { vamVersion: '1', language: 'en' }).assemble({ includeDetail: true, includeImages: false }).payload.title;
  assert.equal(run({ ...map, bookPipeline: {} }, notesOf('咖啡從種子到杯子')), '咖啡從種子到杯子');
  assert.equal(run({ ...map, title: '咖啡筆記', bookPipeline: {} }, notesOf('咖啡從種子到杯子')), '咖啡從種子到杯子', 'renamed map, same book title');
  assert.equal(run({ ...map, bookPipeline: {} }, notesOf('  ')), 'New mind map', 'untitled root falls back to the map name');
  assert.equal(run(map, notesOf('咖啡從種子到杯子')), 'New mind map', 'an ordinary map keeps the map name');
});

test('share file name: an illustrated book is suggested under its root card title, cleaned; an untitled root or ordinary map keeps the map name', () => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const build = load('experiences/sharing/share-build.ts', { obsidian });
  const map = { id: 'map-1', title: 'New mind map', nodes: [{ id: 'a', path: 'A.md', parentId: null }], bookPipeline: {} };
  const name = (title, m = map) => build.shareFileName(shareBook.shareTitleOf({ map: m, notes: new Map([['a', { title }]]) }));
  assert.equal(name('咖啡從種子到杯子'), '咖啡從種子到杯子.html');
  assert.equal(name('  Plan: "A/B"?*<>|\\ end.. '), 'Plan A B end.html');
  assert.equal(name('  '), 'New mind map.html');
  assert.equal(name('咖啡從種子到杯子', { ...map, bookPipeline: undefined }), 'New mind map.html');
});

test('share exporter: the suggested file name is the book title, cleaned; an untitled root or an ordinary map uses the map name', () => {
  const exporter = load('experiences/sharing/share-exporter.ts', { obsidian });
  const build = load('experiences/sharing/share-build.ts');
  const map = { id: 'm', title: 'New mind map', nodes: [{ id: 'a', path: 'A.md', parentId: null }] };
  const nameOf = (m, title) => build.shareFileName(shareBook.shareTitleOf({ map: m, notes: new Map([['a', { title }]]) }));
  const book = { ...map, bookPipeline: {} };
  assert.equal(nameOf(book, '咖啡從種子到杯子'), '咖啡從種子到杯子.html');
  assert.equal(nameOf(book, 'Why: A/B? <x> "q" | *'), 'Why A B x q.html');
  assert.equal(nameOf(book, '   '), 'New mind map.html');
  assert.equal(nameOf(map, '咖啡從種子到杯子'), 'New mind map.html');
});

test('share exporter: a blocked file names the topics whose text set off the leak gate, a clean file names none', () => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const map = { id: 'map-1', title: 'Map', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [{ id: 'a', path: 'Folder/A.md', parentId: null, x: 0, y: 0, collapsed: false }, { id: 'b', path: 'Folder/B.md', parentId: 'a', x: 0, y: 0, collapsed: false }] };
  const run = summary => new module.ShareExporter({ vault: { adapter: new FileSystemAdapter(), getName: () => 'V' } }, { map, notes: new Map([['a', { title: 'Alpha', summary: 'S', status: 'idea', model: '' }], ['b', { title: 'Matrices', summary, status: 'idea', model: '' }]]), mapPath: 'Folder/Map.md' }, { vamVersion: '1', language: 'en' }).assemble({ includeDetail: false, includeImages: false });
  const blocked = run('stretch, see [[Private plan');
  assert.deepEqual(plain(blocked.leakCategories), ['wikilink']);
  assert.deepEqual(plain(blocked.leakTopics), [{ title: 'Matrices', excerpt: 'stretch, see [[Private plan' }]);
  assert.equal(blocked.html, undefined);
  assert.deepEqual(plain(run('clean').leakTopics), []);
  const matrix = run('stretch with [[2,0],[0,1]]');
  assert.deepEqual(plain(matrix.leakCategories), [], 'a matrix is not link text');
  assert.equal(typeof matrix.html, 'string');
});

test('share dialog: a leak warning also says where: the topic and the text around the hit', async () => {
  const exporter = fakeExporter({ results: [okResult({ html: undefined, bytes: 0, leakCategories: ['wikilink'], leakTopics: [{ title: 'Linear algebra', excerpt: '…uses [[2,0],[0,1]] to stretch…' }, { title: 'Topology' }] })] });
  const h = modalHarness({ exporter });
  h.modal.open();
  await tick(); await tick();
  assert.match(h.text(), /In card “Linear algebra”: …uses \[\[2,0\],\[0,1\]\] to stretch…/);
  assert.match(h.text(), /In card “Topology”/);
  assert.equal(h.button('Save as a file').disabled, true);
});

// Ticket 37 P3: the exporter hands the note's colour to the payload.
test('share exporter topic-color: a note\'s colour reaches the payload node, a note without colour adds no key', () => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const map = { id: 'map-1', title: 'Map', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [{ id: 'a', path: 'Folder/A.md', parentId: null, x: 0, y: 0, collapsed: false }, { id: 'b', path: 'Folder/B.md', parentId: 'a', x: 0, y: 0, collapsed: false }] };
  const notes = new Map([['a', { title: 'A', summary: 'S', status: 'idea', model: '', color: 'green' }], ['b', { title: 'B', summary: 'S', status: 'idea', model: '' }]]);
  const exporter = new module.ShareExporter({ vault: { adapter: new FileSystemAdapter(), getName: () => 'V' } }, { map, notes, mapPath: 'Folder/Map.md' }, { vamVersion: '1', language: 'en' });
  const result = exporter.assemble({ includeDetail: false, includeImages: false });
  assert.equal(result.payload.nodes[0].color, 'green');
  assert.equal('color' in result.payload.nodes[1], false);
  assert.equal(result.payload.version, 1);
});

test('hypothesis-leaning: the share scrub drops the front-matter block, so hypothesis-leaning and hypothesis-strength never reach a shared page', () => {
  const root = el('div', {}, [
    el('div', { class: 'frontmatter-container' }, [el('span', {}, [], 'hypothesis-leaning supported')]),
    el('div', { class: 'metadata-container' }, [], 'hypothesis-strength: strong'),
    el('p', {}, [], 'Body')
  ]);
  dom.scrubShareTree(root);
  assert.deepEqual(plain(root.children.map(c => c.localName)), ['p']);
  assert.ok(!JSON.stringify(plain(tags(root))).includes('hypothesis'));
});

// Book any-site images P3 (L5): the exporter leaves a dropped picture out of the file and never touches the note.
test('share exporter dropFigures: a dropped picture has no trace in the built html and the note bytes are unchanged; cleared, it is back', async () => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const check = load('experiences/sharing/share-image-check.ts');
  const detail = '正文一。\n\n![羅盤圖](https://cdn.dropped-host.example/a.png)\n一句圖說\n來源：dropped-host.example · © x（[連結](https://dropped-host.example/p)）\n\n![開放圖](https://upload.wikimedia.org/a.png)\n另一句\n來源：commons.wikimedia.org · CC BY 4.0（[連結](https://commons.wikimedia.org/wiki/File:a.png)）\n\n正文二。\n';
  const map = { id: 'map-1', title: 'Map', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [{ id: 'a', path: 'Folder/A.md', parentId: null, x: 0, y: 0, collapsed: false }] };
  const notes = new Map([['a', { title: 'A', summary: 'S', status: 'idea', model: '', detail }]]);
  const exporter = new module.ShareExporter({ vault: { adapter: new FileSystemAdapter(), getName: () => 'V' } }, { map, notes, mapPath: 'Folder/Map.md' }, { vamVersion: '1', language: 'en' });
  exporter.renderOne = async markdown => ({ html: markdown, diagrams: [], diagramsUnsourced: 0, localRefs: 0, attachments: [], mermaidUndrawn: 0, mermaidBlocked: 0 });
  const ticket = { generation: 0, signal: new AbortController().signal, isCurrent: () => true };
  const build = async () => { await exporter.ensureRendered(ticket, () => {}); return exporter.assemble({ includeDetail: true, includeImages: false }); };
  const dropIndex = check.figuresOf(detail).find(f => f.host === 'dropped-host.example').index;
  exporter.dropFigures(new Map([['a', new Set([dropIndex])]]));
  const dropped = await build();
  assert.ok(!dropped.html.includes('dropped-host.example'), 'no trace of the dropped host anywhere in the file');
  assert.ok(!dropped.html.includes('羅盤圖'));
  assert.ok(dropped.html.includes('upload.wikimedia.org'), 'the other picture stays');
  assert.equal(notes.get('a').detail, detail, 'the note bytes are unchanged');
  exporter.dropFigures(new Map());
  const back = await build();
  assert.ok(back.html.includes('dropped-host.example'), 'cleared: the picture is back');
});

// Persona G22: a card's cover picture lives in the note's front matter, not in its detail; it must be counted and travel in the file.
test('share exporter covers: a topic-cover picture is collected, counted and embedded in the shared html; a cover-only card and an already-embedded cover too', async () => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const clean = load('experiences/sharing/share-clean.ts');
  const node = (id, parentId) => ({ id, path: `Folder/${id}.md`, parentId, x: 0, y: 0, collapsed: false });
  const map = { id: 'map-1', title: 'Map', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [node('a', null), node('b', 'a'), node('c', 'a'), node('d', 'a')] };
  const note = (title, detail) => ({ title, summary: 'S', status: 'idea', model: '', ...(detail ? { detail } : {}) });
  const notes = new Map([
    ['a', note('A', 'Body of A')],
    ['b', note('B')],
    ['c', note('C', '![[Pics/own.png]]\n\nBody of C')],
    ['d', note('D', 'Body of D\n\n![w1](https://example.org/p.png) ![w1 again](https://example.org/p.png) ![w2](https://example.org/q.png)')]
  ]);
  const covers = new Map([['a', 'Pics/cover-a.png'], ['b', 'Pics/cover-b.png'], ['c', 'Pics/own.png']]);
  const exporter = new module.ShareExporter({ vault: { adapter: new FileSystemAdapter(), getName: () => 'V' } }, { map, notes, covers, mapPath: 'Folder/Map.md' }, { vamVersion: '1', language: 'en' });
  const seen = [];
  // The Markdown renderer needs Obsidian: stand in for it with a plain image conversion, keep the real cleaning and collecting.
  exporter.renderOne = async markdown => {
    seen.push(markdown);
    const cleaned = clean.cleanShareMarkdown(markdown, { titleOf: () => undefined, assets: exporter.registry });
    const html = cleaned.markdown.replace(/!\[[^\]]*\]\(((?:vam-asset:|https:\/\/)[^)]+)\)/g, '<img src="$1">');
    return { html, diagrams: [], diagramsUnsourced: 0, localRefs: 0, attachments: cleaned.attachments.map(item => item.name), mermaidUndrawn: 0, mermaidBlocked: 0 };
  };
  const ticket = { generation: 0, signal: new AbortController().signal, isCurrent: () => true };
  await exporter.ensureRendered(ticket, () => {});
  for (const name of ['image-1', 'image-2', 'image-3']) exporter.images.set(name, `data:image/webp;base64,${name}`);
  const result = exporter.assemble({ includeDetail: true, includeImages: true });
  assert.deepEqual(plain(result.leakCategories), []);
  const html = id => result.payload.nodes.find(item => item.id === id).detailHtml;
  assert.match(html('a'), /<img src="vam-asset:image-\d">/, 'a card with detail shows its cover');
  assert.match(html('b'), /<img src="vam-asset:image-\d">/, 'a cover-only card still gets its picture');
  assert.equal((html('c').match(/<img /g) ?? []).length, 1, 'a cover the detail already embeds is not doubled');
  assert.equal(result.payload.nodes.find(item => item.id === 'd').detailHtml.includes('<img src="vam-asset:'), false, 'a card without a cover gets no picture');
  assert.equal(result.counts.images, 3, 'the cover pictures are counted');
  assert.equal(result.counts.webImages, 2, 'the web pictures the file only links to are counted apart (each address once)');
  assert.equal(Object.keys(result.payload.assets).length, 3);
  assert.ok(result.html.includes('data:image/webp;base64,image-1'), 'the finished file carries the cover picture data');
  assert.ok(seen.some(markdown => markdown.startsWith('![[Pics/cover-b.png]]')));
  // Images off: the pictures stay out of the file.
  const noImages = exporter.assemble({ includeDetail: true, includeImages: false });
  assert.equal(noImages.counts.images, 0);
});

// share-match-map P1: annotated images (and the cover look) travel in the file; the vault path, relation kind and description do not.
// Changed on purpose (owner-approved, decisions #4): this used to assert the payload carried no annotated image at all.
const matchMapHarness = ({ files = ['Pics/shared.png', 'Pics/other.png', 'Pics/cover-b.png'], unreadable = [], canvasItems, covers, coverLooks, notes: noteOverrides = {}, extraNodes = [] } = {}) => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const clean = load('experiences/sharing/share-clean.ts');
  const nodes = [{ id: 'a', path: 'Folder/A.md', parentId: null, x: 0, y: 0, collapsed: false }, { id: 'b', path: 'Folder/B.md', parentId: 'a', x: 5, y: 6, collapsed: false }, ...extraNodes];
  const map = { id: 'map-1', title: 'Map', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes, ...(canvasItems ? { canvasItems } : {}) };
  const note = (title, detail) => ({ title, summary: 'S', status: 'idea', model: '', ...(detail ? { detail } : {}) });
  const notes = new Map([['a', note('A', noteOverrides.a)], ['b', note('B', noteOverrides.b)]]);
  const has = path => files.includes(path);
  const app = {
    vault: { adapter: new FileSystemAdapter(), getName: () => 'V', getFileByPath: path => (has(path) ? { path } : null), readBinary: async path => new TextEncoder().encode(path.path).buffer },
    metadataCache: { getFirstLinkpathDest: ref => { const hit = files.find(path => path === ref || path.split('/').pop() === ref); return hit ? { path: hit } : null; } }
  };
  const exporter = new module.ShareExporter(app, { map, notes, ...(covers ? { covers: new Map(Object.entries(covers)) } : {}), ...(coverLooks ? { coverLooks: new Map(Object.entries(coverLooks)) } : {}), mapPath: 'Folder/Map.md' }, { vamVersion: '1', language: 'en' });
  exporter.renderOne = async markdown => {
    const cleaned = clean.cleanShareMarkdown(markdown, { titleOf: () => undefined, assets: exporter.registry });
    const html = cleaned.markdown.replace(/!\[[^\]]*\]\((vam-asset:[^)]+)\)/g, '<img src="$1">');
    return { html, diagrams: [], diagramsUnsourced: 0, localRefs: 0, attachments: cleaned.attachments.map(item => item.name), mermaidUndrawn: 0, mermaidBlocked: 0 };
  };
  const ticket = { generation: 0, signal: new AbortController().signal, isCurrent: () => true };
  const prepare = async () => {
    // encodeShareImage needs a browser (the sandbox has none, so every encode fails): run the real loop, which names and
    // lists every picture, then stand in for the encoder by file readability.
    await exporter.ensureRendered(ticket, () => {});
    await exporter.ensureImages(ticket, () => {});
    for (const name of [...exporter.images.keys()]) {
      const found = exporter.resolveImageFile(name);
      exporter.images.set(name, found && !unreadable.includes(found.path) ? `data:image/webp;base64,${name}` : null);
    }
  };
  return { exporter, prepare, map, serialised: result => JSON.stringify(plain(result.payload)) };
};
const anchoredImage = (overrides = {}) => ({
  id: 'img1', kind: 'annotated-image', path: 'Pics/shared.png', x: 9, y: 8, w: 100, h: 80, note: 'Beef cuts', anchors: [
    { id: 'p1', at: { kind: 'image-2d', x: 0.25, y: 0.5 }, note: 'Ribeye' },
    { id: 'p2', at: { kind: 'image-2d', x: 2, y: -1 } },
    { id: 'p3', at: { kind: 'unknown-3d', x: 1, y: 1, z: 1 }, note: 'UNKNOWN-KIND-NOTE' }
  ],
  relations: [{ kind: 'related', from: 'p1', to: 'b', description: 'RELATION-DESCRIPTION', ring: true }, { kind: 'supports', from: 'a', to: 'p2' }],
  ...overrides
});

test('share exporter annotated-image: the payload carries the picture, anchors and links with their kind and description, and never the vault path', async () => {
  const harness = matchMapHarness({ canvasItems: [anchoredImage({ path: 'Pics/shared.png' })], notes: { a: 'Body' } });
  await harness.prepare();
  const result = harness.exporter.assemble({ includeDetail: true, includeImages: true });
  assert.deepEqual(plain(result.leakCategories), []);
  const [image] = plain(result.payload.images);
  assert.equal(result.payload.images.length, 1);
  assert.deepEqual(Object.keys(image).sort(), ['anchors', 'asset', 'h', 'id', 'links', 'note', 'w', 'x', 'y']);
  assert.deepEqual(image.anchors, [{ id: 'p1', x: 0.25, y: 0.5, note: 'Ribeye' }, { id: 'p2', x: 1, y: 0 }], 'positions are clamped; the unknown position kind is not in the file');
  assert.deepEqual(image.links, [{ anchor: 'p1', topic: 'b', ring: true, kind: 'related', description: 'RELATION-DESCRIPTION' }, { anchor: 'p2', topic: 'a', kind: 'supports', toAnchor: true }], 'the ends are named anchor and topic; a line read towards the anchor says so');
  assert.ok(result.payload.assets[image.asset].startsWith('data:image/'));
  const text = harness.serialised(result);
  for (const secret of ['Pics/shared.png', 'UNKNOWN-KIND-NOTE', '"path"', 'canvasItems', '"relations"']) assert.equal(text.includes(secret), false, secret);
  for (const secret of ['Pics/shared.png', 'UNKNOWN-KIND-NOTE']) assert.equal(result.html.includes(secret), false, `file: ${secret}`);
});

test('share exporter annotated-image: a dangling link, an unknown or missing topic, and a repeated anchor id stay out of the file', async () => {
  const image = anchoredImage({
    anchors: [{ id: 'p1', at: { kind: 'image-2d', x: 0.1, y: 0.1 } }, { id: 'p1', at: { kind: 'image-2d', x: 0.9, y: 0.9 } }, { id: 'p3', at: { kind: 'vr', x: 0.5 } }],
    relations: [{ kind: 'related', from: 'p1', to: 'gone' }, { kind: 'related', from: 'p3', to: 'a' }, { kind: 'related', from: 'ghost', to: 'a' }, { kind: 'related', from: 'p1', to: 'a' }]
  });
  const harness = matchMapHarness({ canvasItems: [image, { ...image, id: 'img1' }, { id: 'bad', kind: 'annotated-image', x: NaN, y: 0, w: 1, h: 1, anchors: [] }] });
  const result = harness.exporter.assemble({ includeDetail: false, includeImages: false });
  assert.equal(result.payload.images.length, 1, 'a repeated image id and a non-finite box are dropped');
  assert.deepEqual(plain(result.payload.images[0].anchors), [{ id: 'p1', x: 0.1, y: 0.1 }]);
  assert.deepEqual(plain(result.payload.images[0].links), [{ anchor: 'p1', topic: 'a', kind: 'related' }]);
});

test('share exporter annotated-image: the image note and anchor notes are scanned; a note with the map folder or a note path blocks the file, [[x]] becomes plain text', () => {
  const run = (note, anchorNote) => matchMapHarness({ canvasItems: [anchoredImage({ note, anchors: [{ id: 'p1', at: { kind: 'image-2d', x: 0.5, y: 0.5 }, note: anchorNote }], relations: [] })] }).exporter.assemble({ includeDetail: false, includeImages: false });
  assert.ok(run('see Folder/A.md', 'ok').leakCategories.includes('note-path'));
  assert.ok(run('ok', 'in Folder here').leakCategories.includes('map-folder'));
  const linked = run('about [[Ribeye|the ribeye]]', 'see [[Chuck]]');
  assert.deepEqual(plain(linked.leakCategories), []);
  assert.equal(linked.payload.images[0].note, 'about the ribeye');
  assert.equal(linked.payload.images[0].anchors[0].note, 'see Chuck');
  assert.equal(linked.html.includes('[['), false);
});

test('share exporter annotated-image: a map without annotated images, covers or layout carries no key for them, in the fixed order', () => {
  const plainRun = matchMapHarness({}).exporter.assemble({ includeDetail: true, includeImages: true });
  assert.deepEqual(Object.keys(plain(plainRun.payload)), ['format', 'version', 'title', 'language', 'exportedAt', 'source', 'viewport', 'treeAreas', 'nodes', 'assets']);
  assert.deepEqual(Object.keys(plain(plainRun.payload.nodes[1])), ['id', 'parentId', 'x', 'y', 'collapsed', 'status', 'title', 'summary', 'trust']);
  assert.equal(JSON.stringify(plain(plainRun.payload)), '{"format":"vam-share","version":1,"title":"Map","language":"en","exportedAt":' + JSON.stringify(plainRun.payload.exportedAt) + ',"source":{"vamVersion":"1","mapId":"map-1"},"viewport":{"x":0,"y":0,"zoom":1},"treeAreas":true,"nodes":[{"id":"a","parentId":null,"x":0,"y":0,"collapsed":false,"status":"idea","title":"A","summary":"S","trust":1},{"id":"b","parentId":"a","x":5,"y":6,"collapsed":false,"status":"idea","title":"B","summary":"S","trust":1}],"assets":{}}');
  // Other canvas items (an unknown kind, a boundary with no member in the file) add nothing.
  const other = matchMapHarness({ canvasItems: [{ id: 'i1', kind: 'mystery' }, { id: 'bd', kind: 'boundary', members: ['gone'] }] }).exporter.assemble({ includeDetail: true, includeImages: true });
  assert.equal(JSON.stringify(plain({ ...other.payload, exportedAt: 0 })), JSON.stringify(plain({ ...plainRun.payload, exportedAt: 0 })));
});

test('share exporter figure: the page gets the dark picture of a figure too, no code, and counts it once', async () => {
  const files = ['Pics/x.png', 'Pics/x.dark.png', 'Pics/x.figure.js', 'Pics/cat.png', 'Pics/cat.dark.png'];
  const make = () => matchMapHarness({ files, unreadable: ['Pics/x.dark.png'], notes: { a: '![[x.png]]', b: '![[cat.png]]' } });
  const off = make();
  await off.prepare();
  assert.deepEqual([...off.exporter.images.keys()].sort(), ['image-1', 'image-2'], 'while figures are off it is an ordinary picture');
  const harness = await withFigures(make);
  await harness.prepare();
  assert.deepEqual([...harness.exporter.images.keys()].sort(), ['image-1', 'image-1-dark', 'image-2'], 'a picture that only has such a name is no figure');
  assert.equal(harness.exporter.assemble({ includeDetail: true, includeImages: true }).failedImages, 0, 'without its dark picture the page still shows the figure');
  harness.exporter.images.set('image-1-dark', 'data:image/webp;base64,dark');
  const result = harness.exporter.assemble({ includeDetail: true, includeImages: true });
  assert.equal(result.payload.assets['image-1-dark'], 'data:image/webp;base64,dark');
  assert.equal(result.counts.images, 2); assert.deepEqual(plain(result.leakCategories), []);
  assert.equal(result.html.includes('figure.js'), false);
  const { toEbookPayload } = load('experiences/sharing/share-ebook-format.ts');
  assert.ok('image-1-dark' in toEbookPayload(plain(result.payload)).assets, 'a book takes it along too');
});

test('share exporter covers: a cover and an annotated image on a picture a note already embeds share one asset', async () => {
  const harness = matchMapHarness({
    canvasItems: [anchoredImage({ path: 'Pics/shared.png' })],
    covers: { a: 'Pics/shared.png', b: 'Pics/cover-b.png' },
    coverLooks: { a: { frame: { x: 0.1, y: 0.2, w: 0.5, h: 0.5 }, size: 0.6, position: 'bottom' }, b: { frame: null, size: 1, position: 'top' } },
    notes: { a: 'Body of A\n\n![[shared.png]]' }
  });
  await harness.prepare();
  assert.deepEqual([...harness.exporter.images.keys()].sort(), ['image-1', 'image-2'], 'ensureImages lists the cover and canvas pictures once each, with the one the note embeds');
  const result = harness.exporter.assemble({ includeDetail: true, includeImages: true });
  assert.deepEqual(plain(result.leakCategories), []);
  const [a, b] = result.payload.nodes;
  assert.equal(a.cover.asset, result.payload.images[0].asset, 'the cover, the picture on the canvas and the one in the note are the same asset');
  assert.match(a.detailHtml, new RegExp(`vam-asset:${a.cover.asset}"`));
  assert.deepEqual(plain(a.cover), { asset: a.cover.asset, frame: [0.1, 0.2, 0.5, 0.5], size: 0.6, position: 'bottom' });
  assert.deepEqual(plain(b.cover), { asset: b.cover.asset }, 'default look values are not written');
  assert.notEqual(b.cover.asset, a.cover.asset);
  assert.equal(Object.keys(result.payload.assets).length, 2, 'two pictures, not four');
});

test('share exporter covers: naming the cover pictures looks each registered picture up once, not once per cover', async () => {
  const count = 40;
  const extraNodes = Array.from({ length: count }, (_, i) => ({ id: `n${i}`, path: `Folder/N${i}.md`, parentId: 'a', x: 0, y: 0, collapsed: false }));
  const files = extraNodes.map((_, i) => `Pics/p${i}.png`);
  const harness = matchMapHarness({ files: [...files, 'Pics/shared.png'], extraNodes, covers: Object.fromEntries(extraNodes.map((node, i) => [node.id, files[i]])), notes: { a: `Body\n\n${files.slice(0, 20).map(file => `![[${file.slice(5)}]]`).join('\n\n')}` } });
  await harness.exporter.ensureRendered(ticket(), () => {});
  const cache = harness.exporter.app.metadataCache;
  const real = cache.getFirstLinkpathDest;
  let lookups = 0;
  cache.getFirstLinkpathDest = (...args) => { lookups++; return real(...args); };
  const registered = harness.exporter.registry.entries();
  harness.exporter.nameExtraImages();
  assert.equal(harness.exporter.registry.entries().length, registered.length, 'every cover has a name already');
  // Note a names p0.png first (image-1); the cover of n0 is the same file, so it takes that name and not its own later one.
  assert.equal(harness.exporter.coverNames.get('n0'), 'image-1');
  assert.equal(harness.exporter.coverNames.get('n39'), registered.find(item => item.ref === 'Pics/p39.png').name);
  assert.ok(lookups <= registered.length, `one lookup per registered picture (${registered.length}), got ${lookups}`);
});

test('share exporter pictures: three are converted at a time, the file keeps their order, and a cancelled build stores nothing more', async () => {
  const files = Array.from({ length: 8 }, (_, i) => `Pics/p${i}.png`);
  const run = async (current, delay) => {
    const harness = matchMapHarness({ files, notes: { a: files.map(file => `![[${file.slice(5)}]]`).join('\n\n') } });
    await harness.exporter.ensureRendered(ticket(), () => {});
    let open = 0, most = 0, reads = 0;
    harness.exporter.app.vault.readBinary = async file => {
      reads++; most = Math.max(most, ++open);
      await new Promise(resolve => setTimeout(resolve, delay(Number(file.path.match(/\d/)[0]))));
      open--; throw new Error('unreadable');
    };
    const progress = [];
    const done = harness.exporter.ensureImages({ ...ticket(), isCurrent: current }, value => progress.push(value.done));
    return { harness, done, progress, most: () => most, reads: () => reads };
  };
  const full = await run(() => true, i => (i % 3 === 0 ? 20 : 1));
  await full.done;
  assert.equal(full.most(), 3);
  assert.deepEqual([...full.harness.exporter.images.keys()], files.map((_, i) => `image-${i + 1}`), 'in the order the notes show them');
  assert.deepEqual(full.progress, [...full.progress].sort((a, b) => a - b), 'the count never goes back');
  assert.equal(full.progress.at(-1), 8);
  let live = true;
  const cut = await run(() => live, () => 5);
  live = false;
  await assert.rejects(cut.done, { name: 'StaleBuildError' });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(cut.harness.exporter.images.size, 0);
  assert.equal(cut.reads(), 3, 'no picture starts after the build was cancelled');
});

test('share exporter covers: without images or without notes there is no asset, no cover and a placeholder image; an unreadable picture counts as failed', async () => {
  const build = () => matchMapHarness({ canvasItems: [anchoredImage()], covers: { a: 'Pics/shared.png', b: 'Pics/cover-b.png' }, notes: { a: 'Body' }, unreadable: ['Pics/cover-b.png'] });
  for (const options of [{ includeDetail: true, includeImages: false }, { includeDetail: false, includeImages: true }, { includeDetail: false, includeImages: false }]) {
    const harness = build();
    await harness.prepare();
    const result = harness.exporter.assemble(options);
    assert.equal(result.payload.nodes.some(node => 'cover' in node), false, JSON.stringify(options));
    assert.equal('asset' in result.payload.images[0], false);
    assert.equal(result.payload.images[0].note, 'Beef cuts');
    assert.deepEqual(plain(result.payload.assets), {});
    assert.equal(result.failedImages, 0, 'a picture that is left out is not a failure');
  }
  const harness = build();
  await harness.prepare();
  const result = harness.exporter.assemble({ includeDetail: true, includeImages: true });
  assert.equal(result.failedImages, 1);
  assert.ok(result.payload.nodes[0].cover.asset);
  assert.equal('cover' in result.payload.nodes[1], false, 'the unreadable cover is left out');
  const missing = matchMapHarness({ canvasItems: [anchoredImage({ path: 'Pics/missing.png' })], notes: { a: 'Body' } });
  await missing.prepare();
  const lost = missing.exporter.assemble({ includeDetail: true, includeImages: true });
  assert.equal('asset' in lost.payload.images[0], false);
  assert.equal(lost.failedImages, 1);
});

test('share exporter: a cover, a preview or an embedded note\'s picture that is gone from the vault is counted, not dropped in silence', async () => {
  const harness = matchMapHarness({ notes: { a: 'Body ![[Other]]', b: 'Body' } });
  const { exporter } = harness;
  exporter.source.lostPictures = new Map([['b', 1]]);
  const note = { path: 'Notes/Other.md', extension: 'md', basename: 'Other' };
  const lookup = exporter.app.metadataCache.getFirstLinkpathDest;
  exporter.app.metadataCache.getFirstLinkpathDest = ref => (ref === 'Other' ? note : lookup(ref));
  exporter.app.vault.cachedRead = async () => 'Text ![[gone.png]] ![[shared.png]] ![[gone.pdf]]';
  await harness.prepare();
  assert.equal(exporter.assemble({ includeDetail: true, includeImages: true }).failedImages, 2, 'one cover or preview picture, one in an embedded note; a missing file is no picture');
  assert.equal(exporter.assemble({ includeDetail: true, includeImages: false }).failedImages, 0, 'pictures left out on purpose are no failure');
});

test('share exporter layout: a non-default map layout and branch layouts are carried, the default is not', () => {
  const extra = [{ id: 'c', path: 'Folder/C.md', parentId: 'a', x: 0, y: 0, collapsed: false, layout: { direction: 'down' } }];
  const right = matchMapHarness({ extraNodes: extra }).exporter.assemble({ includeDetail: false, includeImages: false });
  assert.equal('layout' in right.payload, false);
  assert.deepEqual(plain(right.payload.nodes[2].layout), { direction: 'down' });
  assert.equal('layout' in right.payload.nodes[0], false);
  const harness = matchMapHarness({});
  harness.map.layout = { direction: 'balanced', spacing: 'compact' };
  assert.deepEqual(plain(harness.exporter.assemble({ includeDetail: false, includeImages: false }).payload.layout), { direction: 'balanced', spacing: 'compact' });
});

test('share exporter: an outside data folder of this map (as typed, and its real path) blocks the export; another map\'s folder does not', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-ext-')));
  try {
    const realDir = path.join(tmp, 'real', 'research'); fs.mkdirSync(realDir, { recursive: true });
    const alias = path.join(tmp, 'alias'); fs.symlinkSync(realDir, alias);
    class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
    const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
    const map = { id: 'map-1', title: 'Map', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [{ id: 'a', path: 'Folder/A.md', parentId: null, x: 0, y: 0, collapsed: false }] };
    const store = { 'vam-map-external-sources:map-1': [{ path: alias, label: 'alias' }], 'vam-map-external-sources:map-2': [{ path: '/elsewhere/zzz', label: 'zzz' }] };
    const run = summary => new module.ShareExporter({ vault: { adapter: new FileSystemAdapter(), getName: () => 'V' }, loadLocalStorage: key => store[key] ?? null }, { map, notes: new Map([['a', { title: 'A', summary, status: 'idea', model: '' }]]), mapPath: 'Folder/Map.md' }, { vamVersion: '1', language: 'en' }).assemble({ includeDetail: false, includeImages: false });
    assert.deepEqual(plain(run('clean text').leakCategories), []);
    for (const leak of [alias, realDir, `see ${realDir}/a.md`]) {
      const blocked = run(leak);
      assert.ok(blocked.leakCategories.includes('external-path'), leak);
      assert.equal(blocked.html, undefined); assert.equal(blocked.bytes, 0);
    }
    assert.deepEqual(plain(run('/elsewhere/zzz').leakCategories), [], 'only this map\'s folders are forbidden');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('share: names of AI models are shared when the user has seen every place and says so; any other find still blocks', async () => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const node = (id, name) => ({ id, path: `Folder/${name}.md`, parentId: null, x: 0, y: 0, collapsed: false });
  const map = { id: 'map-1', title: 'Map', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [node('a', 'Aa'), node('b', 'Bb')] };
  const note = (title, summary) => ({ title, summary, status: 'idea', model: 'claude-opus-9' });
  const made = summary => new module.ShareExporter({ vault: { adapter: new FileSystemAdapter(), getName: () => 'V' }, loadLocalStorage: () => null }, { map, notes: new Map([['a', note('First', summary)], ['b', note('Comparing claude-opus-9', 'fine')]]), mapPath: 'Folder/Map.md' }, { vamVersion: '1', language: 'en' });
  const short = { includeDetail: false, includeImages: false };
  const text = `We asked claude-opus-9 first. ${'x '.repeat(60)}Then claude-opus-9 again.`;
  const blocked = made(text).assemble(short);
  assert.equal(blocked.html, undefined, 'not without the user');
  assert.deepEqual(plain(blocked.leakCategories), ['model-name']);
  const allowed = made(text).assemble({ ...short, allowModelNames: true });
  assert.ok(allowed.html?.includes('claude-opus-9'));
  assert.equal(allowed.modelNames.length, 3, 'every place, two in one card'); assert.match(allowed.modelNames[1].excerpt, /Then claude-opus-9 again/);
  // In code and in an attribute too: what is not listed is not agreed to.
  const { leakExcerpts } = load('experiences/sharing/share-leak-scan.ts');
  const names = [{ category: 'model-name', value: 'claude-opus-9' }];
  assert.deepEqual(plain(leakExcerpts({ detailHtml: '<p>Run <code>claude-opus-9</code> now</p><pre>x</pre><img alt="claude-opus-9">' }, names)), ['Run claude-opus-9 now x', '']);
  for (const other of ['see Folder/Aa.md', '/Users/me/Vault/x', 'app://x', 'relevance-tier']) {
    const both = made(`${text} ${other}`).assemble({ ...short, allowModelNames: true });
    assert.equal(both.html, undefined, other); assert.equal(both.modelNames, undefined); assert.ok(both.leakCategories.length > 1);
  }
  // The dialog, on the real exporter: the list, the box, and the box again after the content changes.
  const exporter = made(text); exporter.ensureRendered = async () => {}; exporter.ensureImages = async () => {};
  const h = modalHarness({ exporter }); h.modal.open(); await tick(); await tick();
  const box = () => h.find(h.modal.warningsEl, i => i.tag === 'input');
  assert.match(h.text(), /name an AI model: 3/); assert.match(h.text(), /Comparing claude-opus-9/);
  assert.doesNotMatch(h.text(), /Not saved/); assert.equal(h.button('Save as a file').disabled, true);
  box().checked = true; box().listeners.change();
  assert.equal(h.button('Save as a file').disabled, false); assert.equal(box().checked, true); assert.match(h.text(), /name an AI model: 3/);
  // A translation brings a place the user has not seen: asked again.
  h.modal.translationArg = () => { exporter.source.notes.get('b').summary = 'claude-opus-9 in another language'; return undefined; };
  h.modal.applyTranslation(); h.modal.render();
  assert.equal(box().checked, false); assert.equal(h.button('Save as a file').disabled, true); assert.match(h.text(), /name an AI model: 4/);
  box().checked = true; box().listeners.change(); assert.equal(h.button('Save as a file').disabled, false);
  h.modal.restart(); await tick(); await tick();
  assert.equal(box().checked, false, 'other content is asked about again'); assert.equal(h.button('Save as a file').disabled, true);
});

test('share exporter: an outside folder path with & is blocked when the page text carries it as an HTML entity', () => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const map = { id: 'map-1', title: 'Map', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [{ id: 'a', path: 'Folder/A.md', parentId: null, x: 0, y: 0, collapsed: false }] };
  const store = { 'vam-map-external-sources:map-1': [{ path: '/outside/R&D', label: 'R&D' }] };
  const run = summary => new module.ShareExporter({ vault: { adapter: new FileSystemAdapter(), getName: () => 'V' }, loadLocalStorage: key => store[key] ?? null }, { map, notes: new Map([['a', { title: 'A', summary, status: 'idea', model: '' }]]), mapPath: 'Folder/Map.md' }, { vamVersion: '1', language: 'en' }).assemble({ includeDetail: false, includeImages: false });
  for (const leak of ['/outside/R&D/a.md', '/outside/R&amp;D/a.md', '/outside/R&#38;D']) { const blocked = run(`see ${leak}`); assert.ok(blocked.leakCategories.includes('external-path'), leak); assert.equal(blocked.html, undefined); }
  assert.deepEqual(plain(run('see R&D label').leakCategories), []);
});

test('share dom: what the stylesheet hides in Obsidian (work-record callouts, hidden plan parts, marker-only paragraphs) is removed; the plan block stays', () => {
  const record = el('div', { class: 'callout', 'data-callout': 'vam-book' }, [el('p', {}, [], '舊版備份在 Agent Workspace/筆記風格/備份/筆記/x.md')]);
  const upper = el('div', { class: 'callout is-collapsed', 'data-callout': 'VAM-BOOK' }, [el('p', {}, [], 'slots')]);
  const plan = el('div', { class: 'callout vam-book-plan', 'data-callout': 'vam-book' }, [
    el('p', {}, [], 'shown plan'),
    el('div', { class: 'vam-book-plan-hidden' }, [el('p', {}, [], 'structure')])
  ]);
  const info = el('div', { class: 'callout', 'data-callout': 'info' }, [el('p', {}, [], 'kept')]);
  const ownHidden = el('span', { class: 'vam-book-plan-hidden' }, [], 'outside a plan: kept');
  const marker = el('p', { class: 'vam-internal-marker-only' });
  const root = el('div', {}, [el('section', {}, [record]), upper, plan, info, ownHidden, marker, el('p', {}, [], 'body')]);
  assert.equal(dom.dropHiddenContent(root), 4);
  const texts = node => [node.textContent, ...node.children.flatMap(texts)].filter(Boolean);
  assert.deepEqual(texts(root), ['shown plan', 'kept', 'outside a plan: kept', 'body']);
});

test('share dom: the AI proofread boxes (vam-review, folded, attention) never reach readers; other callouts stay', () => {
  const proof = el('div', { class: 'callout', 'data-callout': 'vam-review' }, [el('div', { class: 'callout-title' }, [], 'AI 校對：查了 7 項，修了 1 處，0 處沒修好')]);
  const folded = el('div', { class: 'callout is-collapsed', 'data-callout': 'VAM-REVIEW' }, [el('p', {}, [], 'handled')]);
  const attention = el('div', { class: 'callout', 'data-callout': 'vam-review', 'data-callout-metadata': 'vam-attention' }, [el('p', {}, [], 'needs a look')]);
  const info = el('div', { class: 'callout', 'data-callout': 'info' }, [el('p', {}, [], 'kept')]);
  const root = el('div', {}, [proof, el('p', {}, [], 'body'), el('section', {}, [folded]), attention, info]);
  assert.equal(dom.dropHiddenContent(root), 3);
  const texts = node => [node.textContent, ...node.children.flatMap(texts)].filter(Boolean);
  assert.deepEqual(texts(root), ['body', 'kept']);
});

test('share exporter complete: type and shape come from the note; a free picture joins the pictures without its path', async () => {
  const harness = matchMapHarness({ canvasItems: [{ id: 'free1', kind: 'image', path: 'Pics/other.png', x: 3, y: 4, w: 50, h: 60 }, { id: 'bd', kind: 'boundary', members: ['a', 'b', 'free1'], label: 'Frame' }] });
  harness.exporter.source.notes.get('a').topicKind = 'hypothesis';
  harness.exporter.source.notes.get('b').topicKind = 'evidence';
  await harness.prepare();
  let result = harness.exporter.assemble({ includeDetail: true, includeImages: true });
  const [na, nb] = plain(result.payload.nodes);
  assert.deepEqual([na.kind, na.shape, nb.kind, nb.shape], ['hypothesis', 'diamond', 'evidence', 'folded']);
  const free = plain(result.payload.images)[0];
  assert.deepEqual(Object.keys(free).sort(), ['anchors', 'asset', 'free', 'h', 'id', 'w', 'x', 'y']);
  assert.deepEqual(free.anchors, []);
  assert.ok(result.payload.assets[free.asset]);
  assert.equal(harness.serialised(result).includes('Pics/other.png'), false);
  assert.deepEqual(plain(result.payload.boundaries), [{ id: 'bd', members: ['a', 'b', 'free1'], label: 'Frame' }]);
  // Images off: the picture is still listed (the viewer draws a text placeholder), with no asset.
  result = harness.exporter.assemble({ includeDetail: true, includeImages: false });
  assert.deepEqual(plain(result.payload.images), [{ id: 'free1', x: 3, y: 4, w: 50, h: 60, anchors: [], free: true }]);
});

test('share exporter complete: a map without new data adds no new field to the payload, and a vault with a missing free picture still lists it', async () => {
  const harness = matchMapHarness({ files: [], canvasItems: [{ id: 'free1', kind: 'image', path: 'Gone/x.png', x: 0, y: 0, w: 5, h: 5 }] });
  await harness.prepare();
  const result = harness.exporter.assemble({ includeDetail: true, includeImages: true });
  assert.deepEqual(plain(result.payload.images), [{ id: 'free1', x: 0, y: 0, w: 5, h: 5, anchors: [], free: true }], 'nothing silently disappears');
  assert.equal(result.leakCategories.length, 0);
  assert.equal(harness.serialised(result).includes('Gone/x.png'), false);
  for (const key of ['attachments', 'relations', 'boundaries']) assert.equal(key in result.payload, false, `no ${key} for a map without them`);
  for (const node of result.payload.nodes) for (const key of ['kind', 'markers', 'color', 'style', 'links', 'relevance']) assert.equal(key in node, false, `a plain card has no ${key}`);
});

// ---- P4: inline note embeds ----
test('share dom: a vam-embed callout keeps its type and its content; a work record or plan block inside the embedded content is dropped, the rest kept', () => {
  const record = el('div', { class: 'callout', 'data-callout': 'vam-book' }, [el('p', {}, [], 'record')]);
  const inner = el('div', { class: 'callout-content' }, [el('p', {}, [], 'embedded text'), record]);
  const box = el('div', { class: 'callout', 'data-callout': 'vam-embed' }, [el('div', { class: 'callout-title' }, [el('div', { class: 'callout-title-inner' }, [], 'Embedded: T')]), inner]);
  const root = el('div', {}, [box]);
  assert.equal(dom.dropHiddenContent(root), 1);
  dom.scrubShareTree(root, { allowStyle: true });
  assert.equal(root.children[0].getAttribute('data-callout'), 'vam-embed');
  assert.deepEqual(plain(tags(root).filter(name => name === 'p')), ['p']);
});

test('share exporter embeds: embedded notes are read from the vault (whole, heading, block), only Markdown notes of the vault, never the note itself, and render through the cleaner', async () => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const clean = load('experiences/sharing/share-clean.ts');
  const files = { 'Folder/Src.md': { path: 'Folder/Src.md', extension: 'md', text: '---\nk: v\n---\nWhole body\n\n## H\nHeading body\n\nBlock text ^b1\n' }, 'Folder/Data.csv': { path: 'Folder/Data.csv', extension: 'csv', text: 'a,b' }, 'Agent/Hidden.md': { path: 'Agent/Hidden.md', extension: 'md', text: 'internal' } };
  const reads = [];
  const app = {
    vault: { adapter: new FileSystemAdapter(), getName: () => 'V', cachedRead: async file => { reads.push(file.path); return file.text; } },
    metadataCache: { getFirstLinkpathDest: (ref, from) => files[`Folder/${ref}.md`] ?? files[ref] ?? files[`${ref}.md`] ?? null }
  };
  const node = { id: 'a', path: 'Folder/A.md', parentId: null, x: 0, y: 0, collapsed: false };
  const map = { id: 'm', title: 'M', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [node] };
  const detail = '![[Src]]\n\n![[Src#H]]\n\n![[Src#^b1]]\n\n![[Src#Nope]]\n\n![[A]]\n\n![[Data.csv]]\n\n![[Agent/Hidden]]';
  const notes = new Map([['a', { title: 'A', summary: 'S', status: 'idea', model: '', detail }]]);
  const exporter = new module.ShareExporter(app, { map, notes, mapPath: 'Maps/M/Map.md' }, { vamVersion: '1', language: 'en', internalFolders: ['Agent'] });
  let markdown = '';
  exporter.renderOne = async (md, titles, ids, embeds) => {
    markdown = clean.cleanShareMarkdown(md, { titleOf: t => titles.get(t), embedOf: t => embeds.get(t), embedTitle: t => `Embedded: ${t}`, assets: exporter.registry }).markdown;
    return { html: markdown, diagrams: [], diagramsUnsourced: 0, localRefs: 0, attachments: [], mermaidUndrawn: 0, mermaidBlocked: 0 };
  };
  await exporter.ensureRendered({ generation: 0, signal: new AbortController().signal, isCurrent: () => true }, () => {});
  assert.deepEqual([...new Set(reads)], ['Folder/Src.md'], 'only the one vault note is read (once per target as written)');
  assert.ok(markdown.includes('> [!vam-embed] Embedded: Src\n> Whole body'), markdown);
  assert.ok(!markdown.includes('k: v'), 'frontmatter is not shown');
  assert.ok(markdown.includes('> ## H\n> Heading body'));
  assert.ok(markdown.includes('> [!vam-embed] Embedded: Src\n> Block text\n'));
  assert.equal((markdown.match(/\[!vam-embed\]/g) ?? []).length, 3, 'a missing heading, the note itself, a non-Markdown file and an internal folder give no box');
  assert.ok(markdown.includes('Nope') || markdown.includes('Src'), 'the missing heading keeps its title');
  assert.ok(markdown.includes('Data.csv') && markdown.includes('Hidden'));
});

// ---- P5: file attachments, and embedded content keeps to its own note ----
const p5Exporter = (files, extra = {}) => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const binaryReads = [];
  const byPath = Object.fromEntries(Object.values(files).map(file => [file.path, file]));
  const app = {
    vault: { adapter: new FileSystemAdapter(), getName: () => 'V', cachedRead: async file => file.text, readBinary: async file => { binaryReads.push(file.path); return extra.readBinary ? extra.readBinary(file) : new TextEncoder().encode('ABC').buffer; }, getFileByPath: path => byPath[path] ?? null },
    metadataCache: { getFirstLinkpathDest: (ref, from) => byPath[ref] ?? files[ref] ?? byPath[`${ref}.md`] ?? null }
  };
  const node = { id: 'a', path: 'Folder/A.md', parentId: null, x: 0, y: 0, collapsed: false };
  const map = { id: 'm', title: 'M', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [node] };
  const notes = new Map([['a', { title: 'A', summary: 'S', status: 'idea', model: '', detail: extra.detail ?? 'x' }]]);
  const exporter = new module.ShareExporter(app, { map, notes, mapPath: 'Folder/Map.md' }, { vamVersion: '1', language: 'en', internalFolders: ['Agent'] });
  return { exporter, binaryReads, node };
};
const ticket = () => ({ generation: 0, signal: new AbortController().signal, isCurrent: () => true });
const mk = (path, size, extension = path.split('.').pop()) => ({ path, name: path.split('/').pop(), basename: path.split('/').pop().replace(/\.[^.]*$/, ''), extension, stat: { size }, text: '' });

test('share exporter embeds: an embedded note that cannot be read shows its title only and does not stop the build', async () => {
  const gone = { path: 'Other/Gone.md', extension: 'md', basename: 'Gone' };
  const fine = { path: 'Other/Fine.md', extension: 'md', basename: 'Fine', text: 'Fine body' };
  const { exporter } = p5Exporter({ Gone: gone, Fine: fine }, { detail: '![[Gone]]\n\n![[Fine]]' });
  exporter.app.vault.cachedRead = async file => { if (file === gone) throw new Error('ENOENT'); return file.text; };
  let seen;
  exporter.renderOne = async (md, titles, ids, embeds) => { seen = [...embeds.keys()]; return { html: '', diagrams: [], diagramsUnsourced: 0, localRefs: 0, files: [], attachments: [], mermaidUndrawn: 0, mermaidBlocked: 0 }; };
  await exporter.ensureRendered(ticket(), () => {});
  assert.deepEqual(seen, ['Fine']);
});

test('share exporter attachments: cards carry the file name only; a file over 10 MB, missing or internal is listed without bytes; images off gives no bytes; the bytes are an opaque data URI', async () => {
  const files = { 'Docs/Private/report.pdf': mk('Docs/Private/report.pdf', 3), 'Docs/big.zip': mk('Docs/big.zip', 10 * 1024 * 1024 + 1), 'Agent/secret.pdf': mk('Agent/secret.pdf', 3), 'Docs/page.html': mk('Docs/page.html', 3) };
  const { exporter, binaryReads } = p5Exporter(files);
  const names = ['Docs/Private/report.pdf', 'Docs/big.zip', 'Agent/secret.pdf', 'gone/missing.pdf', 'Docs/page.html', 'Docs/Private/report.pdf'].map(ref => exporter.registerFile(ref, 'Folder/A.md'));
  assert.deepEqual(plain(names), ['file-1', 'file-2', 'file-3', 'file-4', 'file-5', 'file-1'], 'the same file keeps its name');
  exporter.rendered.set('a', { html: '', diagrams: [], diagramsUnsourced: 0, localRefs: 0, attachments: [], files: names, mermaidUndrawn: 0, mermaidBlocked: 0 });
  await exporter.readFiles(ticket());
  assert.deepEqual(plain(binaryReads), ['Docs/Private/report.pdf', 'Docs/page.html'], 'no read for a big, internal or missing file');
  const on = exporter.buildPayload({ includeDetail: true, includeImages: true }).payload;
  assert.deepEqual(plain(on.attachments.map(item => [item.name, item.file, item.size, item.asset ?? null])), [['file-1', 'report.pdf', 3, 'file-1'], ['file-2', 'big.zip', 10485761, null], ['file-3', 'secret.pdf', 0, null], ['file-4', 'missing.pdf', 0, null], ['file-5', 'page.html', 3, 'file-5']]);
  assert.equal(on.assets['file-1'], 'data:application/octet-stream;base64,QUJD');
  assert.equal(on.assets['file-5'], 'data:application/octet-stream;base64,QUJD', 'an .html file is still opaque bytes');
  assert.equal(JSON.stringify(on).includes('Docs/Private') || JSON.stringify(on).includes('Agent/'), false, 'no vault path in the payload');
  const off = exporter.buildPayload({ includeDetail: true, includeImages: false }).payload;
  assert.equal(off.attachments.length, 5);
  assert.equal(off.attachments.some(item => item.asset), false);
  assert.deepEqual(plain(Object.keys(off.assets)), []);
  assert.equal('attachments' in exporter.buildPayload({ includeDetail: false, includeImages: false }).payload, false);
  const plainMap = p5Exporter({}).exporter.buildPayload({ includeDetail: true, includeImages: true }).payload;
  assert.equal('attachments' in plainMap, false, 'a map without files has no new field');
  assert.equal(on.nodes.length, 1);
});

test('share exporter attachments: actual bytes must match the registered size and stay within the limit', async () => {
  const files = {
    'Docs/grown.pdf': mk('Docs/grown.pdf', 3),
    'Docs/empty.pdf': mk('Docs/empty.pdf', 3),
    'Docs/changed.pdf': mk('Docs/changed.pdf', 3),
    'Docs/stable.pdf': mk('Docs/stable.pdf', 3)
  };
  const { exporter, binaryReads } = p5Exporter(files, {
    readBinary: file => new ArrayBuffer({
      'Docs/grown.pdf': 10 * 1024 * 1024 + 1,
      'Docs/empty.pdf': 0,
      'Docs/changed.pdf': 4,
      'Docs/stable.pdf': 3
    }[file.path])
  });
  const names = Object.keys(files).map(ref => exporter.registerFile(ref, 'Folder/A.md'));
  exporter.rendered.set('a', { html: '', diagrams: [], diagramsUnsourced: 0, localRefs: 0, attachments: [], files: names, mermaidUndrawn: 0, mermaidBlocked: 0 });
  await exporter.readFiles(ticket());
  assert.deepEqual(plain(binaryReads), Object.keys(files));
  const payload = exporter.buildPayload({ includeDetail: true, includeImages: true }).payload;
  assert.deepEqual(plain(payload.attachments.map(item => item.asset ?? null)), [null, null, null, 'file-4']);
  assert.deepEqual(plain(Object.keys(payload.assets)), ['file-4']);
  assert.equal(payload.assets['file-4'], 'data:application/octet-stream;base64,AAAA');
});

test('share exporter embeds: embedded images resolve from the embedded note own folder, internal-folder pictures never enter, and a picture dropped in the check cannot return through the embed', async () => {
  const SOURCE = 'Intro\n\n![[../img/x.png]]\n\n![[../Agent/s.png]]\n\n![alt](../img/y.png)\n\nSource: [Site](https://example.org/p) · by X · CC-BY-NC 4.0\n';
  const files = { 'Notes/Sub/Emb.md': { ...mk('Notes/Sub/Emb.md', 5, 'md'), text: SOURCE }, 'Notes/img/x.png': mk('Notes/img/x.png', 5), 'Notes/img/y.png': mk('Notes/img/y.png', 5), 'Agent/s.png': mk('Agent/s.png', 5) };
  files['Notes/Agent/s.png'] = files['Agent/s.png'];
  const { exporter, node } = p5Exporter(files, { detail: '![[Notes/Sub/Emb]]' });
  const read = await exporter.readEmbeds('![[Notes/Sub/Emb]]', 'Folder/A.md', 'a', 0);
  const text = [...read.values()][0];
  assert.ok(text.includes('![[Notes/img/x.png]]'), text);
  assert.ok(text.includes('![[Notes/img/y.png|alt]]'), text);
  assert.ok(!text.includes('Agent/s.png') && !text.includes('../'), text);
  assert.equal(exporter.embeddedFigureProblems().length, 0, 'a picture without its own source line is not a licence problem');
  // A picture line followed by a source line: checked, numbered after the card own pictures, and dropped on request.
  files['Notes/Sub/Emb.md'].text = '![[../img/x.png]]\nSource: [Site](https://example.org/p) · by X · CC-BY-NC 4.0\n\nKept\n';
  const before = await exporter.readEmbeds('![[Notes/Sub/Emb]]', 'Folder/A.md', 'a', 2);
  assert.ok([...before.values()][0].includes('x.png'));
  assert.deepEqual(plain(exporter.embeddedFigureProblems().map(item => [item.id, item.index, item.problem])), [['a', 2, 'nc']]);
  exporter.dropFigures(new Map([['a', new Set([2])]]));
  const after = await exporter.readEmbeds('![[Notes/Sub/Emb]]', 'Folder/A.md', 'a', 2);
  assert.equal([...after.values()][0].trim(), 'Kept');
  assert.equal(node.id, 'a');
});

// ---- review R1 fixes ----
test('share exporter links: nodeIds keys are the path without .md, the file name and the title; a name two cards share has no link', () => {
  const { exporter } = p5Exporter({});
  const node = (id, path) => ({ id, path, parentId: null, x: 0, y: 0, collapsed: false });
  exporter.source.map.nodes = [node('water', 'Folder/Water.md'), node('other', 'Other/Water.md'), node('salt', 'Folder/Sub/Salt.md')];
  exporter.source.notes = new Map([['water', { title: 'Water in food' }], ['other', { title: 'Elsewhere' }], ['salt', { title: 'Salt' }], ['ghost', { title: 'No card' }]]);
  const ids = plain(Object.fromEntries(exporter.nodeIds()));
  assert.deepEqual(ids, { 'Folder/Water': 'water', 'Water in food': 'water', 'Other/Water': 'other', Elsewhere: 'other', 'Folder/Sub/Salt': 'salt', Salt: 'salt' });
  assert.equal('Water' in ids, false, 'the name two cards share goes to no card');
  assert.equal(exporter.nodeIds().get('Salt'), 'salt');
  exporter.source.notes.delete('salt');
  assert.equal(exporter.nodeIds().has('Folder/Sub/Salt'), false, 'a card without a note has no key');
});

test('share exporter links: a marked link survives the scrub into the final html as a node link, and the exporter applies links after the scrub', () => {
  const supportHtml = require('../support-html-dom.cjs');
  const links = load('experiences/sharing/share-node-links.ts');
  const dom = load('experiences/sharing/share-dom.ts');
  const root = supportHtml.parse(`<p>See ${links.markNodeLink('water', 'Water')} and <span onclick="x()" data-x="1">${links.markNodeLink('gone', 'Gone')}</span></p>`);
  dom.scrubShareTree(root);
  assert.ok(root.childNodes[0].innerHTML.includes(links.NODE_LINK_START), 'the scrub leaves the mark text alone');
  links.applyNodeLinks(root, new Set(['water']), () => new supportHtml.El('a', root.ownerDocument));
  const out = supportHtml.serialize(root);
  assert.ok(out.includes('<a class="vam-node-link" href="#vam-node-water">Water</a>') || out.includes('<a href="#vam-node-water" class="vam-node-link">Water</a>'), out);
  assert.ok(!/[\uE000-\uE004]/.test(out) && out.includes('Gone'), 'an unknown id ends as text');
  const source = fs.readFileSync(path.join(repoRoot, 'experiences/sharing/share-exporter.ts'), 'utf8');
  const body = source.slice(source.indexOf('private finish('));
  assert.ok(body.indexOf('replaceMediaWithLinks(') < body.indexOf('sanitizeHTMLToDom(') && body.indexOf('scrubShareTree(clean)') < body.indexOf('applyNodeLinks('), 'media links first, then sanitize and scrub, then the node links');
});

test('share exporter embeds: a picture dropped in the image check is also left out of the embedded note on the first build', async () => {
  const files = { 'Notes/Sub/Emb.md': { ...mk('Notes/Sub/Emb.md', 5, 'md'), text: '![[../img/x.png]]\nSource: [Site](https://example.org/p) · by X · CC-BY-NC 4.0\n\nKept\n' }, 'Notes/img/x.png': mk('Notes/img/x.png', 5) };
  const { exporter } = p5Exporter(files, { detail: '![[Notes/Sub/Emb]]' });
  let seen = null;
  exporter.renderOne = async (md, titles, ids, embeds) => { seen = [...embeds.values()][0]; return { html: seen, diagrams: [], diagramsUnsourced: 0, localRefs: 0, attachments: [], files: [], mermaidUndrawn: 0, mermaidBlocked: 0 }; };
  exporter.dropFigures(new Map([['a', new Set([0])]]));
  await exporter.ensureRendered(ticket(), () => {});
  assert.ok(seen !== null && !seen.includes('x.png') && seen.includes('Kept'), `first build: ${seen}`);
  exporter.dropFigures(new Map());
  await exporter.ensureRendered(ticket(), () => {});
  assert.ok(seen.includes('x.png'), 'cleared: the picture is back');
});

test('share exporter embeds: a card\'s own cover that is a picture of the embedded note goes with it, and comes back', async () => {
  const files = { 'Notes/Sub/Emb.md': { ...mk('Notes/Sub/Emb.md', 5, 'md'), text: '![[../img/x.png]]\nSource: [Site](https://example.org/p) · by X · CC-BY-NC 4.0\n\nKept\n' }, 'Notes/img/x.png': mk('Notes/img/x.png', 5) };
  const { exporter } = p5Exporter(files, { detail: '![[Notes/Sub/Emb]]' });
  exporter.source.covers = new Map([['a', 'Notes/img/x.png']]);
  let drawn = '';
  exporter.renderOne = async md => { drawn = md; return { html: md, diagrams: [], diagramsUnsourced: 0, localRefs: 0, attachments: [], files: [], mermaidUndrawn: 0, mermaidBlocked: 0 }; };
  const covered = async choice => { exporter.dropFigures(new Map(choice)); await exporter.ensureRendered(ticket(), () => {}); return drawn.includes('x.png'); };
  assert.equal(await covered([]), true, 'first build: the cover is on top');
  assert.equal(await covered([['a', new Set([0])]]), false, 'left out after a first build: no cover either');
  assert.equal(await covered([]), true, 'kept again: the cover is back');
});

test('share export P6b: formulas are read before the sanitizer and filled as MathML after scrub and node links, with a visible source fallback', () => {
  const source = fs.readFileSync(path.join(repoRoot, 'experiences/sharing/share-exporter.ts'), 'utf8');
  const body = source.slice(source.indexOf('private finish('), source.indexOf('private fillFormulas('));
  assert.ok(body.indexOf('collectFormulas(host)') < body.indexOf('sanitizeHTMLToDom(') && body.indexOf('applyNodeLinks(') < body.indexOf('this.fillFormulas('), 'collect first, fill last');
  const fill = source.slice(source.indexOf('private fillFormulas('));
  const math = fs.readFileSync(path.join(repoRoot, 'experiences/sharing/share-math.ts'), 'utf8');
  assert.ok(/mathFromLatex\(/.test(fill) && /MATH_SOURCE_CLASS/.test(fill) && /share\.math_source_note/.test(fill), 'a failed conversion shows the LaTeX and a note');
  assert.ok(/mjx-math\[data-latex\]/.test(math) && /classList\.contains\("math-block"\)/.test(math), 'LaTeX from data-latex; display from math-block');
  for (const lang of ['en', 'zh-TW', 'zh-CN']) assert.ok(/"share\.math_source_note":/.test(fs.readFileSync(path.join(repoRoot, `i18n/${lang}.ts`), 'utf8')), lang);
});

test('sharing export R2: embeds inside %% and <!-- --> comments are never read', async () => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const files = { 'Folder/Draft.md': { path: 'Folder/Draft.md', extension: 'md', text: 'Public %%private remark%% tail' } };
  const reads = [];
  const app = { vault: { adapter: new FileSystemAdapter(), getName: () => 'V', cachedRead: async file => { reads.push(file.path); return file.text; } }, metadataCache: { getFirstLinkpathDest: (ref) => files[`Folder/${ref}.md`] ?? null } };
  const node = { id: 'a', path: 'Folder/A.md', parentId: null, x: 0, y: 0, collapsed: false };
  const map = { id: 'm', title: 'M', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [node] };
  const exporter = new module.ShareExporter(app, { map, notes: new Map(), mapPath: 'Maps/M/Map.md' }, { vamVersion: '1', language: 'en' });
  const embeds = await exporter.readEmbeds('%% ![[Draft]] %%\n\nx <!-- ![[Draft]] --> y\r\n%%\r\n![[Draft]]\r\n%%', 'Folder/A.md', 'a', 0);
  assert.equal(embeds.size, 0);
  assert.deepEqual(reads, []);
  const shown = await exporter.readEmbeds('![[Draft]]', 'Folder/A.md', 'a', 0);
  assert.equal(shown.get('Draft'), 'Public  tail');
});

test('share exporter embeds: an ordinary card note of another map is embedded with its content; only a Living Node note is withheld', async () => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const files = {
    'Folder/Ordinary.md': { path: 'Folder/Ordinary.md', extension: 'md', text: '---\nagent-map-node: true\nvisual-agent-map: other\n---\nORDINARY-CARD-BODY' },
    'Folder/Living.md': { path: 'Folder/Living.md', extension: 'md', text: '---\nagent-map-node: true\nai-card: true\nliving-node-state: ok\n---\nLIVING-INTERNALS' },
    'Folder/Region.md': { path: 'Folder/Region.md', extension: 'md', text: '---\nagent-map-node: true\n---\n<!-- vam-living-node:begin -->\nREGION-INTERNALS' }
  };
  const app = { vault: { adapter: new FileSystemAdapter(), getName: () => 'V', cachedRead: async file => file.text }, metadataCache: { getFirstLinkpathDest: ref => files[`Folder/${ref}.md`] ?? null } };
  const node = { id: 'a', path: 'Folder/A.md', parentId: null, x: 0, y: 0, collapsed: false };
  const map = { id: 'm', title: 'M', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [node] };
  const exporter = new module.ShareExporter(app, { map, notes: new Map(), mapPath: 'Maps/M/Map.md' }, { vamVersion: '1', language: 'en' });
  const embeds = await exporter.readEmbeds('![[Ordinary]]\n\n![[Living]]\n\n![[Region]]', 'Folder/A.md', 'a', 0);
  assert.equal(embeds.get('Ordinary'), 'ORDINARY-CARD-BODY');
  assert.equal(embeds.has('Living'), false);
  assert.equal(embeds.has('Region'), false);
});

test('share exporter acceptance fix: the shared map\'s own folder is content even inside a VAM folder; other VAM folders stay out', async () => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const clean = load('experiences/sharing/share-clean.ts');
  const list = [
    { path: 'Agent/Topics/M/Notes/Src.md', extension: 'md', name: 'Src.md', text: '## Prompt\n\nINTERNAL-PROMPT-TEXT\n\n## Detail\n\nMap body', stat: { size: 8 } },
    { path: 'Agent/Topics/M/Unassigned/Loose.md', extension: 'md', name: 'Loose.md', text: 'UNASSIGNED-NOTE-TEXT', stat: { size: 8 } },
    { path: 'Agent/Topics/Other/Notes/X.md', extension: 'md', name: 'X.md', text: 'OTHER-MAP-SECRET', stat: { size: 16 } },
    { path: 'Agent/Topics/M/Attachments/s.pdf', extension: 'pdf', name: 's.pdf', stat: { size: 3 } },
    { path: 'Agent/Records/r.pdf', extension: 'pdf', name: 'r.pdf', stat: { size: 3 } },
    { path: 'Agent/Topics/M/Attachments/board.canvas', extension: 'canvas', name: 'board.canvas', stat: { size: 3 } },
    { path: 'Agent/Topics/M/Chats/records/c1.jsonl', extension: 'jsonl', name: 'c1.jsonl', stat: { size: 30 } },
    { path: 'Agent/Topics/M/Chats/topics/t1.jsonl', extension: 'jsonl', name: 't1.jsonl', stat: { size: 30 } },
    { path: 'Agent/Topics/M/Chats/records/Talk.md', extension: 'md', name: 'Talk.md', text: 'CHAT-RECORD-SECRET', stat: { size: 18 } }
  ];
  const byKey = { Loose: list[1], Src: list[0], X: list[2], 's.pdf': list[3], 'r.pdf': list[4], 'board.canvas': list[5], 'c1.jsonl': list[6], 't1.jsonl': list[7], Talk: list[8] };
  const reads = [];
  const app = {
    vault: { adapter: new FileSystemAdapter(), getName: () => 'V', cachedRead: async file => { reads.push(file.path); return file.text; }, readBinary: async () => new TextEncoder().encode('ABC').buffer, getFileByPath: path => list.find(file => file.path === path) ?? null },
    metadataCache: { getFirstLinkpathDest: ref => byKey[ref] ?? null }
  };
  const node = { id: 'a', path: 'Agent/Topics/M/Notes/A.md', parentId: null, x: 0, y: 0, collapsed: false };
  const srcCard = { id: 's', path: 'Agent/Topics/M/Notes/Src.md', parentId: 'a', x: 0, y: 0, collapsed: false };
  const map = { id: 'm', title: 'M', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [node, srcCard] };
  const detail = '![[Src]]\n\n![[Src#Prompt]]\n\n![[Src#prompt]]\n\n![[Loose]]\n\n![[X]]\n\n![[s.pdf]]\n\n![[r.pdf]]\n\n![[board.canvas]]\n\n![[c1.jsonl]]\n\n![[t1.jsonl]]\n\n![[Talk]]';
  const notes = new Map([['a', { title: 'A', summary: 'S', status: 'idea', model: '', detail }], ['s', { title: 'Src', summary: 'S', status: 'idea', model: '', detail: 'Map body' }]]);
  const exporter = new module.ShareExporter(app, { map, notes, mapPath: 'Agent/Topics/M/Map.md' }, { vamVersion: '1', language: 'en', internalFolders: ['Agent'] });
  let markdown = '';
  exporter.renderOne = async (md, titles, ids, embeds) => {
    markdown += clean.cleanShareMarkdown(md, { titleOf: t => titles.get(t), embedOf: t => embeds.get(t), embedTitle: t => `Embedded: ${t}`, attachmentOf: ref => exporter.registerFile(ref, node.path), assets: exporter.registry }).markdown;
    return { html: markdown, diagrams: [], diagramsUnsourced: 0, localRefs: 0, attachments: [], files: [], mermaidUndrawn: 0, mermaidBlocked: 0 };
  };
  await exporter.ensureRendered({ generation: 0, signal: new AbortController().signal, isCurrent: () => true }, () => {});
  assert.deepEqual([...new Set(reads)], [], 'a card note comes from the card detail; nothing in the map folder is read raw');
  assert.ok(markdown.includes('> Map body'), markdown);
  assert.equal(markdown.includes('INTERNAL-PROMPT-TEXT'), false, 'an embedded card never shows its Prompt section');
  assert.equal(markdown.includes('UNASSIGNED-NOTE-TEXT'), false, 'a non-card VAM note in the map folder shows its title only');
  assert.equal(markdown.includes('OTHER-MAP-SECRET'), false);
  assert.equal(markdown.includes('CHAT-RECORD-SECRET'), false, 'a chat record note in the map folder is not embedded');
  const files = [...exporter.files.values()];
  assert.deepEqual(files.map(file => [file.file, file.size > 0]), [['s.pdf', true], ['r.pdf', false], ['board.canvas', true], ['c1.jsonl', false], ['t1.jsonl', false]], 'map attachments are found; VAM records and the map\'s chat records are not; a canvas is an attachment');
});

test('share viewer acceptance fix: buttons with click handlers are built after the note is imported into the page', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(repoRoot, 'experiences/sharing/viewer/detail.ts'), 'utf8');
  const body = source.slice(source.indexOf('export function fillDetailRoot'));
  const imported = body.indexOf('doc.importNode(child, true)');
  assert.ok(imported > 0);
  assert.ok(body.indexOf('upgradeVideoLinks(target, doc, ui)') > imported, 'video cards are built on the live page');
  assert.ok(body.indexOf('target.querySelectorAll("a.vam-attachment-card")') > imported, 'attachment cards are built on the live page');
  assert.equal(body.slice(0, imported).includes('upgradeVideoLinks('), false);
});

test('ebook format: toEbookPayload projects a share payload to reading order and drops every map field', () => {
  const { toEbookPayload, EBOOK_FORMAT } = load('experiences/sharing/share-ebook-format.ts');
  const node = (id, parentId, extra = {}) => ({ id, parentId, x: 10, y: 20, collapsed: false, width: 300, height: 90, ringHeight: 5, status: 'idea', title: `T-${id}`, summary: `S-${id}`, kind: 'action', shape: 'rect', color: 'red', style: ['bold'], markers: ['done'], ...extra });
  const base = {
    format: 'vam-share', version: 1, title: 'Book', language: 'zh-TW', exportedAt: '2026-12-04T00:00:00.000Z', source: { vamVersion: '1', mapId: 'm1' },
    viewport: { x: 1, y: 2, zoom: 1 },
    nodes: [
      node('root', null, { detailHtml: '<p><img src="vam-asset:image-1"></p>', cover: { asset: 'cover-r', frame: [0, 0, 1, 1] } }),
      node('c1', 'root', { detailHtml: '<p>x</p>', links: ['https://example.org'], translations: { en: { title: 'E', summary: 'ES' } } }),
      node('c2', 'root'),
      node('s1', 'c1', { cover: { asset: 'cover-s' } })
    ],
    textNodes: [{ id: 't', parentId: 'root', text: 'x', x: 0, y: 0 }], refs: [{ id: 'r', parentId: 'root', x: 0, y: 0 }], images: [], relations: [{ kind: 'related', from: 'c1', to: 'c2' }], boundaries: [{ id: 'b', members: ['c1'] }], summaries: [], layout: { direction: 'down' },
    attachments: [{ name: 'att-1', file: 'a.pdf', size: 3, asset: 'att-1' }, { name: 'att-2', file: 'b.pdf', size: 3 }],
    assets: { 'image-1': 'data:image/png;base64,AA', 'cover-r': 'data:image/png;base64,BB', 'cover-s': 'data:image/png;base64,CC', 'unused': 'data:image/png;base64,DD', 'att-1': 'data:application/octet-stream;base64,EE' },
    contentLanguage: 'zh-TW', languages: ['zh-TW', 'en'], translations: { en: { title: 'Book EN' } }, book: { open: 'read' }, defaultLanguage: 'en'
  };
  const out = plain(toEbookPayload(base));
  assert.equal(out.format, EBOOK_FORMAT);
  assert.equal(out.format, 'vam-ebook');
  assert.equal(out.version, 1);
  assert.deepEqual(out.nodes.map(n => n.id), ['root', 'c1', 's1', 'c2'], 'depth-first reading order, children in array order');
  assert.deepEqual(Object.keys(out.nodes[0]).sort(), ['cover', 'detailHtml', 'id', 'parentId', 'summary', 'title']);
  assert.deepEqual(out.nodes[0].cover, { asset: 'cover-r' }, 'cover keeps only the asset');
  assert.deepEqual(out.nodes[1].links, ['https://example.org']);
  assert.deepEqual(out.nodes[1].translations, { en: { title: 'E', summary: 'ES' } });
  assert.deepEqual(Object.keys(out.assets).sort(), ['att-1', 'cover-r', 'cover-s', 'image-1'], 'only used assets');
  assert.deepEqual(out.attachments, base.attachments);
  assert.deepEqual(out.source, base.source);
  assert.deepEqual(out.languages, ['zh-TW', 'en']);
  assert.deepEqual(out.translations, { en: { title: 'Book EN' } });
  assert.equal(out.contentLanguage, 'zh-TW');
  const text = JSON.stringify(out);
  for (const key of ['"x"', '"y"', 'collapsed', 'viewport', 'edges', 'relations', 'boundaries', 'textNodes', 'refs', 'images', 'ringHeight', '"width"', '"height"', '"kind"', '"shape"', '"style"', '"layout"', '"book"', 'summaries']) assert.equal(text.includes(key), false, key);
});

test('ebook format: toEbookPayload keeps only what exists; no translations, no attachments, no contentLanguage means none', () => {
  const { toEbookPayload } = load('experiences/sharing/share-ebook-format.ts');
  const out = plain(toEbookPayload({ format: 'vam-share', version: 1, title: 'B', language: 'en', exportedAt: 'x', source: { vamVersion: '1', mapId: 'm' }, viewport: { x: 0, y: 0, zoom: 1 }, nodes: [{ id: 'a', parentId: null, x: 0, y: 0, collapsed: false, status: 'idea', title: 'A', summary: '' }], assets: {} }));
  assert.deepEqual(Object.keys(out).sort(), ['assets', 'exportedAt', 'format', 'nodes', 'source', 'title', 'version']);
  assert.deepEqual(out.nodes, [{ id: 'a', parentId: null, title: 'A', summary: '' }]);
});

test('ebook format: the book kind is written only for figures and atlas; illustrated, absent and unknown values write no field', () => {
  const { toEbookPayload } = load('experiences/sharing/share-ebook-format.ts');
  const base = { format: 'vam-share', version: 1, title: 'B', language: 'en', exportedAt: '2026-12-08T00:00:00.000Z', source: { vamVersion: '1', mapId: 'm' }, nodes: [{ id: 'root', parentId: null, title: 'R', summary: 'S' }], assets: {} };
  for (const kind of ['figures', 'atlas']) assert.equal(toEbookPayload(base, undefined, kind).bookKind, kind);
  const without = plain(toEbookPayload(base));
  for (const kind of [undefined, null, 'illustrated', 'comic', '', 'Atlas', 7, {}]) {
    const out = plain(toEbookPayload(base, undefined, kind));
    assert.equal('bookKind' in out, false, `no field for ${JSON.stringify(kind)}`);
    assert.deepEqual(out, without, `the file is the same as one without a kind for ${JSON.stringify(kind)}`);
  }
});

test('share exporter: bookKindOfRun gives the stored kind of a usable run and nothing for illustrated, no run, an older or unreadable run', () => {
  const { bookKindOfRun } = shareBook;
  const run = extra => ({ v: 1, runId: 'r', phase: 'writing', status: 'running', order: [], globalPlanned: false, attempts: { global: 0 }, revisions: {}, revision: 0, budget: { used: 0, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x', ...extra });
  assert.equal(bookKindOfRun({ bookPipeline: run({ kind: 'atlas' }) }), 'atlas');
  assert.equal(bookKindOfRun({ bookPipeline: run({ kind: 'figures' }) }), 'figures');
  for (const bookPipeline of [run({}), run({ kind: 'comic' }), run({ kind: 'illustrated' }), undefined, {}, { v: 2 }, 'x'])
    assert.equal(bookKindOfRun({ bookPipeline }), undefined, JSON.stringify(bookPipeline));
});

test('share exporter: the kind comes from the book tree\'s own root, not the whole map; a kind it cannot read is said, not guessed', () => {
  const { bookKindOfSource } = shareBook;
  const run = kind => ({ v: 1, runId: 'r', phase: 'writing', status: 'running', order: [], globalPlanned: false, attempts: { global: 0 }, revisions: {}, revision: 0, budget: { used: 0, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x', kind });
  // Two books on one map: the active run says atlas, but this tree's root says figures.
  const two = { nodes: [{ id: 'r', parentId: null }, { id: 'b', parentId: null, treeKind: 'book' }, { id: 'c', parentId: 'b' }], bookPipeline: run('atlas') };
  assert.deepEqual(plain(bookKindOfSource({ map: two, notes: new Map([['b', { bookKind: 'figures' }]]) })), { kind: 'figures', unreadable: false });
  assert.deepEqual(plain(bookKindOfSource({ map: two, notes: new Map([['b', {}]]) })), { unreadable: false }, 'a root with no key is an illustrated book, whatever another book says');
  assert.deepEqual(plain(bookKindOfSource({ map: two, notes: new Map([['b', { bookKindUnreadable: true }]]) })), { unreadable: true });
  // An older one-book map: its only root, and the run's copy when the note is not there.
  const one = { nodes: [{ id: 'r', parentId: null }, { id: 'c', parentId: 'r' }], bookPipeline: run('atlas') };
  assert.equal(bookKindOfSource({ map: one, notes: new Map([['r', { bookKind: 'atlas' }]]) }).kind, 'atlas');
  assert.equal(bookKindOfSource({ map: one, notes: new Map() }).kind, 'atlas');
  // Several roots and none marked: no book root, so the run's copy.
  const none = { nodes: [{ id: 'x', parentId: null }, { id: 'y', parentId: null }], bookPipeline: run('figures') };
  assert.equal(bookKindOfSource({ map: none, notes: new Map([['x', { bookKind: 'atlas' }]]) }).kind, 'figures');
});

test('share exporter: isIllustratedBook is true for a bookPipeline, or for any card with a book role, and false for neither', () => {
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter: class {}, Component: class {} } });
  const map = { id: 'm', nodes: [] };
  const plainNotes = new Map([['a', { title: 'A' }]]);
  assert.equal(shareBook.isIllustratedBook({ map, notes: plainNotes, mapPath: 'x' }), false);
  assert.equal(shareBook.isIllustratedBook({ map: { ...map, bookPipeline: {} }, notes: plainNotes, mapPath: 'x' }), true);
  assert.equal(shareBook.isIllustratedBook({ map, notes: new Map([['a', { title: 'A' }], ['b', { title: 'B', bookRole: 'chapter' }]]), mapPath: 'x' }), true);
  assert.equal(shareBook.isIllustratedBook({ map, notes: new Map([['a', { title: 'A', bookRole: '' }]]), mapPath: 'x' }), false, 'an empty role is no role');
});

test('share exporter assemble: layout map on a book writes book.open map; a book role alone is enough; an ordinary map never carries book', () => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const map = { id: 'map-1', title: 'Map', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [{ id: 'a', path: 'Folder/A.md', parentId: null, x: 0, y: 0, collapsed: false }] };
  const note = extra => new Map([['a', { title: 'A', summary: 'S', status: 'idea', model: '', ...extra }]]);
  const run = (notes, extra, m = map) => new module.ShareExporter({ vault: { adapter: new FileSystemAdapter(), getName: () => 'V' } }, { map: m, notes, mapPath: 'Folder/Map.md' }, { vamVersion: '1', language: 'en' }).assemble({ includeDetail: true, includeImages: false, ...extra });
  assert.deepEqual(plain(run(note({ bookRole: 'chapter' }), { layout: 'map' }).payload.book), { open: 'map' });
  assert.equal('book' in run(note({}), { layout: 'map' }).payload, false);
  assert.deepEqual(plain(run(note({}), { layout: 'map' }, { ...map, bookPipeline: {} }).payload.book), { open: 'map' });
});

function ebookFixture() {
  const node = (id, parentId, title, extra = {}) => ({ id, parentId, x: 0, y: 0, collapsed: false, status: 'idea', title, summary: `S ${title}`, ...extra });
  return {
    format: 'vam-share', version: 1, title: 'Book', language: 'en', exportedAt: '2026-12-04T00:00:00.000Z', source: { vamVersion: '1', mapId: 'm1' }, viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [node('root', null, 'Book', { detailHtml: '<p>Prologue</p>' }), node('c1', 'root', 'Ch 1', { detailHtml: '<p>One</p>' })], assets: {}
  };
}

test('ebook html: renderEbookHtml is a self-contained book file with its own block, no map program and parseShareHtml does not read it', () => {
  const { renderEbookHtml, renderEbookShell, parseShareHtml, renderShareHtml } = load('experiences/sharing/share-html.ts');
  const { toEbookPayload } = load('experiences/sharing/share-ebook-format.ts');
  const { ebookViewerUiFor } = load('experiences/sharing/share-ebook-text.ts');
  const { shareViewerUiFor } = load('experiences/sharing/share-viewer-text.ts');
  const ui = ebookViewerUiFor('en');
  const ebook = toEbookPayload(ebookFixture());
  const html = renderEbookHtml(ebook, ui);
  assert.match(html, /<script type="application\/json" id="vam-ebook">/);
  assert.match(html, /<script type="application\/json" id="vam-ui">/);
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /<footer id="vam-license-notice">/);
  assert.match(html, /<title>Book<\/title>/);
  assert.match(html, /<html lang="en">/);
  assert.equal(html.includes('id="vam-map"'), false);
  assert.equal(parseShareHtml(html), undefined, 'an ebook is not a mind-map share');
  assert.deepEqual(JSON.parse(/id="vam-ebook">([\s\S]*?)<\/script>/.exec(html)[1]), plain(ebook));
  assert.equal(JSON.parse(/id="vam-ui">([\s\S]*?)<\/script>/.exec(html)[1]).imprint, 'A VAM Book');
  for (const word of [/(?<!#)vam-node\b/, /vam-workspace/, /vam-canvas/, /vam-edge/, /vam-read-map/]) assert.equal(word.test(html), false, String(word));
  const mapHtml = renderShareHtml(ebookFixture(), shareViewerUiFor('en'));
  assert.notEqual(html.length, mapHtml.length);
  assert.equal(renderEbookShell(ui).includes('"vam-ebook"'), true);
  assert.equal(renderEbookShell(ui).includes('Ch 1'), false, 'the shell carries no book text');
  assert.equal(html.includes('</script><script>'), false);
});

test('ebook html: a translated ebook carries the interface text of every language in the same block; a plain one does not', () => {
  const { renderEbookHtml } = load('experiences/sharing/share-html.ts');
  const { toEbookPayload } = load('experiences/sharing/share-ebook-format.ts');
  const { ebookViewerUiFor } = load('experiences/sharing/share-ebook-text.ts');
  const block = html => JSON.parse(/id="vam-ui">([\s\S]*?)<\/script>/.exec(html)[1]);
  const plainBlock = block(renderEbookHtml(toEbookPayload(ebookFixture()), ebookViewerUiFor('en')));
  assert.equal('uiByLanguage' in plainBlock, false);
  const translated = block(renderEbookHtml(toEbookPayload({ ...ebookFixture(), contentLanguage: 'en', languages: ['en', 'ko'] }), ebookViewerUiFor('en')));
  assert.equal(translated.uiByLanguage.ko.imprint, 'VAM 출판');
  assert.equal(translated.uiByLanguage.en.imprint, 'A VAM Book');
  assert.equal(translated.languageNames.ko, '한국어');
});

test('ebook export: the ebook layout assembles an ebook file, blocks a private path like the map file, and keeps the map file unchanged', () => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const map = { id: 'map-1', title: 'Map', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [{ id: 'a', path: 'Folder/A.md', parentId: null, x: 5, y: 6, collapsed: false }] };
  const run = (title, extra) => new module.ShareExporter({ vault: { adapter: new FileSystemAdapter(), getName: () => 'V' } }, { map, notes: new Map([['a', { title, summary: 'S', status: 'idea', model: '', bookRole: 'book' }]]), mapPath: 'Folder/Map.md' }, { vamVersion: '1', language: 'en' }).assemble({ includeDetail: true, includeImages: false, ...extra });
  const ebook = run('Title', { layout: 'ebook' });
  assert.deepEqual(plain(ebook.leakCategories), []);
  assert.match(ebook.html, /id="vam-ebook"/);
  assert.equal(ebook.html.includes('id="vam-map"'), false);
  assert.equal(JSON.parse(/id="vam-ebook">([\s\S]*?)<\/script>/.exec(ebook.html)[1]).nodes[0].x, undefined);
  assert.ok(ebook.bytes > 0);
  const carried = JSON.parse(/id="vam-ebook">([\s\S]*?)<\/script>/.exec(ebook.html)[1]);
  assert.deepEqual([ebook.counts.topics, ebook.counts.images], [carried.nodes.length, Object.values(carried.assets).filter(d => d.startsWith('data:image/')).length], 'the dialog counts come from the ebook file');
  assert.equal(ebook.html.includes('Install VAM'), false, 'the ebook file carries no Install VAM text');
  const mapFile = run('Title', { layout: 'map' });
  assert.match(mapFile.html, /id="vam-map"/);
  assert.equal(mapFile.html.includes('id="vam-ebook"'), false);
  const blocked = run('see /Users/me/Vault/Folder/A.md', { layout: 'ebook' });
  assert.ok(blocked.leakCategories.length > 0, 'the ebook is gated like the map file');
  assert.equal(blocked.html, undefined);
  assert.equal(blocked.bytes, 0);
});

// ---- the ebook holds only the cards in the book (book-length-first packet 5)
function leftOutPayload() {
  const node = (id, parentId, title, extra = {}) => ({ id, parentId, x: 0, y: 0, collapsed: false, status: 'idea', title, summary: `S ${title}`, ...extra });
  const img = name => `<p><img src="vam-asset:${name}" alt=""></p>`;
  return {
    format: 'vam-share', version: 1, title: 'Book', language: 'en', exportedAt: '2026-12-04T00:00:00.000Z', source: { vamVersion: '1', mapId: 'm1' }, viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [
      node('root', null, 'Book'),
      node('c1', 'root', 'Ch 1', { detailHtml: `<p>One <a href="#vam-node-c2">two</a> <a href="#vam-node-c3">three</a></p>${img('shared')}` }),
      node('c2', 'root', 'Ch 2 (left out)', { detailHtml: img('only-dropped') + img('shared') + '<a class="vam-attachment-card" href="#vam-attachment-fileA">A.pdf</a>' }),
      node('s2', 'c2', 'Sec under left-out'),
      node('x2', 's2', 'Deep kept card', { detailHtml: '<a class="vam-attachment-card" href="#vam-attachment-fileB">B.pdf</a>' }),
      node('c3', 'root', 'Ch 3 (merged)'),
      node('c4', 'root', 'Ch 4'),
      node('s1', 'c1', 'Sec 1 (left out)'),
      node('s5', 'c1', 'Sec 2')
    ],
    assets: { shared: 'data:image/png;base64,AA', 'only-dropped': 'data:image/png;base64,BB', fileA: 'data:application/octet-stream;base64,AA', fileB: 'data:application/octet-stream;base64,BB' },
    attachments: [{ name: 'fileA', file: 'A.pdf', size: 1, asset: 'fileA' }, { name: 'fileB', file: 'B.pdf', size: 1, asset: 'fileB' }]
  };
}

test('ebook format: dropped cards leave the book with their sections, pictures and files; a kept card under one moves up in reading order', () => {
  const { toEbookPayload } = load('experiences/sharing/share-ebook-format.ts');
  const out = plain(toEbookPayload(leftOutPayload(), new Set(['c2', 'c3', 's1'])));
  assert.deepEqual(out.nodes.map(n => [n.id, n.parentId]), [['root', null], ['c1', 'root'], ['s5', 'c1'], ['s2', 'root'], ['x2', 's2'], ['c4', 'root']]);
  assert.deepEqual(Object.keys(out.assets).sort(), ['fileB', 'shared'], 'a picture only a dropped card used is not embedded; one a kept card shares is');
  assert.deepEqual(out.attachments.map(a => a.name), ['fileB'], 'a file only a dropped card showed is not carried');
  // a link to a dropped card stays in the html; the ebook viewer turns a link to a card it does not hold into plain text
  assert.match(out.nodes[1].detailHtml, /#vam-node-c3/);
  const viewer = require('fs').readFileSync(require('path').join(repoRoot, 'experiences/sharing/ebook/main.ts'), 'utf8');
  assert.match(viewer, /tree\.byId\.has\(id\)[\s\S]{0,300}replaceWith\(doc\.createTextNode/);
});

test('ebook format: a left-out chapter takes its sections along; no dropped set, or an empty one, is the old output byte for byte', () => {
  const { toEbookPayload } = load('experiences/sharing/share-ebook-format.ts');
  const out = plain(toEbookPayload(leftOutPayload(), new Set(['c1', 's1', 's5'])));
  assert.deepEqual(out.nodes.map(n => n.id), ['root', 'c2', 's2', 'x2', 'c3', 'c4']);
  assert.deepEqual(Object.keys(out.assets).sort(), ['fileA', 'fileB', 'only-dropped', 'shared']);
  const base = JSON.stringify(toEbookPayload(leftOutPayload()));
  assert.equal(JSON.stringify(toEbookPayload(leftOutPayload(), new Set())), base);
  assert.equal(JSON.stringify(toEbookPayload(leftOutPayload(), new Set(['gone-card']))), base, 'an id that is not on the map changes nothing');
});

test('ebook export: only the cards in the book travel; the mind-map share keeps every card; old, absent, unreadable and v2 runs export as before', () => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = load('experiences/sharing/share-exporter.ts', { obsidian: { ...obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const ids = ['root', 'c1', 'c2', 's2', 'c3', 'c4'];
  const parents = { c1: 'root', c2: 'root', s2: 'c2', c3: 'root', c4: 'root' };
  const nodes = ids.map((id, i) => ({ id, path: `Folder/${id}.md`, parentId: parents[id] ?? null, x: i, y: 0, collapsed: false }));
  const notes = new Map(ids.map(id => [id, { title: `T ${id}`, summary: `S ${id}`, status: 'idea', model: '', bookRole: 'body' }]));
  const run = (extra = {}) => ({ v: 1, runId: 'r', phase: 'done', status: 'stopped', order: ['c1', 'c4'], globalPlanned: true, attempts: { global: 0 }, revisions: {}, budget: { used: 0, limit: 300 }, revision: 0, startedAt: 'a', phaseStartedAt: 'a', ...extra });
  const build = (bookPipeline, layout) => {
    const map = { id: 'map-1', title: 'Map', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes, ...(bookPipeline !== undefined ? { bookPipeline } : {}) };
    return new module.ShareExporter({ vault: { adapter: new FileSystemAdapter(), getName: () => 'V' } }, { map, notes, mapPath: 'Folder/Map.md' }, { vamVersion: '1', language: 'en', now: () => new Date('2026-12-07T00:00:00Z') }).assemble({ includeDetail: false, includeImages: false, layout });
  };
  const carried = result => JSON.parse(/id="vam-ebook">([\s\S]*?)<\/script>/.exec(result.html)[1]);
  const leftOut = build(run({ leftOut: { c2: {}, c3: { into: 'c1' } } }), 'ebook');
  assert.deepEqual(carried(leftOut).nodes.map(n => [n.id, n.parentId]), [['root', null], ['c1', 'root'], ['s2', 'root'], ['c4', 'root']]);
  assert.equal(leftOut.counts.topics, 4);
  assert.equal(leftOut.html.includes('T c2') || leftOut.html.includes('T c3'), false, 'no text of a dropped card in the book');
  const mapShare = build(run({ leftOut: { c2: {}, c3: {} } }), 'map');
  assert.equal(plain(mapShare.payload).nodes.length, ids.length, 'the mind-map share holds every card');
  assert.equal(mapShare.html.includes('T c2') && mapShare.html.includes('T c3'), true);
  const asBefore = build({}, 'ebook').html; // unreadable run data
  assert.equal(carried({ html: asBefore }).nodes.length, ids.length);
  // A card the owner kept out with "carry on as before" (ignored), or one the run marked removed, is not in the book either.
  const ignored = build(run({ ignored: ['c3'], removed: ['c2'] }), 'ebook');
  assert.deepEqual(carried(ignored).nodes.map(n => n.id), ['root', 'c1', 's2', 'c4']);
  assert.equal(ignored.counts.topics, 4, 'the book counts only its own chapters');
  assert.equal(ignored.html.includes('T c3'), false, 'no text of an ignored card in the book');
  assert.equal(plain(build(run({ ignored: ['c3'] }), 'map').payload).nodes.length, ids.length, 'the mind-map share still holds an ignored card');
  for (const same of [build(run(), 'ebook'), build(run({ leftOut: {} }), 'ebook'), build(run({ leftOut: { c2: 5 } }), 'ebook'), build({ ...run(), v: 2, leftOut: { c2: {} } }, 'ebook'), build(undefined, 'ebook')])
    assert.equal(same.html, asBefore, 'ebook output is the old output');
});

test('ebook export: an unreadable picture counts as failed only when its card is in the book; the mind-map share counts every card', async () => {
  const bookRun = leftOut => ({ v: 1, runId: 'r', phase: 'done', status: 'stopped', order: ['a'], globalPlanned: true, attempts: { global: 0 }, revisions: {}, budget: { used: 0, limit: 300 }, revision: 0, startedAt: 'a', phaseStartedAt: 'a', leftOut });
  const covers = { a: 'Pics/shared.png', b: 'Pics/cover-b.png' };
  const failedFor = async (unreadable, leftOut, layout) => {
    const harness = matchMapHarness({ covers, notes: { a: 'Body' }, unreadable });
    harness.map.bookPipeline = bookRun(leftOut);
    await harness.prepare();
    return harness.exporter.assemble({ includeDetail: true, includeImages: true, layout }).failedImages;
  };
  assert.equal(await failedFor(['Pics/cover-b.png'], { b: {} }, 'ebook'), 0, 'the failed picture belongs to a card outside the book');
  assert.equal(await failedFor(['Pics/shared.png'], { b: {} }, 'ebook'), 1, 'the failed picture belongs to a card in the book');
  assert.equal(await failedFor(['Pics/cover-b.png'], { b: {} }, 'map'), 1, 'the mind-map share holds every card');
  assert.equal(await failedFor(['Pics/cover-b.png'], {}, 'ebook'), 1, 'nothing left out: counted as before');
});

// Web pictures in the notes are downloaded at export time and carried in the file (it reads offline); see share-web-images.ts.
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 5, 6];
const bytesOf = list => new Uint8Array(list).buffer;
// `fetch(url, options)` answers the bytes (a 200) or throws; `transport` is a whole picture fetch (status and bytes).
const webHarness = ({ html, fetch, transport, timeoutMs }) => {
  const harness = matchMapHarness({ files: [], notes: { a: 'Body' } });
  const fetched = [];
  const answer = transport ?? (async (url, options) => ({ status: 200, bytes: await fetch(url, options) }));
  harness.exporter.config.fetchWebImage = async (url, options) => { fetched.push(url); return answer(url, options); };
  if (timeoutMs) harness.exporter.config.webImageTimeoutMs = timeoutMs;
  harness.exporter.renderOne = async () => ({ html, diagrams: [], diagramsUnsourced: 0, localRefs: 0, attachments: [], files: [], mermaidUndrawn: 0, mermaidBlocked: 0 });
  // The sandbox has no canvas: the stand-in encoder keeps the bytes and the type the bytes named.
  harness.exporter.encodeWebImage = async (bytes, mime) => `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
  const prepare = async (current = ticket()) => {
    await harness.exporter.ensureRendered(current, () => {});
    await harness.exporter.ensureImages(current, () => {});
  };
  return { ...harness, fetched, prepare };
};

test('share exporter web pictures: raster pictures are carried in the file; SVG, HTML, a lying Content-Type, failures and oversized pictures stay links and are counted as links', async () => {
  const { WEB_IMAGE_MAX_BYTES } = load('experiences/sharing/share-web-images.ts');
  const html = [
    '<p>Intro</p>',
    '<img src="https://a.example/one.png?x=1&amp;y=2" alt="one" srcset="https://a.example/one-2x.png 2x">',
    '<img alt="two" src="https://a.example/two.jpg">',
    '<img src="https://a.example/three.svg">',
    '<img src="https://a.example/page.png">',
    '<img src="https://a.example/broken.png">',
    '<img src="https://a.example/huge.png">',
    '<img src="https://a.example/one.png?x=1&amp;y=2">'
  ].join('');
  const huge = new Uint8Array(WEB_IMAGE_MAX_BYTES + 1); huge.set(PNG);
  const answers = {
    'https://a.example/one.png?x=1&y=2': bytesOf(PNG),
    'https://a.example/two.jpg': bytesOf(JPEG),
    'https://a.example/three.svg': new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').buffer,
    // Served as image/png, but the bytes are a web page.
    'https://a.example/page.png': new TextEncoder().encode('<!doctype html><script>x</script>').buffer,
    'https://a.example/huge.png': huge.buffer
  };
  const harness = webHarness({ html, fetch: async url => { if (!(url in answers)) throw new Error('404'); return answers[url]; } });
  await harness.prepare();
  assert.deepEqual(harness.fetched.sort(), Object.keys(answers).concat('https://a.example/broken.png').sort(), 'each distinct picture is asked for once, with its real address');
  for (const layout of ['map', 'ebook']) {
    const result = harness.exporter.assemble({ includeDetail: true, includeImages: true, layout });
    assert.deepEqual(plain(result.leakCategories), [], layout);
    const node = result.payload.nodes.find(item => item.id === 'a');
    const detail = node.detailHtml;
    assert.equal((detail.match(/src="vam-asset:web-\d+"/g) ?? []).length, 3, `${layout}: two pictures, one of them shown twice`);
    assert.equal(detail.includes('one.png'), false, `${layout}: the carried picture keeps no web address (srcset included)`);
    assert.equal(detail.includes('two.jpg'), false);
    for (const kept of ['three.svg', 'page.png', 'broken.png', 'huge.png']) assert.ok(detail.includes(`src="https://a.example/${kept}"`), `${layout}: ${kept} stays a link`);
    const web = Object.entries(plain(result.payload.assets)).filter(([name]) => name.startsWith('web-'));
    assert.equal(web.length, 2);
    assert.deepEqual(web.map(([, data]) => data.split(';')[0]).sort(), ['data:image/jpeg', 'data:image/png']);
    assert.equal(result.counts.webImages, 4, `${layout}: only the pictures left as links are counted as links`);
    assert.equal(result.counts.images, 2, layout);
    assert.ok(result.html.includes('data:image/png;base64,'), `${layout}: the finished file carries the bytes`);
  }
  const noImages = harness.exporter.assemble({ includeDetail: true, includeImages: false });
  assert.equal(noImages.payload.nodes.find(item => item.id === 'a').detailHtml.includes('vam-asset:web-'), false, 'images off: nothing is carried');
  assert.equal(noImages.counts.webImages, 6);
  await harness.prepare();
  assert.deepEqual(harness.fetched.slice(6), ['https://a.example/broken.png'], 'a second build asks again only for the one that failed');
});

test('share exporter web pictures: at most three download at a time, a slow one gives up and stays a link, and the total has a limit', async () => {
  const { WEB_IMAGE_MAX_BYTES, WEB_IMAGES_MAX_TOTAL_BYTES } = load('experiences/sharing/share-web-images.ts');
  const urls = Array.from({ length: 7 }, (_, i) => `https://b.example/p${i}.png`);
  let open = 0, most = 0;
  const harness = webHarness({
    html: urls.map(url => `<img src="${url}">`).join(''),
    timeoutMs: 150,
    fetch: async url => {
      most = Math.max(most, ++open);
      // The exporter gives the slow one up after 150 ms and starts the next: from then on it is no longer one of the three.
      const slow = url.endsWith('p0.png');
      await new Promise(resolve => setTimeout(resolve, slow ? 25 : 2));
      open--;
      if (slow) await new Promise(resolve => setTimeout(resolve, 400));
      return bytesOf(PNG);
    }
  });
  await harness.prepare();
  assert.equal(most, 3);
  const result = harness.exporter.assemble({ includeDetail: true, includeImages: true });
  assert.ok(result.payload.nodes[0].detailHtml.includes('src="https://b.example/p0.png"'), 'the slow picture stays a link');
  assert.equal(result.counts.webImages, 1);
  assert.equal(Object.keys(plain(result.payload.assets)).length, 6);

  // Pictures at the size limit: the total holds this many, the next one stays a link.
  const fits = Math.floor(WEB_IMAGES_MAX_TOTAL_BYTES / WEB_IMAGE_MAX_BYTES);
  const big = new Uint8Array(WEB_IMAGE_MAX_BYTES); big.set(PNG);
  const many = Array.from({ length: fits + 1 }, (_, i) => `https://d.example/p${i}.png`);
  const capped = webHarness({ html: many.map(url => `<img src="${url}">`).join(''), fetch: async () => big.buffer });
  capped.exporter.encodeWebImage = async () => 'data:image/png;base64,AAAA';
  await capped.prepare();
  const cappedResult = capped.exporter.assemble({ includeDetail: true, includeImages: true });
  assert.equal(cappedResult.counts.images, fits, 'the last picture would pass the total limit');
  assert.equal(cappedResult.counts.webImages, 1);
});

test('share exporter web pictures: a cancelled build stops waiting for downloads and starts no more', async () => {
  const urls = Array.from({ length: 6 }, (_, i) => `https://c.example/p${i}.png`);
  const abort = new AbortController();
  let live = true;
  const harness = webHarness({ html: urls.map(url => `<img src="${url}">`).join(''), fetch: () => new Promise(() => {}) });
  await harness.exporter.ensureRendered(ticket(), () => {});
  const done = harness.exporter.ensureImages({ generation: 1, signal: abort.signal, isCurrent: () => live }, () => {});
  await new Promise(resolve => setTimeout(resolve, 5));
  live = false;
  abort.abort();
  await assert.rejects(done, { name: 'StaleBuildError' });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(harness.fetched.length, 3, 'only the first three were asked for');
  assert.equal(harness.exporter.webImages.size, 0, 'nothing is stored');
});

test('share web pictures: the picture type comes from the bytes, never from the address or the server', () => {
  const { sniffRasterMime, embedWebImages, webImageSources } = load('experiences/sharing/share-web-images.ts');
  const ascii = text => new TextEncoder().encode(text).buffer;
  assert.equal(sniffRasterMime(bytesOf(PNG)), 'image/png');
  assert.equal(sniffRasterMime(bytesOf(JPEG)), 'image/jpeg');
  assert.equal(sniffRasterMime(ascii('GIF89a....')), 'image/gif');
  assert.equal(sniffRasterMime(ascii('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
  for (const other of ['<svg/>', '<?xml version="1.0"?><svg/>', '<!doctype html>', 'RIFF\0\0\0\0WAVE', '', 'BM....']) assert.equal(sniffRasterMime(ascii(other)), null, JSON.stringify(other));
  const html = '<a href="https://x.example/p.png"><img src="https://x.example/p.png"></a><img data-src="https://x.example/p.png" src="https://x.example/q.png">';
  assert.deepEqual(plain(webImageSources(html)), ['https://x.example/p.png', 'https://x.example/q.png']);
  assert.equal(embedWebImages(html, new Map([['https://x.example/p.png', 'web-1']])), '<a href="https://x.example/p.png"><img src="vam-asset:web-1"></a><img data-src="https://x.example/p.png" src="https://x.example/q.png">', 'the link around it and other pictures stay');
  assert.equal(embedWebImages(html, new Map()), html);
});

test('share exporter web pictures: the download goes through the picture transport; a private host, a redirect to one and a non-2xx answer stay links', async () => {
  const { createPictureFetch } = load('experiences/visual-map/picture-transport.ts');
  const { WEB_IMAGE_MAX_BYTES } = load('experiences/sharing/share-web-images.ts');
  const { EventEmitter } = require('node:events');
  const asked = [];
  // A fake https.request: a.example answers a PNG, r.example redirects to a private address, n.example answers 404.
  const request = (url, options, onResponse) => {
    const req = new EventEmitter();
    req.destroy = () => { req.destroyed = true; };
    req.end = () => {
      asked.push(String(url));
      const res = new EventEmitter();
      const host = new URL(String(url)).hostname;
      res.statusCode = host === 'r.example' ? 302 : host === 'n.example' ? 404 : 200;
      res.headers = host === 'r.example' ? { location: 'https://192.168.1.5/p.png' } : {};
      onResponse(res);
      if (host === 'a.example') res.emit('data', Buffer.from(PNG));
      if (host === 'n.example') res.emit('data', Buffer.from(PNG));
      if (!req.destroyed) res.emit('end');
    };
    return req;
  };
  const transport = createPictureFetch({ request, lookup: () => {} });
  const options = [];
  const html = ['https://a.example/p.png', 'https://127.0.0.1/p.png', 'https://192.168.0.2/p.png', 'https://printer.local/p.png', 'https://r.example/p.png', 'https://n.example/p.png']
    .map(url => `<img src="${url}">`).join('');
  const harness = webHarness({ html, transport: (url, given) => { options.push(given); return transport(url, given); } });
  await harness.prepare();
  assert.equal(options.every(given => given.maxBytes === WEB_IMAGE_MAX_BYTES && given.signal instanceof AbortSignal), true, 'the size cap and a signal are handed to the transport');
  assert.equal(asked.some(url => /127\.0\.0\.1|192\.168|printer\.local/.test(url)), false, 'no private address is ever requested');
  const detail = harness.exporter.assemble({ includeDetail: true, includeImages: true }).payload.nodes[0].detailHtml;
  assert.equal((detail.match(/src="vam-asset:web-\d+"/g) ?? []).length, 1, 'only the public picture is carried');
  for (const kept of ['127.0.0.1', '192.168.0.2', 'printer.local', 'r.example', 'n.example']) assert.ok(detail.includes(`src="https://${kept}/p.png"`), `${kept} stays a link`);
});

test('share exporter web pictures: a download that takes too long is really stopped, and is tried again on the next build', async () => {
  const signals = [];
  let slow = true;
  const harness = webHarness({
    html: '<img src="https://s.example/p.png">',
    timeoutMs: 20,
    transport: (url, { signal }) => {
      signals.push(signal);
      if (!slow) return Promise.resolve({ status: 200, bytes: bytesOf(PNG) });
      return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
    }
  });
  await harness.prepare();
  assert.equal(signals[0].aborted, true, 'the timeout aborts the download itself');
  assert.ok(harness.exporter.assemble({ includeDetail: true, includeImages: true }).payload.nodes[0].detailHtml.includes('src="https://s.example/p.png"'));
  slow = false;
  await harness.prepare();
  assert.equal(signals.length, 2, 'a timeout is not remembered as a final answer');
  assert.ok(harness.exporter.assemble({ includeDetail: true, includeImages: true }).payload.nodes[0].detailHtml.includes('src="vam-asset:web-1"'));
});

test('share exporter web pictures: a cancelled build aborts the download in flight', async () => {
  const abort = new AbortController();
  let live = true;
  const signals = [];
  const harness = webHarness({ html: '<img src="https://c.example/p.png">', transport: (url, { signal }) => { signals.push(signal); return new Promise(() => {}); } });
  await harness.exporter.ensureRendered(ticket(), () => {});
  const done = harness.exporter.ensureImages({ generation: 1, signal: abort.signal, isCurrent: () => live }, () => {});
  await new Promise(resolve => setTimeout(resolve, 5));
  live = false;
  abort.abort();
  await assert.rejects(done, { name: 'StaleBuildError' });
  assert.equal(signals[0].aborted, true);
});

test('share exporter web pictures: without a picture transport nothing is downloaded and web pictures stay links', async () => {
  const harness = webHarness({ html: '<img src="https://a.example/p.png">', fetch: async () => bytesOf(PNG) });
  delete harness.exporter.config.fetchWebImage;
  await harness.prepare();
  const result = harness.exporter.assemble({ includeDetail: true, includeImages: true });
  assert.ok(result.payload.nodes[0].detailHtml.includes('src="https://a.example/p.png"'));
  assert.equal(result.counts.webImages, 1);
});
