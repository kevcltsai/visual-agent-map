// A small DOM stand-in for modal tests: enough of Obsidian's element helpers to build, find and drive dialogs.
// Listeners are kept as arrays and fired with `fire`, a select defaults to its first option, and `modalEl` contains
// `contentEl` as in Obsidian.
const { onCard } = require('./support-overview.cjs');
function element(tag, options = {}) {
  const opts = typeof options === 'string' ? { cls: options } : options ?? {};
  const el = {
    tag, text: opts.text ?? '', cls: opts.cls ?? '', type: opts.type, children: [], listeners: {}, attrs: { ...(opts.attr ?? {}) }, dataset: {},
    disabled: false, hidden: false, open: false, checked: false, style: { setProperty(name, value) { this[name] = value; }, removeProperty(name) { delete this[name]; } }, parent: null,
    get firstChild() { return this.children[0] ?? null; },
    get textContent() { return this.text; },
    get parentElement() { return this.parent; },
    get classes() { return this.cls.split(/\s+/).filter(Boolean); },
    get value() { if (this._value !== undefined) return this._value; if (tag === 'select') { const first = this.children.find(c => c.tag === 'option'); return first ? (first.optionValue ?? first.value ?? '') : ''; } return this._initial ?? ''; },
    set value(next) { this._value = String(next); },
    _initial: opts.value ?? (tag === 'textarea' ? opts.text : undefined) ?? '',
    child(name, value) { const c = element(name, value); c.parent = this; c.root = this.root; if (name === 'option') c.optionValue = typeof value === 'object' && value?.value !== undefined ? value.value : (value?.text ?? ''); this.children.push(c); onCard(this, c); return c; },
    createDiv(value) { return this.child('div', value); },
    createEl(name, value) { return this.child(name, value); },
    createSpan(value) { return this.child('span', value); },
    setCssProps(props) { for (const [name, value] of Object.entries(props)) this.style.setProperty(name, value); },
    setText(value) { this.text = String(value); }, setAttr(name, value) { this.attrs[name] = String(value); this[name] = String(value); },
    setAttribute(name, value) { this.setAttr(name, value); }, getAttr(name) { return this.attrs[name]; }, getAttribute(name) { return this.attrs[name] ?? null; },
    removeAttribute(name) { delete this.attrs[name]; delete this[name]; },
    addClass(...names) { for (const n of names) if (!this.classes.includes(n)) this.cls = `${this.cls} ${n}`.trim(); },
    removeClass(...names) { this.cls = this.classes.filter(n => !names.includes(n)).join(' '); },
    toggleClass(name, on) { on ? this.addClass(name) : this.removeClass(name); },
    hasClass(name) { return this.classes.includes(name); },
    classList: { toggle(name, on) { const el2 = this._owner; on === undefined ? (el2.hasClass(name) ? el2.removeClass(name) : el2.addClass(name)) : el2.toggleClass(name, on); }, contains(name) { return this._owner.hasClass(name); }, add(name) { this._owner.addClass(name); }, remove(name) { this._owner.removeClass(name); } },
    contains(other) { return findAll(this, x => x === other).length > 0; },
    appendChild(node) { node.parent = this; this.children.push(node); onCard(this, node); return node; },
    append(...nodes) { for (const node of nodes) { if (node.parent) node.parent.children = node.parent.children.filter(c => c !== node); this.appendChild(node); } },
    insertBefore(node, ref) { if (node.parent) node.parent.children = node.parent.children.filter(c => c !== node); node.parent = this; const at = ref ? this.children.indexOf(ref) : -1; at < 0 ? this.children.push(node) : this.children.splice(at, 0, node); onCard(this, node); return node; },
    prepend(node) { if (node.parent) node.parent.children = node.parent.children.filter(c => c !== node); node.parent = this; this.children.unshift(node); onCard(this, node); },
    after(node) { if (!this.parent) return; if (node.parent) node.parent.children = node.parent.children.filter(c => c !== node); const at = this.parent.children.indexOf(this); node.parent = this.parent; this.parent.children.splice(at + 1, 0, node); onCard(this.parent, node); },
    empty() { this.children = []; }, replaceChildren(...next) { this.children = next; }, add(option) { this.children.push(option); },
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); },
    addEventListener(name, fn) { (this.listeners[name] ??= []).push(fn); },
    removeEventListener(name, fn) { this.listeners[name] = (this.listeners[name] ?? []).filter(f => f !== fn); },
    fire(name, event = {}) { let stopped = false; const e = { preventDefault() {}, stopPropagation() { stopped = true; }, target: this, ...event }; for (const fn of this.listeners[name] ?? []) fn(e); if (!stopped && this.parent && ['change', 'input', 'click'].includes(name)) this.parent.fire(name, { ...e, target: e.target }); },
    click() { if (!this.disabled) this.fire('click'); }, change() { this.fire('change'); }, input() { this.fire('input'); }, keydown(event) { this.fire('keydown', event); },
    hide() { this.hidden = true; }, show() { this.hidden = false; },
    focus() { lastFocused = this; this.focused = true; if (this.root) this.root.activeElement = this; }, select() {}, setSelectionRange() {},
    querySelector(selector) { return findAll(this, matcher(selector))[0] ?? null; },
    querySelectorAll(selector) { return findAll(this, matcher(selector)); },
    matches(selector) { return matcher(selector)(this); },
    closest(selector) { let at = this; while (at && !matcher(selector)(at)) at = at.parent; return at ?? null; }
  };
  el.classList._owner = el;
  return el;
}
const hasCls = (item, name) => (item.cls ?? '').split(/\s+/).includes(name);
function matcher(selector) {
  if (selector.includes(',')) { const parts = selector.split(',').map(part => matcher(part.trim())); return item => parts.some(match => match(item)); }
  // A descendant selector (`.a .b`): the last class on the item, the earlier ones on its ancestors, in that order.
  if (/^\.\S+(\s+\.\S+)+$/.test(selector)) { const names = selector.split(/\s+/).map(part => part.slice(1)); return item => { if (!hasCls(item, names.at(-1))) return false; let up = item.parent; for (const name of names.slice(0, -1).reverse()) { while (up && !hasCls(up, name)) up = up.parent; if (!up) return false; up = up.parent; } return true; }; }
  if (selector.startsWith('.')) { const name = selector.slice(1); return item => hasCls(item, name); }
  return item => item.tag === selector;
}
/** The element that was focused last (the one that holds the focus now). */
let lastFocused = null;
const focusedNow = () => lastFocused;
function findAll(root, predicate) { return [...(predicate(root) ? [root] : []), ...root.children.flatMap(c => findAll(c, predicate))]; }
const find = (root, predicate) => findAll(root, predicate)[0];
const byLabel = (root, label) => find(root, i => i.attrs['aria-label'] === label);
const button = (root, text) => find(root, i => i.tag === 'button' && i.text === text);
const buttons = root => findAll(root, i => i.tag === 'button').map(b => b.text);
const texts = root => findAll(root, i => i.text).map(i => i.text);
/** A Keymap Scope stand-in: `handlers` are the registered ones; `press(key)` runs the last registered match like Obsidian and returns false when one handled it. */
const keyEvent = key => ({ key, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } });
function makeScope() {
  const handlers = [];
  return {
    handlers,
    register(modifiers, key, func) { const handler = { modifiers, key, func }; handlers.push(handler); return handler; },
    unregister(handler) { const at = handlers.indexOf(handler); if (at >= 0) handlers.splice(at, 1); },
    press(key) { for (const handler of [...handlers]) if (handler.key === key && handler.func(keyEvent(key), {}) === false) return false; return true; }
  };
}
/** A Modal base class whose contentEl lives inside modalEl; `closed` counts close() calls. */
function makeModal({ focusFirst = false } = {}) {
  return class Modal {
    constructor(app) { this.app = app; this.titleEl = element('title'); this.contentEl = element('content'); this.modalEl = element('modal'); this.modalEl.children.push(this.contentEl); this.closeCount = 0; this.scope = makeScope();
      // Like Obsidian: isOpen is a writable instance property, written by the base class (a subclass getter of the same name makes these writes throw).
      this.isOpen = false;
      // Scope runs handlers in registration order. Like Obsidian's constructor: Escape is bound first, to onEscapeKey (which closes the window unless a subclass overrides it).
      this.scope.register([], 'Escape', event => { if (this.onEscapeKey) this.onEscapeKey(event); else this.close(); return false; });
    }
    // Like Obsidian's Modal, opening stores the page's text selection on `this.selection`.
    // With `focusFirst`, after onOpen it moves the focus to the first focusable control in modalEl, as Obsidian does with a physical keyboard.
    open() { this.isOpen = true; this.selection = { rangeCount: 0 }; this.onOpen?.(); if (focusFirst) findAll(this.modalEl, i => ['button', 'input', 'textarea', 'select'].includes(i.tag) && i.attrs.tabindex !== '-1')[0]?.focus(); }
    close() { this.closeCount++; this.isOpen = false; this.onClose?.(); }
  };
}
// A window a test is not about goes away at once. The one that asks which of two versions of the map stays gets an answer: the file's.
const dismiss = modal => { const file = findAll(modal.contentEl, i => hasCls(i, 'vam-conflict-option'))[0]; if (file && modal.isOpen) findAll(file, i => i.tag === 'button')[0].click(); else modal.close(); };
const tick = () => new Promise(resolve => setImmediate(resolve));
/** Obsidian's global createFragment: a fragment whose own text is its spans' text, so a Notice built from it reads as a string. */
function createFragment(callback) {
  const fragment = element('fragment');
  fragment.toString = () => findAll(fragment, i => i.tag === 'span').map(i => i.text).join('');
  callback?.(fragment);
  return fragment;
}
/** A Notice stand-in that records plain messages and, for fragments, their text and buttons (`actions`, press with `.click()`). */
function makeNotice(log = []) {
  const all = [];
  return class Notice {
    static all = all;
    constructor(message, timeout) { this.message = message; this.timeout = timeout; this.hidden = false; log.push(typeof message === 'string' ? message : String(message)); all.push(this); }
    hide() { this.hidden = true; }
    get actions() { return typeof this.message === 'string' ? [] : findAll(this.message, i => i.tag === 'button'); }
  };
}
/** Minimal SVG test double used by view geometry tests; no browser or layout engine. */
const createSvg = tag => ({ tag, attrs: {}, classes: [], children: [], setAttribute(n, v) { this.attrs[n] = v; }, getAttribute(n) { return this.attrs[n]; }, addClass(...n) { this.classes.push(...n); },
  removeClass(...n) { this.classes = this.classes.filter(c => !n.includes(c)); }, toggleClass(n, on) { if (!on) this.removeClass(n); else if (!this.classes.includes(n)) this.classes.push(n); },
  // The parent link is not enumerable, so JSON snapshots of a tree stay acyclic.
  appendChild(c) { if (c && typeof c === 'object') Object.defineProperty(c, '_parent', { value: this, configurable: true, writable: true }); this.children.push(c); },
  replaceChildren(...next) { this.children = next; }, addEventListener() {}, remove() { if (this._parent) this._parent.children = this._parent.children.filter(c => c !== this); } });
module.exports = { keyEvent, createSvg, focusedNow, hasCls, element, find, findAll, byLabel, button, buttons, texts, makeModal, dismiss, tick, createFragment, makeNotice };
