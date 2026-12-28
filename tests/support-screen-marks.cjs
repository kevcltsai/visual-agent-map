// Puts any number of things on the screen, then presses what is there the way a person would, to see whether all of them can be cleared at once.
// Nothing here is told which button does it: it tries each one. So a mark nobody can clear is found also when its entry in
// scripts/screen-marks.json says it can. Used by steps-screen-marks.cjs and by scripts/break-tests.mjs.
const { load, DEFAULT_SETTINGS, obsidian } = require('./support.cjs');
const dom = require('./support-dom.cjs');

const MAP = 'Agent Workspace/Topics/m/Map.md';
const clone = value => JSON.parse(JSON.stringify(value));
const { findAll } = dom;
const shown = el => { for (let at = el; at; at = at.parent) if (at.hidden) return false; return true; };
const words = el => findAll(el, item => item.text).map(item => item.text).join(' ').trim();

let bundle, opened = [], menus = [], notices = [];
/** Only notices that never go by themselves; the others clear without a press. */
class Notice {
  constructor(message, timeout) { this.message = message; this.containerEl = { isConnected: true, setAttr() {}, addClass() {} }; if (timeout === 0) notices.push(this); }
  setMessage(message) { this.message = message; }
  hide() { this.containerEl.isConnected = false; notices = notices.filter(item => item !== this); }
}
function modules() {
  class Menu {
    constructor() { this.items = []; menus.push(this); }
    addItem(build) {
      const item = { title: '', run: null };
      const set = new Proxy({}, { get: (_t, name) => value => { if (name === 'setTitle') item.title = value; if (name === 'onClick') item.run = value; if (name === 'setDisabled' && value) item.off = true; return set; } });
      build(set); this.items.push(item); return this;
    }
    addSeparator() { return this; } showAtPosition() { return this; } showAtMouseEvent() { return this; } onHide() {}
  }
  const Base = dom.makeModal();
  class Modal extends Base { open() { opened.push(this); super.open(); } close() { opened = opened.filter(item => item !== this); super.close(); } }
  return (bundle ??= load('main.ts', { obsidian: { ...obsidian, Modal, Menu, Notice, setIcon() {}, setTooltip() {} } }, {
    createFragment: dom.createFragment, createSvg: dom.createSvg, createDiv: value => dom.element('div', value), createSpan: value => dom.element('span', value), createEl: (tag, value) => dom.element(tag, value),
    CSS: { escape: value => String(value) }, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, open() {}
  }));
}

/** What stays when Obsidian is closed: this device's storage, the settings and the notes. `memory` is only kept while it is open. */
const newDisk = n => ({
  storage: {}, closedHints: [], files: Array.from({ length: n + 1 }, (_, i) => `Backup/${i}.md`),
  notes: Array.from({ length: n + 1 }, (_, i) => ({ id: `c${i}`, title: `Card ${i}`, status: 'completed', summary: `Summary ${i}`, detail: `Text ${i}`, markers: [], links: [] }))
});

/** The map as it is drawn after VAM was opened on `disk`. */
function openView(disk, setUp = () => {}) {
  const { VisualAgentMapView } = modules();
  opened = []; menus = [];
  for (const notice of notices) notice.hide();
  const settings = { ...DEFAULT_SETTINGS, language: 'en', closedHints: [...disk.closedHints], ...clone(disk.guide ?? {}) };
  const drop = file => { disk.files = disk.files.filter(path => path !== file.path); };
  const app = {
    vault: { on: () => ({}), offref() {}, getAbstractFileByPath: path => (disk.files.includes(path) ? { path } : null), delete: async file => drop(file), trash: async file => drop(file) }, fileManager: { trashFile: async file => drop(file) }, metadataCache: { getFileCache: () => null }, workspace: { openLinkText: async () => {} },
    loadLocalStorage: key => (key in disk.storage ? clone(disk.storage[key]) : null),
    saveLocalStorage: (key, data) => { if (data === null) delete disk.storage[key]; else disk.storage[key] = clone(data); }
  };
  const plugin = {
    app, settings, expansionBatches: new Map(), pendingTreeProposals: new Map(), logs: { appendLog() {} }, noteBackups: { now: 'Backup', find: async at => at }, repo: {}, views: () => [view],
    detailsShown: () => false, setOutlineActive() {}, modelLabel: model => model, mutate: async work => work(),
    saveSettings: async () => { disk.closedHints = [...settings.closedHints]; disk.guide = clone({ guideSeen: settings.guideSeen, firstTasks: settings.firstTasks }); }, currentModelChoice: () => ({ model: '', reasoning: '' })
  };
  const view = new VisualAgentMapView({ app }, plugin);
  Object.assign(view, { app, path: MAP, render() {}, openDetails() {}, revealPath: async () => true });
  view.map = { id: 'm', title: 'M', version: 1, viewport: { x: 0, y: 0, zoom: 1 }, nodes: disk.notes.map((note, i) => ({ id: note.id, parentId: i ? 'c0' : null, path: `${note.id}.md`, x: 0, y: i * 100 })) };
  view.notes = new Map(disk.notes.map(note => [note.id, clone(note)]));
  // What starts an AI, or takes off a lock the user set, does nothing here: a mark must also go for someone who wants neither.
  for (const [part, starts] of [[view.researchStatus, ['researchAgain', 'renderRetry']], [view.researchBar, ['finishRest', 'chooseProof', 'chooseAgain']], [view.researchStatus.trust, ['openPicker']], [view.topicChatWindows.cardAi, ['pick']], [view.aiLockControl, ['setAiLock']]])
    for (const name of starts) { if (typeof part[name] !== 'function') throw new Error(`${name} is gone: name what does it now`); part[name] = () => {}; }
  plugin.bookAiBlocked ??= () => true;
  view.uiParts.openMapModal = modal => modal.open();
  if (disk.book) openBook(disk, view, plugin);
  setUp(view, plugin);
  return view;
}

/** The map holds a picture book. What writes it goes to the disk at once, by the program's own rules; what starts an AI does nothing. */
function openBook(disk, view, plugin) {
  const { setSkipped } = load('core/book-pipeline/ai-round.ts', { obsidian });
  const read = () => { view.map.bookPipeline = clone(disk.book); };
  const nothing = async () => {};
  Object.assign(plugin, {
    getBookPipelineProgress: () => undefined, bookAiBlocked: () => false, fixBookAgain: nothing, abandonBookPipeline: nothing, openShare: nothing, stopBookPipeline: nothing, resumeBookPipeline: nothing,
    bookPipelineRuns: { skipBookItem: async (_path, refs, on) => { for (const ref of [refs].flat()) disk.book = setSkipped(disk.book, ref, on).state; read(); } },
    confirmBookSeam: (_path, id) => { for (const note of [view.notes.get(id), disk.notes.find(other => other.id === id)]) delete note.pipelineSeam; }
  });
  view.bookBar.rereadBookRun = async () => read();
  view.openShare = nothing;
  // One after another in the product (steps-book-pipeline-view.cjs); here at once, as the screen is looked at right after the press.
  view.cardBookFace.confirmSeams = async (path, ids) => { for (const id of ids) plugin.confirmBookSeam(path, id); };
  read();
}

/** The notes without the mark VAM itself keeps in them. */
const own = notes => JSON.stringify(notes, (key, value) => (key === 'pipelineSeam' ? undefined : value));

/** Everything that can be pressed now: in the newest menu or window when one is open, else on the screen. One of each kind is enough. */
function pressable(screen) {
  const menu = menus.at(-1), modal = opened.at(-1), all = [];
  if (menu) for (const item of menu.items) { if (item.run && !item.off) all.push({ name: `menu "${item.title}"`, press: () => { menus = []; item.run(); } }); }
  else {
    for (const notice of notices) all.push({ name: 'click the notice', press: () => notice.hide() });
    if (modal) all.push({ name: 'close the window', press: () => modal.close() });
    for (const el of findAll(modal ? modal.modalEl : screen(), item => item.tag === 'button' && !item.disabled && shown(item))) {
      const cls = el.cls.split(' ').filter(name => name.startsWith('vam-')).map(name => `.${name}`).join('');
      const text = words(el).replace(/Card \d+/g, 'Card N').replace(/\d+/g, '#');
      all.push({ name: `${cls || 'button'} "${text}"`, press: () => { el.getBoundingClientRect ??= () => ({ left: 0, bottom: 0 }); el.click(); } });
    }
  }
  return all.filter((item, i) => all.findIndex(other => other.name === item.name) === i);
}

/**
 * mark: { put?(disk, n), open?(view, plugin, n, again), draw(view) -> element, count(element) -> how many things it still tells,
 * says?(text): whether a text belongs to the mark; none may be left either, only?: the one control that must do it, where another press ends the mark too }.
 * Returns { before, left, by, tried }: how many are told, the fewest any way of up to `depth` presses leaves after Obsidian was closed and
 * opened again, and that way. A way
 * that changed or deleted something the user has (a note, a backup) does not count.
 */
function fewestLeft(mark, n, depth = 3) {
  const start = () => { const disk = newDisk(n); mark.put?.(disk, n); return disk; };
  const see = (disk, again) => { const view = openView(disk, (v, p) => mark.open?.(v, p, n, again)); return { view, screen: () => mark.draw(view) }; };
  // What the mark says, not only the element its scene counts: a second line under the same mark may not stay behind.
  const seen = new Set(), look = screen => { for (const text of readable(screen)) seen.add(text); };
  const told = screen => Math.max(mark.count(screen), textsIn(screen).filter(text => mark.says?.(text)).length ? 1 : 0);
  const first = see(start()).screen(); look(first);
  const before = mark.count(first);
  let best = { left: before, by: [] }, tried = 0;
  let ways = [[]];
  for (let step = 0; step < depth && best.left; step++) {
    const next = [];
    for (const way of ways) {
      // The screen after this way, to know what can be pressed there.
      const walk = names => {
        const disk = start(), notes = own(disk.notes), files = disk.files.length, at = see(disk);
        for (const name of names) { const item = pressable(at.screen).find(each => each.name === name); if (!item) return null; item.press(); }
        return { disk, at, same: disk.files.length === files && own(disk.notes) === notes && own([...at.view.notes.values()]) === notes };
      };
      const here = walk(way);
      if (!here) continue;
      for (const { name } of pressable(here.at.screen)) {
        if (mark.only && !mark.only.test(name)) continue;
        const names = [...way, name], done = walk(names);
        tried++;
        if (!done?.same) continue;
        look(done.at.screen());
        const now = told(done.at.screen()), later = told(see(done.disk, true).screen()), left = Math.max(now, later);
        if (left < best.left) best = { left, by: names };
        next.push(names);
      }
    }
    ways = next;
  }
  return { before, tried, seen, ...best };
}
/** Every text a user can read or hover on now: the screen, the open window and the open menu. */
const textsIn = el => findAll(el, item => shown(item)).flatMap(item => [item.text, item.attrs?.title, item.attrs?.['aria-label'], item.title]).filter(text => typeof text === 'string' && text.trim());
const readable = screen => [...textsIn(screen), ...opened.flatMap(modal => textsIn(modal.modalEl)), ...menus.flatMap(menu => menu.items.map(item => String(item.title))), ...notices.map(notice => String(notice.message))];
module.exports = { fewestLeft, openView, words, Notice, openNotices: () => notices };
