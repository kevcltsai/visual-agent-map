// Book P0-04 follow-up: a credit line that only names a site goes from the ebook text into the end notes (once per site), and the
// end notes' fixed English words are written in the book's language. A tiny DOM stands in for the browser's (only what the helpers use).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { bareSourceHost, dropBareSources, localizeEndNotes } = S.load('experiences/sharing/ebook/book.ts');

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
  matches(sel) { return sel.split(',').map(x => x.trim()).some(x => (x.startsWith('.') ? this.className.split(' ').includes(x.slice(1)) : x.toUpperCase() === this.tagName)); }
  closest(sel) { for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (n.matches(sel)) return n; return null; }
  querySelectorAll(sel) { const out = []; const walk = n => n.children.forEach(k => { if (k.matches(sel)) out.push(k); walk(k); }); walk(this); return out; }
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
  zh: { sourcesLabel: '來源', pictureEntry: '圖「{0}」：', pictureCoverEntry: '圖「{0}」（封面）：', linkLabel: '連結', linkWrap: '（{0}）' },
  en: { sourcesLabel: 'Sources', pictureEntry: 'Picture “{0}”: ', pictureCoverEntry: 'Picture “{0}” (cover): ', linkLabel: 'link', linkWrap: ' ({0})' }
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
