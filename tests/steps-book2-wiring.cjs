// Picture-book engine v2, B4: the plugin's own wiring (main.ts) over the real engine, host and repository, with a fake model.
// Whole flow through the plugin's public entries, a Map.md change that pauses the run, onunload, and a closing view.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support.cjs');

const { BookRuns, createBookHost } = S.load('experiences/visual-map/book-run.ts', { obsidian: S.obsidian }, { window: { setTimeout, clearTimeout } });
const Chat = S.load('experiences/visual-map/book-ui-chat.ts', { obsidian: S.obsidian }, { window: { setTimeout, clearTimeout } });
const { default: Plugin, VisualAgentMapView } = S.load('main.ts', { obsidian: S.obsidian }, { window: { setTimeout, clearTimeout, setInterval, clearInterval } });

const MAP = 'Agent Workspace/Topics/map-w1/Map.md';
const tick = () => new Promise(resolve => setImmediate(resolve));
const until = async predicate => { for (let i = 0; i < 400; i++) { if (predicate()) return; await tick(); } throw new Error('condition not reached'); };
const FILLER = '這是一段說明文字。'.repeat(20);
const IDS = ['c1', 'c2', 'c3'];

/** The model: one answer per step kind, picked from the prompt (the same shapes the engine's own tests use). */
function fakeModel(list, over = {}) {
  const calls = [];
  const kindOf = (role, prompt) => role === 'images' ? 'fit' : /^You gather facts/.test(prompt) ? 'research' : /^You are the author of one chapter/.test(prompt) ? 'draft'
    : /^You are the author revising/.test(prompt) ? 'revise' : /^You are the chief editor reading/.test(prompt) ? 'edit' : /^You are an independent proofreader/.test(prompt) ? 'proof'
      : /^You are the chief editor designing/.test(prompt) ? 'plan' : 'other';
  const chapterOf = (kind, prompt) => kind === 'revise' ? /Your chapter id: (\S+)/.exec(prompt)?.[1] : kind === 'proof' ? /chapterId is always (\S+?)\./.exec(prompt)?.[1]
    : kind === 'research' || kind === 'draft' ? /^\{"id":"([^"]+)"/m.exec(prompt)?.[1] : undefined;
  const defaults = {
    plan: () => JSON.stringify({ bible: { title: '咖啡', reader: '一般讀者', goal: '懂咖啡', architecture: 'narrative', through: '從豆到杯', threads: [], voice: { sample: '', rules: [] }, style: { years: '西元', numerals: '阿拉伯' }, terms: [], chapters: list.map(id => ({ id, title: `章${id}`, role: 'body', thesis: `論點${id}`, covers: [], overview: false, examples: [] })) }, ops: [] }),
    research: (id) => JSON.stringify({ facts: [{ claim: `事實${id}`, source: 's', sure: true }], details: '細節', figures: [], summary: `S-${id}` }),
    draft: id => `${id}的獨特句子A。${FILLER}`,
    revise: id => `${id}的獨特句子B。${FILLER}`,
    edit: () => JSON.stringify({ replacements: [], open: [] }),
    proof: () => JSON.stringify({ replacements: [], open: [] }),
    fit: () => JSON.stringify({ fits: true, caption: '一台研磨機。' })
  };
  return {
    calls,
    of: kind => calls.filter(c => c.kind === kind),
    async run(prepared, options) {
      const role = options.taskName.replace(/^book-/, '');
      const prompt = prepared.prompt;
      const kind = kindOf(role, prompt);
      const id = chapterOf(kind, prompt);
      calls.push({ kind, id });
      return (over[kind] ?? defaults[kind])(id, prompt, options);
    }
  };
}

/** A real plugin (main.ts) over the in-memory vault: the repository, the engine host and the book entries are real; the model, the views and the chapter boxes are fakes. */
async function setup({ book = true, over = {} } = {}) {
  const { repo, app, contents } = S.fixture('zh-TW', { linkIndex: true });
  const mapDoc = { id: 'map-w1', title: '咖啡', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  app.vault.modify = async (file, text) => { contents.set(file.path, text); };
  app.workspace = { getLeavesOfType: () => [], on: () => ({}) };
  const plugin = new Plugin({}, { id: 'vam', version: '9.9.9' });
  Object.assign(plugin, { manifest: { id: "vam", version: "9.9.9" }, app, repo, settings: { ...S.DEFAULT_SETTINGS, language: 'zh-TW', cliModel: 'gpt-6-luna' }, logs: { appendLog() {} } });
  repo.settings = plugin.settings;
  plugin.mutate = work => Promise.resolve().then(work);
  plugin.rebuildDerivedData = () => repo.rebuildDerivedData();
  // The book's own length setting (the root card), so the short fake chapters are long enough; and no wait between picture searches.
  const readNote = repo.readNote.bind(repo);
  repo.readNote = async (...args) => { const note = await readNote(...args); return args[0] === mapDoc.nodes[0]?.path ? { ...note, bookSettings: { ...note.bookSettings, length: '200' } } : note; };
  plugin.bookRuns = new BookRuns((mapPath, onChange) => Object.assign(createBookHost(plugin.bookHostDeps(mapPath, onChange)), { images: { slotMs: 0, spacingMs: 0 } }));
  const model = fakeModel(IDS, over);
  plugin.aiCalls.run = model.run;
  plugin.aiCalls.capabilitiesFor = () => ({});
  const changed = [];
  plugin.bookChanged = mapPath => { changed.push(mapPath); };
  plugin.bookKit = () => ({ callouts: { align() {}, dispose() {}, clear: async () => {} }, handEdits: { settle() {}, dispose() {} }, notesApply: { dispose() {} }, refind: { dispose() {} } });
  plugin.bookPlanCallouts = async () => ({ collect: async () => [] });
  plugin.views = () => [];
  // The note backup is the host's own test (steps-book2-host); the in-memory vault cannot create its folder twice at once.
  plugin.backupBookNote = async () => ({ ok: true });
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-w1');
  const root = await repo.createNote('咖啡', 'gpt-6-luna', mapDoc, MAP, 'workspace', { summary: '咖啡的故事' });
  Object.assign(root, { parentId: null, x: 0, y: 0 });
  mapDoc.nodes.push(root);
  for (const id of IDS) {
    const card = await repo.createNote(`章${id}`, 'gpt-6-luna', mapDoc, MAP, 'workspace', { summary: `摘要${id}` });
    Object.assign(card, { id, parentId: root.id, x: 0, y: mapDoc.nodes.length * 100 });
    mapDoc.nodes.push(card);
  }
  await app.vault.create(MAP, S.core.serializeMap(mapDoc));
  await repo.rebuildDerivedData();
  return { plugin, repo, app, model, changed, mapDoc, book };
}
const dataOf = plugin => plugin.bookRun(MAP).state().data;

test('wiring: start -> plan gate -> approve -> done through the plugin entries; chapters are written and the engine state is saved in Map.md', async () => {
  const t = await setup();
  assert.deepEqual(JSON.parse(JSON.stringify(await t.plugin.startBookPipeline(MAP))), { ok: true });
  await t.plugin.bookRun(MAP).whenIdle();
  assert.equal(dataOf(t.plugin).phase, 'gate');
  assert.equal(t.model.of('draft').length, 0, 'nothing is written before the owner approves');
  assert.ok(t.changed.length > 0, 'the plugin hears the engine change');
  assert.deepEqual(JSON.parse(JSON.stringify(await t.plugin.approveBookPlan(MAP))), { ok: true });
  await t.plugin.bookRun(MAP).whenIdle();
  const state = t.plugin.bookRun(MAP).state();
  assert.equal(state.data.phase, 'done');
  assert.equal(state.running, false);
  assert.equal(t.model.of("draft").length, 3, "one draft per chapter");
  assert.ok(t.model.of("proof").length >= 1, "the proof pass ran");
  const map = await t.repo.readMap(MAP);
  assert.equal(map.bookPipeline.phase, 'done', 'saved in Map.md');
  for (const node of map.nodes.filter(n => IDS.includes(n.id))) assert.match(await t.app.vault.read(t.app.vault.getAbstractFileByPath(node.path)), /獨特句子/);
});

test('wiring: a card added while the plan waits at the gate pauses the run as "map changed" (the plan is refused); keeping the map lets it go on to done; a save that changes no card reloads nothing', async () => {
  const t = await setup();
  await t.plugin.startBookPipeline(MAP);
  await t.plugin.bookRun(MAP).whenIdle();
  assert.equal(dataOf(t.plugin).phase, 'gate');
  const rev = dataOf(t.plugin).revision;
  await t.plugin.bookMapModified(MAP);
  assert.equal(dataOf(t.plugin).pauseReason, undefined, 'our own save (no card changed) pauses nothing');
  assert.equal(dataOf(t.plugin).revision, rev);
  const card = await t.repo.createNote('新卡', 'gpt-6-luna', t.mapDoc, MAP, 'workspace', { summary: '新' });
  await t.repo.updateMap(MAP, doc => { doc.nodes.push({ ...card, id: 'extra', parentId: doc.nodes.find(n => !n.parentId).id, x: 0, y: 900 }); });
  await t.plugin.bookMapModified(MAP);
  assert.equal(dataOf(t.plugin).pauseReason, 'map');
  assert.deepEqual(JSON.parse(JSON.stringify(dataOf(t.plugin).changed)), { added: ['extra'], missing: [] });
  assert.deepEqual(JSON.parse(JSON.stringify(await t.plugin.approveBookPlan(MAP))), { ok: false, code: 'map' });
  assert.equal(t.model.of('draft').length, 0, 'nothing is written on a changed map');
  assert.deepEqual(JSON.parse(JSON.stringify(await t.plugin.keepBookMap(MAP))), { ok: true });
  await t.plugin.approveBookPlan(MAP);
  await t.plugin.bookRun(MAP).whenIdle();
  assert.equal(dataOf(t.plugin).phase, 'done');
});

test('wiring: a Map.md write that changes the card tree while the plan waits at the gate reloads the run but never stops it (live run 3: gate turned into "stopped" with no reason)', async () => {
  const t = await setup();
  await t.plugin.startBookPipeline(MAP);
  await t.plugin.bookRun(MAP).whenIdle();
  assert.equal(dataOf(t.plugin).phase, 'gate');
  assert.equal(dataOf(t.plugin).status, 'running', 'the gate waits as running, nothing in flight');
  // A card below a chapter: the card tree signature changes, the chapters do not.
  const card = await t.repo.createNote('細節', 'gpt-6-luna', t.mapDoc, MAP, 'workspace', { summary: '細' });
  await t.repo.updateMap(MAP, doc => { doc.nodes.push({ ...card, id: 'deep', parentId: 'c1', x: 0, y: 900 }); });
  await t.plugin.bookMapModified(MAP);
  assert.equal(dataOf(t.plugin).phase, 'gate');
  assert.equal(dataOf(t.plugin).status, 'running', 'reloading the gate does not stop it');
  assert.equal(dataOf(t.plugin).pauseReason, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(await t.plugin.approveBookPlan(MAP))), { ok: true });
  await t.plugin.bookRun(MAP).whenIdle();
  assert.equal(dataOf(t.plugin).phase, 'done');
});

test('B5 wiring: a reload (new engines over the same vault) makes no model call; resuming the book stopped at the plan gate makes none either once its research is in', async () => {
  const t = await setup();
  await t.plugin.startBookPipeline(MAP);
  await t.plugin.bookRun(MAP).whenIdle();
  assert.equal(dataOf(t.plugin).phase, 'gate');
  const before = t.model.calls.length;
  // Plugin disable/enable or reload: fresh engines, nothing loaded yet; the chapter-note scan and the bar load the run again.
  t.plugin.bookRuns = new BookRuns((mapPath, onChange) => Object.assign(createBookHost(t.plugin.bookHostDeps(mapPath, onChange)), { images: { slotMs: 0, spacingMs: 0 } }));
  t.plugin.bookLoads = new Map();
  await t.plugin.loadedBookRun(MAP);
  await t.plugin.bookRun(MAP).whenIdle();
  await tick();
  assert.equal(dataOf(t.plugin).status, 'stopped', 'the gate that was waiting reads stopped after the reload');
  assert.deepEqual(t.model.calls.slice(before), [], 'the reload makes no model call');
  assert.deepEqual(JSON.parse(JSON.stringify(await t.plugin.resumeBookPipeline(MAP))), { ok: true });
  await t.plugin.bookRun(MAP).whenIdle();
  await tick();
  assert.equal(dataOf(t.plugin).phase, 'gate', 'it waits at the gate again');
  assert.deepEqual(t.model.calls.slice(before), [], 'resuming at the gate makes no model call (the research is in the sidecar)');
});

test('wiring: onunload disposes every engine: a start after it is refused, never run', async () => {
  const t = await setup();
  await t.plugin.startBookPipeline(MAP);
  await t.plugin.bookRun(MAP).whenIdle();
  const run = t.plugin.bookRun(MAP);
  try { Plugin.prototype.onunload.call(t.plugin); } catch { /* the rest of unload needs a real app */ }
  assert.equal(t.plugin.bookRuns.has(MAP), false, 'the engines are gone');
  assert.ok(run.state().kind, 'the disposed engine still answers state');
  const calls = t.model.calls.length;
  const out = await t.plugin.startBookPipeline(MAP).catch(error => ({ ok: false, thrown: String(error) }));
  assert.notDeepEqual(JSON.parse(JSON.stringify(out)), { ok: true });
  await tick();
  assert.equal(t.model.calls.length, calls, 'no model call after unload');
});

test('wiring: giving the book up removes the plan boxes from the root and chapter notes (titled in the book language); the chapter text stays', async () => {
  for (const [language, title] of [['zh-TW', /\[!vam-book\]- (全書企劃|章企劃)/], ['en', /\[!vam-book\]- (Book plan|Chapter plan)/]]) {
    const t = await setup();
    t.plugin.settings.language = language;
    delete t.plugin.bookPlanCallouts;
    await t.plugin.startBookPipeline(MAP);
    await t.plugin.bookRun(MAP).whenIdle();
    assert.equal(dataOf(t.plugin).phase, 'gate');
    await t.plugin.showBookPlan(MAP);
    const notes = async () => Promise.all((await t.repo.readMap(MAP)).nodes.map(node => t.app.vault.read(t.app.vault.getAbstractFileByPath(node.path))));
    for (const text of await notes()) assert.match(text, title, `control (${language}): every note shows its plan box`);
    // The Chinese book is written to the end first; the English one (the fake model writes Chinese) is given up at the gate.
    if (language === 'zh-TW') {
      await t.plugin.approveBookPlan(MAP);
      await t.plugin.bookRun(MAP).whenIdle();
      assert.equal(dataOf(t.plugin).phase, 'done');
    }
    const run = t.plugin.bookRun(MAP);
    const before = await notes();
    run.abandon = async () => ({ ok: false, code: 'busy' });
    await t.plugin.abandonBookPipeline(MAP);
    assert.deepEqual(await notes(), before, 'a refused give-up leaves the plan boxes');
    delete run.abandon;
    assert.deepEqual(JSON.parse(JSON.stringify(await t.plugin.abandonBookPipeline(MAP))), { ok: true });
    const after = await notes();
    for (const text of after) assert.doesNotMatch(text, /\[!vam-book\]- (全書企劃|章企劃|Book plan|Chapter plan)/, language);
    if (language === 'zh-TW') assert.equal(after.filter(text => /獨特句子/.test(text)).length, IDS.length, 'chapter text stays');
  }
});

/** A real plugin waiting at the plan gate with the real plan boxes in its notes. */
async function atGateWithBoxes() {
  const t = await setup();
  delete t.plugin.bookPlanCallouts;
  await t.plugin.startBookPipeline(MAP);
  await t.plugin.bookRun(MAP).whenIdle();
  assert.equal(dataOf(t.plugin).phase, 'gate');
  await t.plugin.showBookPlan(MAP);
  const pathOf = async id => (await t.repo.readMap(MAP)).nodes.find(n => (id ? n.id === id : !n.parentId)).path;
  t.note = async id => t.app.vault.read(t.app.vault.getAbstractFileByPath(await pathOf(id)));
  t.ownerTypes = async (id, change) => t.app.vault.modify(t.app.vault.getAbstractFileByPath(await pathOf(id)), change(await t.note(id)));
  t.chat = edits => {
    const state = t.plugin.bookRun(MAP).state();
    const plan = { runId: state.data.runId, phaseStartedAt: state.data.phaseStartedAt, busy: false };
    return Chat.applyBookChat(t.plugin.chatBookRun(MAP), edits, plan, () => 'ok');
  };
  t.start = async () => {
    assert.deepEqual(JSON.parse(JSON.stringify(await t.plugin.approveBookPlan(MAP))), { ok: true });
    const { bible } = t.plugin.bookRun(MAP).state();
    await t.plugin.bookRun(MAP).whenIdle();
    return bible;
  };
  return t;
}

test('wiring: a plan change made in the chat is not undone by Start: the plan boxes follow it', async () => {
  const t = await atGateWithBoxes();
  const out = await t.chat([{ kind: 'book', through: '聊天改的主軸' }, { kind: 'chapter', chapterId: 'c1', thesis: '聊天改的論點' }]);
  assert.equal(out.status, 'done');
  assert.match(await t.note(), /主軸：聊天改的主軸/);
  assert.match(await t.note('c1'), /論點：聊天改的論點/);
  const bible = await t.start();
  assert.equal(bible.through, '聊天改的主軸');
  assert.equal(bible.chapters[0].thesis, '聊天改的論點');
});

test('wiring: what the owner changed in the plan boxes before a chat change stays in the notes and goes in at Start, also in a field the chat changed too', async () => {
  const t = await atGateWithBoxes();
  await t.ownerTypes(undefined, text => text.replace('讀者：一般讀者', '讀者：我改的讀者'));
  await t.ownerTypes('c1', text => text.replace('論點：論點c1', '論點：我改的論點\n> 我自己加的一行'));
  const out = await t.chat([{ kind: 'book', through: '聊天改的主軸' }, { kind: 'chapter', chapterId: 'c1', thesis: '聊天改的論點', bridge: '聊天改的銜接' }]);
  assert.equal(out.status, 'done');
  assert.match(await t.note(), /讀者：我改的讀者/);
  assert.match(await t.note('c1'), /論點：我改的論點\n> 我自己加的一行/);
  assert.match(await t.note('c1'), /銜接：聊天改的銜接/);
  const bible = await t.start();
  assert.equal(bible.reader, '我改的讀者');
  assert.equal(bible.through, '聊天改的主軸');
  assert.equal(bible.chapters[0].thesis, '我改的論點');
  assert.equal(bible.chapters[0].bridge, '聊天改的銜接');
});

// ---- a closing view stops only a book map's run ----
test('wiring: closing a view stops the run of a map that has a book; a plain map creates no engine', async () => {
  const proto = VisualAgentMapView.prototype;
  const stops = [];
  const bys = [];
  const plugin = { stopBookPipeline: async (p, by) => { stops.push(p); bys.push(by); } };
  const bookMap = { bookPipeline: { v: 2, runId: 'r', phase: 'drafting', status: 'running', order: [], chapters: {}, revision: 1, budget: { used: 0, limit: 300 }, stopEpoch: 0, bibleRev: 1, factsKey: 'k', startedAt: 'x', phaseStartedAt: 'x' } };
  proto.stopBookRunOfMap.call({ path: 'B.md', map: bookMap, plugin }, "t");
  proto.stopBookRunOfMap.call({ path: 'P.md', map: { id: 'p', nodes: [] }, plugin }, "t");
  proto.stopBookRunOfMap.call({ path: undefined, map: bookMap, plugin }, "t");
  assert.deepEqual(stops, ['B.md'], 'only the map with a book is stopped');
  assert.deepEqual(bys, ['t'], 'every stop names its caller');
  const source = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/view.ts'), 'utf8');
  const close = source.indexOf('async onClose(');
  assert.ok(close > 0);
  assert.match(source.slice(close, close + 6000), /this\.stopBookRunOfMap\(/, 'closing the view stops the run');
  assert.match(source, /private async openMapInMutation\([\s\S]{0,1500}this\.stopBookRunOfMap\("map-switch"\)/, 'leaving a map stops its run');
});

test('wiring: a plain map never creates an engine (the plugin registry stays empty) when a view closes', async () => {
  const t = await setup();
  const plainMap = await t.repo.readMap(MAP);
  assert.equal(plainMap.bookPipeline, undefined);
  const view = Object.create(VisualAgentMapView.prototype);
  Object.assign(view, { path: MAP, map: plainMap, plugin: t.plugin });
  view.stopBookRunOfMap("t");
  await tick();
  assert.equal(t.plugin.bookRuns.has(MAP), false, 'no engine for a plain map');
});
