// Just enough of Obsidian, in an ordinary page, to run the shipped main.js: a vault in memory, one tab and Obsidian's DOM helpers.
// Used by tests/support-app-page.cjs to look at what the screens of VAM show. Not a copy of Obsidian: what is not here does nothing.
(() => {
  // --- DOM helpers of Obsidian -------------------------------------------------------------------------------------------------
  const fill = (el, o) => {
    if (typeof o === "string") o = { cls: o };
    if (!o) return el;
    if (o.cls) el.classList.add(...[].concat(o.cls).flatMap(name => String(name).split(/\s+/)).filter(Boolean));
    if (o.text !== undefined) el.setText(o.text);
    for (const [name, value] of Object.entries(o.attr ?? {})) el.setAttr(name, value);
    for (const name of ["title", "href", "placeholder", "type", "value"]) if (o[name] !== undefined) (name in el ? (el[name] = o[name]) : el.setAttribute(name, o[name]));
    if (o.parent) o.prepend ? o.parent.prepend(el) : o.parent.append(el);
    return el;
  };
  const make = (tag, o, callback) => { const el = fill(document.createElement(tag), o); callback?.(el); return el; };
  const makeSvg = (tag, o, callback) => { const el = fill(document.createElementNS("http://www.w3.org/2000/svg", tag), o); callback?.(el); return el; };
  const into = (node, el, o) => { o && o.prepend ? node.prepend(el) : node.append(el); return el; };
  const add = (proto, methods) => { for (const [name, value] of Object.entries(methods)) Object.defineProperty(proto, name, { value, configurable: true, writable: true }); };
  add(Node.prototype, {
    empty() { while (this.lastChild) this.lastChild.remove(); }, detach() { this.parentNode?.removeChild(this); }, appendText(text) { this.append(text); },
    instanceOf(type) { return this instanceof type; }, indexOf(other) { return [...this.childNodes].indexOf(other); }, insertAfter(node, child) { this.insertBefore(node, child ? child.nextSibling : this.firstChild); return node; },
    createEl(tag, o, callback) { return into(this, make(tag, o, callback), o); }, createDiv(o, callback) { return this.createEl("div", o, callback); }, createSpan(o, callback) { return this.createEl("span", o, callback); },
    createSvg(tag, o, callback) { return into(this, makeSvg(tag, o, callback), o); }
  });
  Object.defineProperty(Node.prototype, "doc", { get() { return this.ownerDocument; } }); Object.defineProperty(Node.prototype, "win", { get() { return window; } });
  add(Element.prototype, {
    setText(text) { typeof text === "string" || typeof text === "number" ? (this.textContent = text) : this.replaceChildren(text); }, getText() { return this.textContent; },
    addClass(...names) { this.classList.add(...names.filter(Boolean)); }, addClasses(names) { this.addClass(...names); }, removeClass(...names) { this.classList.remove(...names.filter(Boolean)); }, removeClasses(names) { this.removeClass(...names); },
    toggleClass(names, on) { for (const name of [].concat(names)) if (name) this.classList.toggle(name, !!on); }, hasClass(name) { return this.classList.contains(name); },
    setAttr(name, value) { value === null || value === undefined ? this.removeAttribute(name) : this.setAttribute(name, value === true ? "" : String(value)); }, setAttrs(all) { for (const [name, value] of Object.entries(all)) this.setAttr(name, value); }, getAttr(name) { return this.getAttribute(name); },
    find(selector) { return this.querySelector(selector); }, findAll(selector) { return [...this.querySelectorAll(selector)]; }, matchParent(selector) { return this.closest(selector); },
    show() { this.style.display = ""; }, hide() { this.style.display = "none"; }, toggle(on) { on ? this.show() : this.hide(); }, isShown() { return this.getClientRects().length > 0; }, toggleVisibility(on) { this.style.visibility = on ? "" : "hidden"; },
    setCssStyles(all) { Object.assign(this.style, all); }, setCssProps(all) { for (const [name, value] of Object.entries(all)) this.style.setProperty(name, value); }, onClickEvent(run, o) { this.addEventListener("click", run, o); },
    onWindowMigrated() { return () => {}; }, onNodeInserted(run) { queueMicrotask(run); return () => {}; }, innerHeightOf() { return this.clientHeight; }
  });
  Object.assign(window, { createEl: make, createDiv: (o, c) => make("div", o, c), createSpan: (o, c) => make("span", o, c), createSvg: makeSvg, createFragment: callback => { const all = document.createDocumentFragment(); callback?.(all); return all; }, activeWindow: window, activeDocument: document, sleep: ms => new Promise(done => setTimeout(done, ms)) });
  document.win = window;
  const setIcon = (el, name) => { el.replaceChildren(makeSvg("svg", { cls: ["svg-icon", `lucide-${name}`], attr: { width: 16, height: 16 } })); };

  // --- a vault in memory --------------------------------------------------------------------------------------------------------
  class Events { constructor() { this.heard = []; } on(name, run) { const ref = { name, run }; this.heard.push(ref); return ref; } off(name, run) { this.heard = this.heard.filter(ref => ref.run !== run); } offref(ref) { this.heard = this.heard.filter(one => one !== ref); } trigger(name, ...args) { for (const ref of [...this.heard]) if (ref.name === name) ref.run(...args); } }
  class TAbstractFile {}
  class TFile extends TAbstractFile {}
  class TFolder extends TAbstractFile { constructor() { super(); this.children = []; } isRoot() { return this.path === "/"; } }
  class FileSystemAdapter {}
  const named = (item, path) => { item.path = path; item.name = path.split("/").at(-1); if (item instanceof TFile) { item.extension = item.name.includes(".") ? item.name.split(".").at(-1) : ""; item.basename = item.extension ? item.name.slice(0, -item.extension.length - 1) : item.name; } return item; };
  const NOW = 1798300000000;
  function newVault(texts) {
    const items = new Map(), text = new Map(), hidden = new Map(), vault = new Events(), root = named(new TFolder(), "/");
    const folder = path => { if (!path || path === "/" || path === ".") return root; const known = items.get(path); if (known) return known; const made = named(new TFolder(), path); items.set(path, made); made.parent = folder(path.split("/").slice(0, -1).join("/")); made.parent.children.push(made); made.vault = vault; return made; };
    const put = (path, value) => { const known = items.get(path); if (known) { text.set(path, value); known.stat.mtime++; return known; } const file = named(new TFile(), path); file.stat = { mtime: NOW, ctime: NOW, size: value.length ?? 0 }; file.vault = vault; file.parent = folder(path.split("/").slice(0, -1).join("/")); file.parent.children.push(file); items.set(path, file); text.set(path, value); return file; };
    const drop = item => { item.parent.children = item.parent.children.filter(one => one !== item); for (const path of [...items.keys()]) if (path === item.path || path.startsWith(`${item.path}/`)) { items.delete(path); text.delete(path); } };
    const move = (item, to) => { const from = item.path, all = [...items.entries()].filter(([path]) => path === from || path.startsWith(`${from}/`)); item.parent.children = item.parent.children.filter(one => one !== item); for (const [path, one] of all) { const next = to + path.slice(from.length); items.delete(path); items.set(next, named(one, next)); if (text.has(path)) { text.set(next, text.get(path)); text.delete(path); } } item.parent = folder(to.split("/").slice(0, -1).join("/")); item.parent.children.push(item); vault.trigger("rename", item, from); };
    const files = () => [...items.values()].filter(item => item instanceof TFile);
    const get = path => { if (hidden.has(path)) return hidden.get(path); if (!text.has(path)) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" }); return text.get(path); };
    const adapter = Object.assign(new FileSystemAdapter(), {
      exists: async path => items.has(path) || hidden.has(path), stat: async path => items.has(path) || hidden.has(path) ? { type: items.get(path) instanceof TFolder ? "folder" : "file", mtime: NOW, ctime: NOW, size: 1 } : null,
      read: async path => get(path), readBinary: async path => get(path), write: async (path, value) => void hidden.set(path, value), writeBinary: async (path, value) => void hidden.set(path, value), append: async (path, value) => void hidden.set(path, (hidden.get(path) ?? "") + value),
      process: async (path, change) => { const next = change(get(path)); hidden.set(path, next); return next; }, mkdir: async path => void folder(path), remove: async path => void hidden.delete(path), rmdir: async () => {}, trashSystem: async () => true, trashLocal: async () => {},
      rename: async (from, to) => { hidden.set(to, get(from)); hidden.delete(from); }, copy: async (from, to) => void hidden.set(to, get(from)), list: async path => ({ files: files().filter(file => file.parent.path === path).map(file => file.path), folders: [] }), getBasePath: () => "/vault", getFullPath: path => `/vault/${path}`, getResourcePath: path => path, getName: () => "vault"
    });
    for (const [path, value] of Object.entries(texts)) put(path, value);
    return Object.assign(vault, {
      adapter, configDir: ".obsidian", getName: () => "vault", getRoot: () => root, getAbstractFileByPath: path => items.get(path) ?? null, getFileByPath: path => items.get(path) instanceof TFile ? items.get(path) : null, getFolderByPath: path => items.get(path) instanceof TFolder ? items.get(path) : null,
      getFiles: files, getMarkdownFiles: () => files().filter(file => file.extension === "md"), getAllLoadedFiles: () => [root, ...items.values()], getAllFolders: () => [...items.values()].filter(item => item instanceof TFolder),
      read: async file => get(file.path), cachedRead: async file => get(file.path), readBinary: async file => get(file.path), getResourcePath: file => window.PICTURE ?? file.path, getConfig: () => undefined,
      create: async (path, value) => { if (items.has(path)) throw new Error("File already exists."); const file = put(path, value); vault.trigger("create", file); return file; }, createBinary: async (path, value) => put(path, value), createFolder: async path => folder(path),
      modify: async (file, value) => { put(file.path, value); vault.trigger("modify", file); }, process: async (file, change) => { const next = change(get(file.path)); put(file.path, next); vault.trigger("modify", file); return next; }, append: async (file, value) => void put(file.path, get(file.path) + value),
      rename: async (file, to) => move(file, to), delete: async item => { drop(item); vault.trigger("delete", item); }, trash: async item => { drop(item); vault.trigger("delete", item); }
    });
  }

  // --- components and small windows --------------------------------------------------------------------------------------------
  class Component {
    load() { this.onload?.(); } unload() { for (const end of this.ends ?? []) end(); for (const child of this.kids ?? []) child.unload(); this.onunload?.(); }
    addChild(child) { (this.kids ??= []).push(child); child.load?.(); return child; } removeChild(child) { child.unload?.(); return child; } register(end) { (this.ends ??= []).push(end); } registerEvent() {}
    registerDomEvent(el, name, run, o) { el.addEventListener(name, run, o); this.register(() => el.removeEventListener(name, run, o)); } registerInterval(id) { return id; } onload() {} onunload() {}
  }
  class Scope { constructor(parent) { this.parent = parent; this.keys = []; } register(modifiers, key, func) { const one = { modifiers, key, func }; this.keys.push(one); return one; } unregister() {} }
  class Notice { constructor(message) { this.noticeEl = this.containerEl = this.messageEl = document.body.createDiv("notice"); this.setMessage(message); } setMessage(message) { this.messageEl.setText(message); return this; } hide() { this.noticeEl.remove(); } }
  class MenuItem {
    constructor(menu) { this.menu = menu; this.dom = make("div", "menu-item"); this.iconEl = this.dom.createDiv("menu-item-icon"); this.titleEl = this.dom.createDiv("menu-item-title"); this.dom.addEventListener("click", event => { if (this.off) return; menu.hide(); this.run?.(event); }); }
    setTitle(text) { this.titleEl.setText(text); return this; } setIcon(name) { if (name) setIcon(this.iconEl, name); return this; } setDisabled(on) { this.off = on; this.dom.toggleClass("is-disabled", on); return this; } setChecked(on) { this.dom.toggleClass("mod-checked", on); return this; }
    setWarning() { return this; } setSection() { return this; } setIsLabel(on) { this.dom.toggleClass("is-label", on); return this; } setSubmenu() { return (this.sub = new Menu(this.dom)); } onClick(run) { this.run = run; return this; }
  }
  class Menu extends Component {
    constructor(under) { super(); this.items = []; this.under = under; this.dom = make("div", "menu"); this.ended = []; }
    addItem(build) { const item = new MenuItem(this); this.items.push(item); this.dom.append(item.dom); build(item); if (this.under) this.under.append(this.dom); return this; } addSeparator() { return this; } setNoIcon() { return this; } setUseNativeMenu() { return this; }
    showAtPosition({ x = 0, y = 0 } = {}) { if (this.items.length) { document.body.append(this.dom); this.dom.setCssStyles({ position: "fixed", left: `${Math.min(x, innerWidth - 300)}px`, top: `${Math.min(y, 80)}px` }); } return this; } showAtMouseEvent(event) { return this.showAtPosition({ x: event.clientX, y: event.clientY }); } onHide(run) { this.ended.push(run); } hide() { this.dom.remove(); for (const run of this.ended) run(); return this; } close() { this.hide(); }
  }
  class Modal {
    constructor(app) { this.app = app; this.scope = new Scope(); this.containerEl = make("div", "modal-container"); this.modalEl = this.containerEl.createDiv("modal"); this.closeEl = this.modalEl.createDiv("modal-close-button"); this.titleEl = this.modalEl.createDiv("modal-title"); this.contentEl = this.modalEl.createDiv("modal-content"); }
    open() { (window.OPENED ??= []).push(this.constructor.name); document.body.append(this.containerEl); this.onOpen?.(); } close() { this.containerEl.remove(); this.onClose?.(); this.closed?.(); } setTitle(text) { this.titleEl.setText(text); return this; } setContent(text) { this.contentEl.setText(text); return this; } setCloseCallback(run) { this.closed = run; return this; }
  }
  class SuggestModal extends Modal { constructor(app) { super(app); this.inputEl = this.contentEl.createEl("input"); this.resultContainerEl = this.contentEl.createDiv(); } setPlaceholder(text) { this.inputEl.placeholder = text; } setInstructions() {} onOpen() { for (const item of this.getItems?.() ?? []) this.resultContainerEl.createDiv({ cls: "suggestion-item", text: this.getItemText(item) }); } }
  class Control {
    constructor(parent, tag, cls) { this.el = parent.createEl(tag, cls); this.inputEl = this.selectEl = this.buttonEl = this.toggleEl = this.sliderEl = this.extraSettingsEl = this.el; }
    setValue(value) { this.value = value; if ("value" in this.el) this.el.value = value; this.el.toggleClass("is-enabled", value === true); return this; } getValue() { return this.value; } onChange(run) { this.el.addEventListener("change", () => run(this.el.value)); return this; } onClick(run) { this.el.addEventListener("click", run); return this; } setDisabled(on) { this.el.disabled = on; return this; }
    setPlaceholder(text) { this.el.placeholder = text; return this; } setButtonText(text) { this.el.setText(text); return this; } setIcon(name) { setIcon(this.el, name); return this; } setTooltip(text) { this.el.setAttr("aria-label", text); return this; } setCta() { return this; } setWarning() { return this; } removeCta() { return this; } setClass(name) { this.el.addClass(name); return this; } setLimits() { return this; } setDynamicTooltip() { return this; } then(run) { run(this); return this; }
    addOption(value, text) { this.el.createEl("option", { text, value }); return this; } addOptions(all) { for (const [value, text] of Object.entries(all)) this.addOption(value, text); return this; }
  }
  class Setting {
    constructor(parent) { this.settingEl = parent.createDiv("setting-item"); this.infoEl = this.settingEl.createDiv("setting-item-info"); this.nameEl = this.infoEl.createDiv("setting-item-name"); this.descEl = this.infoEl.createDiv("setting-item-description"); this.controlEl = this.settingEl.createDiv("setting-item-control"); this.components = []; }
    setName(text) { this.nameEl.setText(text); return this; } setDesc(text) { this.descEl.setText(text); return this; } setHeading() { this.settingEl.addClass("setting-item-heading"); return this; } setClass(name) { this.settingEl.addClass(name); return this; } setTooltip() { return this; } setDisabled() { return this; } then(run) { run(this); return this; } clear() { this.controlEl.empty(); return this; }
    with(tag, build, cls) { const one = new Control(this.controlEl, tag, cls); this.components.push(one); build(one); return this; } addText(build) { return this.with("input", build); } addTextArea(build) { return this.with("textarea", build); } addToggle(build) { return this.with("div", build, "checkbox-container"); } addDropdown(build) { return this.with("select", build); } addButton(build) { return this.with("button", build); } addExtraButton(build) { return this.with("div", build, "clickable-icon"); } addSearch(build) { return this.with("input", build); } addSlider(build) { return this.with("input", build); } addComponent(build) { this.components.push(build(this.controlEl)); return this; }
  }
  class View extends Component { constructor(leaf) { super(); this.leaf = leaf; this.app = leaf.app; this.containerEl = make("div", "workspace-leaf-content"); this.containerEl.createDiv("view-header"); this.contentEl = this.containerEl.createDiv("view-content"); this.scope = new Scope(); this.navigation = true; } getState() { return {}; } async setState() {} getEphemeralState() { return {}; } setEphemeralState() {} onPaneMenu() {} onResize() {} addAction() { return make("div"); } async onOpen() {} async onClose() {} }
  class ItemView extends View { constructor(...given) { super(...given); (window.OPENED ??= []).push(this.constructor.name); } } class MarkdownView extends View {} class EditorSuggest {} class AbstractInputSuggest { constructor(app, el) { this.app = app; this.textInputEl = el; } onSelect() { return this; } close() {} setValue() {} getValue() { return ""; } }
  class Plugin extends Component {
    constructor(app, manifest) { super(); this.app = app; this.manifest = manifest; this.commands = []; } async loadData() { return window.SAVED ? structuredClone(window.SAVED) : null; } async saveData(data) { window.SAVED = structuredClone(data); } addCommand(command) { this.commands.push(command); return command; }
    addRibbonIcon() { return make("div"); } addStatusBarItem() { return make("div"); } addSettingTab(tab) { this.tab = tab; } registerView(type, build) { this.app.workspace.views.set(type, build); } registerExtensions() {} registerMarkdownPostProcessor(run) { afterDrawn.push(run); } registerMarkdownCodeBlockProcessor() {} registerEditorExtension() {} registerEditorSuggest() {} registerObsidianProtocolHandler() {} registerHoverLinkSource() {}
  }
  class PluginSettingTab { constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = make("div", "vertical-tab-content"); } display() {} hide() {} }

  // --- the texts of notes, drawn plainly: which kind of element says what is all the inventory asks --------------------------------
  const inline = (el, text) => { for (const part of text.replace(/<!--.*?-->/g, "").split(/(!\[\[[^\]]+\]\]|\[\[[^\]]+\]\]|\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*)/)) { let hit; if ((hit = /^!\[\[([^\]|]+)/.exec(part))) el.createSpan({ cls: "internal-embed image-embed", attr: { src: hit[1] } }).createEl("img", { attr: { alt: hit[1], src: window.PICTURE ?? "" } }); else if ((hit = /^\[\[([^\]|]+)\|?([^\]]*)/.exec(part))) el.createEl("a", { cls: "internal-link", text: hit[2] || hit[1], href: hit[1] }); else if ((hit = /^\[([^\]]+)\]\(([^)]+)/.exec(part))) el.createEl("a", { cls: "external-link", text: hit[1], href: hit[2] }); else if ((hit = /^\*\*(.+)\*\*$/.exec(part))) el.createEl("strong", { text: hit[1] }); else if (part) el.append(part); } };
  async function draw(markdown, el) {
    let list = null, table = null;
    // Obsidian draws a diagram itself; here a drawn one is handed in under its name (window.GIVEN.diagrams).
    const diagrams = window.GIVEN?.diagrams ?? {};
    for (const line of markdown.replace(/^```mermaid\n(\w+)\n```$/gm, "\u0000$1").replace(/^---\n[\s\S]*?\n---\n/, "").replace(/<!--[\s\S]*?-->|%%[\s\S]*?%%/g, "").split("\n")) {
      const head = /^(#{1,6}) (.*)/.exec(line), item = /^\s*(?:[-*]|\d+\.) (.*)/.exec(line), row = /^\|(.*)\|\s*$/.exec(line);
      if (!item) list = null; if (!row) table = null;
      if (line[0] === "\u0000") { el.createDiv("mermaid").innerHTML = diagrams[line.slice(1)] ?? ""; continue; }
      if (head) inline(el.createEl(`h${head[1].length}`), head[2]); else if (item) inline((list ??= el.createEl("ul")).createEl("li"), item[1]);
      else if (row) { if (/^[\s|:-]+$/.test(row[1])) continue; const at = (table ??= el.createEl("table")).createEl("tr"); for (const cell of row[1].split("|")) inline(at.createEl("td"), cell.trim()); } else if (line.trim()) inline(el.createEl("p"), line);
    }
  }
  /** What the plugin does with a text once it is drawn. */
  const afterDrawn = [];
  const MarkdownRenderer = { render: async (_app, markdown, el, sourcePath) => { await draw(markdown, el); for (const run of afterDrawn) run(el, { sourcePath, getSectionInfo: () => null, addChild: child => child.load?.() }); }, renderMarkdown: async (markdown, el) => draw(markdown, el) };

  // --- the app ------------------------------------------------------------------------------------------------------------------
  function newApp(texts, frontmatter) {
    const vault = newVault(texts), workspace = new Events(), metadataCache = new Events(), stored = new Map(), app = { vault, workspace, metadataCache, scope: new Scope(), keymap: { pushScope() {}, popScope() {} }, plugins: { plugins: {}, enabledPlugins: new Set() }, internalPlugins: { getPluginById: () => null, plugins: {} }, commands: { executeCommandById() {} }, setting: { open() {}, openTabById() {} }, isDarkMode: () => false,
      loadLocalStorage: key => stored.get(key) ?? null, saveLocalStorage: (key, value) => void (value === null ? stored.delete(key) : stored.set(key, value)), renderContext: {} };
    const links = path => [...(typeof path === "string" ? path : "").matchAll(/!?\[\[([^\]|#\n]+)/g)].map(([, link]) => link);
    const dest = link => { const path = link.replace(/\\/g, ""); return vault.getFileByPath(path) ?? vault.getFileByPath(`${path}.md`) ?? vault.getFiles().find(file => file.basename === path.split("/").at(-1) || file.name === path.split("/").at(-1)) ?? null; };
    const now = file => { const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(textOf(file)); return { frontmatter: block ? frontmatter(block[1]) : undefined, headings: [], links: [], embeds: [], tags: [], listItems: [], sections: [] }; };
    const seen = new Map(), textOf = file => seen.get(file.path) ?? texts[file.path] ?? "";
    for (const name of ["process", "modify", "create", "createBinary"]) { const run = vault[name]; vault[name] = async (file, ...rest) => { const done = await run(file, ...rest), at = typeof file === "string" ? file : file.path; seen.set(at, await vault.adapter.read(at)); metadataCache.trigger("changed", vault.getFileByPath(at), seen.get(at), now(vault.getFileByPath(at))); return done; }; }
    { const run = vault.rename; vault.rename = async (file, to) => { const old = textOf(file); await run(file, to); seen.set(to, old); }; }
    Object.assign(metadataCache, { getFileCache: file => now(file), getCache: path => { const file = vault.getFileByPath(path); return file && now(file); }, getFirstLinkpathDest: dest, fileToLinktext: file => file.basename, unresolvedLinks: {}, get resolvedLinks() { return Object.fromEntries(vault.getMarkdownFiles().map(file => { const all = {}; for (const link of links(textOf(file))) { const to = dest(link); if (to) all[to.path] = (all[to.path] ?? 0) + 1; } return [file.path, all]; })); } });
    app.fileManager = { renameFile: (file, to) => vault.rename(file, to), trashFile: file => vault.trash(file), generateMarkdownLink: file => `[[${file.basename}]]`, getAvailablePathForAttachment: async name => name, processFrontMatter: async () => {}, getNewFileParent: () => vault.getRoot() };
    const place = document.body.createDiv("workspace").createDiv("workspace-leaf mod-active"), leaves = [];
    const newLeaf = () => { const leaf = Object.assign(new Events(), { app, containerEl: place, parent: workspace, getViewState: () => ({ type: leaf.view?.getViewType() ?? "empty", state: leaf.view?.getState() ?? {} }), getDisplayText: () => "", detach() {}, getRoot: () => workspace.rootSplit, getContainer: () => ({ win: window, doc: document }), openFile: async () => {}, isDeferred: false, loadIfDeferred: async () => {}, setEphemeralState() {},
      async setViewState({ type, state }) { if (leaf.view?.getViewType() !== type) { const build = workspace.views.get(type); if (!build) return; leaf.view = build(leaf); leaf.view.containerEl.dataset.type = type; place.append(leaf.view.containerEl); leaf.view.load?.(); await leaf.view.onOpen(); } await leaf.view.setState(state ?? {}, { history: false }); } }); leaves.push(leaf); return leaf; };
    Object.assign(workspace, { views: new Map(), rootSplit: {}, leftSplit: { collapsed: true }, rightSplit: { collapsed: true, expand() {} }, containerEl: document.body, layoutReady: true, requestSaveLayout() {}, requestResize() {}, onLayoutReady: run => queueMicrotask(run), getLeaf: () => leaves[0] ?? newLeaf(), getLeftLeaf: newLeaf, getRightLeaf: newLeaf, getActiveFile: () => null, getMostRecentLeaf: () => leaves[0], revealLeaf: async () => {}, setActiveLeaf(leaf) { workspace.activeLeaf = leaf; }, openLinkText: async () => {}, iterateAllLeaves: run => leaves.forEach(run), iterateRootLeaves: run => leaves.forEach(run), updateOptions() {},
      getLeavesOfType: type => leaves.filter(leaf => leaf.view?.getViewType?.() === type), getActiveViewOfType: type => leaves.map(leaf => leaf.view).find(view => view instanceof type) ?? null, get activeLeaf() { return leaves[0]; }, set activeLeaf(_) {}, createLeafInTabGroup: newLeaf });
    return app;
  }
  class Empty {}
  const names = { App: Empty, Component, MarkdownRenderChild: class extends Component { constructor(el) { super(); this.containerEl = el; } }, Scope, Notice, Menu, MenuItem, Modal, SuggestModal, FuzzySuggestModal: SuggestModal, Setting, View, ItemView, MarkdownView, EditorSuggest, AbstractInputSuggest, Plugin, PluginSettingTab, TFile, TFolder, TAbstractFile, FileSystemAdapter, Events, MarkdownRenderer, WorkspaceLeaf: Empty, Vault: Empty,
    Platform: { isMacOS: false, isDesktop: true, isDesktopApp: true, isMobile: false, isLinux: true }, Keymap: { isModEvent: event => !!(event?.ctrlKey || event?.metaKey), isModifier: () => false }, setIcon, addIcon() {}, getIcon: () => makeSvg("svg"), getIconIds: () => [], setTooltip(el, text) { if (text) el.setAttribute("aria-label", text); }, displayTooltip() {}, normalizePath: path => path.replace(/\/+/g, "/").replace(/^\/|\/$/g, "") || "/", getLanguage: () => "zh-TW", getLinkpath: link => link.split("#")[0], apiVersion: "1.16.2", requireApiVersion: () => true, moment: Object.assign(() => ({ format: () => "2026-12-27" }), { locale: () => "zh-tw" }),
    debounce: run => Object.assign((...args) => run(...args), { cancel() {}, run }), requestUrl: async () => { throw new Error("no network in this page"); }, sanitizeHTMLToDom: html => { const all = document.createElement("template"); all.innerHTML = html; return all.content; }, htmlToMarkdown: html => String(html), loadMermaid: async () => ({}), loadMathJax: async () => {}, renderMath: text => make("span", { text }), finishRenderMath: async () => {}, editorLivePreviewField: {}, editorInfoField: {}, prepareFuzzySearch: () => () => null };
  window.page = { names, newApp, make };
})();
