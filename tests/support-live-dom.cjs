// The element stand-in of support-dom.cjs with what the yellow dots need of a real page: a listener that comes before the button's own,
// `closest` and `matches`, places on the screen, and a document. Everything created inside a live element is live too.
const dom = require('./support-dom.cjs');

const simple = part => {
  const nots = [...part.matchAll(/:not\(([^)]+)\)/g)].map(match => simple(match[1])), rest = part.replace(/:not\([^)]+\)|:focus-visible/g, '');
  const names = [...rest.matchAll(/\.([\w-]+)/g)].map(match => match[1]), tag = /^[a-z]+/.exec(rest)?.[0];
  return el => (!tag || el.tag === tag) && names.every(name => dom.hasCls(el, name)) && nots.every(not => !not(el));
};
function matches(el, selector) {
  return selector.split(',').some(one => {
    const parts = one.trim().split(/\s+/).map(simple);
    if (!parts.pop()(el)) return false;
    let up = el.parent;
    for (const part of parts.reverse()) { while (up && !part(up)) up = up.parent; if (!up) return false; up = up.parent; }
    return true;
  });
}

function live(el, doc) {
  if (el.live) return el;
  const make = el.child, insert = {};
  for (const name of ['appendChild', 'prepend', 'insertBefore', 'append']) insert[name] = el[name];
  Object.defineProperties(el, {
    className: { get() { return this.cls; } }, tagName: { get() { return this.tag.toUpperCase(); } }, parentElement: { get() { return this.parent; } },
    isConnected: { get() { let at = this; while (at.parent) at = at.parent; return at === doc.body; } },
    textContent: { get() { return dom.findAll(this, item => item.text).map(item => item.text).join(''); } },
    offsetParent: { get() { return doc.body; } }, offsetWidth: { get() { return this.box?.width ?? 0; } }, offsetHeight: { get() { return this.box?.height ?? 0; } }
  });
  // Moved, never standing in two places.
  const move = name => (node, ...rest) => { node.remove?.(); return insert[name].call(el, node, ...rest); };
  return Object.assign(el, {
    live: true, ownerDocument: doc, early: {},
    child(name, value) { const made = live(make.call(this, name, value), doc); return made; },
    appendChild: move('appendChild'), prepend: move('prepend'), insertBefore: move('insertBefore'),
    remove() { if (!this.parent) return; this.parent.children = this.parent.children.filter(each => each !== this); this.parent = null; },
    before(node) { this.parent.insertBefore(node, this); },
    addClass(...names) { for (const name of names) if (!this.classes.includes(name)) this.cls = `${this.cls} ${name}`.trim(); },
    hasAttribute(name) { return name in this.attrs; }, setAttribute(name, value) { this.attrs[name] = String(value); },
    setCssStyles(styles) { Object.assign(this.style, styles); },
    matches(selector) { return matches(this, selector); },
    closest(selector) { for (let at = this; at; at = at.parent) if (matches(at, selector)) return at; return null; },
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; },
    querySelectorAll(selector) { return dom.findAll(this, item => item !== this && matches(item, selector)); },
    getClientRects() { for (let at = this; at; at = at.parent) if (at.hidden) return []; return this.isConnected ? [1] : []; },
    getBoundingClientRect() { const { left = 0, top = 0, width = 0, height = 0 } = this.box ?? {}; return { left, top, width, height, right: left + width, bottom: top + height }; },
    addEventListener(name, run, early) { ((early ? this.early : this.listeners)[name] ??= []).push(run); },
    removeEventListener(name, run, early) { const from = early ? this.early : this.listeners; from[name] = (from[name] ?? []).filter(each => each !== run); },
    focus() { doc.activeElement = this; for (const run of up(this, 'focusin')) run({ target: this }); },
    /** As in a page: down through the early listeners, then up again. */
    fire(name, event = {}) {
      const e = { target: this, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, stopImmediatePropagation() { this.stopped = this.ended = true; }, ...event };
      const path = []; for (let at = this; at; at = at.parent) path.unshift(at);
      const runs = [...(doc.early[name] ?? []), ...path.flatMap(at => at.early[name] ?? [])];
      for (const run of runs) { run(e); if (e.ended) return e; }
      if (e.stopped) return e;
      for (const at of path.reverse()) { for (const run of at.listeners[name] ?? []) { run(e); if (e.ended) return e; } if (e.stopped) return e; }
      return e;
    },
    click() { if (!this.disabled) { this.fire('pointerdown'); this.fire('click'); } }
  });
}
function up(el, name) { const runs = []; for (let at = el; at; at = at.parent) runs.push(...(at.listeners[name] ?? [])); return runs; }

/** A page with nothing on it. */
function page() {
  const doc = {
    early: {}, activeElement: null, defaultView: { innerWidth: 1400, innerHeight: 900 },
    addEventListener(name, run) { (this.early[name] ??= []).push(run); }, removeEventListener(name, run) { this.early[name] = (this.early[name] ?? []).filter(each => each !== run); },
    querySelector: selector => doc.body.querySelector(selector)
  };
  doc.body = live(dom.element('body'), doc);
  return doc;
}
module.exports = { page };
