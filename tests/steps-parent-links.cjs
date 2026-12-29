// The switch 「在筆記裡連到上層卡片」 (core/parent-links.ts): on, each note of a map that keeps its own data has one line, a link to the card
// above, and Map.md links the cards at the top only, so Obsidian's graph shows the tree and not the map file in the middle of it. Off, all is
// byte for byte as it was.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load, obsidian, DEFAULT_SETTINGS } = require('./support.cjs');
const { Repository } = load('repository.ts', { obsidian });
const { withCardBlock } = load('core/card-data.ts', { obsidian });
const { writeMapContent, withParentLinks } = load('core/repository-map-content.ts', { obsidian });
const { withParentLink, withoutPlaceLines } = load('core/repository-note-references.ts', { obsidian });
const { parseMap, serializeMap } = load('map-model.ts', { obsidian });
const { setLinks, countLinks, finishLinks, readLinkWork } = load('core/parent-links.ts', { obsidian });
const { moveData, readDataMove } = load('core/own-data.ts', { obsidian });
const { UnfinishedWork } = load('core/unfinished-work.ts');

const memory = () => { const files = new Map(), folders = new Set(); return { files, exists: async p => files.has(p) || folders.has(p), mkdir: async p => { folders.add(p); }, read: async p => { if (!files.has(p)) throw new Error('none'); return files.get(p); }, write: async (p, t) => { files.set(p, t); }, rename: async (a, b) => { if (files.has(b)) throw new Error('there'); files.set(b, files.get(a)); files.delete(a); }, remove: async p => { files.delete(p); }, list: async f => ({ files: [...files.keys()].filter(p => p.startsWith(f + '/')), folders: [] }) }; };
const session = (s, settings = {}) => {
  const repo = new Repository(s.app, { ...DEFAULT_SETTINGS, language: 'zh-TW', ...settings }); repo.cards.start(); s.stores.add(repo.cards);
  const failed = [], file = path => s.app.vault.getAbstractFileByPath(path);
  const ports = { cards: repo.cards, file, hasNote: path => repo.hasNote(path), kept: new UnfinishedWork(s.disk, 'links', readLinkWork), device: 'mac', failed: path => failed.push(path) };
  const move = { ...ports, deriver: (map, at) => repo.noteDeriver(map, at), kept: new UnfinishedWork(s.disk, 'moves', readDataMove), keepCopy: async () => {}, notKept: () => new Error('not kept'), notWritten: () => new Error('not written') };
  return { repo, ports, move, failed };
};
/** 甲 → 乙 → 丙, 甲 → 丁, 戊: a map that keeps its own data, unless `old`. */
async function setup({ old = false, settings = {} } = {}) {
  const { app, contents } = fixture('zh-TW'), s = { app, contents, disk: memory(), stores: new Set() };
  for (const [event, tell] of [['process', (c, f) => c.touch(f.path)], ['create', (c, f) => c.touch(typeof f === 'string' ? f : f.path)]]) {
    const own = app.vault[event]; app.vault[event] = async (...args) => { const result = await own(...args); for (const cards of s.stores) tell(cards, args[0]); return result; };
  }
  const one = old ? { repo: new Repository(app, { ...DEFAULT_SETTINGS, language: 'zh-TW' }) } : session(s, settings);
  s.path = await one.repo.createMap('圖'); const doc = await one.repo.readMap(s.path);
  for (const [name, above] of [['甲'], ['乙', 0], ['丙', 1], ['丁', 0], ['戊']]) { const node = await one.repo.createNote(name, 'm', doc, s.path, 'workspace'); if (above !== undefined) node.parentId = doc.nodes[above].id; doc.nodes.push(node); }
  await one.repo.saveMap(s.path, doc); await one.repo.rebuildDerivedData({ roots: [], mapIds: [doc.id] });
  s.notes = Array.from(doc.nodes, node => node.path); s.doc = doc;
  return Object.assign(s, one);
}
const LINE = /^- 母議題：\[\[(.*)\]\]$/gm;
const above = (s, i, at = s.notes[i]) => [...s.contents.get(at).matchAll(LINE)].map(match => match[1].split('/').at(-1));
const all = s => new Map([s.path, ...s.notes].map(path => [path, s.contents.get(path)]));
const list = s => s.contents.get(s.path).split('contents:start -->\n')[1].split('<!-- visual-agent-map:contents:end')[0].split('\n').filter(Boolean);
const tree = s => [...s.notes].map((_, i) => above(s, i).join());

test('on: every card below another links to it, Map.md links the top cards only and still opens the others; off: byte for byte as before', async () => {
  const s = await setup(), { repo, ports } = s;
  await repo.updateNote(s.notes[1], { detail: 'AI 的內文。', summary: '一句話' });
  s.contents.set(s.notes[2], s.contents.get(s.notes[2]) + '\n我寫的 [[別的筆記]]，後面沒有換行');
  s.contents.set(s.notes[3], s.contents.get(s.notes[3]).replace(/\n/g, '\r\n'));
  const before = all(s); assert.deepEqual(tree(s), ['', '', '', '', '']);
  assert.deepEqual(JSON.parse(JSON.stringify(await countLinks(ports, true))), { maps: 1, notes: 3, left: [] });
  const done = await setLinks(ports, true); assert.equal(done.notes, 3); assert.equal(done.maps, 1);
  assert.deepEqual(tree(s), ['', '甲', '乙', '甲', '']); assert.match(s.contents.get(s.notes[3]), /- 母議題：\[\[[^\n]*甲\]\]\r\n/);
  assert.match(s.contents.get(s.path), /^agent-map-parent-links: true$/m);
  assert.deepEqual(list(s).map(line => /^\t*- \[\[/.test(line)), [true, false, false, false, true]);
  assert.match(list(s)[2], /^\t\t- <a class="internal-link" data-href="[^"]*丙" href="[^"]*丙">丙<\/a>$/);
  const on = all(s); assert.equal((await setLinks(ports, true)).maps, 0); assert.deepEqual(all(s), on, 'again: nothing to write');
  await setLinks(ports, false); assert.deepEqual(all(s), before); assert.equal((await ports.kept.left()).length, 0);
});

test('the line follows the card: moved below another, taken to the top, its parent renamed; no other note is written', async () => {
  const s = await setup(), { repo, ports } = s; await setLinks(ports, true);
  const map = await repo.readMap(s.path), was = all(s);
  map.nodes[2].parentId = map.nodes[4].id; map.nodes[3].parentId = null; await repo.saveMap(s.path, map);
  await repo.rebuildDerivedData({ roots: [], mapIds: [map.id] });
  assert.deepEqual(tree(s), ['', '甲', '戊', '', '']); for (const i of [0, 1, 4]) assert.equal(s.contents.get(s.notes[i]), was.get(s.notes[i]));
  assert.deepEqual(list(s).map(line => /\[\[/.test(line)), [true, false, true, true, false]);
  const next = s.notes[4].replace('戊', '己'); await repo.renameNote?.(s.notes[4], '己');
  if (!s.contents.has(next)) { await s.app.vault.rename(s.app.vault.getAbstractFileByPath(s.notes[4]), next); repo.cards.renamed(s.notes[4], next); }
  const again = await repo.readMap(s.path); again.nodes[4].path = next; await repo.saveMap(s.path, again); await repo.rebuildDerivedData({ roots: [], mapIds: [map.id] });
  assert.deepEqual(above(s, 2), ['己']);
});

test('a card was moved and its note could not be written: the next rebuild writes the line', async () => {
  const s = await setup(), { repo, ports, app } = s; await setLinks(ports, true); const map = await repo.readMap(s.path); map.nodes[2].parentId = map.nodes[4].id; await repo.saveMap(s.path, map);
  const own = app.vault.process; app.vault.process = async (file, change) => { if (file.path !== s.notes[2]) return own(file, change); change(s.contents.get(file.path)); throw new Error('disk'); };
  await assert.rejects(repo.rebuildDerivedData({ roots: [], mapIds: [map.id] }), /disk/); assert.deepEqual(above(s, 2), ['乙']);
  app.vault.process = own; await repo.rebuildDerivedData({ roots: [], mapIds: [map.id] }); assert.deepEqual(above(s, 2), ['戊']);
});

test('AI writing a card, its sources and its relations leave the line where it is, and one that is missing comes back with the next write', async () => {
  const s = await setup(), { repo, ports } = s; await setLinks(ports, true);
  await repo.updateNote(s.notes[1], { detail: '新的內文。', status: 'completed', aiDetail: 'result', sourcePaths: [s.notes[4]] });
  assert.deepEqual(above(s, 1), ['甲']); assert.match(s.contents.get(s.notes[1]), /來源議題/);
  const map = await repo.readMap(s.path); map.topicRelations = [{ id: 'r', from: map.nodes[1].id, to: map.nodes[4].id, kind: 'supports' }]; await repo.saveMap(s.path, map); await repo.rebuildDerivedData({ roots: [], mapIds: [map.id] });
  assert.deepEqual(above(s, 1), ['甲']); assert.match(s.contents.get(s.notes[1]), /支持：/); assert.match(s.contents.get(s.notes[4]), /被支持：/); assert.deepEqual(above(s, 4), []);
  // As a VAM that does not know the line writes a note: without it.
  s.contents.set(s.notes[2], withoutPlaceLines(s.contents.get(s.notes[2]))); const bare = s.contents.get(s.notes[2]);
  await repo.rebuildDerivedData({ roots: [], mapIds: [map.id] }); assert.equal(s.contents.get(s.notes[2]), bare, 'nothing is written for the line alone: the note may be older than the one on another computer');
  await repo.updateNote(s.notes[2], { summary: '改' }); assert.deepEqual(above(s, 2), ['乙']);
});

test('what the user wrote after the line stays after it when the note is written anew', async () => {
  const s = await setup(), { repo, ports } = s; await setLinks(ports, true);
  s.contents.set(s.notes[1], s.contents.get(s.notes[1]) + '\n最後面我寫的字。\n'); await repo.updateNote(s.notes[1], { detail: '新的內文。' });
  const text = s.contents.get(s.notes[1]); assert.ok(text.indexOf('母議題') < text.indexOf('最後面我寫的字。')); assert.equal(text.split('最後面我寫的字。').length, 2); assert.deepEqual(above(s, 1), ['甲']);
  await setLinks(ports, false); assert.match(s.contents.get(s.notes[1]), /最後面我寫的字。\n$/); assert.deepEqual(above(s, 1), []);
});

test('Obsidian closed after any single write: the next start does the rest, both ways', async () => {
  for (const on of [true, false]) for (const stop of [0, 1, 2, 3]) {
    const s = await setup(); if (!on) await setLinks(s.ports, true);
    const { process } = s.app.vault; let writes = 0; s.app.vault.process = async (...args) => { if (writes++ >= stop) throw new Error('closed'); return process(...args); };
    await setLinks(s.ports, on); s.app.vault.process = process; if (stop < 3) assert.ok(s.failed.length);
    const two = session(s); await finishLinks({ ...two.ports, device: 'other' }); await finishLinks(two.ports);
    assert.deepEqual(tree(s), on ? ['', '甲', '乙', '甲', ''] : ['', '', '', '', ''], `${on} ${stop}`); assert.equal((await two.ports.kept.left()).length, 0);
  }
});

test('what the user typed inside the block of links, or where they took its end away, is there after the switch, a move and an AI write', async () => {
  const END = '<!-- visual-agent-map:references:end -->';
  for (const words of ['我的想法', '- 我的想法', '- [[我的筆記]]', '- 母議題：[[甲]] 我的註', '## 我的標題\n\n段一\n\n段二', '```\n- a\n\nb\n```']) for (const cut of [false, true]) {
    const s = await setup(), { repo, ports } = s, note = s.notes[1], what = `${words} ${cut}`; await setLinks(ports, true);
    s.contents.set(note, s.contents.get(note).replace(END, cut ? words : `${words}\n${END}`)); const typed = s.contents.get(note);
    const kept = why => { const now = s.contents.get(note); assert.equal(now.split(words).length, 2, `${what} ${why}\n${now}`); assert.ok(now.split('references:start').length < 3 && now.split('references:end').length === now.split('references:start').length && now.split('detail:start').length === 2, `${what} ${why}\n${now}`); };
    await setLinks(ports, false); assert.equal(s.contents.get(note).split(words).length, 2, what); assert.deepEqual(above(s, 1), []); await setLinks(ports, true); kept('on'); assert.equal(above(s, 1).at(-1), '甲');
    s.contents.set(note, typed); const map = await repo.readMap(s.path); map.nodes[1].parentId = map.nodes[4].id; map.topicRelations = [{ id: 'r', kind: 'supports', from: map.nodes[1].id, to: map.nodes[3].id }]; await repo.saveMap(s.path, map); await repo.rebuildDerivedData({ roots: [], mapIds: [map.id] });
    kept('move'); assert.deepEqual(above(s, 1), ['戊']); for (const detail of ['新的內文。', '再新的內文。']) { await repo.updateNote(note, { detail }); kept('AI'); assert.deepEqual(above(s, 1), ['戊']); }
  }
});

test('a line VAM takes from the properties of the note is written once, however often the note is written', async () => {
  const s = await setup({ old: true }), { repo } = s, note = s.notes[1]; s.contents.set(note, s.contents.get(note).replace('agent-map-references:\n', 'agent-map-references:\n  - "參考：[[別的]]"\n'));
  for (const detail of ['一', '二', '三']) { await repo.updateNote(note, { detail }); assert.equal(s.contents.get(note).split('- 參考：[[別的]]').length, 2, detail); }
});

test('a note that ends at the sign its block starts with takes the line and gives it back', () => {
  const cut = 'x\n\n<!-- visual-agent-map:references:start -->', on = withParentLink(cut, 'a/甲.md', 'zh-TW');
  assert.match(on, /^- 母議題：\[\[a\/甲\]\]$/m); assert.doesNotMatch(withParentLink(on, null, 'zh-TW'), /母議題/);
});

test('a moved card changes by that one line: the comments and quotes of its properties stay, and an AI card of an old version follows too', async () => {
  const s = await setup(), { repo, ports } = s; s.contents.set(s.notes[2], s.contents.get(s.notes[2]).replace(/^---\n/, "---\n# 我的註解\nmine:   'a b'\n")); s.contents.set(s.notes[3], s.contents.get(s.notes[3]).replace(/^---\n/, '---\nai-card: true\n'));
  await setLinks(ports, true); const was = s.contents.get(s.notes[2]);
  for (const [to, name] of [[4, '戊'], [1, '乙'], [4, '戊']]) { const map = await repo.readMap(s.path); map.nodes[2].parentId = map.nodes[3].parentId = map.nodes[to].id; await repo.saveMap(s.path, map); await repo.rebuildDerivedData({ roots: [], mapIds: [map.id] }); assert.deepEqual([above(s, 2), above(s, 3)], [[name], [name]]); }
  assert.equal(s.contents.get(s.notes[2]).replace(/戊\]\]/, '乙]]'), was);
});

test('notes an older VAM gave all their lines again lose them with the switch, both ways', async () => {
  const s = await setup({ old: true }), was = s.contents.get(s.notes[1]), { move, ports } = session(s); await moveData(move, s.path, false);
  for (const on of [true, false]) { s.contents.set(s.notes[1], was); await setLinks(ports, on); assert.deepEqual(above(s, 1), on ? ['甲'] : []); assert.doesNotMatch(s.contents.get(s.notes[1]), /^- (?:所屬|子議題)/m); }
});

test('the title of the block is the one a rebuild gives it', async () => {
  const s = await setup(); await setLinks(s.ports, true); assert.match(s.contents.get(s.notes[1]), /start -->\n## 關聯連結\n/); const on = all(s);
  await s.repo.rebuildDerivedData({ roots: [], mapIds: [s.doc.id] }); assert.deepEqual(all(s), on);
});

test('left halfway, and turned off on another computer since: the next start here does not turn it on again', async () => {
  const s = await setup(), { process } = s.app.vault; let writes = 0; s.app.vault.process = async (...args) => { if (writes++ >= 2) throw new Error('closed'); return process(...args); };
  await setLinks(s.ports, true); s.app.vault.process = process; assert.equal((await s.ports.kept.left()).length, 1);
  const other = session(s); await setLinks({ ...other.ports, kept: new UnfinishedWork(memory(), 'links', readLinkWork), device: 'other' }, false); const off = all(s);
  const here = session(s); await finishLinks(here.ports); assert.deepEqual(all(s), off); assert.equal((await here.ports.kept.left()).length, 0);
});

test('Sync brings the map or its notes first: this computer writes neither, and its new maps do as the maps here do', async () => {
  const s = await setup(); await setLinks(s.ports, true); const on = all(s); await setLinks(s.ports, false); const off = all(s);
  let here;
  for (const first of [s.path, s.notes[1]]) {
    for (const [path, text] of off) s.contents.set(path, text); here = session(s); await here.repo.readMap(s.path);
    s.contents.set(first, on.get(first)); here.repo.cards.touch(first); const half = all(s);
    await here.repo.readMap(s.path); await here.repo.rebuildDerivedData({ roots: [], mapIds: [s.doc.id] }); assert.deepEqual(all(s), half);
    for (const [path, text] of on) { s.contents.set(path, text); here.repo.cards.touch(path); }
    await here.repo.readMap(s.path); await here.repo.rebuildDerivedData({ roots: [], mapIds: [s.doc.id] }); assert.deepEqual(all(s), on);
  }
  assert.equal(here.repo.cards.linksParents(), true); assert.match(s.contents.get(await here.repo.createMap('新的')), /^agent-map-parent-links: true$/m);
});

test('the setting is for the first map; a map of the old kind is never touched by the switch', async () => {
  const fresh = await setup({ settings: { parentLinks: true } }); assert.deepEqual(tree(fresh), ['', '甲', '乙', '甲', '']); assert.doesNotMatch(fresh.contents.get(fresh.notes[1]), /子議題|所屬/);
  const s = await setup({ old: true }), { ports } = session(s), was = all(s); assert.match(was.get(s.notes[1]), /子議題/);
  for (const on of [true, false]) { assert.equal((await countLinks(ports, on)).maps, 0); await setLinks(ports, on); assert.deepEqual(all(s), was); }
});

test('moved out with the switch on, the notes keep the line; put back, they say everything as an old map does, and the map file nothing of it', async () => {
  const s = await setup({ old: true }), was = all(s), { move, repo } = session(s, { parentLinks: true });
  await moveData(move, s.path, false); assert.deepEqual(tree(s), ['', '甲', '乙', '甲', '']); assert.doesNotMatch(s.contents.get(s.notes[1]), /子議題|所屬/); assert.match(list(s)[1], /<a /);
  await moveData(move, s.path, true); for (const path of s.notes) assert.equal(s.contents.get(path), was.get(path)); assert.doesNotMatch(s.contents.get(s.path), /parent-links|<a /);
  await repo.readMap(s.path); assert.equal(repo.cards.knownState(s.path), 'notes');
});

test('a note that still says all of it itself, as VAM cannot read its properties, is left alone both ways', async () => {
  const s = await setup({ old: true }), broken = s.notes[1]; s.contents.set(broken, s.contents.get(broken).replace(/^---\n/, '---\nbad: [a\n'));
  const { getFileCache } = s.app.metadataCache; s.app.metadataCache.getFileCache = file => { try { return getFileCache(file); } catch { return {}; } };
  const was = s.contents.get(broken), { move, ports } = session(s); await moveData(move, s.path, false); assert.equal(s.contents.get(broken), was);
  const before = all(s); await setLinks(ports, true); assert.equal(s.contents.get(broken), was); assert.deepEqual(above(s, 2), ['乙']); await setLinks(ports, false); assert.deepEqual(all(s), before);
});

test('only the list of the map file is written: what stands in its data stays, also what this version does not know', async () => {
  const s = await setup(), before = s.contents.get(s.path).replace('"title": "圖",', '"title": "圖",\n  "later": { "a":1 },'); s.contents.set(s.path, before); s.repo.cards.touch(s.path);
  await setLinks(s.ports, true); assert.match(s.contents.get(s.path), /"later": \{ "a":1 \},/); await setLinks(s.ports, false); assert.equal(s.contents.get(s.path), before);
});

test('the switch: it says first how much changes, Cancel puts it back, and a control of Obsidian, which has a "then", holds nothing up', async () => {
  const s = await setup(), notices = [], opened = []; let busy = false;
  class Modal { constructor() { this.titleEl = this.contentEl = this.modalEl = el(); } open() { opened.push(this); this.onOpen(); } close() { this.onClose(); } }
  const el = () => { const made = { children: [], text: '', setText(text) { made.text = text; }, createEl(_, o = {}) { const child = Object.assign(el(), { text: o.text ?? '' }); made.children.push(child); return child; }, createDiv() { return made.createEl(); }, addClass() {}, addEventListener(_, press) { made.press = press; } }; return made; };
  class Notice { constructor(text) { notices.push(text); } setMessage(text) { notices.push(text); } hide() {} }
  const { ParentLinksControl } = load('experiences/visual-map/parent-links-control.ts', { obsidian: { ...obsidian, Modal, Notice, normalizePath: path => path } });
  s.app.vault.adapter = Object.assign(s.app.vault.adapter ?? {}, s.disk); const { settings } = s.repo;
  const plugin = { app: s.app, repo: s.repo, settings, manifest: { dir: 'plugin' }, noteBackups: { computer: 'mac' }, ownData: { busy: async () => busy, offer: path => s.repo.cards.knownState(path) === 'notes' ? 'out' : null }, views: () => [], saveSettings: async () => {}, recordFailure() {}, mutate: work => work() };
  const control = new ParentLinksControl(plugin); let shown, asked = 0;
  const toggle = { setValue(on) { shown = on; return toggle; }, then(done) { if (++asked > 50) throw new Error('waits for the control without end'); done(toggle); } }, show = () => toggle.setValue(control.on);
  const settled = async () => { for (let i = 0; i < 200; i++) await new Promise(done => setImmediate(done)); }, button = text => { const find = item => item.text === text ? item : item.children.map(find).find(Boolean); return find(opened.at(-1).contentEl); };
  const words = () => JSON.stringify(opened.at(-1).contentEl, (key, value) => key === 'press' ? undefined : value);
  busy = true; control.set(true, show); await settled(); assert.equal(shown, false); assert.equal(opened.length, 0); assert.equal(notices.length, 1); busy = false;
  const before = all(s); control.set(true, show); await settled(); assert.match(words(), /1[^"]*3/); shown = undefined; button(load('i18n.ts', { obsidian }).t('ui.cancel')).press(); await settled(); assert.equal(shown, false); assert.deepEqual(all(s), before);
  for (const [on, name] of [[true, 'ui.parent_links_turn_on'], [false, 'ui.parent_links_turn_off']]) { control.set(on, show); await settled(); button(load('i18n.ts', { obsidian }).t(name)).press(); await settled(); assert.equal(shown, on); assert.equal(settings.parentLinks, on); assert.equal(asked, 0); assert.deepEqual(tree(s), on ? ['', '甲', '乙', '甲', ''] : ['', '', '', '', '']); }
  assert.deepEqual(all(s), before); assert.doesNotMatch(words(), /older mind maps/);
  // The maps of an older VAM stay as they are: the window says how many and what to press, also when there are no others.
  await moveData(s.move, s.path, true); const old = all(s); control.set(true, show); await settled(); assert.match(words(), /1 older mind maps.*Move VAM's data out.*More mind map actions/); assert.doesNotMatch(words(), /This changes/);
  button(load('i18n.ts', { obsidian }).t('ui.parent_links_turn_on')).press(); await settled(); assert.equal(shown, true); assert.deepEqual(all(s), old); await moveData(s.move, s.path, false); assert.deepEqual(tree(s), ['', '甲', '乙', '甲', '']);
});

test('a card moved to a map of its own says what is above it there', async () => {
  const s = await setup(), { repo, ports } = s; await setLinks(ports, true);
  const map = await repo.readMap(s.path), other = await repo.createMap('另一張'); assert.match(s.contents.get(other), /parent-links: true/);
  const there = await repo.readMap(other), [branch, below] = [map.nodes[1], map.nodes[2]]; map.nodes = map.nodes.filter(node => node !== branch && node !== below); branch.parentId = null; there.nodes.push(branch, below);
  await repo.saveMap(s.path, map); await repo.saveMap(other, there); await repo.rebuildDerivedData({ roots: [], mapIds: [map.id, there.id] });
  assert.deepEqual(tree(s), ['', '', '乙', '甲', '']);
});

const N = name => `M/Notes/${name}.md`;
const card = (id, parentId = null, name = id) => ({ id, path: N(name), parentId, x: 0, y: 0, collapsed: false });
const mapOf = nodes => ({ version: 1, id: 'm', title: '圖', nodes, viewport: { x: 0, y: 0, zoom: 1 } });
const page = map => writeMapContent(withParentLinks(withCardBlock(serializeMap(map)), true), map, () => true);

test('names with signs of HTML and Markdown read back from the list; a name no link can hold is a name, and has no line below it', () => {
  const names = ['A & B', '<b>粗</b>', "it's \"so\"", '*星* _底_ `碼`', '~~刪~~ =等= $x$', 'x|y', 'a#b'], map = mapOf([card('top'), ...names.map((name, i) => card(`n${i}`, 'top', name))]);
  const text = page(map); assert.equal((text.match(/<a class/g) ?? []).length, 5); assert.doesNotMatch(text.split('```')[0], /<b>|\*星/);
  assert.equal(writeMapContent(text, parseMap(text), () => true), text, 'its own lines are known again');
  assert.equal(writeMapContent(text, mapOf([card('top')]), () => true).split('```')[0].includes('<a'), false, 'cards taken off leave no line');
  assert.equal(withParentLink('字\n', N('a#b'), 'zh-TW'), '字\n');
});

test('an older VAM wrote its own list and moved the lines it did not know below it: the next write takes them away, the user\'s stay', () => {
  const map = mapOf([card('a'), card('b', 'a'), card('c', 'b')]), text = page(map), opens = text.split('\n').filter(line => line.includes('<a class'));
  const mine = '- <a class="internal-link" data-href="別處/我的" href="別處/我的">我的</a>';
  const old = writeMapContent(withParentLinks(text, false), map, () => true).replace('contents:end -->\n', `contents:end -->\n\n${opens.join('\n')}\n${mine}\n我的字\n`).replace('---\n', '---\nagent-map-parent-links: true\n');
  const next = writeMapContent(old, map, () => true); assert.equal((next.match(/<a class/g) ?? []).length, 3); assert.ok(next.includes(mine)); assert.ok(next.includes('我的字'));
  assert.equal(writeMapContent(next, map, () => true), next);
});

test('what is put in a note comes out again byte for byte, whatever it ends with', () => {
  const block = '<!-- visual-agent-map:references:start -->\n## Reference Links\n\n- 支持：[[x]]\n<!-- visual-agent-map:references:end -->';
  for (const text of ['', '字', '字\n', '字\n\n\n', '字\r\n二\r\n', '字\r\n二', `字\n\n${block}\n`, `字\n\n${block}\n\n後面\n`]) {
    const on = withParentLink(text, 'M/上.md', 'zh-TW'); assert.match(on, /- 母議題：\[\[M\/上\]\]/); assert.equal(withParentLink(on, 'M/上.md', 'en'), on); assert.equal(withParentLink(on, null, 'zh-TW'), text, JSON.stringify(text));
    assert.match(withParentLink(on, 'M/別.md', 'en'), /- 母議題：\[\[M\/別\]\]/); assert.equal(withParentLink(withParentLink(on, 'M/別.md', 'en'), null, 'en'), text);
    const typed = `${on}\n後來打的\n`; assert.ok(withParentLink(typed, null, 'en').includes('後來打的'));
  }
  assert.match(withParentLink('words\n', 'M/up.md', 'en'), /- Parent topic: \[\[M\/up\]\]/);
});
