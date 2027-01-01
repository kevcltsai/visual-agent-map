// The tabs of a knowledge tree or a question tree: the same tree in another tone. What a tab shows, and what showing it may and may not touch.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sawHeights } = require('./support-heights.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { load, obsidian, plain } = require('./support.cjs');
const { fast, raHarness, notices, MAP, poll: until } = require('./support-research-plan.cjs');
const dom = require('./support-dom.cjs');
const { element } = dom;
const { translate } = load('i18n.ts');
const tabs = load('core/plain-language/tabs.ts', { obsidian });
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const DRAFT = { name: '十歲小孩', instruction: '講給十歲小孩聽' };
const KINDS = [{ kind: 'knowledge tree', question: false }, { kind: 'question tree', question: true }];
async function tree({ children = 2, question = false } = {}) {
  const h = await fast({ make: raHarness, knowledge: !question, children });
  if (question) await h.repo.saveMap(MAP, h.view.map); // the mark of a question tree is on disk too
  h.calls = [];
  h.view.treeProof.levels.plainRun.call = async request => {
    h.calls.push(request);
    return { texts: new Map(request.cards.map(card => [card.id, { summary: `白話：${card.summary}`, preview: `白話預覽：${card.summary}`, content: '' }])), rejected: new Map(), lacking: new Set() };
  };
  h.sync = async () => { for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map)); };
  h.view.mapWrite.hydrate = h.sync;
  for (const node of [h.root, ...h.kids]) await h.repo.updateNote(node.path, { summary: `原文 ${node.id}`, autoPreview: `原文預覽 ${node.id}` });
  await h.sync();
  h.view.render = () => {};
  h.opened = [];
  h.view.plugin.openDetails = async (file, intent, tab) => void h.opened.push([file.path, intent, tab]);
  h.pv = h.view.treeProof.plain;
  h.files = () => JSON.stringify([...h.contents.entries()]);
  h.undos = [];
  h.pv.offerUndo = (message, undo) => h.undos.push({ message, undo });
  h.add = async (draft = DRAFT) => { await h.pv.addTab(h.root.id, draft); h.pv.display(h.view.map.nodes); return h.pv.tabsOf(h.root.id).at(-1); };
  h.read = async () => { h.pv.cache.clear(); h.pv.stale.clear(); await h.pv.afterPaint(); }; // the test vault's files keep one modification time
  return h;
}

test('a tree has no tab until one is added; a new tab is shown at once with empty cards: no question, no AI, no note written', async () => {
  const h = await tree();
  assert.equal(h.pv.tabsOf(h.root.id).length, 0);
  assert.equal(h.pv.any(), false);
  h.view.plugin.confirmAiUsage = async () => assert.fail('nothing is asked');
  const note = () => h.app.vault.read(h.app.vault.getAbstractFileByPath(h.kids[0].path));
  const before = await note();
  const tab = await h.add();
  assert.deepEqual(plain(h.pv.tabsOf(h.root.id)), [{ id: tab.id, ...DRAFT }]);
  assert.equal(h.pv.activeTab(h.root.id), tab.id);
  assert.equal(h.calls.length, 0);
  assert.equal(await note(), before);
  assert.equal(h.pv.summaryOf(h.kids[0].id), undefined);
  assert.deepEqual(plain(h.pv.previewNote(h.kids[0].id, { title: 'T', summary: 'S', preview: 'ORIGINAL' })), { title: 'T', summary: '', preview: '' }, 'the original text is not shown in its place');
});

test('全部改寫 on a tab writes the tab each tree shows; the cards then show its texts', async () => {
  const h = await tree();
  await h.add();
  await h.view.treeProof.rewritePlain();
  assert.equal(h.calls[0].style, DRAFT.instruction);
  await h.read();
  assert.match(h.pv.summaryOf(h.kids[0].id), /^白話：原文/);
  const shown = h.pv.previewNote(h.kids[0].id, { summary: 'S', preview: 'ORIGINAL' });
  assert.match(shown.preview, /^白話預覽/);
  const other = { summary: 'S', preview: 'P' };
  assert.equal(h.pv.previewNote('someone-else', other), other);
});

test('a text read by a look that a newer one overtook is still drawn: the cards do not keep the old face', async () => {
  const h = await tree();
  await h.add();
  await h.view.treeProof.rewritePlain();
  h.pv.cache.clear();
  let renders = 0, looks = 0, first;
  h.view.render = () => void renders++;
  h.pv.lookForOutdated = async () => {
    if (++looks === 2) await first; // the newer look reads after the older one has cached the texts
    return false;
  };
  first = h.pv.afterPaint();
  await Promise.all([first, h.pv.afterPaint()]);
  assert.match(h.pv.summaryOf(h.kids[0].id), /^白話：原文/);
  assert.ok(renders > 0, 'painted again with the texts');
});

test('switching between the original and a tab writes nothing, and going back draws the cards as they were', async () => {
  const h = await tree();
  const tab = await h.add();
  await h.view.treeProof.rewritePlain();
  const before = h.files();
  const nodes = JSON.stringify(h.view.map.nodes);
  assert.ok(h.pv.display(h.view.map.nodes).every(node => node.height === undefined));
  await h.pv.select(h.root.id, null);
  assert.equal(JSON.stringify(h.pv.display(h.view.map.nodes)), nodes);
  assert.equal(h.pv.holds(h.kids[0].id), false);
  await h.pv.select(h.root.id, tab.id);
  await h.pv.select(h.root.id, null);
  assert.equal(JSON.stringify(h.view.map.nodes), nodes);
  assert.equal(h.files(), before, 'Map.md and the notes did not change');
  assert.equal(h.calls.length, 1, 'and nothing is sent');
});

test('a tree that shows a tab is listed, greyed out, where trees are chosen, and named where cards are', async () => {
  const h = await tree();
  await h.add();
  assert.ok(h.pv.holds(h.root.id));
  const { map } = h.view, other = await h.repo.createNote('另一棵', 'm', map, h.view.path, 'workspace'), leaf = await h.repo.createNote('葉', 'm', map, h.view.path, 'workspace');
  leaf.parentId = other.id; map.nodes.push(other, leaf);
  for (const node of [other, leaf]) h.view.notes.set(node.id, await h.repo.readNote(node.path, map));
  const started = [];
  h.view.contentEl = element('div');
  h.view.treeProofMenu.startTreeProof = roots => void started.push(roots);
  h.view.researchBar.pressResearchAll(dom.element('button'), true);
  const { pop } = h.view.treeProofMenu.treePicker;
  const rows = dom.findAll(pop.el, el => dom.hasCls(el, 'vam-tree-picker-row')).map(row => [dom.findAll(row, el => el.text).map(el => el.text).join(' '), !!dom.find(row, el => el.tag === 'input').disabled]);
  assert.equal(rows.length, 2);
  assert.ok(rows[0][0].includes('另一棵') && !rows[0][1], rows[0][0]);
  assert.ok(rows[1][0].includes('back to Original') && rows[1][1], rows[1][0]);
  assert.deepEqual(started, [], 'nothing starts before the user has seen which trees are in');
  pop.close();
  const opened = [];
  h.view.uiParts.openMapModal = modal => opened.push(modal);
  h.view.researchBar.pressResearchAll(dom.element('button'));
  assert.deepEqual(plain(opened[0].options.onTab), [h.view.notes.get(h.root.id).title]);
});

test('at most three tabs per tree', async () => {
  const h = await tree();
  for (const name of ['A', 'B', 'C', 'D']) await h.add({ name, instruction: name });
  assert.deepEqual(plain(h.pv.tabsOf(h.root.id).map(tab => tab.name)), ['A', 'B', 'C']);
  assert.match(notices.at(-1), /3/);
});

test('a changed name and tone are saved without rewriting anything, with an undo', async () => {
  const h = await tree();
  const tab = await h.add();
  await h.view.treeProof.rewritePlain();
  await h.pv.editTab(h.root.id, tab.id, { name: '新名字', instruction: '新語氣' });
  assert.deepEqual(plain(h.pv.tabsOf(h.root.id)), [{ id: tab.id, name: '新名字', instruction: '新語氣' }]);
  assert.equal(h.calls.length, 1);
  await h.view.treeProof.rewritePlain();
  assert.equal(h.calls.length, 1, 'a new tone alone does not make the cards old');
  await h.view.treeProof.rewritePlain([h.root.id], true);
  assert.equal(h.calls.at(-1).style, '新語氣', '全部重新改寫 applies it');
  await h.undos.at(-1).undo();
  assert.equal(h.pv.tabsOf(h.root.id)[0].name, DRAFT.name);
});

test('deleting a tab asks nothing and goes back to the original; its undo brings the tab back with its texts, shown again', async () => {
  const h = await tree();
  const tab = await h.add();
  await h.view.treeProof.rewritePlain();
  const before = h.files();
  await h.pv.deleteTab(h.root.id, tab.id);
  h.pv.display(h.view.map.nodes);
  assert.equal(h.pv.any(), false);
  assert.ok(![h.root, ...h.kids].some(node => h.contents.get(node.path).includes(tab.id)), 'nothing of it stays in the notes');
  assert.equal(h.pv.tabsOf(h.root.id).length, 0);
  assert.ok([...h.app.vault.adapter.trash.values()].filter(text => text.includes(tab.id)).length, 'its texts are in the trash');
  await h.undos.at(-1).undo();
  h.pv.display(h.view.map.nodes);
  await h.read();
  assert.equal(h.pv.activeTab(h.root.id), tab.id);
  assert.match(h.pv.summaryOf(h.kids[0].id), /^白話：/);
  for (const node of [h.root, ...h.kids]) assert.equal(h.contents.get(node.path), new Map(JSON.parse(before)).get(node.path), 'byte for byte');
});

test('a tab whose notes cannot be backed up is not deleted, and says so', async () => {
  const h = await tree();
  const tab = await h.add();
  await h.view.treeProof.rewritePlain();
  const notes = () => JSON.stringify([h.root, ...h.kids].map(node => h.contents.get(node.path)));
  const before = notes();
  h.view.noteRecord.bookBackupNote = async () => ({ ok: false });
  await h.pv.deleteTab(h.root.id, tab.id);
  assert.deepEqual(plain(h.pv.tabsOf(h.root.id)), [{ id: tab.id, ...DRAFT }]);
  assert.equal(h.pv.activeTab(h.root.id), tab.id);
  assert.equal(notes(), before);
  assert.equal(h.undos.length, 0);
  assert.match(notices.at(-1), /沒有刪除|was not deleted/);
});

test('B9: a new tab and new tab settings are written through the write queue, so the undo steps before them stay; each is a step of its own', async () => {
  const h = await tree();
  const history = h.view.session.history;
  // Like the plugin: Map.md written outside its write queue is an outside edit, which clears the undo history (map-sync).
  let depth = 0, saves = 0;
  const { mutate } = h.view.plugin;
  h.view.plugin.mutate = async work => { depth++; try { return await mutate(work); } finally { depth--; } };
  const { modify } = h.app.vault;
  h.app.vault.modify = function (file, ...rest) { if (file.path === MAP) { saves++; if (!depth) history.clear(); } return modify.call(this, file, ...rest); };
  const { process } = h.app.vault;
  h.app.vault.process = function (file, ...rest) { if (file.path === MAP) { saves++; if (!depth) history.clear(); } return process.call(this, file, ...rest); };
  const earlier = { label: 'earlier', undo: async () => {}, redo: async () => {} };
  history.push(earlier);
  const tab = await h.add();
  assert.ok(saves > 0, 'Map.md was written');
  assert.equal(history.past.includes(earlier), true, 'the earlier step is still there');
  assert.match(history.undoEntry.label, /New tab|新增分頁/);
  await h.pv.editTab(h.root.id, tab.id, { name: '朋友', instruction: '像朋友聊天' });
  assert.equal(history.past.includes(earlier), true, 'still there after the settings were saved');
  // Undo and redo run in the write queue too, as the buttons and Mod+Z run them.
  const travel = redo => h.view.plugin.mutate(() => h.view.historyTravel.travel(redo));
  await travel(false);
  assert.equal(h.pv.tabsOf(h.root.id)[0].name, DRAFT.name, 'undo puts the settings back');
  await travel(false);
  assert.equal(h.pv.tabsOf(h.root.id).length, 0, 'undo takes the new tab away');
  assert.equal(history.undoEntry, earlier);
  await travel(true);
  assert.equal(h.pv.tabsOf(h.root.id).length, 1, 'redo adds it again');
});

const notesOf = h => [h.root, ...h.kids].map(node => h.contents.get(node.path));
const written = async () => {
  const h = await tree();
  const tab = await h.add();
  await h.view.treeProof.rewritePlain();
  return { h, tab, history: h.view.session.history };
};

test('a note that cannot be written while a tab is deleted: every note is as it was, the tab is there, and it says so', async () => {
  const { h, tab } = await written();
  const before = notesOf(h);
  const { process } = h.app.vault;
  let writes = 0;
  h.app.vault.process = function (file, change) {
    if ([h.root, ...h.kids].some(node => node.path === file.path) && ++writes === 2) throw new Error('EACCES');
    return process.call(this, file, change);
  };
  await h.pv.deleteTab(h.root.id, tab.id);
  h.app.vault.process = process;
  assert.deepEqual(notesOf(h), before);
  assert.equal(h.pv.tabsOf(h.root.id).length, 1);
  assert.equal(h.undos.length, 0);
  assert.match(notices.at(-1), /沒有刪除|was not deleted/);
});

test('the notes are read again after a deletion: a reading that fails keeps the way back', async () => {
  const { h, tab } = await written();
  const before = notesOf(h);
  h.view.mapWrite.hydrate = async () => { throw new Error('read'); };
  await h.pv.deleteTab(h.root.id, tab.id);
  await h.undos.at(-1).undo();
  assert.deepEqual(notesOf(h), before);
});

test('redo of a deletion backs up what was typed since, and its undo brings that back', async () => {
  const { h, tab, history } = await written();
  await h.pv.deleteTab(h.root.id, tab.id);
  assert.equal(history.undoEntry.label.length > 0, true);
  await history.undo().undo();
  const path = h.kids[0].path;
  await h.app.vault.process(h.app.vault.getAbstractFileByPath(path), raw => raw.replace('白話預覽：', '使用者親手改：'));
  const before = notesOf(h);
  const backup = h.view.noteRecord.bookBackupNote;
  const kept = [];
  h.view.noteRecord.bookBackupNote = async (file, raw) => { kept.push(raw); return backup.call(h.view.noteRecord, file, raw); };
  await history.redo().redo();
  assert.ok(kept.some(raw => raw.includes('使用者親手改')));
  assert.ok(!h.contents.get(path).includes(tab.id));
  await history.undo().undo();
  assert.deepEqual(notesOf(h), before);
  h.view.noteRecord.bookBackupNote = async () => ({ ok: false });
  await assert.rejects(history.redo().redo());
  assert.deepEqual(notesOf(h), before, 'no backup, no deletion');
  assert.equal(h.pv.tabsOf(h.root.id).length, 1);
});

test('the undo of a deletion pressed while another map is open puts the tab back in its own map', async () => {
  const { h, tab } = await written();
  const before = notesOf(h);
  const own = h.view.session.path;
  await h.pv.deleteTab(h.root.id, tab.id);
  const other = await h.repo.createMap('Other');
  h.view.session.open(other, await h.repo.readMap(other));
  h.view.session.history.clear();
  const untouched = h.contents.get(other);
  await h.undos.at(-1).undo();
  assert.equal(h.contents.get(other), untouched);
  assert.equal(h.view.session.history.canUndo, false);
  assert.equal(tabs.readPlainTabs((await h.repo.readMap(own)).plainTabs, h.root.id)[0].id, tab.id);
  assert.deepEqual(notesOf(h), before);
});

test('the undo of a deletion never pushes out another tab, whichever map is open, and follows a renamed map', async () => {
  for (const elsewhere of [true, false]) {
    const { h, tab } = await written();
    const own = h.view.session.path;
    await h.pv.deleteTab(h.root.id, tab.id);
    for (const name of ['B', 'C', 'D']) await h.add({ name, instruction: name });
    const before = h.files();
    if (elsewhere) { const other = await h.repo.createMap('Other'); h.view.session.open(other, await h.repo.readMap(other)); }
    const notes = notesOf(h);
    await assert.rejects(h.undos.at(-1).undo(), /3/);
    assert.equal(tabs.readPlainTabs((await h.repo.readMap(own)).plainTabs, h.root.id).map(item => item.name).join(), 'B,C,D');
    assert.deepEqual(notesOf(h), notes);
    if (!elsewhere) assert.equal(h.files(), before);
  }
});

test('the Undo of a deletion still works after the map was renamed', async () => {
  const { h, tab } = await written();
  await h.pv.deleteTab(h.root.id, tab.id);
  const old = h.view.session.path;
  h.view.app.workspace = { ...h.view.app.workspace, requestSaveLayout() {} };
  await h.view.mapFile.rename('New name');
  assert.notEqual(h.view.session.path, old);
  await h.undos.at(-1).undo();
  assert.equal(h.pv.tabsOf(h.root.id).length, 1);
  assert.ok(h.view.map.nodes.some(node => (h.contents.get(node.path) ?? '').includes(`vam-plain:${tab.id} `)), 'the texts are back too');
});

test('another change made while a tab is being deleted stays a step of its own, also when the deletion fails', async () => {
  for (const ok of [true, false]) {
    const { h, tab, history } = await written();
    let once = false;
    h.view.noteRecord.bookBackupNote = async () => {
      if (!once) { once = true; history.push({ label: 'another', undo: async () => {}, redo: async () => {} }); }
      return { ok };
    };
    await h.pv.deleteTab(h.root.id, tab.id);
    if (ok) history.undo();
    assert.equal(history.undoEntry.label, 'another', `backup ok: ${ok}`);
  }
});

test('an undo that cannot put a text back names the card and still brings the tab back', async () => {
  for (const way of ['history', 'notice']) {
    const { h, tab, history } = await written();
    await h.pv.deleteTab(h.root.id, tab.id);
    const find = h.app.vault.getAbstractFileByPath;
    const gone = way === 'history' ? [h.kids[0].path] : [h.root, ...h.kids].map(node => node.path);
    h.app.vault.getAbstractFileByPath = function (file) { return gone.includes(file) ? null : find.call(this, file); };
    const entry = history.undoEntry;
    const name = h.view.notes.get(h.kids[0].id).title;
    if (way === 'history') { await history.undo().undo(); assert.deepEqual(plain(entry.skipped), [name]); }
    else { await h.undos.at(-1).undo(); assert.ok(notices.some(text => text.includes(name) && /沒有救回來|not/.test(text))); }
    assert.equal(h.pv.tabsOf(h.root.id).length, 1, way);
  }
});

test('the joint title review does not rename a card that stands on a tab, nor does a relation change', async () => {
  const h = await tree();
  const [a, b] = h.kids;
  const title = h.view.notes.get(a.id).title;
  await h.repo.updateNote(a.path, { titleSuggestion: { title: '新標題', reason: 'r', for: title } });
  await h.sync();
  await h.add();
  const before = h.files();
  const wanted = { kind: 'rename', targetId: a.id, reason: 'r', title: '新標題', basis: { targetTitle: title, targetParentId: a.parentId } };
  for (const to of ['新標題', null]) await assert.rejects(h.view.titleSuggest.resolveTitleSuggestion(wanted, to), /原版|original/i);
  h.view.cardContext.relationsEnabled = () => true;
  await h.view.relationLines.addRelation('a-card-of-another-tree', a.id, 'derives');
  await h.view.relationLines.removeRelation({ kind: 'derives', from: b.id, to: 'a-card-of-another-tree' });
  assert.equal(h.files(), before);
});

test('deleting one of two tabs leaves the other\'s texts; the undo also works in a note that was edited since, the user\'s own text of the tab too', async () => {
  const h = await tree();
  const first = await h.add();
  await h.view.treeProof.rewritePlain();
  const second = await h.add({ name: '寓言', instruction: '寫成寓言' });
  await h.view.treeProof.rewritePlain();
  await h.read();
  await h.view.treeProof.tabSummary(h.kids[0]).save('我改的');
  const path = h.kids[0].path;
  await h.pv.deleteTab(h.root.id, second.id);
  assert.ok(h.contents.get(path).includes(`plain-summary-${first.id}`));
  assert.ok(!h.contents.get(path).includes(second.id));
  await h.app.vault.process(h.app.vault.getAbstractFileByPath(path), raw => raw.replace(`原文 ${h.kids[0].id}`, '我後來改的原文'));
  await h.undos.at(-1).undo();
  h.pv.display(h.view.map.nodes);
  await h.read();
  assert.equal(h.pv.summaryOf(h.kids[0].id), '我改的');
  assert.match(h.contents.get(path), /我後來改的原文/);
  h.calls.length = 0;
  await h.view.treeProof.rewritePlain([h.root.id], true);
  assert.ok(!h.calls.flatMap(call => call.cards).some(card => card.id === h.kids[0].id && card.summary), 'it is still the user\'s');
});

test('a click on a summary of a tab edits the tab\'s summary, never the original\'s; titles are not typed in a tab', async () => {
  const h = await tree();
  assert.equal(h.view.treeProof.tabSummary(h.kids[0]), undefined, 'on the original the usual editing applies');
  await h.add();
  await h.view.treeProof.rewritePlain();
  await h.read();
  const edit = h.view.treeProof.tabSummary(h.kids[0]);
  assert.match(edit.text, /^白話：/);
  await edit.save('我改的');
  await h.read();
  assert.equal(h.pv.summaryOf(h.kids[0].id), '我改的');
  assert.match((await h.note(h.kids[0])).summary, /^原文/);
  const body = read('experiences/visual-map/card-body.ts');
  assert.ok(!/createEl\("button"|vam-plain-(mark|state|card-button)/.test(body), 'a card of a tab has no button, mark or state of its own');
});

const marks = load('experiences/visual-map/plain-tab-place.ts');
const AREA = { width: 1000, height: 600 };
const SIZE = { width: 42, height: 200 };

test('a bookmark sits outside the tree\'s right edge, and inside the window\'s when that edge is off screen, in the middle of what shows', () => {
  const place = (tree, obstacles = []) => marks.placeMarks([tree], [SIZE], AREA, obstacles)[0];
  assert.deepEqual(plain(place({ left: 100, top: 100, right: 500, bottom: 500 })), { x: 500, y: 200, edge: false });
  assert.deepEqual(plain(place({ left: -300, top: -900, right: 1500, bottom: 2000 })), { x: 958, y: 200, edge: true });
  assert.equal(place({ left: 100, top: 100, right: 990, bottom: 500 }).edge, true, 'no room outside');
  assert.equal(place({ left: 100, top: 560, right: 500, bottom: 900 }).y, 392, 'kept inside the window');
  for (const gone of [
    { left: 100, top: 700, right: 500, bottom: 900 },
    { left: 100, top: -900, right: 500, bottom: -10 },
    { left: -900, top: 100, right: -10, bottom: 500 },
    { left: 1100, top: 100, right: 1400, bottom: 500 }
  ])
    assert.equal(place(gone), null, JSON.stringify(gone));
});

test('a bookmark stays clear of the floating controls it would cover', () => {
  const zoom = { left: 700, top: 540, right: 988, bottom: 588 };
  const at = marks.placeMarks([{ left: 0, top: 300, right: 1500, bottom: 900 }], [SIZE], AREA, [zoom])[0];
  assert.ok(at.y + SIZE.height <= zoom.top - 8, String(at.y));
});

test('in a short window the column ends above the zoom bar, and a tab keeps room for its whole short name', () => {
  const zoom = { left: 900, top: 360, right: 992, bottom: 392 };
  assert.deepEqual(plain(marks.roomAt(950, 42, 400, [zoom])), [8, 352]);
  assert.match(fs.readFileSync('styles.css', 'utf8'), /\.vam-plain-bar button \{[^}]*min-height: calc\(2\.4em \+ 16px\)/);
  assert.match(fs.readFileSync('styles.css', 'utf8'), /button\.vam-plain-c0 \{ flex-shrink: 0; \}/);
});

test('where the buttons cannot fit between the controls the column goes compact, so none ends up under them', async () => {
  const h = await tree();
  await h.add();
  h.view.mapCanvas.viewportEl = { clientWidth: 900, clientHeight: 200, getBoundingClientRect: () => ({ left: 0, top: 0, right: 900, bottom: 200, width: 900, height: 200 }) };
  const stage = element('stage');
  h.view.treeProof.plainBar.mount(stage);
  h.view.treeProof.plainBar.paint([{ rootId: h.root.id, kind: 'knowledge', rect: { x: 0, y: 0, w: 400, h: 200 } }]);
  const bar = stage.querySelector('.vam-plain-bar');
  const at = (scrollHeight, offsetHeight) => {
    Object.assign(bar, { scrollHeight, offsetHeight });
    h.view.treeProof.plainBar.place();
    return bar.classes.includes('is-tight');
  };
  assert.equal(at(260, 184), true);
  assert.equal(at(150, 150), false);
  assert.match(fs.readFileSync('styles.css', 'utf8'), /\.vam-plain-bar\.is-tight button \{ flex-shrink: 1; min-height: 22px; padding: 2px 0; \}/);
});

test('two trees each have their own; at the window\'s edge only the tree in the middle of the screen, and none lie on each other', () => {
  const wide = (top, bottom) => ({ left: -100, top, right: 1500, bottom });
  const atEdge = marks.placeMarks([wide(-500, 100), wide(150, 900)], [SIZE, SIZE], AREA, []);
  assert.equal(atEdge[0], null);
  assert.ok(atEdge[1]);
  const apart = marks.placeMarks([{ left: 0, top: 0, right: 300, bottom: 260 }, { left: 0, top: 300, right: 300, bottom: 600 }], [SIZE, SIZE], AREA, []);
  assert.ok(apart[0] && apart[1]);
  const crowded = marks.placeMarks([{ left: 0, top: 200, right: 300, bottom: 300 }, { left: 0, top: 320, right: 300, bottom: 420 }], [SIZE, SIZE], AREA, []);
  assert.equal(crowded.filter(Boolean).length, 1);
  const strip = marks.placeMarks([{ left: 0, top: 0, right: 300, bottom: 320 }, { left: 0, top: 560, right: 600, bottom: 900 }], [SIZE, SIZE], AREA, []);
  assert.ok(strip[0]);
  assert.equal(strip[1], null, 'a tree that barely shows does not hang its column beside another');
});

test('a tree\'s tabs are a column: the original, each tab in its own colour, then ⋯; the names are on hover; arrows change the tab', async () => {
  const h = await tree();
  const bar = () => {
    const stage = element('stage');
    h.view.treeProof.plainBar.mount(stage);
    h.view.treeProof.plainBar.paint([{ rootId: h.root.id, kind: 'knowledge', rect: { x: 0, y: 0, w: 400, h: 200 } }]);
    return stage.querySelector('.vam-plain-bar');
  };
  await h.add({ name: 'A', instruction: 'a' });
  const second = await h.add({ name: 'B', instruction: 'b' });
  const shown = bar();
  assert.equal(shown.attrs['aria-orientation'], 'vertical');
  assert.ok(shown.children.every(item => item.tag === 'button'), 'the tree\'s name is not repeated here');
  const [original, a, b, more] = shown.children;
  assert.ok([original, a, b].every((item, i) => item.classes.includes(`vam-plain-c${i}`)));
  assert.ok(more.classes.includes('vam-plain-more'));
  assert.deepEqual([original, a, b].map(item => item.attrs['aria-selected']), ['false', 'false', 'true']);
  assert.deepEqual([original, a, b].map(item => item.attrs.tabindex), ['-1', '-1', '0']);
  assert.equal(a.attrs['aria-label'], 'A');
  const press = async key => {
    for (const fn of b.listeners.keydown) fn({ key, preventDefault() {}, stopPropagation() {} });
    await new Promise(resolve => setTimeout(resolve, 20));
  };
  await press('ArrowDown');
  assert.equal(h.pv.activeTab(h.root.id), undefined, 'after the last tab comes the original');
  await press('ArrowUp');
  assert.equal(h.pv.activeTab(h.root.id), h.pv.tabsOf(h.root.id)[0].id);
  assert.ok(second);
});

test('a narrow column opens for the keyboard and while its menu shows, not for the focus a mouse click leaves', async () => {
  const h = await tree();
  await h.add();
  const stage = element('stage');
  h.view.treeProof.plainBar.mount(stage);
  h.view.treeProof.plainBar.paint([{ rootId: h.root.id, kind: 'knowledge', rect: { x: 0, y: 0, w: 400, h: 200 } }]);
  const bar = stage.querySelector('.vam-plain-bar');
  const fire = (on, type, event = {}) => { for (const fn of on.listeners[type] ?? []) fn({ stopPropagation() {}, preventDefault() {}, ...event }); };
  const byKeyboard = visible => fire(bar, 'focusin', { target: { matches: selector => selector === ':focus-visible' && visible } });
  const has = name => bar.classes.includes(name);
  byKeyboard(false);
  assert.equal(has('is-keyboard'), false, 'a clicked button holds the focus and the column still closes');
  byKeyboard(true);
  assert.equal(has('is-keyboard'), true);
  fire(bar, 'pointerdown');
  assert.equal(has('is-keyboard'), false, 'the mouse takes over');
  fire(bar, 'keydown', { key: 'Enter' });
  assert.equal(has('is-keyboard'), true);
  const [first] = bar.querySelectorAll('button');
  fire(bar, 'focusout', { relatedTarget: first });
  assert.equal(has('is-keyboard'), true, 'Tab from one button to the next: a column that closed here would hide ⋯ before it gets the focus');
  fire(bar, 'focusout', { relatedTarget: null });
  assert.equal(has('is-keyboard'), false);
  const shown = obsidian.Menu.prototype.onHide;
  let hide;
  obsidian.Menu.prototype.onHide = callback => { hide = callback; };
  try {
    fire(bar.querySelectorAll('button').find(button => button.classList.contains('vam-plain-more')), 'click', {});
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(has('is-menu-open'), true);
    hide();
    assert.equal(has('is-menu-open'), false);
  } finally {
    obsidian.Menu.prototype.onHide = shown;
  }
  const css = fs.readFileSync('styles.css', 'utf8');
  assert.equal(css.match(/\.vam-plain-bar\.is-narrow:not\(:hover\):not\(\.is-keyboard\):not\(\.is-menu-open\)/g)?.length, 3);
  assert.doesNotMatch(css, /vam-plain-bar[^{]*:focus-within/);
});

test('switching keeps the card in the middle of the screen where it is, and only moves the view', async () => {
  const h = await tree();
  const tab = await h.add();
  await h.pv.select(h.root.id, null);
  const [first, middle] = [h.kids[0].id, h.kids[1].id];
  const viewport = h.view.map.viewport;
  Object.assign(viewport, { x: 10, y: -400, zoom: 1.5 });
  const drawn = places => new Map(Object.entries(places).map(([id, [x, y]]) => [id, { offsetLeft: x, offsetTop: y, offsetWidth: 320, offsetHeight: 100 }]));
  h.view.mapCanvas.viewportEl = { clientWidth: 1000, clientHeight: 600 };
  h.view.mapCanvas.cardEls = drawn({ [first]: [300, 0], [middle]: [300, 400] });
  h.view.render = () => { h.view.mapCanvas.cardEls = drawn({ [first]: [300, 0], [middle]: [340, 900] }); };
  let moved = 0;
  h.view.mapCamera.transform = () => moved++;
  h.view.mapCamera.saveViewport = () => {};
  const before = [viewport.x + 300 * 1.5, viewport.y + 400 * 1.5];
  const nodes = JSON.stringify(h.view.map.nodes);
  await h.pv.select(h.root.id, tab.id);
  assert.deepEqual([viewport.x + 340 * 1.5, viewport.y + 900 * 1.5], before);
  assert.equal(viewport.zoom, 1.5);
  assert.ok(moved);
  assert.equal(JSON.stringify(h.view.map.nodes), nodes);
});

test('the tree\'s name is the one drawn on its area, as on the other areas', () => {
  assert.ok(!/is-knowledge text \{[^}]*visibility:\s*hidden/.test(read('styles.css')));
});

test('the toolbar stays the research button on a tab, with its arrow; a press while a tab is rewritten stops nothing and says where the stop is', async () => {
  const h = await tree();
  await h.add();
  const draw = () => {
    const header = element('div');
    h.view.researchBar.renderResearchAllButton(header);
    return header;
  };
  const header = draw();
  const button = header.querySelector('.vam-research-all');
  assert.equal(button.attrs['aria-label'], translate('en', 'ui.research_all'));
  assert.ok(header.querySelector('.vam-research-all-more'), 'the arrow stays');
  const narrow = h.view.headerLayout.narrowHeaderItems({ querySelector: selector => (selector.includes('vam-research-all') ? {} : null) }, undefined).map(item => item.title);
  assert.ok(narrow.includes(translate('en', 'ui.research_all')) && !narrow.includes(translate('en', 'ui.plain_rewrite_all')));
  let open;
  h.view.treeProof.levels.plainRun.call = request => new Promise(resolve => { open = () => resolve({ texts: new Map(), rejected: new Map(), lacking: new Set(request.cards.map(card => card.id)) }); });
  const run = h.view.treeProof.rewritePlain([h.root.id]);
  await until(() => open, 'the rewrite runs');
  const running = draw().querySelector('.vam-research-all');
  assert.equal(running.attrs['aria-label'], translate('en', 'ui.research_all'), 'not "Stop rewriting"');
  let stopped = 0;
  const stop = h.view.researchAll.stopResearchAll;
  h.view.researchAll.stopResearchAll = () => { stopped++; };
  const before = notices.length;
  running.click();
  assert.equal(stopped, 0);
  assert.equal(notices.slice(before).at(-1), translate('en', 'ui.plain_rewrite_running'));
  h.view.researchAll.stopResearchAll = stop;
  open();
  await run;
});

test('a tree with only its original has ＋換語氣 in the place of ⋯: one press asks for the new tab; with a tab, or while the map cannot be changed, it is gone', async () => {
  const h = await tree();
  const bar = h.view.treeProof.plainBar;
  const buttons = () => {
    const stage = element('stage');
    bar.mount(stage);
    bar.paint([{ rootId: h.root.id, kind: 'knowledge', rect: { x: 0, y: 0, w: 400, h: 200 } }]);
    return stage.querySelector('.vam-plain-bar').querySelectorAll('button');
  };
  const [original, first, ...rest] = buttons();
  assert.ok(original.classes.includes('vam-plain-c0'), 'the original stays first');
  assert.ok(first.classes.includes('vam-plain-first'));
  assert.deepEqual([rest.length, first.children[0].text], [0, translate('en', 'ui.plain_first_add')]);
  assert.deepEqual(['zh-TW', 'zh-CN'].map(language => translate(language, 'ui.plain_first_add')), ['＋換語氣', '＋换语气']);
  let asked = 0;
  bar.buttons.ask = async () => { asked++; return { name: 'A', instruction: 'a' }; };
  for (const fn of first.listeners.click) fn({ stopPropagation() {} });
  await until(() => h.pv.tabsOf(h.root.id).length === 1, 'the tab is added');
  assert.equal(asked, 1, 'no menu in between');
  const after = buttons();
  assert.deepEqual([after.length, after.some(item => item.classes.includes('vam-plain-first')), after.at(-1).classes.includes('vam-plain-more')], [3, false, true]);
});

/** The titles of the ⋯ of the tree's bookmarks, and a press of one of them. */
async function moreMenu(h) {
  const stage = element('stage');
  h.view.treeProof.plainBar.mount(stage);
  h.view.treeProof.plainBar.paint([{ rootId: h.root.id, kind: 'knowledge', rect: { x: 0, y: 0, w: 400, h: 200 } }]);
  const more = stage.querySelector('.vam-plain-more');
  const items = [];
  // The view's obsidian is a copy, but its Menu is the same class: the menu is read through its prototype.
  const menu = obsidian.Menu.prototype;
  const { addItem, showAtMouseEvent } = menu;
  let shown = false;
  menu.addItem = function (build) { const item = { setTitle: title => (item.title = title, item), setIcon: () => item, onClick: run => (item.run = run, item) }; build(item); items.push(item); return this; };
  menu.showAtMouseEvent = function () { shown = true; return this; };
  try {
    for (const fn of more.listeners.click) fn({ stopPropagation() {} });
    await until(() => shown, 'the menu opens');
  } finally { Object.assign(menu, { addItem, showAtMouseEvent }); }
  return { titles: items.map(item => item.title), press: title => items.find(item => item.title === title).run() };
}

test("a tab's ⋯ starts with 改寫這頁 and the number of cards it would write, also the first time; up to date it is 重新改寫這頁; while it runs 停止改寫", async () => {
  const h = await tree();
  const en = (key, ...args) => translate('en', key, ...args);
  await h.add();
  const first = await moreMenu(h);
  assert.deepEqual(first.titles, [en('ui.plain_menu_rewrite_0', 3), en('ui.plain_menu_add'), en('ui.plain_menu_settings'), en('ui.plain_menu_delete')]);
  first.press(en('ui.plain_menu_rewrite_0', 3));
  await until(() => h.calls.length && !h.view.treeProof.levels.plainRunning, 'the rewrite ends');
  await h.read();
  assert.match(h.pv.summaryOf(h.kids[0].id), /^白話：原文/);
  assert.deepEqual((await moreMenu(h)).titles[0], en('ui.plain_menu_rewrite_again'), 'every card up to date');
  await h.repo.updateNote(h.kids[1].path, { summary: '原文改了' });
  await h.sync();
  const stale = await moreMenu(h);
  assert.equal(stale.titles[0], en('ui.plain_menu_rewrite_0', 1), 'only the card whose original changed');
  const asked = h.calls.length;
  stale.press(en('ui.plain_menu_rewrite_0', 1));
  await until(() => h.calls.length > asked && !h.view.treeProof.levels.plainRunning, 'the second rewrite ends');
  assert.deepEqual(h.calls.slice(asked).flatMap(request => request.cards.map(card => card.id)), [h.kids[1].id]);
  let open;
  h.view.treeProof.levels.plainRun.call = (_request, signal) => new Promise((_resolve, reject) => { open = true; signal.addEventListener('abort', () => reject(new Error('stopped'))); });
  const again = h.calls.length;
  (await moreMenu(h)).press(en('ui.plain_menu_rewrite_again'));
  await until(() => open, 'the full rewrite runs');
  const running = await moreMenu(h);
  assert.equal(running.titles[0], en('ui.plain_rewrite_stop'));
  assert.equal(running.titles.length, 4);
  await h.pv.select(h.root.id, null);
  const onOriginal = await moreMenu(h);
  assert.deepEqual(onOriginal.titles, [en('ui.plain_rewrite_stop'), en('ui.plain_menu_add')], 'the original offers the stop too');
  onOriginal.press(en('ui.plain_rewrite_stop'));
  await until(() => !h.view.treeProof.levels.plainRunning, 'the stop ends it');
  assert.equal(h.calls.length, again);
  assert.match(notices.at(-1), new RegExp(`^${en('ui.plain_rewrite_all')} stopped`));
});

test('⋯ has four entries at most and the dialog two fields; a template only fills them', () => {
  const bar = read('experiences/visual-map/plain-tab-buttons.ts');
  assert.equal(bar.match(/createEl\("button"/g).length, 4, 'the tabs, their 更新 button, ＋換語氣 and ⋯: no chip, no notice');
  for (const language of ['en', 'zh-TW', 'zh-CN'])
    assert.doesNotMatch(translate(language, 'ui.plain_tab_saved_0', 'x'), /全部|Rewrite all/, 'the hint names the entry of ⋯');
  assert.equal(translate('zh-TW', 'ui.plain_menu_rewrite_0', 4), '改寫這頁（4 張）');
  assert.equal(translate('zh-TW', 'ui.plain_menu_rewrite_again'), '重新改寫這頁');
  const modal = read('experiences/visual-map/plain-tab-modal.ts');
  assert.equal(modal.match(/\.add(Text|TextArea|Toggle|Dropdown)\(/g).length, 2);
  for (const language of ['en', 'zh-TW', 'zh-CN'])
    for (const id of templates.BUILTIN_PLAIN_TEMPLATES) {
      assert.ok(translate(language, `ui.plain_template_${id}`).length <= tabs.PLAIN_NAME_MAX);
      assert.ok(translate(language, `ui.plain_template_${id}_tone`).length <= tabs.PLAIN_INSTRUCTION_MAX);
    }
  for (const id of templates.BUILTIN_PLAIN_TEMPLATES) assert.ok(translate('zh-TW', `ui.plain_template_${id}`).length <= 6, `${id}: a short chip`);
});

// ---- 語氣範本: the user's list in the settings ----
const templates = load('core/plain-language/templates.ts');
/** A Setting stand-in of real stand-in elements: buttons, the two fields and the row's control element. */
function fakeSetting(contentEl) {
  const settingEl = contentEl.createDiv('setting-item');
  const controlEl = settingEl.createDiv('setting-item-control');
  const field = tag => {
    const inputEl = controlEl.createEl(tag);
    const component = { inputEl, setValue(v) { inputEl.value = v; return this; }, getValue: () => inputEl.value, setPlaceholder() { return this; } };
    return component;
  };
  return {
    settingEl, controlEl, nameEl: settingEl.createDiv('setting-item-name'),
    setName(name) { this.nameEl.setText(name); return this; }, setDesc() { return this; }, setClass() { return this; },
    addText(build) { build(field('input')); return this; }, addTextArea(build) { build(field('textarea')); return this; },
    addButton(build) { const buttonEl = controlEl.createEl('button'); const component = { buttonEl, setButtonText(text) { buttonEl.setText(text); return this; }, setCta() { return this; }, onClick(fn) { buttonEl.addEventListener('click', fn); return this; } }; build(component); return this; }
  };
}
const domSupport = require('./support-dom.cjs');
const { PlainTabModal } = load('experiences/visual-map/plain-tab-modal.ts', { obsidian: { ...obsidian, Modal: domSupport.makeModal(), Setting: class { constructor(el) { return fakeSetting(el); } } } });
function tabDialog(list) {
  const store = { saved: [], list: () => list, async save(next) { list = next; store.saved.push(next); } };
  const result = { answer: undefined, store };
  const modal = new PlainTabModal({}, undefined, store, answer => { result.answer = answer; });
  modal.open();
  result.modal = modal;
  const row = modal.contentEl.children[0];
  result.chips = () => domSupport.findAll(row, item => item.tag === 'button').map(item => item.text);
  result.link = () => domSupport.find(row, item => item.tag === 'a');
  result.fields = domSupport.findAll(modal.contentEl, item => (item.tag === 'input' || item.tag === 'textarea') && !String(item.cls).includes('vam-plain-template'));
  return result;
}

test('語氣範本: the built-ins are five, each a short name and a tone within the tab limits, in every language', () => {
  assert.deepEqual([...templates.BUILTIN_PLAIN_TEMPLATES], ['plain', 'kid', 'friend', 'conclusion', 'expert']);
  assert.deepEqual(plain(templates.builtinPlainTemplates('zh-TW').map(item => item.name)), ['白話', '十歲小孩', '像朋友聊天', '先講結論', '給內行人看']);
});

test('語氣範本: the tab dialog offers the saved list in order, a chip fills the two fields, and 編輯範本 comes after the chips', () => {
  const dialog = tabDialog([{ name: '我的', tone: '我的語氣' }, { name: '白話', tone: '白話語氣' }]);
  assert.deepEqual(dialog.chips(), ['我的', '白話']);
  domSupport.button(dialog.modal.contentEl, '我的').click();
  assert.deepEqual(dialog.fields.map(field => field.value), ['我的', '我的語氣']);
  assert.equal(dialog.link().text, translate('en', 'ui.plain_templates_edit_list'));
});

test('語氣範本: 編輯範本 edits the list inside the dialog; 完成 shows the chips as the list now is, and the tab fields stay as they were', async () => {
  const dialog = tabDialog([{ name: 'A', tone: 'a' }, { name: 'B', tone: 'b' }]);
  dialog.fields[0].value = 'my tab';
  dialog.link().click();
  assert.deepEqual(dialog.chips(), [], 'the chips give way to the list');
  const list = domSupport.find(dialog.modal.contentEl, item => domSupport.hasCls(item, 'vam-plain-template-list'));
  assert.ok(list);
  domSupport.button(list, translate('en', 'ui.plain_templates_delete')).click();
  await domSupport.tick();
  assert.deepEqual(plain(dialog.store.saved.at(-1)), [{ name: 'B', tone: 'b' }]);
  domSupport.find(list, item => domSupport.hasCls(item, 'vam-plain-template-row')).click();
  const event = domSupport.keyEvent('Escape');
  dialog.modal.onEscapeKey(event);
  assert.equal(dialog.modal.isOpen, true, 'Escape with a row open closes only the row');
  assert.equal(event.defaultPrevented, true, 'claimed: Obsidian does not also go to the note in the sidebar');
  assert.equal(domSupport.find(list, item => domSupport.hasCls(item, 'vam-plain-template-editor')), undefined);
  domSupport.button(dialog.modal.contentEl, translate('en', 'ui.plain_templates_done')).click();
  assert.deepEqual(dialog.chips(), ['B']);
  assert.equal(dialog.fields[0].value, 'my tab');
  assert.equal(dialog.modal.isOpen, true);
  const last = domSupport.keyEvent('Escape');
  dialog.modal.onEscapeKey(last);
  assert.equal(last.defaultPrevented, true);
  assert.equal(dialog.modal.isOpen, false, 'with no row open Escape closes the dialog');
});

test('語氣範本: with no template the dialog still offers 編輯範本', () => {
  const dialog = tabDialog([]);
  assert.deepEqual(dialog.chips(), []);
  assert.ok(dialog.link());
});

test('語氣範本: a saved list is read as saved (an empty one stays empty), bad entries are dropped and the fields cut to the tab limits', () => {
  assert.equal(templates.normalizePlainTemplates(undefined), undefined);
  assert.deepEqual(plain(templates.normalizePlainTemplates([])), []);
  const long = templates.normalizePlainTemplates([{ name: '  a   b ', tone: 'x'.repeat(400) }, { name: '', tone: 't' }, 'x', { name: 'n' }, { name: 'n'.repeat(30), tone: 't' }]);
  assert.deepEqual(plain(long.map(item => item.name)), ['a b', 'n'.repeat(tabs.PLAIN_NAME_MAX)]);
  assert.equal(long[0].tone.length, tabs.PLAIN_INSTRUCTION_MAX);
});

test('the cards are placed on a copy for the longer texts: only what a taller card covers moves, and the map itself is never changed', async () => {
  const h = await tree();
  await h.add();
  const before = JSON.stringify(h.view.map.nodes);
  const cards = new Map();
  for (const node of h.view.map.nodes) cards.set(node.id, { offsetHeight: 600, offsetWidth: 320 });
  h.view.mapCanvas.cardEls = cards;
  h.view.mapCanvas.zoomTier = 'normal';
  h.pv.display(h.view.map.nodes);
  let painted = 0;
  h.view.render = () => painted++;
  await h.pv.afterPaint();
  const shown = h.pv.display(h.view.map.nodes);
  assert.ok(painted >= 1, 'a paint follows the new places');
  assert.ok(shown.some((node, at) => node.y !== h.view.map.nodes[at].y), 'a card moved on screen');
  assert.equal(JSON.stringify(h.view.map.nodes), before, 'the stored places did not');
  painted = 0;
  await h.pv.afterPaint();
  assert.equal(painted, 0, 'the same places and heights paint nothing more');
});

// Every card drawn `tall` high, while the heights last seen (those of the original) are `low`: what a view zoomed past 125% holds.
async function drawnTall(zoomTier) {
  const h = await tree();
  await h.add();
  h.view.map.nodes.filter(node => node.parentId).forEach((node, at) => Object.assign(node, { x: 500, y: at * 130 }));
  const cards = new Map(h.view.map.nodes.map(node => [node.id, { offsetHeight: 600, offsetWidth: 320 }]));
  h.view.mapCanvas.cardEls = cards;
  h.view.mapCanvas.zoomTier = zoomTier;
  sawHeights(h.view, Object.fromEntries(h.view.map.nodes.map(node => [node.id, 100])));
  h.pv.display(h.view.map.nodes);
  h.apart = () => {
    const [a, b] = h.pv.display(h.view.map.nodes).filter(node => node.parentId).sort((one, two) => one.y - two.y);
    return b.y - a.y;
  };
  return h;
}

test('zoomed in or out, the cards of a tab are placed by their drawn heights, not by those of the original', async () => {
  for (const zoomTier of ['detail', 'overview']) {
    const h = await drawnTall(zoomTier);
    await h.pv.afterPaint();
    assert.ok(h.apart() >= 600, `${zoomTier}: ${h.apart()}`);
    assert.equal(h.view.cardFit.heights.assumedHeight(h.view.map.nodes[0].id), undefined, 'the drawn heights are gone again');
  }
});

test('zoomed in, the card of a tab is not held at a fixed height (its longer text would be cut); zoomed out it is, for the title', async () => {
  const h = await drawnTall('detail');
  const card = () => {
    const classes = new Set(['vam-plain-held']);
    return {
      offsetHeight: 600, scrollHeight: 600, clientHeight: 600, dataset: {}, style: { height: '', setProperty() {}, removeProperty(name) { if (name === 'height') this.height = ''; } },
      classList: { contains: name => classes.has(name) },
      toggleClass: (name, on) => classes[on ? 'add' : 'delete'](name),
      querySelector: () => ({ style: { setProperty() {}, removeProperty() {} } })
    };
  };
  const one = card();
  h.view.mapCanvas.cardEls = new Map([[h.kids[0].id, one]]);
  for (const live of [true, false]) h.view.cardFit.holdDetailHeights(live);
  assert.equal(one.style.height, '');
  h.view.mapCanvas.zoomTier = 'overview';
  h.view.cardFit.holdDetailHeights(true);
  assert.equal(one.style.height, '600px');
  h.view.mapCanvas.zoomTier = 'detail';
  h.view.cardFit.remeasureDetailClips();
  assert.equal(one.style.height, '', 'let go when the view zooms on from the overview to the detail');
});

test('zoomed out, the lines of a tab are drawn again after its cards are held: their ends meet the card (the arrow shows)', async () => {
  const h = await drawnTall('overview');
  const order = [];
  h.view.mapCanvas.stageEl = { querySelector: selector => (selector === '.vam-plain-held' ? {} : null) };
  h.view.cardFit.holdDetailHeights = () => order.push('hold');
  h.view.edgeLayer.drawEdges = () => order.push('draw');
  h.view.cardFit.settleCardHeights();
  assert.deepEqual(order, ['hold', 'draw']);
});

test('整理全圖 on a tab arranges the picture only, with Undo: Map.md stays byte for byte', async () => {
  const h = await drawnTall('detail');
  await h.pv.afterPaint();
  const pushed = JSON.stringify(h.pv.display(h.view.map.nodes));
  const nodes = JSON.stringify(h.view.map.nodes);
  const before = h.files();
  h.view.layoutControls.autoLayout();
  await h.view.mapQueue.enqueue(async () => {});
  assert.notEqual(JSON.stringify(h.pv.display(h.view.map.nodes)), pushed, 'the picture was arranged again');
  assert.ok(h.apart() >= 600);
  assert.equal(JSON.stringify(h.view.map.nodes), nodes);
  assert.equal(h.files(), before);
  await h.undos.at(-1).undo();
  assert.equal(JSON.stringify(h.pv.display(h.view.map.nodes)), pushed);
});

test('整理全圖 with another tree on its original: the tree on the tab does not land on it, and that tree stays', async () => {
  const h = await drawnTall('normal');
  const other = { ...h.view.map.nodes.find(node => !node.parentId), id: 'other-root', x: 0, y: 500 };
  h.view.map.nodes.push(other);
  h.view.mapCanvas.cardEls.set(other.id, { offsetHeight: 600, offsetWidth: 320 });
  h.pv.display(h.view.map.nodes);
  await h.pv.afterPaint();
  assert.equal(h.pv.tidy(), true);
  const shown = h.pv.display(h.view.map.nodes);
  const kept = shown.find(node => node.id === other.id);
  assert.deepEqual([kept.x, kept.y], [0, 500]);
  for (const node of shown.filter(node => node !== kept))
    assert.ok(node.x >= kept.x + 320 || kept.x >= node.x + 320 || node.y >= kept.y + 600 || kept.y >= node.y + 600, `${node.id} at ${node.x},${node.y}`);
});

test('folding a card on a tab is this view only: Map.md stays byte for byte, the original tree still writes its folds, and going back drops them', async () => {
  const h = await tree();
  const stored = h.view.map.nodes.find(node => node.id === h.kids[0].id);
  const original = !!stored.collapsed;
  assert.equal(h.pv.toggleFold(h.kids[0].id), false, 'with no tab shown the fold is the usual written one');
  await h.add();
  h.pv.display(h.view.map.nodes);
  const before = h.files();
  assert.equal(h.pv.toggleFold(h.kids[0].id), true);
  assert.equal(h.pv.folded(h.view.map.nodes).find(node => node.id === h.kids[0].id).collapsed, !original, 'drawn folded the other way');
  assert.equal(!!stored.collapsed, original, 'the map itself is not changed');
  assert.equal(h.files(), before, 'nothing written');
  assert.equal(h.view.cardActionContext(stored).folded, !original, 'the menu names the fold the tab shows');
  await h.pv.select(h.root.id, null);
  assert.equal(h.pv.folded(h.view.map.nodes).find(node => node.id === h.kids[0].id).collapsed, original, 'back on the original the fold is gone, before any repaint');
});

// A tree whose cards are 100 high on the original; `onTab` shows a tab whose longer texts draw them 600 high.
async function shortThenTall(onTab) {
  const h = await tree();
  const draw = height => { h.view.mapCanvas.cardEls = new Map(h.view.map.nodes.map(node => [node.id, { offsetHeight: height, offsetWidth: 320 }])); };
  h.view.mapCanvas.zoomTier = 'normal';
  h.view.fit = () => {};
  draw(100);
  if (onTab) {
    await h.add();
    draw(600);
    await h.pv.afterPaint();
    h.view.render = () => h.pv.display(h.view.map.nodes);
  }
  // The harness runs writes at once; here they queue, so that `settled` waits for them.
  let queue = Promise.resolve();
  h.view.plugin.mutate = work => { const result = queue.then(work); queue = result.catch(() => {}); return result; };
  h.settled = () => h.view.plugin.mutate(async () => {});
  h.places = () => h.view.map.nodes.map(node => [node.x, node.y]);
  return h;
}

test('a direction or spacing chosen on a tab writes the very places it writes on the original', async () => {
  for (const patch of [{ spacing: 'spacious' }, { direction: 'down' }, { direction: 'left' }]) {
    const places = [];
    for (const onTab of [false, true]) {
      const h = await shortThenTall(onTab);
      h.view.layoutControls.setLayout(patch);
      await h.settled();
      assert.equal(h.view.cardFit.heights.assumedHeight(h.view.map.nodes[0].id), undefined);
      assert.ok(h.view.map.layout, 'the choice was written');
      places.push(h.places());
    }
    assert.deepEqual(plain(places[1]), plain(places[0]), JSON.stringify(patch));
  }
});

test('folding another tree, or giving a branch of it its own direction, writes the very places it writes on the original', async () => {
  const works = {
    fold: (h, other) => h.view.layoutControls.toggleCollapsed(other),
    branch: (h, other) => h.view.plugin.mutate(() => h.view.layoutControls.changeBranchLayout(h.view.map.nodes.find(node => node.parentId === other.id), 'down'))
  };
  for (const [name, run] of Object.entries(works)) {
    const places = [];
    for (const onTab of [false, true]) {
      const h = await shortThenTall(onTab);
      h.view.plugin.settings.autoTidyOnFold = true;
      const folder = h.kids[0].path.replace(/[^/]*$/, '');
      const at = { x: 0, y: 3000, collapsed: false };
      await h.view.mapWrite.mapChange(map => void map.nodes.push({ ...at, id: 'o', path: `${folder}o.md`, parentId: null }, { ...at, id: 'o1', path: `${folder}o1.md`, parentId: 'o', x: 360 }, { ...at, id: 'o2', path: `${folder}o2.md`, parentId: 'o1', x: 720 }));
      for (const id of ['o', 'o1', 'o2']) h.view.mapCanvas.cardEls.set(id, { offsetHeight: 100, offsetWidth: 320 });
      h.view.focusNode = () => {};
      await run(h, h.view.map.nodes.find(node => node.id === 'o'));
      await h.settled();
      assert.equal(h.view.cardFit.heights.assumedHeight(h.view.map.nodes[0].id), undefined);
      assert.ok(name === 'fold' ? h.view.map.nodes.find(node => node.id === 'o').collapsed : h.view.map.nodes.some(node => node.layout), `${name}: the choice was written`);
      places.push(h.places());
    }
    assert.deepEqual(plain(places[1]), plain(places[0]), name);
  }
});

test('a tree back on its original is laid out with the heights it has now, also while another tree keeps its tab', async () => {
  const h = await shortThenTall(true);
  // Another tree stays on a tab, so nothing else lets the kept heights go.
  h.view.render = () => {};
  h.pv.originals.set('elsewhere', 80);
  const heightThen = () => { let seen; h.pv.asOriginal(() => { seen = h.view.mapLayout.cardHeightOf(h.kids[0].id); }); return seen; };
  assert.equal(heightThen(), 100, 'on the tab: the height on the original');
  await h.pv.select(h.root.id, null);
  h.view.mapCanvas.cardEls.get(h.kids[0].id).offsetHeight = 300;
  assert.equal(heightThen(), 300);
  assert.deepEqual([...h.pv.originals.keys()], ['elsewhere']);
});

test('收合全部 and 展開到第 N 層 on a tab fold the picture only: Map.md stays byte for byte', async () => {
  const h = await shortThenTall(true);
  const before = h.files();
  const nodes = JSON.stringify(h.view.map.nodes);
  const root = () => h.pv.folded(h.view.map.nodes).find(node => node.id === h.root.id);
  for (const [levels, collapsed] of [[0, true], [1, false], [0, true], [null, false]]) {
    h.view.layoutControls.collapseTo(levels);
    await h.settled();
    assert.equal(!!root().collapsed, collapsed, `level ${levels}`);
  }
  assert.equal(h.files(), before);
  assert.equal(JSON.stringify(h.view.map.nodes), nodes);
  const other = [{ id: 'o', collapsed: false }, { id: 'o-child', parentId: 'o' }];
  assert.equal(h.pv.applyLevel(other, 0), true, 'a tree on its original is still written');
  assert.equal(other[0].collapsed, true);
});

test('the wiring: a tab freezes cards (no drag, no handles, no settle write), and the zone bar and the tab texts are drawn', () => {
  const view = read('experiences/visual-map/view.ts');
  assert.match(read('styles.css'), /\.vam-plain-held \.vam-card-resize, \.vam-plain-held \.vam-card-resize-y, \.vam-plain-held \.vam-card-resize-corner \{ display: none; \}/);
  assert.match(view, /plain: \(\) => this\.treeProof\.plain\b/);
  assert.match(read('experiences/visual-map/keyboard-nav.ts'), /this\.host\.plain\(\)\.display\(placed\)/);
  assert.match(read('experiences/visual-map/card-fit.ts'), /querySelector\?\.\("\.vam-plain-held"\)\) \{\s*this\.holdPainted\(\);\s*return;/);
  assert.match(read('experiences/visual-map/edge-layer.ts'), /this\.host\.plainTabBar\(\)\.paint\(zones\)/);
});

test('share and export read a tab in one place only: the export control asks the plain view, and nothing under sharing knows the plain keys', () => {
  const offenders = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.') || entry.name === 'tests') continue;
      const rel = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(rel);
      else if (/^(experiences\/sharing|.*export.*)\.ts$/.test(rel) || rel.startsWith('experiences/sharing')) {
        // The exported page has the tabs' texts and never how they were asked for: the control may ask what is shown, not read the notes or the settings.
        const known = rel === 'experiences/visual-map/map-export-control.ts' ? /plain-summary|plainTabs|readPlain|instruction/ : /plain-summary|plainTabs|readPlain|PlainView/;
        if (known.test(read(rel))) offenders.push(rel);
      }
    }
  };
  walk('experiences');
  assert.equal(offenders.length, 0, offenders.join());
});

test('an export of the picture is of the original: the tab is put away while the cards are read, then shown again as it was', async () => {
  const h = await tree();
  const tab = await h.add();
  const at = new Map([['x', { x: 1, y: 2 }]]);
  h.pv.positions = new Map(at);
  h.pv.folds.set(h.kids[0].id, true);
  h.view.render = () => h.pv.display(h.view.map.nodes);
  const seen = await h.pv.onOriginal(async () => [h.pv.any(), h.pv.holds(h.kids[0].id), h.pv.folded(h.view.map.nodes) === h.view.map.nodes]);
  assert.deepEqual(plain(seen), [false, false, true]);
  assert.deepEqual([h.pv.activeTab(h.root.id), h.pv.folds.get(h.kids[0].id), h.pv.positions.get('x')?.x], [tab.id, true, 1]);
  await assert.rejects(() => h.pv.onOriginal(async () => { throw new Error('no picture'); }), /no picture/);
  assert.equal(h.pv.activeTab(h.root.id), tab.id, 'a failed export shows the tab again too');
  const control = read('experiences/visual-map/map-export-control.ts');
  assert.match(control, /format === "md" \? work\(\) : this\.host\.plainView\(\)\.onOriginal\(work\)/);
  assert.match(control, /plainView\(\): Pick<PlainView, "onOriginal" \| "shownNow">;/, 'nothing else of the tabs is asked');
});

test('the map search looks through what the tab shows, and through the original again on the original', async () => {
  const h = await tree();
  const tab = await h.add();
  await h.view.treeProof.rewritePlain();
  await h.read();
  const version = h.pv.searchVersion();
  assert.match(h.pv.searchText(h.kids[0].id), /白話：原文[\s\S]*白話預覽/);
  await h.view.treeProof.tabSummary(h.kids[0]).save('我改的');
  await h.read();
  assert.match(h.pv.searchText(h.kids[0].id), /^我改的/);
  assert.notEqual(h.pv.searchVersion(), version);
  await h.pv.select(h.root.id, null);
  h.pv.display(h.view.map.nodes);
  assert.equal(h.pv.searchText(h.kids[0].id), undefined);
  assert.equal(tab.name, DRAFT.name);
});

test('changing the tab takes the open note of the selected card to that tab', async () => {
  const h = await tree();
  h.view.render = () => h.pv.display(h.view.map.nodes);
  h.view.selection.setSelected(h.kids[0].id);
  const tab = await h.add();
  await h.pv.select(h.root.id, null);
  assert.deepEqual(h.opened.map(([path, intent, id]) => [path, intent, id]), [[h.kids[0].path, 'follow', tab.id], [h.kids[0].path, 'follow', '']]);
});

test('only the cards on the tab being written say so', async () => {
  const h = await tree();
  const first = await h.add();
  const second = await h.add({ name: '寓言', instruction: '寫成寓言' });
  const { levels } = h.view.treeProof;
  const id = h.kids[0].id;
  const marks = [];
  h.view.treeProof.levels.plainRun.call = async request => {
    marks.push(levels.isWriting(id));
    await h.pv.select(h.root.id, first.id); h.pv.display(h.view.map.nodes);
    marks.push(levels.isWriting(id));
    await h.pv.select(h.root.id, null); h.pv.display(h.view.map.nodes);
    marks.push(levels.isWriting(id));
    await h.pv.select(h.root.id, second.id); h.pv.display(h.view.map.nodes);
    marks.push(levels.isWriting(id));
    return { texts: new Map(), rejected: new Map(), lacking: new Set(request.cards.map(card => card.id)) };
  };
  await h.view.treeProof.rewritePlain();
  assert.deepEqual(marks, [true, false, false, true]);
});

const SOURCES = fs.readdirSync(path.join(root, 'experiences/visual-map')).filter(file => file.endsWith('.ts'));

for (const { kind, question } of KINDS) test(`${kind}: the same cards give every tab the same fields, actions and messages, whatever its tone`, async () => {
  const tones = [{ name: '朋友', instruction: '像跟朋友聊天' }, { name: '寓言', instruction: '寫成一則寓言' }, { name: '自訂', instruction: '用法庭辯論講' }];
  const seen = [];
  for (const draft of tones) {
    const h = await tree({ children: 3, question });
    // Every material a card can have: both texts, only a summary, only a preview, and a content with a picture.
    const material = [{ summary: '有', autoPreview: '預覽' }, { summary: '只有摘要', autoPreview: '' }, { summary: '尚未形成結論', autoPreview: '只有預覽' }, { summary: '有', autoPreview: '預覽', detail: '內容 3%\n\n![[a.png]]' }];
    const cards = [h.root, ...h.kids];
    for (const [at, node] of cards.entries()) await h.repo.updateNote(node.path, material[at]);
    await h.sync();
    const step = load('core/steps/plain-language/step.ts', { obsidian });
    h.view.treeProof.levels.plainRun.call = async request => {
      h.calls.push(request);
      const mode = /寓言|辯論/.test(request.style) ? 'retell' : 'tone';
      return step.plainLanguageStep.parse(JSON.stringify({ mode, cards: request.cards.map((card, at) => ({ card: `n${at + 1}`, summary: '短版', preview: '完整版', content: card.content, invented: [], insufficient: false })) }), request);
    };
    const tab = await h.add(draft);
    const store = load('core/plain-language/note-store.ts', { obsidian });
    const fields = () => cards.map(node => {
      const raw = h.contents.get(node.path);
      const { source: _a, hash: _b, ...face } = store.readPlain(raw, tab.id) ?? {};
      return { face, body: store.readPlainDetail(raw, tab.id)?.text };
    });
    await h.view.treeProof.rewritePlain();
    const written = fields();
    const said = notices.at(-1);
    const sent = h.calls.length;
    await h.view.treeProof.rewritePlain();
    await h.read();
    const row = {
      written, said, again: h.calls.length - sent, saidAgain: notices.at(-1),
      shown: cards.map(node => [h.pv.summaryOf(node.id), h.pv.previewNote(node.id, { summary: '', preview: '' }).preview]),
      refused: cards.map(node => h.pv.refuses([node.id])),
      searched: cards.map(node => h.pv.searchText(node.id))
    };
    await h.pv.deleteTab(h.root.id, tab.id);
    row.left = cards.map(node => h.contents.get(node.path).includes(tab.id));
    seen.push(JSON.parse(JSON.stringify(row)));
  }
  assert.ok(seen[0].written.every(card => card.face.summary && card.face.preview), 'each card has a short and a full version');
  assert.equal(seen[0].again, 0);
  for (const row of seen.slice(1)) assert.deepEqual(row, seen[0]);
});

test('a rewrite writes the root too, and a question tree of its root alone; only a question tree is asked for no new figure', async () => {
  for (const { question } of KINDS) {
    const h = await tree({ question });
    await h.add();
    await h.view.treeProof.rewritePlain();
    assert.equal(h.calls[0].question, question ? true : undefined);
    assert.ok(h.calls.flatMap(call => call.cards.map(card => card.id)).includes(h.root.id), 'the root card is written');
  }
  const h = await tree({ children: 0, question: true });
  await h.add();
  await h.view.treeProof.rewritePlain();
  assert.deepEqual(plain(h.calls.flatMap(call => call.cards.map(card => card.id))), [h.root.id]);
});

test('on a question tree a figure the AI lists as made up is refused; on a knowledge tree it is kept', () => {
  const step = load('core/steps/plain-language/step.ts', { obsidian });
  const request = { style: '寫成一則寓言', language: 'zh-TW', cards: [{ id: 'a', title: 'T', summary: '成功率 30%', preview: '', content: '' }] };
  const reply = text => JSON.stringify({ mode: 'retell', cards: [{ card: 'n1', summary: text, preview: `${text}。`, content: '', invented: ['有個農夫種了 7 棵樹'], insufficient: false }] });
  const read = (text, question) => step.plainLanguageStep.parse(reply(text), { ...request, question });
  assert.equal(read('農夫種了 7 棵樹，三成活了下來', false).rejected.size, 0);
  assert.equal(read('農夫種了 7 棵樹，三成活了下來', true).rejected.size, 1);
  assert.equal(read('農夫種了樹，五年後三成活了下來', true).rejected.size, 1);
  assert.equal(read('農夫種了樹，三成活了下來', true).rejected.size, 0);
});

for (const { kind, question } of KINDS) test(`${kind}: a tab counts the cards whose original changed after they were written, until they are written again`, async () => {
  const h = await tree({ question });
  const tab = await h.add();
  await h.read();
  assert.equal(h.pv.outdated(h.root.id, tab).cards.length, 3, 'nothing is written yet: every card');
  await h.view.treeProof.rewritePlain();
  await h.read();
  assert.equal(h.pv.outdated(h.root.id, tab).cards.length, 0);
  await h.repo.updateNote(h.kids[0].path, { summary: '新的結論' });
  await h.repo.updateNote(h.kids[1].path, { previewSection: '新的預覽' });
  await h.sync();
  await h.read();
  assert.equal(h.pv.outdated(h.root.id, tab).cards.length, 2);
  await h.pv.select(h.root.id, null);
  await h.read();
  assert.equal(h.pv.outdated(h.root.id, tab).cards.length, 2, 'counted on the original too');
  await h.pv.select(h.root.id, tab.id);
  await h.view.treeProof.rewritePlain();
  await h.read();
  assert.equal(h.pv.outdated(h.root.id, tab).cards.length, 0);
});

test('only the step knows that a tone can retell: no other code of the tabs asks which kind it is', () => {
  const files = [...SOURCES.map(file => `experiences/visual-map/${file}`), ...fs.readdirSync(path.join(root, 'core/plain-language')).map(file => `core/plain-language/${file}`)];
  assert.deepEqual(files.filter(file => /["']retell["']|\bretold\b/.test(read(file))), []);
});

/**
 * Every method that writes the map, and why it cannot change a tree that stands on a tab. A new one fails the test below until it is
 * added here: give it the check (`offTab`, `onTab`), or name the door in front of it that has it.
 */
const WRITERS = {
  // It asks itself, before it writes.
  checks: ['canvas-item-edits:changeCanvasItems', 'canvas-item-edits:moveCanvasItem', 'image-actions:makeImageRoot', 'image-anchors:commitAnchor', 'knowledge-ref-layer:addKnowledgeRef', 'knowledge-ref-layer:moveKnowledgeRefBy', 'knowledge-ref-layer:removeKnowledgeRefById', 'outline-import-run:importOutlineIntoMap', 'summaries:changeSummaryRange', 'text-menu:promoteTextNode', 'text-node-layer:addTextNodeUnder', 'recently-removed:putBack', 'relation-lines:addRelation', 'relation-lines:removeRelation', 'title-suggest:resolveTitleSuggestion', 'topic-move:moveBranches', 'topic-move:writeTreeOrder', 'topic-properties:chooseTopicStyle', 'relation-editor:renderAnchorRelationEditor', 'relation-editor:renderRelationEditor'],
  // It writes a canvas item with changeCanvasItems, which asks.
  canvas: ['canvas-image-layer:renderNoteBar', 'canvas-image-layer:resizeCanvasItem', 'canvas-item-edits:removeAndSay', 'image-anchors:deleteAnchor', 'image-anchors:editAnchorDialog', 'image-anchors:enableAnchorDrag', 'relation-editor:openAnchorPick', 'relation-editor:renderAnchorRelationRow', 'summaries:renameBoundary', 'text-menu:openUnlinkMenu', 'text-node-layer:enableTextDrag', 'text-node-layer:finishLinking', 'text-node-layer:renderTextNodes', 'text-node-layer:resizeText', 'text-node-layer:saveTextItem'],
  // Its only doors ask: the card action table, whenEditing, the drop, the paste, the card settings window (opened by such an action).
  door: ['ai-lock-control:setAiLock', 'card-cover-layer:changeTopicCover', 'card-cover-layer:changeTopicCoverFrame', 'card-drag-drop:drop', 'card-resize:resizeCard', 'card-text-edit:paintCardNameEdit', 'card-text-edit:paintCardSummaryEdit', 'cross-map-paste:crossCutOf', 'cross-map-paste:transferAndAdd', 'cross-map-paste:transferToTopic', 'cross-map-paste:writeNewBranches', 'image-drop:attachCardImages', 'layout-controls:changeBranchLayout', 'merge-flow:mergeIntoNew', 'merge-flow:mergeIntoParent', 'summaries:addBoundary', 'summaries:saveSummaryItem', 'topic-create:addMany', 'topic-create:createNode', 'topic-links:changeTopicLinks', 'topic-move:shiftSiblingByKey', 'topic-properties:changeHypothesisLeaning', 'topic-properties:changeHypothesisStrength', 'topic-properties:changeSelectionSize', 'topic-properties:changeTopicKind', 'topic-properties:changeTopicMarker', 'topic-properties:changeTopicStyle', 'topic-properties:recolorTopics', 'topic-removal:relinkMissingNode', 'topic-removal:removeSelected', 'topic-removal:removeToUnassignedEntry'],
  // It asks its host's `held` right before each write, which holds a card on a tab (conclude-map.ts; tried in steps-parent-conclusions.cjs and steps-quick-points.cjs).
  held: ['parent-conclusions:save', 'quick-points:save'],
  // The map chat: chatTouchesTab asks before each action of a reply; letGo asks keptStands.
  chat: ['chat-action-writer:chatChangeAnchor', 'chat-action-writer:chatSetImageNote', 'chat-action-writer:chatChangeRelation', 'chat-action-writer:chatMoveAnchor', 'chat-action-writer:chatSetAppearance', 'chat-action-writer:chatSetTopicKind', 'chat-action-writer:write', 'chat-action-writer:letGo', 'chat-image-writes:writeCanvas', 'chat-reply-batch:flushChatMapBatch', 'chat-reply-layout:arrangeFolded', 'chat-reply-layout:clearOfPictures', 'chat-reply-layout:layOut', 'topic-move:chatMoveBefore', 'topic-move:chatReorderChildren', 'topic-move:moveTopic'],
  // It changes no tree: folds and places of the whole map, the tabs themselves, a new free item or a new tree of its own.
  noTree: ['image-drop:insertCanvasImages', 'layout-controls:collapseTo', 'layout-controls:runTidy', 'layout-controls:setFolded', 'layout-controls:setLayout', 'outline-import:now', 'plain-tab-steps:write', 'plain-tab-steps:takeOut', 'text-node-layer:addFreeText', 'topic-move:claimToCurrent', 'topic-removal:parkFile'],
  // It takes a picture book tree off the map: only knowledge and question trees have tabs (plain-tab-bar.ts leaves the book out).
  bookTree: ['book-tree-removal:removeBookTree'],
  // A run the user started on the original: it finishes, whatever is shown now.
  running: ['book-structure-port:createBookStructurePort', 'card-task-context:outputLanguageMemory', 'integrated-node:saveIntegratedNode', 'tree-alignment:queueSupportLines'],
  // The write itself, and the ports handed to the ones above.
  plumbing: ['chat-turns:constructor', 'chat-turns:imageWritesPorts', 'chat-turns:writerPorts', 'conclude-map:constructor', 'map-transaction:begin', 'map-transaction:editMap', 'map-write:changeStored', 'map-write:editNotes', 'map-write:followGrowth', 'map-write:mapChange', 'map-write:mapChangeSnapshots', 'map-write:noteChange', 'map-write:persist', 'view:cardContext', 'view:mergeFlow', 'view:relationEditorPorts', 'view:treeAlignment']
};
function mapWriters() {
  const found = new Map();
  for (const file of SOURCES) {
    let method = '';
    for (const line of read(`experiences/visual-map/${file}`).split('\n')) {
      const member = line.match(/^ {2}(?:(?:private|public|protected|readonly|static|async|get|set) )*(\w+)(?:<[^>]*>)?(?:\(| = )/);
      const fn = line.match(/^(?:export )?(?:async )?function (\w+)/);
      if (member && !/^ {2}(return|if|for)\b/.test(line)) method = member[1];
      if (fn) method = fn[1];
      const key = `${file.slice(0, -3)}:${method}`;
      if (!/^\s*(\*|\/\/)/.test(line)) found.set(key, `${found.get(key) ?? ''}${line}\n`);
    }
  }
  return new Map([...found].filter(([, body]) => body.split('\n').some(line => /\b(mapChange|mapChangeSnapshots|changeCanvasItems|beginMapTransaction|editMap|saveMap|noteChange|changeStored|editNotes)\(/.test(line) && !/\): (Promise|Transaction)/.test(line))));
}

test('every method that writes the map is known, with what keeps it off a tree that stands on a tab', () => {
  const writers = mapWriters();
  const known = Object.values(WRITERS).flat();
  assert.deepEqual([...writers.keys()].filter(key => !known.includes(key)), [], 'a new writer: give it the tab check and add it to WRITERS');
  assert.deepEqual(known.filter(key => !writers.has(key)), [], 'gone: take it out of WRITERS');
  const asks = /\b(offTab|onTab|refuses|summaryEntryCheck|titleSuggestionStale)\(/;
  for (const key of WRITERS.checks) {
    const file = read(`experiences/visual-map/${key.split(':')[0]}.ts`);
    assert.ok(asks.test(writers.get(key)) || (key.startsWith('relation-editor') && file.match(/offTab\(/g).length >= 3), key);
  }
  for (const key of WRITERS.canvas) assert.match(writers.get(key), /changeCanvasItems\(/, key);
  for (const key of WRITERS.canvas) assert.doesNotMatch(writers.get(key), /\b(mapChange|mapChangeSnapshots|beginMapTransaction)\(/, key);
});

for (const { kind, question } of KINDS) test(`${kind}: on a tab every way to change the tree leaves the files alone and says why; the same tree on its original, and another tree, are not stopped`, async () => {
  const h = await tree({ question });
  const { view } = h;
  const [a, b] = h.kids;
  const target = { closest: () => null };
  const key = (name, extra = {}) => ({ target, key: name, preventDefault() {}, stopPropagation() {}, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, repeat: false, ...extra });
  const doors = {
    'a card tool': () => view.whenEditing(() => assert.fail('it ran'), [a.id]),
    'drop on a card': () => view.topicMove.moveBranches([a], b),
    'outline, one down': () => view.topicMove.outlineMove(a.id, { shift: 1 }),
    'outline, into another': () => view.topicMove.outlineMove(a.id, { target: b.id, place: 'into' }),
    'copy to': () => view.crossMapPaste.copyBranches([a], b, {}),
    'title typing': () => view.cardTextEdit.startCardTitleEdit(a),
    'note style': () => view.topicProperties.chooseTopicStyle(a),
    'cut': () => view.mapClipboard.copyToClipboard({ preventDefault() {}, stopPropagation() {}, clipboardData: { setData() {} } }, 'cut'),
    'delete key': () => view.keyboardNav.cardKeyAction('remove', a, key('Delete'))(),
    'add key': () => view.keyboardNav.cardKeyAction('add-sibling', a, key('Enter', { shiftKey: true }))()
  };
  await h.add();
  h.view.selection.setSelected(a.id);
  for (const [name, open] of Object.entries(doors)) {
    const before = h.files();
    const said = notices.length;
    await open();
    assert.equal(h.files(), before, `${name} wrote`);
    assert.equal(notices.length, said + 1, `${name} says why, once`);
    assert.ok(['en', 'zh-TW'].some(language => translate(language, 'ui.card_action_off_plain_tab') === notices.at(-1)), name);
  }
  let ran = 0;
  view.whenEditing(() => ran++, ['a-card-of-another-tree']);
  await h.pv.select(h.root.id, null);
  h.pv.display(view.map.nodes);
  view.whenEditing(() => ran++, [a.id]);
  assert.equal(ran, 2);
});

test('map chat: every kind of action that names a card of a tab is refused; looking and picking are not; another tree is not touched by it', () => {
  const { chatTouchesTab } = load('experiences/visual-map/chat-action-writer.ts', { obsidian });
  const { MAP_CHAT_SCHEMA } = load('core/steps/map-chat/step.ts', { obsidian });
  const nodes = [{ id: 'on', path: 'Notes/on.md' }, { id: 'off', path: 'Notes/off.md' }];
  const run = { onTab: new Set(['on']), refs: new Map([['fresh', 'on']]) };
  const kinds = MAP_CHAT_SCHEMA.properties.actions.items.properties.kind.enum;
  assert.ok(kinds.length > 20);
  for (const kind of kinds) {
    const looks = kind === 'focus_topic' || kind === 'select_topics';
    for (const named of [{ nodeId: 'on' }, { parentId: 'on' }, { nodeIds: ['off', 'on'] }, { fromId: 'off', toId: 'on' }, { path: 'Notes/on.md' }, { parentId: 'new:fresh' }])
      assert.equal(chatTouchesTab({ kind, ...named }, run, nodes), !looks, `${kind} ${JSON.stringify(named)}`);
    assert.equal(chatTouchesTab({ kind, nodeId: 'off', title: 'on and off' }, run, nodes), false, kind);
    assert.equal(chatTouchesTab({ kind, nodeId: 'on' }, { ...run, onTab: new Set() }, nodes), false, kind);
  }
  assert.match(read('experiences/visual-map/chat-write-gate.ts'), /chatTouchesTab\(/);
});

test('folding a card still works on a tab: it is of the view', () => {
  const view = read('experiences/visual-map/view.ts');
  assert.equal(view.match(/toggleCollapsed\(node\)(;\s*\})?, \[\]\)/g)?.length, 2, 'the button and the key');
});

const ZONES = h => [{ rootId: h.root.id, kind: 'knowledge', rect: { x: 0, y: 0, w: 400, h: 200 } }];
/** The bookmark column as drawn after a look at the notes, and its update buttons. */
async function column(h) {
  const stage = element();
  h.view.treeProof.plainBar.mount(stage);
  await h.read();
  h.view.treeProof.plainBar.paint(ZONES(h));
  const bar = stage.querySelector('.vam-plain-bar');
  return { bar, updates: () => bar.querySelectorAll('button').filter(button => button.classList.contains('vam-plain-update')) };
}
const click = (button, event = {}) => { for (const fn of button.listeners.click) fn({ detail: 1, timeStamp: 10000, stopPropagation() {}, preventDefault() {}, ...event }); };
const text = button => button.children.map(child => child.textContent).join('');
const en = (key, ...args) => translate('en', key, ...args);

for (const { kind, question } of KINDS) test(`${kind}: a tab behind its original has 更新 N 張 above its name, the number ⋯ says, and one press writes those cards only`, async () => {
  const h = await tree({ children: 3, question });
  const tab = await h.add();
  const fresh = await column(h);
  assert.equal(text(fresh.updates()[0]), en('ui.plain_write_0', 4), 'nothing written yet: 改寫, not 更新');
  assert.match(fresh.updates()[0].attrs['aria-label'], new RegExp(en('ui.plain_write_cards_0', '.+')));
  // The third card has nothing to rewrite yet: it gets its text after the tab is written, as an added card does.
  await h.repo.updateNote(h.kids[2].path, { summary: '', autoPreview: '' });
  await h.sync();
  await h.view.treeProof.rewritePlain();
  assert.equal((await column(h)).updates().length, 0);
  // Two originals change and one card is new: the new one has no text in this tab yet.
  await h.repo.updateNote(h.kids[0].path, { summary: '新的結論' });
  await h.repo.updateNote(h.kids[1].path, { previewSection: '新的預覽' });
  await h.repo.updateNote(h.kids[2].path, { summary: '新卡的結論' });
  await h.sync();
  const stale = await column(h);
  const [update] = stale.updates();
  assert.equal(text(update), en('ui.plain_update_0', 3));
  assert.equal((await moreMenu(h)).titles[0], en('ui.plain_menu_rewrite_0', 3), 'the same number as ⋯');
  const titles = [h.kids[0], h.kids[1], h.kids[2]].map(node => h.view.notes.get(node.id).title).join(en('ui.list_separator'));
  assert.ok(update.attrs['aria-label'].includes(en('ui.plain_update_cards_0', titles)), update.attrs['aria-label']);
  const names = stale.bar.querySelectorAll('button');
  assert.equal(names[names.indexOf(update) + 1].attrs['aria-selected'], 'true', 'right above the name of its tab');
  // From the original: the press shows the tab and writes; a second press while it starts does nothing.
  await h.pv.select(h.root.id, null);
  const again = await column(h);
  const asked = h.calls.length, before = notices.length;
  const [button] = again.updates();
  click(button);
  click(button);
  await until(() => h.calls.length > asked && !h.view.treeProof.levels.plainRunning, 'the rewrite ends');
  assert.equal(h.pv.activeTab(h.root.id), tab.id);
  assert.deepEqual(h.calls.slice(asked).flatMap(request => request.cards.map(card => card.id)).sort(), [h.kids[0].id, h.kids[1].id, h.kids[2].id].sort());
  assert.ok(!notices.slice(before).includes(en('ui.research_all_already_running')));
  assert.equal((await column(h)).updates().length, 0);
});

test('the number leaves out what the user edited and what is locked, and keeps what a rewrite still owes', async () => {
  const h = await tree({ children: 3 });
  const tab = await h.add();
  await h.view.treeProof.rewritePlain();
  await h.view.treeProof.levels.plainRun.ownSummary({ path: h.kids[0].path, title: 'a' }, tab, '我自己寫的');
  for (const node of h.kids) await h.repo.updateNote(node.path, { summary: `改過 ${node.id}` });
  await h.repo.updateNote(h.kids[1].path, { aiLocked: true });
  await h.sync();
  const shown = await column(h);
  const expected = await h.view.treeProof.levels.plainPending(h.root.id, tab);
  assert.equal(text(shown.updates()[0]), en('ui.plain_update_0', expected));
  await h.view.treeProof.rewritePlain();
  // A 重新改寫 that is stopped leaves cards that look up to date and are still owed.
  h.view.treeProof.levels.plainRun.call = (_request, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('stopped'))));
  const run = h.view.treeProof.rewritePlain([h.root.id], true);
  await until(() => h.view.treeProof.levels.plainRunning, 'it runs');
  assert.equal((await column(h)).updates().length, 0, 'no button on any bookmark while a rewrite runs');
  h.view.researchAll.stopResearchAll();
  await run;
  const left = await h.view.treeProof.levels.plainPending(h.root.id, tab);
  assert.ok(left);
  assert.equal(text((await column(h)).updates()[0]), en('ui.plain_update_0', left));
});

test('no button where the map cannot be changed, and more than five names end in 等 N 張', async () => {
  const h = await tree({ children: 6 });
  await h.add();
  const [button] = (await column(h)).updates();
  assert.ok(button.attrs['aria-label'].includes(en('ui.plain_cards_more_0_1', '', 7).trim().slice(-8)), button.attrs['aria-label']);
  h.view.treeProof.plainBar.host.editable = () => false;
  assert.equal((await column(h)).updates().length, 0);
});

test('with six tabs a changed original reads that one note and repaints the bookmarks, not the map', async () => {
  // Six tabs: two trees of three, the most a tree has.
  const h = await tree({ children: 6 });
  const second = h.view.map.nodes.find(node => node.id === h.kids[3].id);
  second.parentId = null;
  for (const kid of h.kids.slice(4)) h.view.map.nodes.find(node => node.id === kid.id).parentId = second.id;
  await h.repo.saveMap(MAP, h.view.map);
  for (const name of ['A', 'B', 'C'])
    for (const root of [h.root.id, second.id]) {
      await h.pv.addTab(root, { name, instruction: name });
      h.pv.display(h.view.map.nodes);
      await h.view.treeProof.rewritePlain([root]);
    }
  assert.deepEqual([h.root.id, second.id].map(root => h.pv.tabsOf(root).length), [3, 3]);
  for (const root of [h.root.id, second.id]) await h.pv.select(root, null);
  let stamp = 0;
  const stamps = new Map();
  for (const node of h.view.map.nodes) {
    const file = h.app.vault.getAbstractFileByPath(node.path);
    file.stat = { mtime: ++stamp, size: 1 };
    stamps.set(node.path, file.stat);
  }
  await h.pv.afterPaint();
  let renders = 0;
  h.view.render = () => void renders++;
  const stage = element();
  h.view.treeProof.plainBar.mount(stage);
  h.view.treeProof.plainBar.paint(ZONES(h));
  const reads = [];
  const read = h.app.vault.read;
  h.app.vault.read = async file => { reads.push(file.path); return read.call(h.app.vault, file); };
  await h.repo.updateNote(h.kids[0].path, { summary: '新的結論' });
  h.app.vault.getAbstractFileByPath(h.kids[0].path).stat = { mtime: ++stamp, size: 2 };
  reads.length = 0;
  await h.pv.afterPaint();
  h.app.vault.read = read;
  assert.deepEqual(reads, [h.kids[0].path], 'one read for the one note that changed, however many tabs');
  assert.equal(renders, 0);
  const updates = stage.querySelector('.vam-plain-bar').querySelectorAll('button').filter(button => button.classList.contains('vam-plain-update'));
  assert.deepEqual(updates.map(text), Array(3).fill(en('ui.plain_update_0', 1)), 'the tabs of the tree that changed, and only of that one');
});

test('a press that only opens a collapsed strip starts nothing; the keyboard and a hovered one do', async () => {
  const h = await tree();
  await h.add();
  const { bar, updates } = await column(h);
  const fire = (name, event) => { for (const fn of bar.listeners[name] ?? []) fn({ stopPropagation() {}, preventDefault() {}, ...event }); };
  bar.addClass('is-narrow');
  fire('pointerenter', { timeStamp: 1000 });
  let started = 0;
  h.view.treeProof.plainBar.host.rewrite = () => void started++;
  click(updates()[0], { timeStamp: 1100 });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(started, 0);
  click(updates()[0], { timeStamp: 1600 });
  await until(() => started === 1, 'after the column has opened');
  click(updates()[0], { detail: 0, timeStamp: 1100 });
  await until(() => started === 2, 'Enter or Space');
});

test('with another tree right beside, the bookmarks are a thin strip; with none, as before', () => {
  const size = { width: 42, height: 120 }, area = { width: 1000, height: 600 };
  const left = { left: 100, top: 100, right: 400, bottom: 400 }, right = { left: 414, top: 100, right: 700, bottom: 400 };
  const [a, b] = marks.placeMarks([left, right], [size, size], area, []);
  assert.equal(a.narrow, true);
  assert.equal(b.narrow, undefined);
  assert.equal(marks.placeMarks([left], [size], area, [])[0].narrow, undefined);
  assert.equal(marks.placeMarks([left, { ...right, left: 460 }], [size, size], area, [])[0].narrow, undefined);
});

// Counts, not times: what an everyday action reads and paints must not grow with the map or its tabs.
test('adding a card reads the notes it is linked with, not every card of the map', async () => {
  const h = await tree({ children: 6 });
  h.view.plugin.rebuildDerivedData = scope => h.repo.rebuildDerivedData(scope);
  await h.repo.rebuildDerivedData('all');
  const opened = new Set();
  for (const method of ['read', 'cachedRead']) {
    const real = h.app.vault[method];
    h.app.vault[method] = async file => { if (file.path.includes('/Notes/')) opened.add(file.path); return real.call(h.app.vault, file); };
  }
  await h.view.topicCreate.addNode(h.view.map.nodes.find(node => node.id === h.kids[0].id));
  const added = h.view.map.nodes.at(-1);
  assert.equal(added.parentId, h.kids[0].id);
  assert.deepEqual([...opened].sort(), [h.kids[0].path, added.path].sort());
  assert.match(await h.app.vault.read(h.app.vault.getAbstractFileByPath(h.kids[0].path)), new RegExp(added.path.split('/').pop().replace(/\.md$/, '')), 'its parent lists it');
});

// A tree on a tab whose cards are drawn; `paints` counts what `work` and the looks after it paint.
async function drawn() {
  const h = await tree();
  await h.add();
  await h.view.treeProof.rewritePlain();
  h.view.mapCanvas.zoomTier = 'normal';
  // A card under a folded one is not drawn: it has no height.
  const cards = () => {
    const nodes = h.pv.folded(h.view.map.nodes), shut = new Set(nodes.filter(node => node.collapsed).map(node => node.id));
    return new Map(nodes.filter(node => !shut.has(node.parentId)).map(node => [node.id, { offsetHeight: node.collapsed ? 640 : 600, offsetWidth: 320 }]));
  };
  let renders = 0;
  h.view.render = () => { renders++; h.pv.display(h.view.map.nodes); h.view.mapCanvas.cardEls = cards(); };
  h.view.render();
  await h.pv.afterPaint();
  await h.pv.afterPaint();
  h.paints = async work => {
    renders = 0;
    await work();
    for (let seen = -1; seen !== renders; ) { seen = renders; await h.pv.afterPaint(); }
    return renders;
  };
  return h;
}

test('folding and unfolding a card on a tab paints once each', async () => {
  const h = await drawn();
  assert.equal(await h.paints(() => h.pv.toggleFold(h.root.id)), 1, 'fold');
  assert.equal(await h.paints(() => h.pv.toggleFold(h.root.id)), 1, 'unfold');
  assert.equal(await h.paints(() => h.pv.toggleFold(h.root.id)), 1, 'fold again, with the folded height known');
});

test('a card with no text of the tab yet brings no paint of its own for that', async () => {
  const h = await drawn();
  const node = await h.repo.createNote('新卡', 'model-a', h.view.map, h.view.path, 'workspace');
  node.parentId = h.root.id;
  h.view.map.nodes.push(node);
  // One paint of the change, one for the places now that the card has a height.
  assert.ok((await h.paints(() => h.view.render())) <= 2);
});

// A change reads only the notes it alters; afterwards every note must still be what a rebuild of all of them would leave.
async function family() {
  const h = await tree({ children: 3 });
  h.view.plugin.rebuildDerivedData = (scope, repo = h.repo) => repo.rebuildDerivedData(Array.isArray(scope) ? { roots: [], paths: scope } : scope);
  await h.repo.rebuildDerivedData('all');
  const [a, b, c] = h.kids;
  await h.view.topicCreate.addNode(h.view.map.nodes.find(node => node.id === a.id));
  h.under = h.view.map.nodes.at(-1).id; // a grandchild under the first child
  h.node = id => h.view.map.nodes.find(node => node.id === id);
  h.right = async step => {
    const notes = () => [...h.contents].filter(([file]) => file.includes('/Notes/') || file.includes('/Unassigned/')).sort();
    const left = notes();
    await h.repo.rebuildDerivedData('all');
    assert.deepEqual(notes(), left, `${step}: a reference was left stale`);
  };
  Object.assign(h, { a, b, c });
  return h;
}

test('references stay right: a branch with a child under it moves, and the move is undone and redone', async () => {
  const h = await family();
  await h.view.mapWrite.mapChange(map => { map.nodes.find(node => node.id === h.a.id).parentId = h.b.id; });
  await h.right('move');
  await h.view.historyTravel.travel(false);
  assert.equal(h.node(h.a.id).parentId, h.root.id);
  await h.right('undo');
  await h.view.historyTravel.travel(true);
  assert.equal(h.node(h.a.id).parentId, h.b.id);
  await h.right('redo');
});

test('references stay right: a card with a child is taken off, and put back by undo', async () => {
  const h = await family();
  await h.view.mapWrite.mapChange(map => {
    map.nodes.find(node => node.id === h.under).parentId = h.root.id;
    map.nodes = map.nodes.filter(node => node.id !== h.a.id);
  });
  assert.equal(h.node(h.a.id), undefined);
  await h.view.mapWrite.mapChange(map => { map.nodes.find(node => node.id === h.under).parentId = h.c.id; });
  await h.right('a card moved after one was taken off');
  await h.view.topicRemoval.removeToUnassigned(h.node(h.c.id), false);
  await h.right('delete');
  await h.view.historyTravel.travel(false);
  assert.ok(h.node(h.c.id));
  await h.right('undo of a delete');
});

test('references stay right: a change that gives a card a new note name reaches its parent and its child', async () => {
  const h = await family();
  const to = await h.repo.renameNote(h.node(h.a.id).path, '改過的名字');
  await h.view.mapWrite.mapChange(map => { map.nodes.find(node => node.id === h.a.id).path = to; });
  await h.right('rename');
});
