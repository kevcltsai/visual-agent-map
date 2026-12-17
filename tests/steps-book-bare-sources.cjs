// Book P0-04 follow-up: a credit line that only names a site goes from the ebook text into the end notes (once per site), and the
// end notes' fixed English words are written in the book's language. A tiny DOM stands in for the browser's (only what the helpers use).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { bareSourceHost, dropBareSources, localizeEndNotes, dropSiteOnlyLines, tidyPictureCredits } = S.load('experiences/sharing/ebook/book.ts');

class N {
  constructor(tag, kids = [], cls = '') { this.tagName = tag; this.nodeName = tag; this.nodeType = 1; this.className = cls; this.parentNode = null; this.childNodes = []; kids.forEach(k => this.add(k)); }
  add(k) { const kid = typeof k === 'string' ? new T(k) : k; kid.parentNode = this; this.childNodes.push(kid); return kid; }
  get children() { return this.childNodes.filter(k => k.nodeType === 1); }
  get textContent() { return this.childNodes.map(k => k.textContent).join(''); }
  set textContent(value) { this.childNodes = []; this.add(value); }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling() { const l = this.parentNode.childNodes; return l[l.indexOf(this) + 1] ?? null; }
  get previousSibling() { const l = this.parentNode.childNodes; return l[l.indexOf(this) - 1] ?? null; }
  remove() { const l = this.parentNode.childNodes; l.splice(l.indexOf(this), 1); }
  matches(sel) { return sel.split(',').map(x => x.trim()).some(x => x.includes('.') && !x.startsWith('.') ? x.split('.')[0].toUpperCase() === this.tagName && this.className.split(' ').includes(x.split('.')[1]) : (x.startsWith('.') ? this.className.split(' ').includes(x.slice(1)) : x.toUpperCase() === this.tagName)); }
  closest(sel) { for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (n.matches(sel)) return n; return null; }
  querySelectorAll(sel) { const out = []; const walk = n => n.children.forEach(k => { if (k.matches(sel)) out.push(k); walk(k); }); walk(this); return out; }
  attr(k, v) { (this.attrs ??= {})[k] = v; return this; }
  getAttribute(k) { return this.attrs?.[k] ?? null; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}
class T {
  constructor(text) { this.nodeType = 3; this.nodeName = '#text'; this.parentNode = null; this.textContent = text; }
  get nextSibling() { const l = this.parentNode.childNodes; return l[l.indexOf(this) + 1] ?? null; }
  get previousSibling() { const l = this.parentNode.childNodes; return l[l.indexOf(this) - 1] ?? null; }
  remove() { const l = this.parentNode.childNodes; l.splice(l.indexOf(this), 1); }
}

test('bareSourceHost: zh-TW, zh-CN, en, either colon, emphasis, www and a short path; a real credit is not one', () => {
  assert.equal(bareSourceHost('來源：upload.wikimedia.org'), 'upload.wikimedia.org');
  assert.equal(bareSourceHost('来源: upload.wikimedia.org'), 'upload.wikimedia.org');
  assert.equal(bareSourceHost('  *Source: https://www.Example.com/a/b*  '), 'example.com');
  assert.equal(bareSourceHost('**圖片來源：** commons.wikimedia.org'), 'commons.wikimedia.org');
  assert.equal(bareSourceHost('Sources：x.org'), 'x.org');
  assert.equal(bareSourceHost('來源：upload.wikimedia.org 作者 Jane（CC BY 4.0）'), null);
  assert.equal(bareSourceHost('來源：Wikimedia Commons'), null);
  assert.equal(bareSourceHost('來源：王小明，《咖啡史》，2020'), null);
  assert.equal(bareSourceHost('upload.wikimedia.org'), null);
});

test('dropBareSources removes bare lines, lists each site once, keeps real credits and a picture paragraph', () => {
  const img = new N('IMG');
  const prose = new N('DIV', [
    new N('P', ['正文']),
    new N('FIGURE', [img, new N('FIGCAPTION', ['來源：upload.wikimedia.org'])]),
    new N('P', ['来源:upload.wikimedia.org']),
    new N('P', [new N('EM', ['Source: www.upload.wikimedia.org'])]),
    new N('P', ['來源：upload.wikimedia.org 作者 Jane（CC BY 4.0）']),
    new N('P', [new N('IMG'), new N('EM', ['來源：commons.wikimedia.org'])])
  ]);
  const found = [];
  dropBareSources(prose, host => found.push(host));
  assert.deepEqual(found, ['upload.wikimedia.org', 'upload.wikimedia.org', 'upload.wikimedia.org', 'commons.wikimedia.org']);
  assert.deepEqual([...new Set(found)], ['upload.wikimedia.org', 'commons.wikimedia.org']);
  const left = prose.textContent;
  assert.ok(left.includes('正文') && left.includes('作者 Jane（CC BY 4.0）'));
  assert.ok(!left.includes('來源：upload.wikimedia.org作者') && !/來源：commons|来源:upload/.test(left));
  assert.equal(prose.children[1].children.length, 1, 'the figure keeps its picture, loses the caption');
  assert.ok(prose.children[3].querySelector('img'), 'the picture paragraph stays');
});

const words = {
  zh: { sourcesLabel: '來源', pictureEntry: '圖「{0}」：', pictureCoverEntry: '圖「{0}」（封面）：', linkLabel: '連結', linkWrap: '（{0}）', sourceLabel: '來源：', sourceUnverified: '（來源未驗證）' },
  en: { sourcesLabel: 'Sources', pictureEntry: 'Picture “{0}”: ', pictureCoverEntry: 'Picture “{0}” (cover): ', linkLabel: 'link', linkWrap: ' ({0})', sourceLabel: 'Source: ', sourceUnverified: '(source not verified)' }
};
const endNotes = () => {
  const link = new N('A', ['link']);
  const cover = new N('A', ['link']);
  return [
    new N('H3', ['Sources']),
    new N('UL', [
      new N('LI', ['Picture “拉花”: upload.wikimedia.org · by Jane (', link, ')']),
      new N('LI', ['Picture “杯子” (cover): x.org (', cover, ')']),
      new N('LI', ['Smith, Coffee Book (link)'])
    ])
  ];
};

test('end notes: a zh-TW book has no "Sources", "Picture" or "(link)"; an English book stays English; the author\'s own words stay', () => {
  const zh = endNotes();
  localizeEndNotes(zh, words.zh);
  const text = zh.map(n => n.textContent).join('|');
  assert.ok(!/Sources|Picture|\(link\)|link/.test(text.replace('Smith, Coffee Book (link)', '')), text);
  assert.ok(text.includes('來源|') || text.startsWith('來源'));
  assert.ok(text.includes('圖「拉花」：upload.wikimedia.org · by Jane（連結）'));
  assert.ok(text.includes('圖「杯子」（封面）：x.org（連結）'));
  assert.ok(text.includes('Smith, Coffee Book (link)'));
  const en = endNotes();
  const before = en.map(n => n.textContent).join('|');
  localizeEndNotes(en, words.en);
  assert.equal(en.map(n => n.textContent).join('|'), before);
});

// The coffee book's real picture paragraph: <img><span.vam-image-source>來源：<a>host</a></span><br>caption<br>Source: … (<a>link</a>)
const FILE = 'https://commons.wikimedia.org/wiki/File:Coffee_cup_and_coffee_bean.jpg';
const picture = (extra = {}) => {
  const img = new N('IMG').attr('alt', 'Coffee cup and coffee beans');
  const host = new N('A', ['upload.wikimedia.org']).attr('href', 'https://upload.wikimedia.org/wikipedia/commons/thumb/3/33/x.jpg/1280px-x.jpg');
  const link = new N('A', ['link']).attr('href', FILE);
  const span = new N('SPAN', ['來源：', host], 'vam-image-source');
  const para = new N('P', [img, span, new N('BR'), '\n咖啡杯旁放著咖啡豆。', new N('BR'), '\nSource: commons.wikimedia.org · by mcfoodie · CC0 1.0 (', link, ')'], 'vam-picture-paragraph');
  return { para, prose: new N('DIV', [para]), img, ...extra };
};
const fold = (alt = 'Coffee cup and coffee beans') => ({
  count: 1,
  nodes: [new N('UL', [new N('LI', [`Picture “${alt}”: commons.wikimedia.org · by mcfoodie · CC0 1.0 (`, new N('A', ['link']).attr('href', FILE), ')'])])]
});

test('picture paragraph: a span that is only a label and a site goes with its line break, the site goes to the end notes once', () => {
  const { para, prose, img } = picture();
  const sites = new Map();
  dropSiteOnlyLines(prose, sites, false);
  assert.deepEqual([...sites.keys()], ['upload.wikimedia.org']);
  assert.equal(sites.get('upload.wikimedia.org'), 'https://upload.wikimedia.org');
  assert.equal(para.querySelector('.vam-image-source'), null);
  assert.equal(para.childNodes[0], img, 'the picture stays');
  assert.equal(para.childNodes[1].nodeName, '#text', 'the line break after the span went too');
  assert.ok(para.textContent.includes('咖啡杯旁放著咖啡豆。'));
  const again = picture();
  dropSiteOnlyLines(again.prose, sites, false);
  assert.equal(sites.size, 1);
});

test('picture paragraph: a span with more than a label and a site stays; an atlas is left alone', () => {
  const span = new N('SPAN', ['來源：', new N('A', ['upload.wikimedia.org']).attr('href', 'https://upload.wikimedia.org/a'), ' 作者 Jane'], 'vam-image-source');
  const prose = new N('DIV', [new N('P', [new N('IMG'), span], 'vam-picture-paragraph')]);
  dropSiteOnlyLines(prose, new Map(), false);
  assert.ok(prose.querySelector('.vam-image-source'));
  const atlas = picture();
  dropSiteOnlyLines(atlas.prose, new Map(), true);
  assert.ok(atlas.prose.querySelector('.vam-image-source'));
});

test('picture paragraph: the full credit line goes when the end notes list the same picture, caption and picture stay', () => {
  for (const f of [fold(), fold('Another alt')]) { // same picture; same link under another name
    const { para, prose } = picture();
    dropSiteOnlyLines(prose, new Map(), false);
    tidyPictureCredits(prose, [f], words.zh);
    const text = para.textContent;
    assert.ok(!/Source|來源|連結|commons/.test(text), text);
    assert.ok(text.includes('咖啡杯旁放著咖啡豆。'));
    assert.ok(para.querySelector('img'));
    assert.equal(para.childNodes.filter(n => n.nodeName === 'BR').length, 0, 'the line breaks around the dropped lines went with them');
  }
  const byEntry = picture();
  const other = { count: 1, nodes: [new N('UL', [new N('LI', ['Picture “Coffee cup and coffee beans”: x (', new N('A', ['link']).attr('href', 'https://other/'), ')'])])] };
  dropSiteOnlyLines(byEntry.prose, new Map(), false);
  tidyPictureCredits(byEntry.prose, [other], words.zh);
  assert.ok(!byEntry.para.textContent.includes('Source'), 'same picture name is enough');
});

test('picture paragraph: not in the end notes, the line stays with "Source:" and "(link)" in the book language; English stays', () => {
  const zh = picture();
  dropSiteOnlyLines(zh.prose, new Map(), false);
  tidyPictureCredits(zh.prose, [], words.zh);
  assert.ok(zh.para.textContent.includes('來源：commons.wikimedia.org · by mcfoodie · CC0 1.0（連結）'), zh.para.textContent);
  assert.ok(!/Source|link/.test(zh.para.textContent));
  assert.ok(zh.para.textContent.includes('咖啡杯旁放著咖啡豆。'));
  const en = picture();
  const before = en.para.textContent;
  tidyPictureCredits(en.prose, [], words.en);
  assert.equal(en.para.textContent, before);
});

test('end notes: "(source not verified)" is written in the book language; English stays', () => {
  const make = () => [new N('UL', [new N('LI', ['Picture “杯子”: x.org (', new N('A', ['link']).attr('href', 'https://x.org'), ') (source not verified)'])])];
  const zh = make();
  localizeEndNotes(zh, words.zh);
  assert.ok(zh[0].textContent.endsWith('（連結）（來源未驗證）'), zh[0].textContent);
  const en = make();
  const before = en[0].textContent;
  localizeEndNotes(en, words.en);
  assert.equal(en[0].textContent, before);
});
