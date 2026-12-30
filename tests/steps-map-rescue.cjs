// The whole way of a damaged map file: VAM keeps a copy, offers it, and puts the file back only when it is asked to.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { fixture, obsidian, core } = S;

const PATH = 'Agent Workspace/Topics/茶/Map.md', DIR = '.obsidian/plugins/vam';
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise(done => setImmediate(done)); };
/** A map whose cards have no note file at all: everything about them is in the map file. */
const bareMap = (title = '茶') => core.serializeMap({ version: 1, id: 'tea', title, viewport: { x: 0, y: 0, zoom: 1 }, nodes: [null, 'n0', 'n0', 'n1'].map((parentId, i) => ({ id: `n${i}`, path: `Agent Workspace/Topics/茶/Notes/卡${i}.md`, parentId, x: i, y: 0, title: `卡${i}`, summary: `摘要${i}` })) });

async function harness() {
  const { app, contents, repo } = fixture('zh-TW');
  Object.setPrototypeOf(app.vault.adapter, obsidian.FileSystemAdapter?.prototype ?? null);
  const listeners = {}, timers = [], notices = [], logs = [], opened = [];
  app.vault.on = (name, run) => { (listeners[name] ||= []).push(run); return {}; };
  app.workspace = { on: app.vault.on };
  const { adapter } = app.vault;
  adapter.remove = async path => { const file = app.vault.getAbstractFileByPath(path); contents.delete(path); adapter.gone?.(path, file); };
  const list = adapter.list; adapter.list = async path => ({ files: (await list(path)).files.filter(file => contents.has(file)) });
  adapter.stat = async path => ({ mtime: adapter.times?.[path] ?? 0 });
  class FileSystemAdapter {} Object.setPrototypeOf(adapter, FileSystemAdapter.prototype);
  const shown = [];
  class Notice { constructor(message, timeout) { this.message = message; this.timeout = timeout; this.containerEl = { isConnected: true, addClass() {} }; shown.push(this); } hide() { this.containerEl.isConnected = false; } }
  const { MapRescue } = S.load('experiences/visual-map/map-rescue.ts', { obsidian: { ...obsidian, Notice, FileSystemAdapter, normalizePath: path => path } }, {
    setTimeout: (run, ms) => { timers.push({ run, ms }); return timers.length; }, clearTimeout: () => {},
    createFragment: build => { const made = { text: '', press: null, createSpan: ({ text }) => { made.text = text; }, createEl: (_tag, { text }) => { made.label = text; return { addEventListener: (_name, run) => { made.press = run; } }; } }; build(made); notices.push(made); return made; }
  });
  const isMap = file => file.path.endsWith('/Map.md');
  const plugin = { app, repo, manifest: { dir: DIR }, registerEvent() {}, logs: { appendLog: (level, text) => logs.push(`${level} ${text}`) }, mutate: work => work(), openMapInNewTab: async path => { opened.push(path); } };
  for (const folder of ['.obsidian', '.obsidian/plugins', DIR]) await app.vault.createFolder(folder);
  await repo.ensureTopicFolders('Agent Workspace/Topics/茶');
  const start = async () => { const rescue = new MapRescue(plugin); await rescue.load(); rescue.watch(isMap); return rescue; };
  const file = await app.vault.create(PATH, bareMap());
  Object.defineProperty(file.stat, 'size', { get: () => contents.get(PATH).length });
  const fire = async (name, ...args) => { for (const run of listeners[name] ?? []) run(...args); await settle(); };
  const tick = async () => { for (const { run } of timers.splice(0)) run(); await settle(); };
  /** Something outside VAM writes the file. */
  const write = async text => { contents.set(PATH, text); file.stat.mtime++; await fire('modify', file); };
  return { app, adapter, contents, file, start, isMap, write, tick, fire, notices, logs, opened, timers, shown, up: () => shown.filter(notice => notice.timeout === 0 && notice.containerEl.isConnected).length };
}

test('a map whose cards have no note is damaged: the offer appears, nothing changes until it is pressed, then every byte is back', async () => {
  for (const damaged of ['', bareMap().slice(0, 400), `<<<<<<< a\n${bareMap()}`]) {
    const h = await harness(); const rescue = await h.start();
    await rescue.catchUp(h.isMap);
    await h.write(bareMap('茶，改過')); h.first = h.timers[0].ms; await h.tick();
    await h.write(damaged); await h.tick();
    assert.equal(h.notices.length, 0, 'another program may still be writing');
    assert.ok(h.timers[0].ms > h.first, 'and gets longer for it than a copy waits');
    await h.tick();
    assert.equal(h.notices.length, 1);
    assert.match(h.notices[0].text, /茶，改過/);
    assert.equal(h.contents.get(PATH), damaged);
    h.notices[0].press(); await settle();
    assert.equal(h.contents.get(PATH), bareMap('茶，改過'));
    assert.deepEqual(h.opened, [PATH]);
    assert.ok([...h.contents].some(([path, text]) => path.includes('/map-spares/damaged-') && text === damaged), 'the damaged text is kept');
  }
});

test('damaged while Obsidian was closed: the next start offers it; and a file that is whole again before the press is left alone', async () => {
  const h = await harness(); await (await h.start()).catchUp(h.isMap);
  h.contents.set(PATH, bareMap().slice(0, 300)); h.file.stat.mtime++;
  const next = await h.start(); await next.catchUp(h.isMap); await h.tick();
  assert.equal(h.notices.length, 1);
  h.contents.set(PATH, bareMap('自己修好了'));
  h.notices[0].press(); await settle();
  assert.equal(h.contents.get(PATH), bareMap('自己修好了'));
});

test('a file that is only half written for a moment is not talked about, and a dismissed offer comes back when the file is opened', async () => {
  const h = await harness(); await (await h.start()).catchUp(h.isMap);
  await h.write(bareMap().slice(0, 300)); await h.tick();
  await h.write(bareMap()); await h.tick();
  assert.equal(h.notices.length, 0);
  await h.write(''); await h.tick(); await h.tick();
  assert.equal(h.notices.length, 1);
  h.shown[0].hide();
  await h.write('還是壞的'); await h.tick(); await h.tick();
  assert.equal(h.notices.length, 1, 'clicked away: not said again at every save');
  await h.fire('file-open', h.file);
  assert.equal(h.notices.length, 2);
});

test('what an interrupted write of VAM left behind is used when it is newer than the copy; a map without any copy keeps the old message', async () => {
  const h = await harness(); const rescue = await h.start(); await rescue.catchUp(h.isMap);
  const left = `${DIR}/write-recovery/a0-1.json`;
  await h.app.vault.createFolder(`${DIR}/write-recovery`);
  await h.adapter.write(left, JSON.stringify({ version: 1, path: PATH, content: bareMap('最後一次') }));
  h.adapter.times = { [left]: Date.now() + 60000 };
  await h.write(''); await h.tick(); await h.tick();
  h.notices[0].press(); await settle();
  assert.equal(h.contents.get(PATH), bareMap('最後一次'));
  let old = 0;
  await rescue.takes('Agent Workspace/Topics/別的/Map.md', () => old++);
  assert.equal(old, 1);
});

test('one notice for all damaged maps, one press puts all back; a map that is fine again leaves it by itself', async () => {
  const h = await harness(); const rescue = await h.start(); const files = [h.file];
  for (let i = 1; i < 16; i++) {
    const path = `Agent Workspace/Topics/茶${i}/Map.md`; await h.app.vault.createFolder(path.slice(0, -7));
    const file = await h.app.vault.create(path, bareMap(`茶${i}`)); files.push(file);
    Object.defineProperty(file.stat, 'size', { get: () => h.contents.get(path).length });
  }
  await rescue.catchUp(h.isMap);
  const set = async (file, text) => { h.contents.set(file.path, text); file.stat.mtime++; await h.fire('modify', file); };
  for (const file of files) await set(file, '');
  await h.tick(); await h.tick();
  assert.equal(h.up(), 1);
  assert.match(h.notices.at(-1).text, /16/);
  await set(files[0], bareMap('自己好了')); await h.tick();
  assert.equal(h.up(), 1);
  assert.match(h.notices.at(-1).text, /15/);
  h.shown.at(-1).hide(); h.notices.at(-1).press(); await settle(); await settle();
  assert.equal(h.contents.get(files[0].path), bareMap('自己好了'));
  for (let i = 1; i < 16; i++) assert.equal(h.contents.get(files[i].path), bareMap(`茶${i}`));
  assert.equal(h.up(), 0);
  await set(files[3], ''); await h.tick(); await h.tick();
  assert.equal(h.up(), 1);
  await set(files[3], bareMap('又好了')); await h.tick();
  assert.equal(h.up(), 0, 'the notice does not go on saying that it is damaged');
});

test('a map written by a later VAM is not damaged: no offer, no copy, never written over, also when it is cut off', async () => {
  const later = bareMap('新版').replace('"version": 1', '"version": 2');
  for (const text of [later, later.slice(0, 300)]) {
    const h = await harness(); const rescue = await h.start(); await rescue.catchUp(h.isMap);
    await h.write(text); await h.tick(); await h.tick();
    assert.equal(h.up(), 0);
    let old = 0; await rescue.takes(PATH, () => old++);
    assert.equal(old, 1, 'the message there was before still says that it could not be opened');
    assert.equal(h.contents.get(PATH), text);
  }
  const h = await harness(); await (await h.start()).catchUp(h.isMap);
  await h.write(''); await h.tick(); await h.tick();
  h.contents.set(PATH, later); h.notices[0].press(); await settle();
  assert.equal(h.contents.get(PATH), later, 'it came while the offer was open');
});

test('the first copy of a map was cut off with Obsidian: the next start makes it', async () => {
  const h = await harness(); const { write } = h.adapter;
  h.adapter.write = async (path, text) => { await write(path, text.slice(0, 50)); throw new Error('crash'); };
  await (await h.start()).catchUp(h.isMap);
  h.adapter.write = write;
  await (await h.start()).catchUp(h.isMap);
  await h.write(''); await h.tick(); await h.tick();
  h.notices[0].press(); await settle();
  assert.equal(h.contents.get(PATH), bareMap());
});
test('while Obsidian starts, the files it finds are not read at once (they would hold up the first map); the look after the start takes them', async () => {
  const h = await harness(); const rescue = await h.start();
  await h.fire('create', h.file);
  assert.equal(h.timers.length, 0, 'found at the start');
  await rescue.catchUp(h.isMap);
  h.app.workspace.layoutReady = true;
  await h.fire('create', h.file);
  assert.equal(h.timers.length, 1, 'made later');
  await h.write(''); await h.tick(); await h.tick();
  assert.equal(h.notices.length, 1, 'the look after the start had taken a copy');
});
