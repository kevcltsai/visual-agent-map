const assert = require('node:assert/strict');
const { nodeFsAdapter } = require('../support-fs-adapter.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, integrationTest, root, load, core, layout, node, map, plain, tree, TFolder, obsidian, DEFAULT_SETTINGS, fixture, createIntegratedNode, topicNote, oldManualModel } = require('../support.cjs');
integrationTest('repository: unload after a vault process is queued refuses the callback without changing the note', async () => {
  const { repo, app, contents } = fixture('en');
  const n = await topicNote(repo);
  const original = contents.get(n.path);
  let entered, release;
  const started = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const process = app.vault.process;
  app.vault.process = async (file, change) => {
    entered();
    await gate;
    return process(file, change);
  };
  const writing = repo.updateNote(n.path, { summary: 'late result' });
  const rejected = assert.rejects(writing);
  await started;
  repo.dispose();
  release();
  await rejected;
  assert.equal(contents.get(n.path), original);
});

integrationTest('B viewport debounce: a viewport write started before unload lands; a note write held at the same moment is still refused', async () => {
  const { repo, app, contents } = fixture('en');
  const n = await topicNote(repo);
  const mapPath = await repo.createMap('Viewport map');
  const original = contents.get(n.path);
  let entered = 0, release;
  const bothHeld = new Promise(resolve => { release = resolve; });
  let ready;
  const started = new Promise(resolve => { ready = resolve; });
  const process = app.vault.process;
  let derived;
  app.vault.process = async (file, change) => {
    if (++entered === 2) ready();
    await bothHeld;
    // Work set off from inside the viewport write (like a modify handler) after dispose must not ride on its exemption.
    if (file.path === mapPath && !derived) derived = assert.rejects(repo.updateNote(n.path, { summary: 'set off by the viewport write' }));
    return process(file, change);
  };
  const viewport = repo.updateViewport(mapPath, { x: 11, y: 22, zoom: 1.75 });
  const note = assert.rejects(repo.updateNote(n.path, { summary: 'late result' }));
  await started;
  repo.dispose();
  release();
  await viewport;
  await note;
  assert.ok(derived, 'the viewport write set off a second write');
  await derived;
  assert.equal(contents.get(n.path), original, 'the other writes are refused after dispose');
  const saved = (await repo.readMap(mapPath)).viewport;
  assert.deepEqual({ ...saved }, { x: 11, y: 22, zoom: 1.75 }, 'the last viewport is not lost');
  await assert.rejects(repo.updateViewport(mapPath, { x: 0, y: 0, zoom: 1 }), 'a viewport write started after dispose is refused');
});

integrationTest('repository write recovery wraps both existing topic notes and Map.md through Vault.process', async () => {
  const { repo, app, contents } = fixture('en');
  const n = await topicNote(repo, 'Protected');
  const mapPath = await repo.createMap('Protected map');
  const { Repository } = load('repository.ts', { obsidian });
  const { VaultWriteRecovery } = load('core/vault-write-recovery.ts');
  const saved = new Map(), dirs = new Set(), pending = [];
  const adapter = {
    exists: async p => saved.has(p) || dirs.has(p),
    mkdir: async p => { dirs.add(p); },
    read: async p => saved.get(p),
    write: async (p, value) => { saved.set(p, value); },
    rename: async (from, to) => { saved.set(to, saved.get(from)); saved.delete(from); },
    remove: async p => { saved.delete(p); },
    list: async () => ({ files: [...saved.keys()] })
  };
  const recovery = new VaultWriteRecovery(adapter, 'plugin/write-recovery', p => pending.push(p));
  const protectedRepo = new Repository(app, repo.settings, recovery);
  const before = new Map([[n.path, contents.get(n.path)], [mapPath, contents.get(mapPath)]]);
  const process = app.vault.process;
  app.vault.process = async (file, change) => process(file, current => {
    const next = change(current);
    assert.ok([...saved.values()].some(value => {
      const record = JSON.parse(value);
      return record.path === file.path && record.content === before.get(file.path);
    }), 'a verified preimage exists at the source callback');
    return next;
  });
  await protectedRepo.updateNote(n.path, { summary: 'Updated' });
  await protectedRepo.updateMap(mapPath, current => { current.title = 'Updated map'; });
  assert.equal(saved.size, 0);
  assert.equal(pending.length, 0);
});
integrationTest('repository write recovery saves unsaved typing in an open editor before the snapshot, so the write keeps it', async () => {
  const { repo, app, contents } = fixture('en');
  const n = await topicNote(repo, 'Typing');
  const { Repository } = load('repository.ts', { obsidian });
  const { VaultWriteRecovery } = load('core/vault-write-recovery.ts');
  const saved = new Map(), dirs = new Set();
  const adapter = {
    exists: async p => saved.has(p) || dirs.has(p), mkdir: async p => { dirs.add(p); }, read: async p => saved.get(p),
    write: async (p, value) => { saved.set(p, value); }, rename: async (from, to) => { saved.set(to, saved.get(from)); saved.delete(from); },
    remove: async p => { saved.delete(p); }, list: async () => ({ files: [...saved.keys()] })
  };
  const file = app.vault.getAbstractFileByPath(n.path);
  let buffer = contents.get(n.path) + 'typed but unsaved\n', saves = 0;
  const view = { file, getViewData: () => buffer, save: async () => { saves++; contents.set(n.path, buffer); } };
  app.workspace = { ...(app.workspace ?? {}), getLeavesOfType: type => (type === 'markdown' ? [{ view }] : []) };
  const protectedRepo = new Repository(app, repo.settings, new VaultWriteRecovery(adapter, 'plugin/write-recovery', () => {}));
  await protectedRepo.updateNote(n.path, { summary: 'Updated' });
  assert.equal(saves, 1);
  assert.match(contents.get(n.path), /typed but unsaved/);
  assert.match(contents.get(n.path), /Updated/);
  buffer = contents.get(n.path);
  await protectedRepo.updateNote(n.path, { summary: 'Again' });
  assert.equal(saves, 1, 'a clean editor is not saved again');
});
integrationTest('editing note fields preserves latest AI detail and unrelated frontmatter', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo);
  contents.set(n.path, contents.get(n.path).replace('---\n', '---\ncustom: retain me\n'));
  await repo.updateNote(n.path, { detail: '## Nested heading\n\nAI result with $& and ```code```', newFindings: 'Fresh research', status: 'review' });
  await repo.updateNote(n.path, { title: '修改標題', prompt: 'A task with $&' });
  const result = await repo.readNote(n.path);
  assert.equal(result.detail, '## Nested heading\n\nAI result with $& and ```code```'); assert.equal(result.prompt, 'A task with $&'); assert.equal(result.status, 'completed');
  assert.equal(result.newFindings, 'Fresh research');
  assert.match(contents.get(n.path), /## 進行中的發現\n\nFresh research/, 'a note made with the zh-TW interface has zh-TW headings (C8)');
  assert.match(contents.get(n.path), /custom: retain me/);
});
integrationTest('local research mode persists; a missing or unrecognised research-mode reads as Quick, an explicit research stays Standard; a stored research-depth line is ignored on read and left as it is on write', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo);
  const original = await repo.readNote(n.path);
  assert.equal(original.researchMode, 'local', 'a missing research-mode reads as Quick');
  contents.set(n.path, contents.get(n.path).replace('---\n', '---\nresearch-mode: deep\n'));
  assert.equal((await repo.readNote(n.path)).researchMode, 'local', 'an unrecognised research-mode reads as Quick');
  contents.set(n.path, contents.get(n.path).replace('research-mode: deep\n', 'research-mode: research\n'));
  assert.equal((await repo.readNote(n.path)).researchMode, 'research', 'an explicit research stays Standard');
  contents.set(n.path, contents.get(n.path).replace('research-mode: research\n', ''));
  assert.equal('researchDepth' in original, false, 'the note has no depth any more');
  assert.equal(original.visualMode, 'auto');
  contents.set(n.path, contents.get(n.path).replace('---\n', '---\nresearch-depth: deep\n'));
  assert.equal('researchDepth' in (await repo.readNote(n.path)), false, 'research-depth is not read');
  await repo.updateNote(n.path, { researchMode: 'local', visualMode: 'off' });
  const updated = await repo.readNote(n.path);
  assert.equal(updated.researchMode, 'local');
  assert.equal(updated.visualMode, 'off');
  assert.match(contents.get(n.path), /research-depth: deep/, 'the old line is neither rewritten nor deleted');
  assert.match(contents.get(n.path), /research-mode: local/);
  await repo.updateNote(n.path, { researchDepth: 'fast' });
  assert.match(contents.get(n.path), /research-depth: deep/, 'a patch can no longer write the depth');
  await repo.updateNote(n.path, { researchMode: 'research' });
  assert.equal((await repo.readNote(n.path)).researchMode, 'research');
});
integrationTest('a new topic note stores research-mode only when its creator asks for it (Quick = local)', async () => {
  const { repo, contents } = fixture();
  const mapPath = await repo.createMap('Modes'), map = await repo.readMap(mapPath);
  const quick = await repo.createNote('Quick topic', 'model-a', map, mapPath, 'workspace', { researchMode: 'local' });
  const plain_ = await repo.createNote('Plain topic', 'model-a', map, mapPath, 'workspace');
  assert.match(contents.get(quick.path), /research-mode: local/);
  assert.doesNotMatch(contents.get(plain_.path), /research-mode/, 'integration, merge and sample notes write nothing');
  assert.equal((await repo.readNote(quick.path, map)).researchMode, 'local');
  assert.equal((await repo.readNote(plain_.path, map)).researchMode, 'local', 'missing = Quick (D-2026-10-273)');
  for (const key of ['research-depth']) assert.doesNotMatch(contents.get(quick.path) + contents.get(plain_.path), new RegExp(key));
});
integrationTest('current summary is editable in the Markdown body', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo, 'Editable summary');
  assert.match(contents.get(n.path), /## 目前摘要\n\n尚未形成結論/);
  await repo.updateNote(n.path, { summary: 'AI conclusion that can be edited' });
  assert.match(contents.get(n.path), /summary: AI conclusion that can be edited/);
  assert.match(contents.get(n.path), /## 目前摘要\n\nAI conclusion that can be edited/);
  contents.set(n.path, contents.get(n.path).replace('## 目前摘要\n\nAI conclusion that can be edited', '## 目前摘要\n\nUser-edited conclusion'));
  assert.equal((await repo.readNote(n.path)).summary, 'User-edited conclusion');
});
integrationTest('English notes use English preview, pending summary, and managed reference labels', async () => {
  const { repo, app, contents } = fixture('en');
  const mapPath = await repo.createMap('Travel'), map = await repo.readMap(mapPath);
  assert.match(contents.get(mapPath), /This file stores the mind map structure/);
  assert.doesNotMatch(contents.get(mapPath), /此檔案保存心智圖結構/);
  const note = await repo.createNote('Route', 'model-a', map, mapPath, 'workspace');
  map.nodes.push(note); await repo.saveMap(mapPath, map); await repo.rebuildDerivedData();
  let markdown = contents.get(note.path);
  assert.match(markdown, /## Current Summary\n\nNo conclusion yet/);
  assert.doesNotMatch(markdown, /\[!info\]- Preview|## Preview/, 'an empty (placeholder) Preview is not written');
  assert.match(markdown, /- Topic: \[\[/);
  assert.match(markdown, /- Mind map: \[\[/);
  assert.doesNotMatch(markdown, /尚未形成結論|## 預覽|所屬主題|所屬心智圖/);
  await repo.updateNote(note.path, { sourcePaths: ['Source.md'], detail: 'English detail' });
  markdown = contents.get(note.path);
  assert.match(markdown, /- Source topic: \[\[Source\]\]/);
  assert.equal((await repo.readNote(note.path)).preview, '');
  await repo.updateNote(note.path, { summary: 'English conclusion' });
  assert.equal((await repo.readNote(note.path)).preview, 'English conclusion');
  assert.match(contents.get(note.path), /> \[!info\]- Preview\n> English conclusion/);
  const copy = await repo.duplicateNote(note.path, map, mapPath);
  assert.match(copy.path, /Route copy\.md$/);
  assert.throws(() => repo.file('Missing.md'), /File not found/);
});
integrationTest('a language switch never relabels an existing note: writes and rebuilds keep its scaffolding language; new notes use the UI language', async () => {
  const { repo, app, contents } = fixture();
  const mapPath = await repo.createMap('Travel'), map = await repo.readMap(mapPath);
  const note = await repo.createNote('Route', 'model-a', map, mapPath, 'workspace');
  map.nodes.push(note); await repo.saveMap(mapPath, map); await repo.rebuildDerivedData();
  await repo.updateNote(note.path, { detail: 'Keep detail', sourcePaths: ['Source.md'] });
  const beforeSwitch = contents.get(note.path);
  repo.settings.language = 'en';
  assert.equal(contents.get(note.path), beforeSwitch);
  await repo.updateNote(note.path, { summary: '' });
  let markdown = contents.get(note.path);
  assert.doesNotMatch(markdown, /\[!info\]- (預覽|Preview)/, 'an empty (placeholder) Preview is not written');
  assert.match(markdown, /## 目前摘要\n\n尚未形成結論/, 'the headings stay in the language the note was written in');
  assert.match(markdown, /- 所屬主題：\[\[/);
  assert.match(markdown, /- 來源議題：\[\[Source\]\]/);
  assert.match(markdown, /Keep detail/);
  assert.doesNotMatch(markdown, /## Preview|No conclusion yet|- Topic:|Source topic/);
  await repo.updateNote(note.path, { preview: 'My own preview' });
  await repo.rebuildDerivedData();
  markdown = contents.get(note.path);
  assert.match(markdown, /> \[!info\]- 預覽\n> My own preview/);
  assert.match(markdown, /- 所屬主題：\[\[/);
  assert.doesNotMatch(markdown, /## Preview|\[!info\]- Preview|No conclusion yet|- Topic:/);
  assert.equal((await repo.readNote(note.path)).preview, 'My own preview');
  const fresh = await repo.createNote('Fresh', 'model-a', map, mapPath, 'workspace');
  map.nodes.push(fresh); await repo.saveMap(mapPath, map); await repo.rebuildDerivedData();
  assert.doesNotMatch(contents.get(fresh.path), /預覽|尚未形成結論|目前摘要|詳細內容/, 'a new note uses the current UI language');
  assert.match(contents.get(fresh.path), /## Current Summary\n/);
  assert.match(contents.get(fresh.path), /- Topic: \[\[/);
  const bare = 'Agent Workspace/Unfiled/Bare.md';
  await repo.folder('Agent Workspace/Unfiled');
  const bareContent = '---\nagent-map-node: true\nnode-id: bare\ntitle: Bare\n---\n# Bare\n';
  contents.set(bare, bareContent); await app.vault.create(bare, bareContent);
  await repo.rebuildDerivedData();
  assert.match(contents.get(bare), /## Current Summary\n\nNo conclusion yet/, 'a note with no derived labels uses the current UI language');
});
integrationTest('editing a note heading updates its card title and survives later note writes', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo, '新的子卡片');
  contents.set(n.path, contents.get(n.path).replace('# 新的子卡片', '# 要如何推廣VAM'));
  assert.equal((await repo.readNote(n.path)).title, '要如何推廣VAM');
  await repo.updateNote(n.path, { summary: '新的摘要' });
  assert.equal((await repo.readNote(n.path)).title, '要如何推廣VAM');
  assert.match(contents.get(n.path), /title: 要如何推廣VAM/);
  assert.match(contents.get(n.path), /^# 要如何推廣VAM$/m);
  await repo.rebuildDerivedData();
  assert.equal((await repo.readNote(n.path)).title, '要如何推廣VAM');
});
integrationTest('visual references are stored inside the editable Detail section', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo, 'Outfit');
  await repo.updateNote(n.path, { visualReferences: '### Navy + Beige\n\n![Navy + Beige](https://example.com/outfit.jpg)\n\n來源：https://example.com/page\n配色：navy / beige' });
  let note = await repo.readNote(n.path);
  assert.equal(note.visualReferences, '');
  assert.match(note.detail, /\*\*Navy \+ Beige\*\*/);
  assert.doesNotMatch(note.detail, /### 視覺參考/);
  assert.doesNotMatch(contents.get(n.path), /## Visual References/);
  await repo.updateNote(n.path, { visualReferences: '' });
  note = await repo.readNote(n.path);
  assert.equal(note.visualReferences, '');
  assert.doesNotMatch(contents.get(n.path), /## Visual References/);
});
integrationTest('reference rebuild keeps a note edit made after the rebuild read the note', async () => {
  const { repo, contents, app } = fixture(); const n = await topicNote(repo);
  await repo.createMap('Map A', [n]);
  const process = app.vault.process;
  let edited = false;
  app.vault.process = async (file, change) => {
    if (file.path === n.path && !edited) {
      edited = true;
      contents.set(n.path, `${contents.get(n.path)}\n\nEdited while references were rebuilding`);
    }
    return process(file, change);
  };
  await repo.rebuildDerivedData();
  assert.equal(edited, true);
  assert.match(contents.get(n.path), /Edited while references were rebuilding/);
  assert.match(contents.get(n.path), /agent-map-references:/);
});
integrationTest('node presentation repair keeps a note edit made after the check', async () => {
  const { repo, contents, app } = fixture(); const n = await topicNote(repo);
  contents.set(n.path, contents.get(n.path).replace(/^cssclasses:\n(  - .*\n)+/m, ''));
  const process = app.vault.process;
  app.vault.process = async (file, change) => {
    contents.set(file.path, `${contents.get(file.path)}\n\nLate edit`);
    return process(file, change);
  };
  await repo.ensureNodePresentation();
  assert.match(contents.get(n.path), /Late edit/);
  assert.match(contents.get(n.path), /cssclasses:/);
});
integrationTest('managed references stay outside Detail and preserve user-authored content', async () => {
  const { repo, contents, app } = fixture(); const n = await topicNote(repo);
  const mapPath = await repo.createMap('Map A', [n]);
  await repo.rebuildDerivedData();
  let text = contents.get(n.path);
  assert.match(text, /visual-agent-map:references:start/);
  assert.match(text, /## 關聯連結/);
  assert.match(text, /agent-map-references:/);
  assert.doesNotMatch((await repo.readNote(n.path)).detail, /關聯議題/);
  text = text.replace('<!-- visual-agent-map:detail:end -->', '<!-- visual-agent-map:detail:end -->\n\n## User notes\n\nUser content'); contents.set(n.path, text);
  await repo.updateNote(n.path, { detail: 'New detail' }); await repo.rebuildDerivedData();
  assert.match(contents.get(n.path), /User content/); assert.equal((await repo.readNote(n.path)).detail, 'New detail');
  assert.ok(app.vault.getAbstractFileByPath(mapPath));
});
integrationTest('user paragraphs after the references block stay byte-identical and outside Preview on rebuild', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo);
  await repo.createMap('Map A', [n]);
  await repo.rebuildDerivedData();
  const trailing = 'My own paragraph after references.\n\n- my list item\n\nLast **user** line.';
  contents.set(n.path, `${contents.get(n.path).trimEnd()}\n\n${trailing}\n`);
  await repo.rebuildDerivedData();
  const text = contents.get(n.path);
  assert.ok(text.includes(trailing), text);
  assert.doesNotMatch(text, /^> .*My own paragraph/m);
  await repo.rebuildDerivedData();
  assert.equal(contents.get(n.path), text);
});
integrationTest('a note cannot belong to two maps', async () => {
  const { repo } = fixture(); const n = await topicNote(repo, 'shared');
  await repo.createMap('One', [n]); await repo.createMap('Two', [n]);
  await assert.rejects(() => repo.rebuildDerivedData(), /同時出現在兩張心智圖/);
});
// storage-data.md:60 (ownership is never guessed) and :61 (old orphans stay in place): a node taken off Map.md by
// saveMap alone, outside Unassigned/ and Archive/, keeps its note byte-identical. Decision 2026-11-29 assertion flip (consultant).
integrationTest('removing a node from Map.md keeps the note and its agent-map-id byte-identical', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo, 'kept'); const mapPath = await repo.createMap('One', [n]);
  await repo.rebuildDerivedData(); const mapDoc = await repo.readMap(mapPath); const before = contents.get(n.path); mapDoc.nodes = []; await repo.saveMap(mapPath, mapDoc); await repo.rebuildDerivedData();
  assert.equal((await repo.readNote(n.path)).mapId, mapDoc.id); assert.equal(contents.get(n.path), before);
});
// DELIVERY_V3_3.md:152: the UI delete path parks the note in Unassigned/ and rewrites it to the unassigned form.
integrationTest('the UI delete path moves the note to Unassigned/ and writes unassigned references', async () => {
  const { repo, app, contents } = fixture(), path = await repo.createMap('Delete', []), mapDoc = await repo.readMap(path);
  const leaf = await repo.createNote('Leaf', 'a', mapDoc, path, 'workspace'); mapDoc.nodes.push(leaf); await repo.saveMap(path, mapDoc);
  let pending = Promise.resolve();
  const plugin = { abortChartJobs: () => {}, addChartsAfterWrite: () => {}, repo, settings: { ...DEFAULT_SETTINGS }, currentModelChoice() { return { model: this.settings.cliModel, reasoning: this.settings.cliReasoning }; }, rebuildDerivedData: (_scope, scoped) => (scoped ?? repo).rebuildDerivedData(), mutate(work) { pending = pending.then(work); return pending; } };
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian }, { requestAnimationFrame: run => { run(); return 1; }, cancelAnimationFrame() {} });
  const view = new VisualAgentMapView({ app }, plugin); view.path = path; view.map = mapDoc; view.render = () => {}; view.mapCamera.focusNode = () => {}; view.edgeLayer.drawEdges = () => {}; view.historyTravel.updateHistoryButtons = () => {};
  await view.topicRemoval.removeToUnassigned(leaf, false); await pending;
  const parked = await repo.collectionFiles(path, 'Unassigned'); assert.equal(parked.length, 1); assert.ok(!contents.has(leaf.path), 'the note left its old path');
  const out = contents.get(parked[0].path);
  assert.doesNotMatch(out, /agent-map-id:/); assert.match(out, /topic-state: unassigned/); assert.match(out, /agent-map-references:/);
});
integrationTest('maps keep independent layout and preserve Markdown prose', async () => {
  const { repo, contents } = fixture(); const firstNode = await topicNote(repo, 'first', 'gpt-5.6-terra', 'map-a'); const secondNode = await topicNote(repo, 'second', 'gpt-5.6-terra', 'map-b');
  const first = await repo.createMap('One', [firstNode]), second = await repo.createMap('Two', [secondNode]);
  contents.set(first, contents.get(first) + '\nUser annotation\n');
  const changed = await repo.readMap(first); changed.nodes[0].x = 600; changed.title = 'Renamed'; await repo.saveMap(first, changed);
  assert.equal((await repo.readMap(second)).nodes[0].x, 80); assert.match(contents.get(first), /User annotation/); assert.match(contents.get(first), /# Renamed/);
});
integrationTest('large vaults: map discovery, unrelated renames and rebuilds read only VAM files', async () => {
  const { repo, app } = fixture();
  const path = await repo.createMap('Perf', []), map = await repo.readMap(path);
  const node = await repo.createNote('Tracked', 'a', map, path, 'workspace'); map.nodes.push(node); await repo.saveMap(path, map);
  for (let index = 0; index < 50; index++) await app.vault.create(`Personal/note-${index}.md`, `# Personal ${index}\n\nPlain text.`);
  const reads = [];
  for (const method of ['read', 'cachedRead']) { const original = app.vault[method].bind(app.vault); app.vault[method] = async file => { reads.push(file.path); return original(file); }; }
  assert.deepEqual(JSON.parse(JSON.stringify((await repo.mapFiles()).map(file => file.path))), [path]);
  await repo.replaceSourcePath('Personal/note-1.md', 'Personal/note-1 renamed.md');
  assert.equal(await repo.isMapNodePath('Personal/note-1.md'), false);
  assert.equal(await repo.isMapNodePath(node.path), true);
  await repo.rebuildDerivedData();
  assert.deepEqual(reads.filter(item => item.startsWith('Personal/')), [], 'no unrelated note was read');
  // Rename relevance is decided from the metadata cache alone.
  reads.length = 0;
  assert.equal(repo.renameAffectsVam(app.vault.getAbstractFileByPath('Personal/note-2.md'), 'Personal/old-2.md'), false);
  assert.equal(repo.renameAffectsVam(app.vault.getAbstractFileByPath(node.path), 'Elsewhere/tracked.md'), true, 'a VAM note is relevant');
  await repo.updateNote(node.path, { sourcePaths: ['Personal/old-3.md'] });
  assert.equal(repo.renameAffectsVam(app.vault.getAbstractFileByPath('Personal/note-3.md'), 'Personal/old-3.md'), true, 'a note cited by a VAM note is relevant');
  await app.vault.createBinary('Personal/pic.png', 'PNG');
  assert.equal(repo.renameAffectsVam(app.vault.getAbstractFileByPath('Personal/pic.png'), 'Personal/old.png'), true, 'a picture is relevant even with a cache entry (P31)');
  const inMapFolder = `${repo.settings.mindMapsFolder}/Perf/plain.md`;
  await app.vault.create(inMapFolder, 'Plain text.');
  assert.equal(repo.renameAffectsVam(app.vault.getAbstractFileByPath(inMapFolder), `${repo.settings.mindMapsFolder}/Perf/old.md`), true, 'a plain note in a map folder is relevant');
  assert.deepEqual(reads, [], 'relevance checks read no file');
});
integrationTest('healthy map paths do not trigger a vault-wide node candidate scan', async () => {
  const { repo } = fixture();
  const mapPath = await repo.createMap('Healthy paths'), map = await repo.readMap(mapPath);
  map.nodes.push(await repo.createNote('Existing', 'a', map, mapPath, 'workspace'));
  await repo.saveMap(mapPath, map);
  const markedFiles = repo.markedFiles.bind(repo);
  let nodeScans = 0;
  repo.markedFiles = async key => { if (key === 'agent-map-node') nodeScans++; return markedFiles(key); };
  assert.equal(await repo.reconcileMissingNodePaths(), 0);
  assert.equal(nodeScans, 0, 'no candidate scan when every map node has an existing file');
});

integrationTest('external rename reconciliation only follows a unique matching node-id', async () => {
  const { repo, app, contents } = fixture(); const n = await topicNote(repo, 'External rename');
  const mapPath = 'Agent Workspace/Topics/map-a/Map.md', doc = { id: 'map-a', title: 'Map A', version: 1, nodes: [n], viewport: { x: 0, y: 0, zoom: 1 } };
  await app.vault.create(mapPath, core.serializeMap(doc));
  const renamed = 'Agent Workspace/Topics/map-a/Notes/External rename moved.md';
  await app.fileManager.renameFile(app.vault.getAbstractFileByPath(n.path), renamed);
  assert.equal(await repo.reconcileMissingNodePaths(), 1);
  assert.equal((await repo.readMap(mapPath)).nodes[0].path, renamed);

  const second = fixture(); const other = await topicNote(second.repo, 'Ambiguous rename');
  const otherMap = 'Agent Workspace/Topics/map-a/Map.md', otherDoc = { id: 'map-a', title: 'Map A', version: 1, nodes: [other], viewport: { x: 0, y: 0, zoom: 1 } };
  await second.app.vault.create(otherMap, core.serializeMap(otherDoc));
  const firstCandidate = 'Agent Workspace/Topics/map-a/Notes/Ambiguous one.md', secondCandidate = 'Agent Workspace/Topics/map-a/Notes/Ambiguous two.md';
  await second.app.fileManager.renameFile(second.app.vault.getAbstractFileByPath(other.path), firstCandidate);
  await second.app.vault.create(secondCandidate, second.contents.get(firstCandidate));
  assert.equal(await second.repo.reconcileMissingNodePaths(), 0);
  assert.equal((await second.repo.readMap(otherMap)).nodes[0].path, other.path);
});
integrationTest('a conflict copy of a missing card note is not taken for its new place, a real move beside it is', async () => {
  const { repo, app, contents, files } = fixture(); const n = await topicNote(repo, 'Synced');
  const mapPath = 'Agent Workspace/Topics/map-a/Map.md', doc = { id: 'map-a', title: 'Map A', version: 1, nodes: [n], viewport: { x: 0, y: 0, zoom: 1 } };
  await app.vault.create(mapPath, core.serializeMap(doc));
  const original = contents.get(n.path), dir = n.path.slice(0, n.path.lastIndexOf('/'));
  files.delete(n.path); contents.delete(n.path); // the original is not there (yet)
  for (const copy of [`${dir}/Synced 2.md`, `${dir}/Synced (1).md`, `${dir}/Synced (conflict copy).md`]) {
    await app.vault.create(copy, original);
    assert.equal(await repo.reconcileMissingNodePaths(), 0);
    assert.equal((await repo.readMap(mapPath)).nodes[0].path, n.path, 'the card stays on its note, not on a copy');
    files.delete(copy); contents.delete(copy);
  }
  const moved = `${dir}/Renamed by hand.md`;
  await app.vault.create(moved, original);
  assert.equal(await repo.reconcileMissingNodePaths(), 1);
  assert.equal((await repo.readMap(mapPath)).nodes[0].path, moved);
});
test('a card note renamed to another extension stays at its .md path in the map, so the map still reads; a picture path still follows', () => {
  const { rebaseMapNotePaths, moveNotePath } = load('core/repository-map-content.ts', { obsidian });
  const doc = { id: 'm', title: 'M', version: 1, viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [{ id: 'a', path: 'Maps/M/Notes/a.md', parentId: null, x: 0, y: 0, collapsed: false }],
    canvasItems: [{ kind: 'image', id: 'i', path: 'Maps/M/a.png', x: 0, y: 0, width: 10, height: 10 }] };
  assert.equal(rebaseMapNotePaths(doc, moveNotePath('Maps/M/Notes/a.md', 'Maps/M/Notes/a.txt')), false);
  assert.equal(doc.nodes[0].path, 'Maps/M/Notes/a.md');
  assert.doesNotThrow(() => core.parseMap(core.serializeMap(doc)));
  assert.equal(rebaseMapNotePaths(doc, moveNotePath('Maps/M/a.png', 'Maps/M/b.jpg')), true);
  assert.equal(doc.canvasItems[0].path, 'Maps/M/b.jpg');
  assert.equal(rebaseMapNotePaths(doc, moveNotePath('Maps/M/Notes/a.md', 'Maps/M/Notes/b.md')), true);
  assert.equal(doc.nodes[0].path, 'Maps/M/Notes/b.md');
});
integrationTest('a note backup is never taken for the new place of a card note', async () => {
  const { repo, app, contents, files } = fixture(); const n = await topicNote(repo, 'Backed up');
  const mapPath = 'Agent Workspace/Topics/map-a/Map.md', doc = { id: 'map-a', title: 'Map A', version: 1, nodes: [n], viewport: { x: 0, y: 0, zoom: 1 } };
  await app.vault.create(mapPath, core.serializeMap(doc));
  const original = contents.get(n.path), backup = 'Agent Workspace/筆記風格/備份/筆記/Backed up.md';
  await app.vault.create(backup, original);
  files.delete(n.path); contents.delete(n.path); // deleted outside Obsidian
  assert.equal(await repo.reconcileMissingNodePaths(), 0);
  assert.equal((await repo.readMap(mapPath)).nodes[0].path, n.path, 'the card stays on its missing note');

  const moved = 'Agent Workspace/Topics/map-a/Notes/Backed up moved.md';
  await app.vault.create(moved, original);
  assert.equal(await repo.reconcileMissingNodePaths(), 1, 'a backup does not make a real move ambiguous');
  assert.equal((await repo.readMap(mapPath)).nodes[0].path, moved);
});
integrationTest('a crash between a new card note and its Map.md write leaves no orphan after the next load recovery (DX-crash)', async () => {
  const { repo, contents } = fixture();
  const mapPath = await repo.createMap('Crash window'), doc = await repo.readMap(mapPath);
  // The note is written first (createNote); the process dies before Map.md lists it, so saveMap never runs.
  const orphan = await repo.createNote('Night market', 'a', doc, mapPath, 'workspace');
  assert.equal((await repo.readMap(mapPath)).nodes.length, 0);
  // Next load, in the order main.ts onload runs it: adoption first, then the derived-data rebuild (which strips the
  // map id from any note no map lists, so it must never run before adoption).
  assert.equal(await repo.adoptOrphanNodeNotes(), 1);
  await repo.rebuildDerivedData();
  const map = await repo.readMap(mapPath);
  assert.ok(contents.has(orphan.path), 'the user note is never deleted');
  assert.ok(map.nodes.some(item => item.id === orphan.id && item.parentId === null), 'the orphan note is listed in Map.md again');
  assert.match(contents.get(orphan.path), /agent-map-id: /, 'the note keeps its map id');
});
// storage-data.md:59 (ownership is never guessed) and :61 (old orphans stay in place); main.ts:2168-2169 calls stripping
// the map id of an unowned note a hazard. Decision 2026-11-29 assertion flip (consultant): a rebuild keeps the id.
integrationTest('DX-crash order: a derived-data rebuild before adoption keeps the orphan\'s map id', async () => {
  const { repo, contents } = fixture();
  const mapPath = await repo.createMap('Order'), doc = await repo.readMap(mapPath);
  const orphan = await repo.createNote('Late', 'a', doc, mapPath, 'workspace');
  await repo.rebuildDerivedData();
  assert.match(contents.get(orphan.path), new RegExp(`agent-map-id: ${doc.id}`));
  assert.equal(await repo.adoptOrphanNodeNotes(), 1, 'the kept id lets the crash orphan be adopted afterwards');
});
integrationTest('adoption leaves an orphan that names another map or lies outside this map\'s topic root alone', async () => {
  const { repo, app, contents } = fixture();
  const mapA = await repo.createMap('Alpha'), mapB = await repo.createMap('Beta');
  const docA = await repo.readMap(mapA), docB = await repo.readMap(mapB);
  const own = await repo.createNote('Own', 'a', docA, mapA, 'workspace');
  const namesB = await repo.createNote('Names B', 'a', docA, mapA, 'workspace');
  contents.set(namesB.path, contents.get(namesB.path).replace(`agent-map-id: ${docA.id}`, `agent-map-id: ${docB.id}`));
  const inB = await repo.createNote('In B', 'a', docB, mapB, 'workspace');
  contents.set(inB.path, contents.get(inB.path).replace(`agent-map-id: ${docB.id}`, `agent-map-id: ${docA.id}`));
  await app.vault.create('Elsewhere/Stray.md', contents.get(own.path).replace(/node-id: \S+/, 'node-id: stray-1'));
  const untouched = ['Elsewhere/Stray.md', namesB.path, inB.path], before = untouched.map(path => contents.get(path));
  assert.equal(await repo.adoptOrphanNodeNotes(), 1, 'only the note naming A inside A\'s root is adopted');
  assert.equal(JSON.stringify((await repo.readMap(mapA)).nodes.map(item => item.id)), JSON.stringify([own.id]));
  assert.equal((await repo.readMap(mapB)).nodes.length, 0);
  assert.equal(JSON.stringify(untouched.map(path => contents.get(path))), JSON.stringify(before), 'the other notes are not rewritten');
});
integrationTest('adoption skips a copy whose node-id is already used and leaves Map.md unchanged', async () => {
  const { repo, app, contents } = fixture();
  const mapPath = await repo.createMap('Copies'), doc = await repo.readMap(mapPath);
  const real = await repo.createNote('Real', 'a', doc, mapPath, 'workspace');
  await repo.updateMap(mapPath, current => { current.nodes.push(real); });
  const copyPath = real.path.replace(/\.md$/, ' (conflict).md');
  await app.vault.create(copyPath, contents.get(real.path));
  const mapBefore = contents.get(mapPath), skipped = [];
  assert.equal(await repo.adoptOrphanNodeNotes({ skipped: path => skipped.push(path) }), 0);
  assert.equal(JSON.stringify(skipped), JSON.stringify([copyPath]));
  assert.equal(contents.get(mapPath), mapBefore);
});
integrationTest('adoption keeps the original of an id collision, not its "(1)", iCloud "2" or conflict copy, whatever the path order', async () => {
  const { repo, app, contents } = fixture();
  const mapPath = await repo.createMap('Order of copies'), doc = await repo.readMap(mapPath);
  const original = await repo.createNote('Night market', 'a', doc, mapPath, 'workspace');
  const dir = original.path.replace(/\/[^/]+$/, ''), base = original.path.split('/').pop().replace(/\.md$/, '');
  const copies = [`${dir}/${base} (1).md`, `${dir}/${base} 2.md`, `${dir}/${base}.sync-conflict-20260101.md`];
  for (const path of copies) await app.vault.create(path, contents.get(original.path));
  const skipped = [];
  assert.equal(await repo.adoptOrphanNodeNotes({ skipped: path => skipped.push(path) }), 1);
  assert.equal(JSON.stringify((await repo.readMap(mapPath)).nodes.map(node => node.path)), JSON.stringify([original.path]));
  assert.equal(JSON.stringify(skipped.sort()), JSON.stringify([...copies].sort()));
});
integrationTest('adoption of one map failing does not stop the later maps', async () => {
  const { repo } = fixture();
  const mapA = await repo.createMap('Aaa'), mapB = await repo.createMap('Bbb');
  const a = await repo.createNote('A', 'a', await repo.readMap(mapA), mapA, 'workspace');
  const b = await repo.createNote('B', 'a', await repo.readMap(mapB), mapB, 'workspace');
  const original = repo.updateMap.bind(repo), failures = [];
  repo.updateMap = (path, ...rest) => path === mapA ? Promise.reject(new Error('read-only')) : original(path, ...rest);
  assert.equal(await repo.adoptOrphanNodeNotes({ failed: (path, error) => failures.push([path, error.message]) }), 1);
  assert.equal(JSON.stringify(failures), JSON.stringify([[mapA, 'read-only']]));
  assert.ok((await repo.readMap(mapB)).nodes.some(node => node.id === b.id));
  assert.equal((await repo.readMap(mapA)).nodes.some(node => node.id === a.id), false);
});
integrationTest('adoption twice gives identical Map.md bytes and no duplicate node', async () => {
  const { repo, contents } = fixture();
  const mapPath = await repo.createMap('Twice'), doc = await repo.readMap(mapPath);
  const a = await repo.createNote('A', 'a', doc, mapPath, 'workspace'), b = await repo.createNote('B', 'a', doc, mapPath, 'workspace');
  assert.equal(await repo.adoptOrphanNodeNotes(), 2);
  const once = contents.get(mapPath);
  assert.equal(await repo.adoptOrphanNodeNotes(), 0);
  assert.equal(contents.get(mapPath), once);
  const map = await repo.readMap(mapPath);
  assert.equal(JSON.stringify(map.nodes.map(item => item.id).sort()), JSON.stringify([a.id, b.id].sort()));
  assert.equal(new Set(map.nodes.map(item => item.path)).size, 2);
});
integrationTest('missing path reconciliation keeps an external map edit during citation updates', async () => {
  const { repo, app } = fixture();
  const mapPath = await repo.createMap('Recovery race'), doc = await repo.readMap(mapPath);
  const n = await repo.createNote('Before', 'a', doc, mapPath, 'workspace');
  doc.nodes.push(n);
  await repo.saveMap(mapPath, doc);
  const renamed = n.path.replace(/Before\.md$/, 'After.md');
  await app.fileManager.renameFile(app.vault.getAbstractFileByPath(n.path), renamed);
  const replace = repo.replaceSourcePath.bind(repo);
  repo.replaceSourcePath = async (...args) => {
    await replace(...args);
    await repo.updateMap(mapPath, current => { current.nodes[0].x = 900; current.title = 'External edit'; });
  };
  assert.equal(await repo.reconcileMissingNodePaths(), 1);
  const current = await repo.readMap(mapPath);
  assert.equal(current.nodes[0].path, renamed);
  assert.equal(current.nodes[0].x, 900);
  assert.equal(current.title, 'External edit');
});
integrationTest('new topics contain Map, Notes, Unassigned and Archive', async () => {
  const { repo, app } = fixture(), mapPath = await repo.createMap('Topic A');
  assert.equal(mapPath, 'Agent Workspace/Mind Maps/Topic A/Map.md');
  for (const name of ['Notes', 'Unassigned', 'Archive']) assert.ok(app.vault.getAbstractFileByPath(`Agent Workspace/Mind Maps/Topic A/${name}`) instanceof TFolder);
});
integrationTest('unassigned and archived notes keep topic ownership but leave the map', async () => {
  const { repo, contents } = fixture(), mapPath = await repo.createMap('Lifecycle'), mapDoc = await repo.readMap(mapPath);
  const n = await repo.createNote('Knowledge', 'a', mapDoc, mapPath, 'workspace'); mapDoc.nodes.push(n); await repo.saveMap(mapPath, mapDoc); await repo.rebuildDerivedData();
  const unassigned = await repo.moveUnique(n.path, repo.topicFolder(mapPath, 'Unassigned')); await repo.setLifecycle(unassigned, mapDoc.id, '', 'unassigned'); mapDoc.nodes = []; await repo.saveMap(mapPath, mapDoc); await repo.rebuildDerivedData();
  let note = await repo.readNote(unassigned); assert.equal(note.topicId, mapDoc.id); assert.equal(note.mapId, ''); assert.equal(note.topicState, 'unassigned'); assert.match(contents.get(unassigned), /狀態：未歸類/);
  const archived = await repo.moveUnique(unassigned, repo.topicFolder(mapPath, 'Archive')); await repo.setLifecycle(archived, mapDoc.id, '', 'archived'); await repo.rebuildDerivedData();
  note = await repo.readNote(archived); assert.equal(note.topicState, 'archived'); assert.match(contents.get(archived), /狀態：已封存/);
});
integrationTest('a missing Map can be rebuilt from topic Notes as root nodes', async () => {
  const { repo } = fixture(), root = 'Agent Workspace/Topics/Broken', placeholder = { id: 'stable-topic', title: 'Broken', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders(root); await repo.createNote('Recovered', 'a', placeholder, `${root}/Map.md`, 'workspace');
  const path = await repo.rebuildMissingMap(root), rebuilt = await repo.readMap(path); assert.equal(rebuilt.id, 'stable-topic'); assert.equal(rebuilt.nodes.length, 1); assert.equal(rebuilt.nodes[0].parentId, null);
});
integrationTest('relinking a missing map preserves changes made while moving the source map', async () => {
  const { repo } = fixture();
  const source = await repo.createMap('Relink source');
  const doc = await repo.readMap(source);
  doc.nodes.push(await repo.createNote('Keep', 'a', doc, source, 'workspace'));
  await repo.saveMap(source, doc);
  const root = 'Agent Workspace/Topics/Relink target';
  await repo.ensureTopicFolders(root);
  const move = repo.moveExact.bind(repo);
  repo.moveExact = async (from, to) => {
    await move(from, to);
    if (from === source) await repo.updateMap(to, current => { current.nodes[0].x = 900; current.title = 'External edit'; });
  };
  const result = await repo.relinkMissingMap(root, source);
  const current = await repo.readMap(result);
  assert.equal(current.title, 'External edit');
  assert.equal(current.nodes[0].x, 900);
});
integrationTest('replacing AI synthesis preserves 預覽', async () => {
  const { repo } = fixture(), n = await topicNote(repo, 'Synthesis');
  await repo.updateNote(n.path, { detail: 'Old synthesis', preview: 'Keep this manually written note' });
  await repo.updateNote(n.path, { detail: 'New synthesis', prompt: '' });
  const result = await repo.readNote(n.path); assert.equal(result.detail, 'New synthesis'); assert.equal(result.preview, 'Keep this manually written note'); assert.equal(result.prompt, '');
});
integrationTest('text undo uses field patches and preserves AI details arriving in between', async () => {
  const { repo, app } = fixture(), n = await topicNote(repo, 'Original', 'a');
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
  const view = new VisualAgentMapView({ app }, { repo, rebuildDerivedData: async () => {} });
  view.refreshCard = () => {}; view.historyTravel.updateHistoryButtons = () => {}; view.render = () => {};
  await view.mapWrite.noteChange(n, { title: 'Edited' }); await repo.updateNote(n.path, { detail: 'New AI answer' }); await view.historyTravel.travel(false);
  const note = await repo.readNote(n.path); assert.equal(note.title, 'Original'); assert.equal(note.detail, 'New AI answer');
});
integrationTest('generated child filenames are migrated to their topic titles and maps stay linked', async () => {
  const { repo, app } = fixture(), mapPath = await repo.createMap('Filename migration'), mapDoc = await repo.readMap(mapPath);
  const child = await repo.createNote('新的子卡片', 'a', mapDoc, mapPath, 'workspace');
  await repo.updateNote(child.path, { title: '清楚的子議題名稱' }); mapDoc.nodes.push(child); await repo.saveMap(mapPath, mapDoc);
  const { renamed: count, failed } = await repo.normalizeGeneratedNoteFilenames(), updated = await repo.readMap(mapPath);
  assert.equal(count, 1); assert.equal(failed, 0); assert.match(updated.nodes[0].path, /清楚的子議題名稱\.md$/); assert.ok(app.vault.getAbstractFileByPath(updated.nodes[0].path));
});
integrationTest('map topic sources retain every selected summary and working finding', async () => {
  const { repo, app } = fixture(), first = await topicNote(repo, 'Recipe A', 'a'), second = await topicNote(repo, 'Recipe B', 'a');
  await repo.updateNote(first.path, { summary: 'Use more onion', newFindings: '### 暫存結論\n\nOnion adds sweetness.' });
  await repo.updateNote(second.path, { summary: 'Toast the buns' });
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian }); const view = new VisualAgentMapView({ app }, { repo });
  const group = await view.cardContext.topicReferenceGroup([first, second]);
  assert.deepEqual(group.documents.map(document => document.path), [first.path, second.path]);
  assert.match(group.documents[0].content, /Use more onion/);
  assert.match(group.documents[0].content, /Onion adds sweetness/);
  assert.match(group.documents[1].content, /Toast the buns/);
});
// V3.3 #05-x: the selected topics an integration or merge reads are reference documents too, so a citation of one keeps the topic's node id and the revision of its file.
test('source identity (topic sources): a research, integration or merge citing a topic writes its path, node id and file revision', async () => {
  const { repo, app, contents } = fixture(), first = await topicNote(repo, 'Recipe A', 'a');
  await repo.updateNote(first.path, { summary: 'Use more onion', detail: 'Caramelize slowly.' });
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian }); const view = new VisualAgentMapView({ app }, { repo });
  const refs = load('ai/reference-materials.ts', { obsidian });
  const group = await view.cardContext.topicReferenceGroup([first]);
  const file = contents.get(first.path);
  assert.equal(refs.sourceNodeId(file), first.id);
  const name = first.path.split('/').pop().replace(/\.md$/, '');
  assert.equal(refs.resolveDetailReferences('Claim[S1]', [group]), `Claim[^1]\n\n[^1]: [[${first.path}|${name}]]%%vam-src:${first.id}:${refs.sourceRevision(file)}%%\n`);
});
// Guard: the map's own sources (a file, a folder) are read whole, so their citation already carried the identity.
test('source identity (map sources): a file source is cited with its node id and the revision of the file', async () => {
  const { repo, app } = fixture();
  const file = '---\nagent-map-node: true\nnode-id: src-1\n---\nSource body\n';
  await app.vault.create('Src/one.md', file);
  const { resolveMapSources } = load('experiences/visual-map/map-sources.ts', { obsidian }); const refs = load('ai/reference-materials.ts', { obsidian });
  const out = await resolveMapSources({ app, readMap: p => repo.readMap(p) }, [{ kind: 'file', path: 'Src/one.md' }], 'Cur/Map.md', new AbortController().signal);
  assert.equal(refs.resolveDetailReferences('Claim[S1]', out.groups), `Claim[^1]\n\n[^1]: [[Src/one.md|one]]%%vam-src:src-1:${refs.sourceRevision(file)}%%\n`);
});
integrationTest('legacy integrated source links resolve from short Obsidian links', async () => {
  const { repo, app } = fixture(), source = await topicNote(repo, 'Recipe A', 'a'), root = await topicNote(repo, 'Integrated Burger', 'a');
  await repo.updateNote(root.path, { detail: '### 整合來源（保存內容）\n\n- [[Recipe A]]' });
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian }); const view = new VisualAgentMapView({ app }, { repo });
  assert.deepEqual(plain(view.chatSources.referenceSourcePaths(await repo.readNote(root.path), root.path)), [source.path]);
});
integrationTest('creating an integrated topic runs AI with full sources and keeps clickable source paths', async () => {
  const { repo, app } = fixture(), first = await topicNote(repo, 'Recipe A', 'model-a'), second = await topicNote(repo, 'Recipe B', 'model-a');
  await repo.updateNote(first.path, { summary: 'Saved onion note', newFindings: 'Caramelize slowly.' });
  await repo.updateNote(second.path, { summary: 'Saved bun note' });
  first.x = 80; first.y = 80; second.x = 420; second.y = 220;
  const mapPath = 'Agent Workspace/Topics/map-a/Map.md';
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [first, second], viewport: { x: 0, y: 0, zoom: 1 } };
  await app.vault.create(mapPath, core.serializeMap(mapDoc));
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
  const plugin = { abortChartJobs: () => {}, addChartsAfterWrite: () => {}, repo, settings: { ...DEFAULT_SETTINGS }, currentModelChoice() { return { model: this.settings.cliModel, reasoning: this.settings.cliReasoning }; }, rebuildDerivedData: async () => {}, askModel: async context => {
    assert.equal(context.mode, 'synthesize'); const allSources = context.referenceGroups.flatMap(group => group.documents).map(document => document.content).join('\n'); assert.match(allSources, /Saved onion note/); assert.match(allSources, /Caramelize slowly/); assert.match(allSources, /Saved bun note/);
    return { summary: 'Integrated answer', detail: 'Integrated detail', suggestions: [] };
  } };
  const view = new VisualAgentMapView({ app }, plugin); view.path = mapPath; view.map = mapDoc; view.render = () => {};
  await createIntegratedNode(view, 'Personal Burger', [first, second], 'Find the best approach');
  const savedMap = await repo.readMap(mapPath); assert.equal(savedMap.nodes.length, 3);
  const integrated = await repo.readNote(savedMap.nodes[2].path);
  assert.match(integrated.detail, /### Core conclusions/);
  assert.deepEqual(integrated.sourcePaths, [first.path, second.path]);
  assert.equal(integrated.rules, '');
  assert.equal(integrated.status, 'completed');
});
integrationTest('failed multi-select integration creates no empty root or note', async () => {
  const { repo, app } = fixture(), first = await topicNote(repo, 'Recipe A', 'model-a'), second = await topicNote(repo, 'Recipe B', 'model-a');
  const mapPath = 'Agent Workspace/Topics/map-a/Map.md';
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [first, second], viewport: { x: 0, y: 0, zoom: 1 } };
  await app.vault.create(mapPath, core.serializeMap(mapDoc));
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
  const plugin = { repo, settings: { ...DEFAULT_SETTINGS }, currentModelChoice() { return { model: this.settings.cliModel, reasoning: this.settings.cliReasoning }; }, askModel: async () => { throw new Error('provider unavailable'); } };
  const view = new VisualAgentMapView({ app }, plugin); view.path = mapPath; view.map = mapDoc; view.render = () => {};
  await assert.rejects(() => createIntegratedNode(view, 'Should not exist', [first, second], 'Combine'), /provider unavailable/);
  assert.equal((await repo.readMap(mapPath)).nodes.length, 2);
  assert.equal(app.vault.getAbstractFileByPath('Agent Workspace/Topics/map-a/Notes/Should not exist.md'), undefined);
});
integrationTest('saved integration is not offered for retry when derived-data refresh fails', async () => {
  const { repo, app } = fixture(), first = await topicNote(repo, 'Source A'), second = await topicNote(repo, 'Source B');
  const mapPath = 'Agent Workspace/Topics/map-a/Map.md';
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [first, second], viewport: { x: 0, y: 0, zoom: 1 } };
  await app.vault.create(mapPath, core.serializeMap(mapDoc));
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
  const plugin = { abortChartJobs: () => {}, addChartsAfterWrite: () => {}, repo, settings: { ...DEFAULT_SETTINGS }, currentModelChoice() { return { model: this.settings.cliModel, reasoning: this.settings.cliReasoning }; }, rebuildDerivedData: async paths => { if (!paths) throw new Error('refresh unavailable'); }, askModel: async () => ({ summary: 'Combined', detail: 'Combined knowledge', suggestions: [] }) };
  const view = new VisualAgentMapView({ app }, plugin); view.path = mapPath; view.map = mapDoc; view.render = () => {}; view.mapCamera.focusNode = () => {};
  await createIntegratedNode(view, 'Combined', [first, second], 'Compare');
  assert.equal((await repo.readMap(mapPath)).nodes.length, 3);
  assert.equal(view.plugin.topicRuns.synthesis.syntheses(view).selection, null);
});
integrationTest('topic notes hide properties without removing existing css classes', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo, 'Styled', 'a');
  let content = contents.get(n.path); assert.match(content, /visual-agent-map-node/);
  content = content.replace('cssclasses:\n  - visual-agent-map-node', 'cssclasses:\n  - user-class'); contents.set(n.path, content);
  await repo.ensureNodePresentation(); content = contents.get(n.path); assert.match(content, /user-class/); assert.match(content, /visual-agent-map-node/);
});
integrationTest('deleted map restore refuses an occupied path without changing its contents', async () => {
  const { repo, app } = fixture(), path = await repo.createMap('Restoration conflict', []);
  const existing = await app.vault.read(repo.file(path));
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
  const view = new VisualAgentMapView({ app }, { repo });
  view.deletedMap = { path, content: 'previous map contents', map: await repo.readMap(path), deleted: true, notes: [], gone: [] };
  await assert.rejects(() => view.mapFile.restore());
  assert.equal(await app.vault.read(repo.file(path)), existing);
  assert.equal(view.deletedMap.deleted, true);
});
integrationTest('map structural undo restores deleted branch; redo removes it again', async () => {
  const { repo, app } = fixture(); const file = await repo.createMap('Undo', tree());
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian }); const view = new VisualAgentMapView({ app }, { repo, rebuildDerivedData: async () => {} });
  view.path = file; view.map = await repo.readMap(file); view.render = () => {}; view.mapWrite.hydrate = async () => {};
  await view.mapWrite.mapChange(m => { m.nodes = core.removeNodes(m.nodes, 'a', true); }); assert.equal((await repo.readMap(file)).nodes.length, 1);
  await view.historyTravel.travel(false); assert.equal((await repo.readMap(file)).nodes.length, 4);
  await view.historyTravel.travel(true); assert.equal((await repo.readMap(file)).nodes.length, 1);
});
integrationTest('layout-only map changes and AI note results do not rebuild derived data', async () => {
  const { repo, app } = fixture(), file = await repo.createMap('Layout', tree()); let rebuilds = 0;
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian }); const view = new VisualAgentMapView({ app }, { repo, rebuildDerivedData: async () => { rebuilds++; } });
  view.path = file; view.map = await repo.readMap(file); view.render = () => {}; view.mapWrite.hydrate = async () => {};
  await view.mapWrite.mapChange(map => { map.nodes[0].x = 120; map.viewport.zoom = 1.2; }); assert.equal(rebuilds, 0);
  await view.mapWrite.mapChange(map => { map.nodes[0].parentId = 'd'; }); assert.equal(rebuilds, 1);
});
integrationTest('full auto layout can be undone without changing parent links', async () => {
  const { repo, app } = fixture(), file = await repo.createMap('Arrange', tree());
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
  const view = new VisualAgentMapView({ app }, { repo, rebuildDerivedData: async () => assert.fail('layout should not rebuild ownership') });
  view.path = file; view.map = await repo.readMap(file); view.render = () => {}; view.mapWrite.hydrate = async () => {};
  const before = plain(view.map.nodes);
  await view.mapWrite.mapChange(map => { map.nodes = layout.arrangeMap(map.nodes); }, false);
  const after = (await repo.readMap(file)).nodes;
  assert.notDeepEqual(plain(after), before);
  assert.deepEqual(Array.from(after, item => item.parentId), Array.from(before, item => item.parentId));
  await view.historyTravel.travel(false);
  assert.deepEqual(plain((await repo.readMap(file)).nodes), before);
});
integrationTest('the user\'s own sections and paragraphs stay where they are, word for word, through research writes, a preview edit and the rebuild on opening a map', async () => {
  for (const language of ['en', 'zh-TW']) {
    const { repo, contents } = fixture(language), n = await topicNote(repo, 'Own words');
    const file = () => contents.get(n.path);
    await repo.updateNote(n.path, { summary: 'First', detail: 'D1', prompt: 'Task', preview: 'P1' });
    const own = {
      title: 'Under the title.',
      summary: '## User Notes\n\nMy note: keep this.\n\n![[mine.png]]',
      preview: 'A line right under the preview box.\n\n### A small heading\n\n- a\n- b',
      detail: '## My thoughts\n\n```js\n// code\n```\n\nText[^1]\n\n[^1]: A footnote.',
      prompt: '### After the task\n\nLast words.'
    };
    const detailHeading = /^## (?:Detail|詳細內容)$/m.exec(file())[0];
    const summaryHeading = /^## (?:Current Summary|目前摘要)$/m.exec(file())[0];
    contents.set(n.path, file()
      .replace(summaryHeading, `${own.title}\n\n${summaryHeading}`)
      .replace(/^> \[!info\]- (?:Preview|預覽)$/m, match => `${own.summary}\n\n${match}`)
      .replace(detailHeading, `${own.preview}\n\n${detailHeading}`)
      .replace(/^> \[!info\]- (?:Prompt|提示)$/m, match => `${own.detail}\n\n${match}`)
      .replace('> Task', `> Task\n\n${own.prompt}`));
    const places = () => Object.values(own).map(text => file().indexOf(text));
    const stays = when => {
      const at = places();
      const marks = [0, ...[summaryHeading, '> [!info]- ', detailHeading, '> Task'].map(text => file().indexOf(text))];
      assert.ok(at.every(index => index > 0), `${language}, ${when}: ${file()}`);
      const marksOf = [[file().indexOf('# Own words'), marks[1]], [marks[1], marks[2]], [marks[2], marks[3]], [marks[3], marks[4]], [marks[4], file().length]];
      at.forEach((index, i) => assert.ok(index > marksOf[i][0] && index < marksOf[i][1], `${language}, ${when}: part ${i} moved\n${file()}`));
      assert.doesNotMatch(file(), /callout:end/);
    };
    stays('as typed');
    const read = await repo.readNote(n.path);
    assert.deepEqual([read.summary, read.preview, read.prompt, read.detail].map(text => text.replace(/\s*## User Notes[\s\S]*/, '')), ['First', 'P1', 'Task', 'D1']);
    await repo.updateNote(n.path, { summary: 'Second', detail: 'D2', aiDetail: 'result' });
    stays('after a research');
    await repo.updateNote(n.path, { preview: 'P2' });
    stays('after a preview edit');
    const once = file().replace(/^updated:.*\n/m, '');
    await repo.updateNote(n.path, { summary: 'Second' });
    assert.equal(file().replace(/^updated:.*\n/m, ''), once, 'writing the same again changes nothing');
  }
});
integrationTest('the user\'s text survives every later write, also under an emptied Preview, after the links block, under two previews, in code and in comments', async () => {
  const start = '<!-- visual-agent-map:detail:start -->', end = '<!-- visual-agent-map:detail:end -->';
  const links = '<!-- visual-agent-map:references:start -->\n## Reference Links\n\n- x\n<!-- visual-agent-map:references:end -->';
  const note = ({ preview = '> [!info]- Preview\n> PV', under = '', detail = '', prompt = '', last = '' }) =>
    ['# T', '## Current Summary\n\nSUM', preview, under, `## Detail\n\n${start}\nDET\n${end}`, detail, '> [!info]- Prompt\n> TASK', prompt, last].filter(Boolean).join('\n\n') + '\n';
  const own = 'MINE one\n\nMINE two';
  const shapes = {
    'under the preview': [note({ under: own }), own],
    'after the links block': [note({ prompt: links, last: own }), own],
    'after the links block, Rules last': [note({ prompt: `## Rules\n\nRU\n\n${links}`, last: own }), own],
    'after the links block, findings last': [note({ prompt: `## Working Findings\n\nWF\n\n${links}`, last: own }), own],
    'after the links block, no preview': [note({ preview: '', prompt: links, last: own }), own],
    'after the links block, above a dropped picture, Rules last': [note({ prompt: `## Rules\n\nRU\n\n${links}`, last: `${own}\n\n## User Notes\n\n![[a.png]]` }), own],
    'after the links block, above a dropped picture, findings last': [note({ prompt: `## Working Findings\n\nWF\n\n${links}`, last: `${own}\n\n## User Notes\n\n![[a.png]]` }), own],
    'after the links block, above a dropped picture, no preview': [note({ preview: '', prompt: links, last: `${own}\n\n## User Notes\n\n![[a.png]]` }), own],
    'after the links block, a managed heading in code': [note({ under: 'x', prompt: links, last: `\`\`\`md\n## Current Summary\nMINE\n\`\`\`` }), `\`\`\`md\n## Current Summary\nMINE\n\`\`\``],
    'an unclosed fence under the title': [note({}).replace('# T\n', `# T\n\n\`\`\`\n${own}\n`), `\`\`\`\n${own}`],
    'an unclosed fence under the preview': [note({ under: `\`\`\`\n${own}` }), `\`\`\`\n${own}`],
    'two unclosed fences around the summary': [note({ under: `\`\`\`\nMINE two` }).replace('# T\n', `# T\n\n\`\`\`\nMINE one\n`), `\`\`\`\nMINE one`],
    'after the links block, with a Rules heading in code above': [note({ detail: '~~~\n## Rules\nx\n~~~', prompt: links, last: own }), own],
    'an icon-font character': [note({ under: `MINE ${String.fromCharCode(0xe003)} one` }), `MINE ${String.fromCharCode(0xe003)} one`],
    'under both of two previews': [note({ under: 'MINE one\n\n> [!info]- 預覽\n> PV2\n\nMINE two' }), 'MINE one\n\nMINE two'],
    'under two previews, the other order': [note({ preview: '> [!info]- 預覽\n> PV', under: 'MINE one\n\n> [!info]- Preview\n> PV2\n\nMINE two' }), 'MINE one\n\nMINE two'],
    'between two prompts': [note({ prompt: `${own}\n\n## Prompt\n\nTQ` }), own, 'TQ'], // clearing the first prompt leaves the second one
    'a comment under the prompt': [note({ prompt: `<!-- mine -->\n\n${own}` }), `<!-- mine -->\n\n${own}`],
    'an own callout under the prompt': [note({ prompt: '> [!note] mine\n> MINE one' }), '> [!note] mine\n> MINE one'],
    'an own callout under the preview': [note({ under: '> [!note] mine\n> MINE one' }), '> [!note] mine\n> MINE one'],
    'managed headings in code': [note({ under: '## Mine\n\n```md\n## Detail\nMINE one\n## Preview\n## Prompt\n```\n\nMINE two' }), '## Mine\n\n```md\n## Detail\nMINE one\n## Preview\n## Prompt\n```\n\nMINE two'],
    'an indented code block': [note({ detail: '    MINE one\n      MINE two' }), '\n    MINE one\n      MINE two'],
    'a prompt above the Detail': [`# T\n\n## Current Summary\n\nSUM\n\n> [!info]- Prompt\n> TASK\n\n${own}\n\n## Detail\n\n${start}\nDET\n${end}\n`, own]
  };
  const research = { summary: 'S2', detail: 'D2', aiDetail: 'result' };
  for (const [name, [body, mine, clearedPrompt = '']] of Object.entries(shapes)) {
    const { repo, contents } = fixture('en'), n = await topicNote(repo, 'T');
    const head = contents.get(n.path).match(/^---\n[\s\S]*?\n---\n/)[0];
    contents.set(n.path, head + body);
    let before = '';
    // The conclusion and the Detail of the file are not known to be the AI's: a research keeps them in boxes under its own text.
    const written = detail => detail.split(/\n\n> \[!note\]/)[0];
    for (const patch of [{}, { title: 'T' }, research, { prompt: 'P2' }, { preview: 'P3' }, { preview: '' }, { summary: 'S3' }, { rules: 'R2' }, { newFindings: 'W2' }, { prompt: '' }, research, research]) {
      if (patch.title !== undefined || Object.keys(patch).length) await repo.updateNote(n.path, patch);
      const file = contents.get(n.path), read = await repo.readNote(n.path), when = `${name}, after ${JSON.stringify(patch)}:\n${file}`;
      if (Object.keys(patch).length) {
        assert.equal(file.split(mine).length, 2, when);
        assert.doesNotMatch(file, /callout:end|code-line/, when);
      }
      assert.doesNotMatch([read.summary, read.preview, read.prompt, read.detail, read.rules, read.newFindings].join('\n'), /MINE|callout:end|code-line/, when);
      for (const key of ['summary', 'preview', 'prompt', 'detail', 'rules', 'newFindings']) if (key in patch) assert.equal(key === 'detail' ? written(read[key]) : read[key], key === 'prompt' && !patch.prompt ? clearedPrompt : patch[key], when);
      before = file;
    }
    await repo.updateNote(n.path, research);
    assert.equal(contents.get(n.path).replace(/^updated:.*\n/m, ''), before.replace(/^updated:.*\n/m, ''), `${name}: the same write again changes nothing`);
  }
});
integrationTest('undo and redo of a card text edit refuse when the note text was changed since, and leave the typed words', async () => {
  const { repo, app, contents } = fixture('en'), n = await topicNote(repo, 'Typed');
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
  const view = new VisualAgentMapView({ app }, { repo, rebuildDerivedData: async () => {}, topicRuns: { stopTask() {}, textChanged() {} } });
  view.refreshCard = () => {}; view.historyTravel.updateHistoryButtons = () => {}; view.render = () => {}; view.mapWrite.hydrate = async () => {}; view.map = map([n]);
  await repo.updateNote(n.path, { summary: 'Before' });
  // Undo: the owner rewrote the summary in the note after the card edit.
  await view.mapWrite.noteChange(n, { summary: 'On the card' });
  contents.set(n.path, contents.get(n.path).replaceAll('On the card', 'Typed in the note'));
  const typed = contents.get(n.path);
  await assert.rejects(view.historyTravel.travel(false), /changed elsewhere/);
  assert.equal(contents.get(n.path), typed, 'a refused undo writes nothing');
  assert.equal((await repo.readNote(n.path)).summary, 'Typed in the note');
  // Redo: the owner rewrote it after the undo.
  await view.mapWrite.noteChange(n, { summary: 'Second card edit' });
  await view.historyTravel.travel(false);
  assert.equal((await repo.readNote(n.path)).summary, 'Typed in the note', 'an unchanged note is still undone');
  contents.set(n.path, contents.get(n.path).replaceAll('Typed in the note', 'Typed after the undo'));
  const after = contents.get(n.path);
  await assert.rejects(view.historyTravel.travel(true), /changed elsewhere/);
  assert.equal(contents.get(n.path), after, 'a refused redo writes nothing');
  // The title goes the same way.
  await view.mapWrite.noteChange(n, { title: 'Card title' });
  contents.set(n.path, contents.get(n.path).replace(/^title: .*$/m, 'title: Own title').replace(/^# .*$/m, '# Own title'));
  await assert.rejects(view.historyTravel.travel(false), /changed elsewhere/);
  assert.equal((await repo.readNote(n.path)).title, 'Own title');
});
integrationTest('text typed under the preview survives undo and redo of the summary change above it', async () => {
  const { repo, app, contents } = fixture('zh-TW'), n = await topicNote(repo, 'Undo');
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
  const view = new VisualAgentMapView({ app }, { repo, rebuildDerivedData: async () => {}, topicRuns: { stopTask() {}, textChanged() {} } });
  view.refreshCard = () => {}; view.historyTravel.updateHistoryButtons = () => {}; view.render = () => {}; view.mapWrite.hydrate = async () => {}; view.map = map([n]);
  await view.mapWrite.noteChange(n, { summary: 'First summary' });
  contents.set(n.path, contents.get(n.path).replace('> First summary', '> First summary\n\nMINE'));
  for (const redo of [false, true]) {
    await view.historyTravel.travel(redo);
    assert.match(contents.get(n.path), /\nMINE\n/);
    assert.doesNotMatch((await repo.readNote(n.path)).summary, /MINE/);
  }
});
integrationTest('first AI answer seeds summary and image in preview, later answers follow it until the user clears it', async () => {
  const { repo } = fixture(), n = await topicNote(repo, 'Preview default');
  assert.equal((await repo.readNote(n.path)).preview, '', 'a new note has no Preview until the first answer');
  await repo.updateNote(n.path, { summary: '簡短結論', detail: '文字\n\n![相關圖片](https://example.com/image.jpg)' });
  assert.equal((await repo.readNote(n.path)).preview, '簡短結論\n\n![相關圖片](https://example.com/image.jpg)');
  await repo.updateNote(n.path, { summary: '第二次結論', detail: '新正文' });
  assert.equal((await repo.readNote(n.path)).preview, '第二次結論', 'a later answer follows the auto-written preview (owner 2026-11-01)');
  await repo.updateNote(n.path, { preview: '' });
  await repo.updateNote(n.path, { summary: '第三次結論' });
  assert.equal((await repo.readNote(n.path)).preview, '');
});
integrationTest('第二次研究更新預覽: a later summary replaces the auto-written preview and keeps paragraphs appended after it', async () => {
  const { repo, contents } = fixture(), n = await topicNote(repo, 'Follow summary');
  await repo.updateNote(n.path, { summary: '第一次結論', detail: '正文' });
  assert.match(contents.get(n.path), /preview-auto-hash: v1:[0-9a-f]+/);
  await repo.updateNote(n.path, { summary: '第二次結論', detail: '新正文' });
  assert.equal((await repo.readNote(n.path)).preview, '第二次結論');
  contents.set(n.path, contents.get(n.path).replace('> 第二次結論', '> 第二次結論\n>\n> 我自己補的一段'));
  await repo.updateNote(n.path, { summary: '第三次結論' });
  assert.equal((await repo.readNote(n.path)).preview, '第三次結論\n\n我自己補的一段');
});
integrationTest('Rewire 形狀舊筆記更新: legacy single-paragraph preview with a User Notes image adopts the new summary once, other legacy shapes stay', async () => {
  const { repo, contents } = fixture(), n = await topicNote(repo, 'Rewire');
  await repo.updateNote(n.path, { summary: '舊摘要' });
  const legacy = () => contents.get(n.path).replace(/^preview-auto-hash:.*\n/m, '');
  contents.set(n.path, legacy().replace('## 詳細內容', '## User Notes\n\n![[image 2.png]]\n\n## 詳細內容'));
  assert.doesNotMatch(contents.get(n.path), /preview-auto-hash/);
  assert.equal((await repo.readNote(n.path)).preview, '舊摘要\n\n![[image 2.png]]');
  await repo.updateNote(n.path, { summary: '新摘要' });
  assert.equal((await repo.readNote(n.path)).preview, '新摘要\n\n![[image 2.png]]');
  assert.match(contents.get(n.path), /preview-auto-hash: v1:[0-9a-f]+/);
  assert.doesNotMatch(contents.get(n.path), /## User Notes/);
  const once = contents.get(n.path).replace(/^updated:.*\n/m, '');
  await repo.updateNote(n.path, { summary: '新摘要' });
  assert.equal(contents.get(n.path).replace(/^updated:.*\n/m, ''), once, 'running the same summary again changes nothing');
});
integrationTest('preview a user edited, cleared or wrote explicitly is kept when a later summary arrives', async () => {
  const { repo, contents } = fixture(), n = await topicNote(repo, 'Owned preview');
  await repo.updateNote(n.path, { summary: '自動結論' });
  contents.set(n.path, contents.get(n.path).replace('> 自動結論', '> 自動結論，我改了一個字'));
  await repo.updateNote(n.path, { summary: '新結論' });
  assert.equal((await repo.readNote(n.path)).preview, '自動結論，我改了一個字');
  contents.set(n.path, contents.get(n.path).replace(/> \[!info\]- 預覽\n> [^\n]*\n/, ''));
  await repo.updateNote(n.path, { summary: '又一個結論' });
  assert.equal((await repo.readNote(n.path)).preview, '', 'a cleared preview stays blank for a v1 hash');
  const m = await topicNote(repo, 'Explicit preview', 'model-a', 'map-b');
  await repo.updateNote(m.path, { summary: '自動結論' });
  await repo.updateNote(m.path, { preview: '' });
  assert.equal((await repo.readNote(m.path)).previewAutoHash, 'manual');
  await repo.updateNote(m.path, { summary: '新結論' });
  assert.equal((await repo.readNote(m.path)).preview, '', 'an explicit empty write belongs to the user');
});
integrationTest('legacy previews that are multi-line, a list, image-first or empty are kept and marked manual', async () => {
  const { repo, contents } = fixture();
  const cases = ['兩行\n第二行', '- 清單一\n\n- 清單二', '![[a.png]]\n\n文字'];
  for (const [index, written] of cases.entries()) {
    const n = await topicNote(repo, `Legacy ${index}`, 'model-a', `map-l${index}`);
    await repo.updateNote(n.path, { preview: written });
    contents.set(n.path, contents.get(n.path).replace(/^preview-auto-hash:.*\n/m, ''));
    await repo.updateNote(n.path, { summary: '新摘要' });
    assert.equal((await repo.readNote(n.path)).preview, written);
    assert.equal((await repo.readNote(n.path)).previewAutoHash, 'manual');
  }
  const empty = await topicNote(repo, 'Legacy empty', 'model-a', 'map-le');
  await repo.updateNote(empty.path, { summary: '舊摘要' });
  contents.set(empty.path, contents.get(empty.path).replace(/^preview-auto-hash:.*\n/m, '').replace(/> \[!info\]- 預覽\n> [^\n]*\n\n/, ''));
  await repo.updateNote(empty.path, { summary: '新摘要' });
  assert.equal((await repo.readNote(empty.path)).preview, '');
  assert.equal((await repo.readNote(empty.path)).previewAutoHash, 'manual');
});
integrationTest('English notes follow the summary under the Preview heading', async () => {
  const { repo, contents } = fixture('en'), n = await topicNote(repo, 'English follow');
  await repo.updateNote(n.path, { summary: 'First conclusion' });
  await repo.updateNote(n.path, { summary: 'Second conclusion' });
  assert.match(contents.get(n.path), /> \[!info\]- Preview\n> Second conclusion/);
  assert.doesNotMatch(contents.get(n.path), /預覽|First conclusion\n>/);
  assert.equal((await repo.readNote(n.path)).preview, 'Second conclusion');
});
integrationTest('undo and redo of a summary change restore the preview text, preview-initialized and preview-auto-hash', async () => {
  const { repo, app, contents } = fixture(), n = await topicNote(repo, 'Undo preview');
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
  const view = new VisualAgentMapView({ app }, { repo, rebuildDerivedData: async () => {} });
  view.refreshCard = () => {}; view.historyTravel.updateHistoryButtons = () => {}; view.render = () => {}; view.mapWrite.hydrate = async () => {};
  view.map = map([n]);
  assert.equal((await repo.readNote(n.path)).previewAutoHash, '');
  await view.mapWrite.noteChange(n, { summary: '第一次' });
  const first = await repo.readNote(n.path);
  assert.equal(first.preview, '第一次');
  assert.match(first.previewAutoHash, /^v1:/);
  await view.mapWrite.noteChange(n, { summary: '第二次' });
  assert.equal((await repo.readNote(n.path)).preview, '第二次');
  await view.historyTravel.travel(false);
  const undone = await repo.readNote(n.path);
  assert.equal(undone.preview, '第一次'); assert.equal(undone.previewAutoHash, first.previewAutoHash);
  await view.historyTravel.travel(false);
  const blank = await repo.readNote(n.path);
  assert.equal(blank.preview, ''); assert.equal(blank.previewInitialized, false); assert.equal(blank.previewAutoHash, '');
  assert.doesNotMatch(contents.get(n.path), /preview-auto-hash/, 'the key is removed again, not left empty');
  await view.historyTravel.travel(true); await view.historyTravel.travel(true);
  const redone = await repo.readNote(n.path);
  assert.equal(redone.preview, '第二次'); assert.equal(redone.previewInitialized, true); assert.match(redone.previewAutoHash, /^v1:/);
});
integrationTest('counterexample: undo of a card summary change on a note with an unmerged User Notes image keeps the image, redo restores summary plus image (packet 1-fix F1)', async () => {
  const { repo, app, contents } = fixture(), n = await topicNote(repo, 'Undo usernotes');
  await repo.updateNote(n.path, { summary: '舊摘要' });
  contents.set(n.path, contents.get(n.path).replace(/^preview-auto-hash:.*\n/m, '').replace('## 詳細內容', '## User Notes\n\n![[image 2.png]]\n\n## 詳細內容'));
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
  const view = new VisualAgentMapView({ app }, { repo, rebuildDerivedData: async () => {} });
  view.refreshCard = () => {}; view.historyTravel.updateHistoryButtons = () => {}; view.render = () => {}; view.mapWrite.hydrate = async () => {};
  view.map = map([n]);
  await view.mapWrite.noteChange(n, { summary: '卡片改摘要' });
  assert.equal((await repo.readNote(n.path)).preview, '卡片改摘要\n\n![[image 2.png]]');
  await view.historyTravel.travel(false);
  assert.match((await repo.readNote(n.path)).preview, /!\[\[image 2\.png\]\]/, 'undo must not drop the User Notes image');
  assert.match(contents.get(n.path), /!\[\[image 2\.png\]\]/);
  assert.equal((await repo.readNote(n.path)).summary, '舊摘要');
  await view.historyTravel.travel(true);
  assert.equal((await repo.readNote(n.path)).preview, '卡片改摘要\n\n![[image 2.png]]');
});
integrationTest('counterexample: undo of a card summary change keeps a preview the user edited afterwards, while summary is restored (packet 1-fix M2)', async () => {
  const { repo, app, contents } = fixture(), n = await topicNote(repo, 'Undo user edit');
  await repo.updateNote(n.path, { summary: '第一次' });
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
  const view = new VisualAgentMapView({ app }, { repo, rebuildDerivedData: async () => {} });
  view.refreshCard = () => {}; view.historyTravel.updateHistoryButtons = () => {}; view.render = () => {}; view.mapWrite.hydrate = async () => {};
  view.map = map([n]);
  await view.mapWrite.noteChange(n, { summary: '第二次' });
  assert.equal((await repo.readNote(n.path)).preview, '第二次');
  contents.set(n.path, contents.get(n.path).replace('> 第二次', '> 第二次，我自己改的'));
  const edited = await repo.readNote(n.path);
  await view.historyTravel.travel(false);
  const undone = await repo.readNote(n.path);
  assert.equal(undone.summary, '第一次');
  assert.equal(undone.preview, '第二次，我自己改的', 'the user preview survives undo');
  assert.equal(undone.previewAutoHash, edited.previewAutoHash, 'the hash is left alone with it');
});
integrationTest('counterexample: undo of a card summary change keeps a User Notes section added afterwards, heading and all (packet 1-fix2 R2-M1)', async () => {
  const { repo, app, contents } = fixture(), n = await topicNote(repo, 'Undo new usernotes');
  await repo.updateNote(n.path, { summary: '第一次' });
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
  const view = new VisualAgentMapView({ app }, { repo, rebuildDerivedData: async () => {} });
  view.refreshCard = () => {}; view.historyTravel.updateHistoryButtons = () => {}; view.render = () => {}; view.mapWrite.hydrate = async () => {};
  view.map = map([n]);
  await view.mapWrite.noteChange(n, { summary: '第二次' });
  contents.set(n.path, contents.get(n.path).replace(/\n*$/, '\n\n## User Notes\n\n後來手加的內容\n'));
  await view.historyTravel.travel(false);
  const undone = await repo.readNote(n.path);
  assert.equal(undone.summary, '第一次');
  assert.match(contents.get(n.path), /\n## User Notes\n\n後來手加的內容\n/);
});
integrationTest('AI answer cannot replace preview edited while task was running', async () => {
  const { repo } = fixture(), n = await topicNote(repo, 'Manual preview');
  await repo.updateNote(n.path, { preview: '使用者的文字' });
  await repo.updateNote(n.path, { summary: 'AI 結論', detail: '![圖](https://example.com/image.jpg)' });
  assert.equal((await repo.readNote(n.path)).preview, '使用者的文字');
});
integrationTest('AI history refuses to undo over a later edit and retains the undo entry', async () => {
  const { repo, app } = fixture(), node = await topicNote(repo, 'Conflict guard');
  const before = await repo.readNote(node.path);
  await repo.updateNote(node.path, { summary: 'AI answer', detail: 'AI detail', status: 'completed' });
  const after = await repo.readNote(node.path);
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
  const view = new VisualAgentMapView({ app }, { repo, abortChartJobs: () => {} }); view.map = map([node]); view.render = () => {}; view.mapWrite.hydrate = async () => {};
  view.noteRecord.recordNoteWrite(node.path, before, after, 'Research');
  await repo.updateNote(node.path, { detail: 'Manual follow-up' });
  await assert.rejects(() => view.historyTravel.travel(false));
  assert.equal((await repo.readNote(node.path)).detail, 'Manual follow-up');
  assert.equal(view.history.canUndo, true);
  await repo.updateNote(node.path, { detail: 'AI detail' });
  await view.historyTravel.travel(false);
  assert.equal((await repo.readNote(node.path)).summary, before.summary);
  assert.equal(view.history.canRedo, true);
});
integrationTest('images follow related text and inline images are not duplicated', async () => {
  const { repo } = fixture(), n = await topicNote(repo, 'Inline images');
  const reference = '**配色建議**\n![配色](https://example.com/color.jpg)\n來源：https://example.com/source';
  await repo.updateNote(n.path, { summary: '結論', detail: '### 核心結論\n\n摘要\n\n### 關鍵知識\n\n配色建議：採用低彩度。\n\n另一項建議。\n\n### 證據與來源\n\n來源', visualReferences: reference });
  let detail = (await repo.readNote(n.path)).detail;
  assert.ok(detail.indexOf('![配色]') > detail.indexOf('配色建議：'));
  assert.ok(detail.indexOf('![配色]') < detail.indexOf('另一項建議'));
  assert.doesNotMatch(detail, /### 視覺參考/);
  await repo.updateNote(n.path, { visualReferences: reference });
  detail = (await repo.readNote(n.path)).detail;
  assert.equal((detail.match(/color.jpg/g) || []).length, 1);
  assert.match((await repo.readNote(n.path)).preview, /color.jpg/);
});
integrationTest('references in synthesized notes remain clickable after rebuilding, updates and source renames', async () => {
  const { repo, contents } = fixture(); const path = await repo.createMap('References', []), mapDoc = await repo.readMap(path);
  const first = await repo.createNote('Source A', 'a', mapDoc, path, 'workspace'), second = await repo.createNote('Source B', 'a', mapDoc, path, 'workspace');
  const integrated = await repo.createNote('Integrated', 'a', mapDoc, path, 'workspace'); mapDoc.nodes.push(first, second, integrated); await repo.saveMap(path, mapDoc);
  await repo.updateNote(integrated.path, {sourcePaths: [first.path, second.path], detail: 'Knowledge'});
  await repo.rebuildDerivedData(); await repo.updateNote(integrated.path, {summary: 'Updated'}); await repo.rebuildDerivedData();
  const text = contents.get(integrated.path);
  assert.match(text, /## 關聯連結/);
  assert.ok(text.includes('[[' + first.path.replace(/\.md$/, '') + ']]'));
  assert.ok(text.includes('[[' + second.path.replace(/\.md$/, '') + ']]'));
  assert.equal((text.match(/## 關聯連結/g) || []).length, 1);
  assert.equal((await repo.readNote(integrated.path)).detail, 'Knowledge');
  const renamed = await repo.renameNote(first.path, 'Source renamed'); await repo.rebuildDerivedData();
  assert.ok(contents.get(integrated.path).includes('[[' + renamed.replace(/\.md$/, '') + ']]'));
  assert.deepEqual((await repo.readNote(integrated.path)).sourcePaths, [renamed, second.path]);
  const moved = await repo.moveUnique(renamed, repo.topicFolder(path, 'Unassigned'));
  await repo.rebuildDerivedData();
  assert.ok(contents.get(integrated.path).includes('[[' + moved.replace(/\.md$/, '') + ']]'));
});
integrationTest('dragging synthesized roots persists coordinates and removal preserves notes with undo', async () => {
  const {repo,app} = fixture(), path = await repo.createMap('Root operations', []), mapDoc = await repo.readMap(path);
  const first = await repo.createNote('First','a',mapDoc,path,'workspace'), second=await repo.createNote('Second','a',mapDoc,path,'workspace'); mapDoc.nodes.push(first,second);await repo.saveMap(path,mapDoc);
  let pending=Promise.resolve();
  const plugin={abortChartJobs:()=>{},addChartsAfterWrite:()=>{},repo,settings:{...DEFAULT_SETTINGS},currentModelChoice() { return { model: this.settings.cliModel, reasoning: this.settings.cliReasoning }; },rebuildDerivedData:(_scope,scoped)=>(scoped??repo).rebuildDerivedData(),askModel:async()=>({summary:'Merged',detail:'Knowledge',visualReferences:[],suggestions:[]}),mutate(work){pending=pending.then(work);return pending}};
  const {VisualAgentMapView}=load('experiences/visual-map/view.ts',{obsidian},{requestAnimationFrame:run=>{run();return 1},cancelAnimationFrame(){}}); const view=new VisualAgentMapView({app},plugin);view.path=path;view.map=mapDoc;view.selection.toggleMultiSelect();view.render=()=>{};view.mapCamera.focusNode=()=>{};view.edgeLayer.drawEdges=()=>{};view.historyTravel.updateHistoryButtons=()=>{};
  await createIntegratedNode(view, 'Combined', [first,second], 'Combine');
  const root=view.map.nodes.find(n=>n.id!==first.id&&n.id!==second.id); assert.equal(root.parentId,null);assert.equal(view.selection.state.multiSelectMode,false);
  const origin={x:root.x,y:root.y}; const events=new Map(),card={style:{},setPointerCapture(){},addEventListener(name,fn){events.set(name,fn)},removeEventListener(name){events.delete(name)}};
  view.enableDrag(card,root);events.get('pointerdown')({target:{closest(){return null}},button:0,clientX:10,clientY:10,pointerId:1});assert.equal(view.canvasHold.dragging,true);
  events.get('pointermove')({clientX:80,clientY:50});events.get('pointerup')({type:'pointerup'});await pending;
  const saved=(await repo.readMap(path)).nodes.find(n=>n.id===root.id); assert.equal(saved.x,origin.x+70);assert.equal(saved.y,origin.y+40);assert.equal(view.canvasHold.dragging,false);
  await view.topicRemoval.removeToUnassigned(saved,false);assert.ok(!(await repo.readMap(path)).nodes.some(n=>n.id===root.id));assert.equal((await repo.collectionFiles(path,'Unassigned')).length,1);
  await view.historyTravel.travel(false);assert.ok((await repo.readMap(path)).nodes.some(n=>n.id===root.id));assert.ok(app.vault.getAbstractFileByPath(root.path));
});
integrationTest('switching the interface language preserves exact existing Markdown bytes', async () => {
  const { app, contents, repo } = fixture('zh-TW');
  const note = await topicNote(repo, '保留原文');
  const before = contents.get(note.path);
  const { default: Plugin } = load('main.ts', { obsidian });
  const plugin = new Plugin(); plugin.settings = repo.settings;
  plugin.repo = repo; plugin.saveData = async () => {}; plugin.views = () => [];
  plugin.refreshLocalizedEntrypoints = () => {}; plugin.settingTab = { update() {}, refreshAfterLanguageChange() {} };
  await plugin.changeLanguage('en');
  await plugin.changeLanguage('zh-TW');
  assert.equal(contents.get(note.path), before);
  assert.equal(await app.vault.read(app.vault.getAbstractFileByPath(note.path)), before);
});
integrationTest('Markdown reader accepts only Markdown and reads the full file without changing it', async () => {
  const api = load('ai/reference-materials.ts', { obsidian });
  const body = 'Full source sentinel\n'.repeat(1_000) /* 21_000 chars: past the 14_000 per-document batch size (ai/reference-materials.ts:52) */;
  const file = { extension: 'md', path: 'Maps/Source.md' };
  const result = await api.readMarkdownFile({ vault: { read: async selected => { assert.equal(selected, file); return body; } } }, file);
  assert.equal(result.path, file.path); assert.equal(result.content, body); assert.equal(result.external, undefined);
  await assert.rejects(api.readMarkdownFile({ vault: { read: async () => { throw new Error('should not read'); } } }, { extension: 'pdf', path: 'Source.pdf' }), /Only Markdown/);
});
integrationTest('legacy reference metadata is preserved but no longer copied when duplicating a map', async () => {
  const { repo } = fixture(); const note = await topicNote(repo, 'Reference owner', 'model');
  await repo.updateNote(note.path, { referencePaths: ['Evidence.pdf', 'Other.md'], detail: 'Keep all detail' });
  const preserved = await repo.readNote(note.path);
  assert.deepEqual(preserved.referencePaths, ['Evidence.pdf', 'Other.md']); assert.equal(preserved.detail, 'Keep all detail');
  const source = fs.readFileSync(path.join(root, 'main.ts'), 'utf8');
  assert.doesNotMatch(source, /referencePaths:\s*note\.referencePaths/);
});
integrationTest('persisted JSON validates all exchange fields and optional suggestion parent without rewriting input', async () => {
  const { AiExchangeLog } = load('ai-exchange-log.ts');
  const { PendingSuggestions } = load('pending-suggestions.ts');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-json-boundary-'));
  try {
    const file = path.join(directory, 'exchanges.json');
    const valid = { id: '1', startedAt: 'now', topic: 'Topic', mode: 'task', model: 'test', effort: 'low', request: 'prompt', response: 'answer', status: 'completed', error: '' };
    const invalid = Object.keys(valid).map(key => ({ ...valid, [key]: 12 }));
    const text = JSON.stringify([valid, ...invalid, { ...valid, status: 'unknown' }]); fs.writeFileSync(file, text);
    const errors = []; const log = new AiExchangeLog(nodeFsAdapter, file, error => errors.push(error)); await log.load();
    assert.equal(log.getEntries().length, 0); assert.equal(errors.length, 1);
    log.begin({ ...valid, id: 'new' }); await log.flush(); assert.equal(fs.readFileSync(file, 'utf8'), text);
    for (const Store of [AiExchangeLog, PendingSuggestions]) {
      const failures = []; const broken = new Store(nodeFsAdapter, file, error => failures.push(error));
      fs.writeFileSync(file, '{broken'); await broken.load(); assert.equal(failures.length, 1);
      fs.rmSync(file); const missing = new Store(nodeFsAdapter, file, error => failures.push(error)); await missing.load(); assert.equal(failures.length, 1);
    }
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

integrationTest('repository: titles differing only in case get distinct file names, existing files are untouched', async () => {
  const { repo, app } = fixture('en');
  const mapPath = await repo.createMap('Case map', []);
  const map = await repo.readMap(mapPath);
  const first = await repo.createNote('Apple', 'gpt-6-luna', map, mapPath, 'workspace');
  const second = await repo.createNote('apple', 'gpt-6-luna', map, mapPath, 'workspace');
  assert.notEqual(first.path.toLowerCase(), second.path.toLowerCase());
  assert.match(second.path, / 2\.md$/);
  assert.ok(app.vault.getAbstractFileByPath(first.path));
  assert.equal(first.path.endsWith('/Apple.md'), true);
});

integrationTest('topic remembers its content template and format issues in frontmatter', async () => {
  const { repo, app } = fixture('en');
  const map = { id: 'm', title: 'M', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  const mapPath = 'Agent Workspace/Topics/M/Map.md';
  await repo.ensureTopicFolders('Agent Workspace/Topics/M'); await app.vault.create(mapPath, core.serializeMap(map));
  const node = await repo.createNote('T', 'model-a', map, mapPath, 'workspace');
  assert.equal((await repo.readNote(node.path)).detailTemplateId, undefined);
  assert.deepEqual(plain((await repo.readNote(node.path)).detailFormatIssues), []);
  await repo.updateNote(node.path, { detailTemplateId: 't1', detailFormatIssues: ['Examples: need 3, got 2'] });
  let note = await repo.readNote(node.path);
  assert.equal(note.detailTemplateId, 't1'); assert.deepEqual(plain(note.detailFormatIssues), ['Examples: need 3, got 2']);
  const raw = await app.vault.read(app.vault.getAbstractFileByPath(node.path));
  assert.match(raw, /detail-template: "?t1"?/);
  await repo.updateNote(node.path, { detailTemplateId: '', detailFormatIssues: [] });
  note = await repo.readNote(node.path);
  assert.equal(note.detailTemplateId, undefined); assert.deepEqual(plain(note.detailFormatIssues), []);
  assert.doesNotMatch(await app.vault.read(app.vault.getAbstractFileByPath(node.path)), /detail-format-issues|detail-template/);
});
integrationTest('topic title suggestion: frontmatter round trip, removed by an explicit undefined, kept by a patch without the key, an old note reads the same', async () => {
  const { repo, app } = fixture('en');
  const map = { id: 'm', title: 'M', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  const mapPath = 'Agent Workspace/Topics/M/Map.md';
  await repo.ensureTopicFolders('Agent Workspace/Topics/M'); await app.vault.create(mapPath, core.serializeMap(map));
  const node = await repo.createNote('Old claim', 'model-a', map, mapPath, 'workspace');
  const rawOf = () => app.vault.read(app.vault.getAbstractFileByPath(node.path));
  assert.equal('titleSuggestion' in (await repo.readNote(node.path)), false);
  assert.doesNotMatch(await rawOf(), /title-suggestion/);
  const suggestion = { title: 'New claim: with colon', reason: 'The study found no effect.', for: 'Old claim' };
  await repo.updateNote(node.path, { titleSuggestion: suggestion });
  assert.deepEqual(plain((await repo.readNote(node.path)).titleSuggestion), suggestion);
  assert.match(await rawOf(), /title-suggestion-for: /);
  await repo.updateNote(node.path, { summary: 'later write' });
  assert.deepEqual(plain((await repo.readNote(node.path)).titleSuggestion), suggestion, 'a patch without the key leaves it');
  await repo.updateNote(node.path, { title: 'Renamed' });
  const renamed = await repo.readNote(node.path);
  assert.equal(renamed.title, 'Renamed'); assert.equal(renamed.titleSuggestion.for, 'Old claim', 'a rename alone does not touch it (the helper hides it)');
  await repo.updateNote(node.path, { titleSuggestion: undefined });
  assert.equal('titleSuggestion' in (await repo.readNote(node.path)), false);
  assert.doesNotMatch(await rawOf(), /title-suggestion/);
  // A note missing any of the three keys has none.
  await repo.updateNote(node.path, { titleSuggestion: { ...suggestion, reason: '' } });
  assert.equal('titleSuggestion' in (await repo.readNote(node.path)), false);
});
const { failureReason, LAST_ERROR_LIMIT } = load('repository.ts', { obsidian });
test('failureReason keeps the raw message, collapses whitespace and cuts it to the limit', () => {
  assert.equal(failureReason(new Error("You've hit\n your   usage limit ")), "You've hit your usage limit");
  assert.equal(failureReason('plain'), 'plain');
  const long = failureReason(new Error('y'.repeat(LAST_ERROR_LIMIT + 50)));
  assert.equal([...long].length, LAST_ERROR_LIMIT);
  assert.ok(long.endsWith('…'));
});
integrationTest('last-error is written for a failed topic, cleared by a completed write and kept by a status-only restore', async () => {
  const { repo, app } = fixture('en');
  const map = { id: 'm', title: 'M', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  const mapPath = 'Agent Workspace/Topics/M/Map.md';
  await repo.ensureTopicFolders('Agent Workspace/Topics/M'); await app.vault.create(mapPath, core.serializeMap(map));
  const node = await repo.createNote('T', 'model-a', map, mapPath, 'workspace');
  const raw = async () => app.vault.read(app.vault.getAbstractFileByPath(node.path));
  assert.equal((await repo.readNote(node.path)).lastError, '');
  await repo.updateNote(node.path, { status: 'error', lastError: "You've hit your usage limit" });
  assert.equal((await repo.readNote(node.path)).lastError, "You've hit your usage limit");
  assert.match(await raw(), /last-error:/);
  await repo.updateNote(node.path, { status: 'running' });
  await repo.updateNote(node.path, { status: 'error' });
  assert.equal((await repo.readNote(node.path)).lastError, "You've hit your usage limit", 'a status-only write (stopped run restoring its status) leaves the reason');
  await repo.updateNote(node.path, { status: 'completed' });
  assert.equal((await repo.readNote(node.path)).lastError, '');
  assert.doesNotMatch(await raw(), /last-error/, 'success clears the stored reason');
  await repo.updateNote(node.path, { status: 'error', lastError: 'again' });
  await repo.updateNote(node.path, { lastError: '' });
  assert.doesNotMatch(await raw(), /last-error/, 'an empty reason writes no key');
});
integrationTest('topic remembers its tone override in frontmatter `tone`; clearing removes it', async () => {
  const { repo, app } = fixture('en');
  const map = { id: 'm', title: 'M', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  const mapPath = 'Agent Workspace/Topics/M/Map.md';
  await repo.ensureTopicFolders('Agent Workspace/Topics/M'); await app.vault.create(mapPath, core.serializeMap(map));
  const node = await repo.createNote('T', 'model-a', map, mapPath, 'workspace');
  assert.equal((await repo.readNote(node.path)).toneId, undefined);
  await repo.updateNote(node.path, { toneId: 'magazine' });
  assert.equal((await repo.readNote(node.path)).toneId, 'magazine');
  assert.match(await app.vault.read(app.vault.getAbstractFileByPath(node.path)), /tone: "?magazine"?/);
  await repo.updateNote(node.path, { toneId: '' });
  assert.equal((await repo.readNote(node.path)).toneId, undefined);
  assert.doesNotMatch(await app.vault.read(app.vault.getAbstractFileByPath(node.path)), /^tone:/m);
});
integrationTest('visual reference without a related paragraph goes before the sources section (zh and en)', async () => {
  const { canonicalDetail } = load('ai/result-utils.ts');
  const reference = '**Pic**\n\n![Pic](https://x/y.png)\n\nSource: https://x';
  {
    const { repo } = fixture('en'); const n = await topicNote(repo, 'English picture');
    await repo.updateNote(n.path, { detail: canonicalDetail('### Key knowledge\n\nK', 'en'), visualReferences: reference });
    assert.match((await repo.readNote(n.path)).detail, /### Background and mechanism\n\nK/, '0.29.0 heading rewritten to the new name');
    const detail = (await repo.readNote(n.path)).detail;
    assert.ok(detail.indexOf('**Pic**') > detail.indexOf('\nK\n'), 'after the knowledge text');
    assert.ok(detail.indexOf('**Pic**') < detail.indexOf('### Sources'), 'before the sources section');
  }
  {
    const { repo } = fixture(); const n = await topicNote(repo, '中文圖片');
    await repo.updateNote(n.path, { detail: canonicalDetail('### 關鍵知識\n\nK', 'zh-TW'), visualReferences: reference });
    const detail = (await repo.readNote(n.path)).detail;
    assert.ok(detail.indexOf('**Pic**') > detail.indexOf('\nK\n'));
    assert.ok(detail.indexOf('**Pic**') < detail.indexOf('### 來源'));
  }
  {
    const { repo } = fixture('en'); const n = await topicNote(repo, 'No sources picture');
    const template = { id: 't1', name: 'T', sections: [{ id: 'a', name: 'A', description: '', role: 'none', aliases: [] }, { id: 'b', name: 'B', description: '', role: 'log', aliases: [] }] };
    await repo.updateNote(n.path, { detail: canonicalDetail('### A\n\nK', 'en', template), visualReferences: reference }, { detailTemplate: template });
    const detail = (await repo.readNote(n.path)).detail;
    assert.ok(detail.indexOf('**Pic**') > detail.indexOf('### B'), 'at the end');
    assert.match(detail, /Source: https:\/\/x$/);
  }
});
integrationTest('visual reference placement: a sources alias equal to another section name is not the sources heading', async () => {
  const { canonicalDetail } = load('ai/result-utils.ts');
  const reference = '**Pic**\n\n![Pic](https://x/y.png)\n\nSource: https://x';
  const { repo } = fixture('en'); const n = await topicNote(repo, 'Alias picture');
  const template = { id: 't1', name: 'T', sections: [
    { id: 'a', name: 'A', description: '', role: 'none', aliases: [] },
    { id: 'n', name: 'Notes', description: '', role: 'none', aliases: [] },
    { id: 'r', name: 'Refs', description: '', role: 'sources', aliases: ['Notes'] }] };
  await repo.updateNote(n.path, { detail: canonicalDetail('### A\n\nK\n\n### Notes\n\nN\n\n### Refs\n\nE', 'en', template), visualReferences: reference }, { detailTemplate: template });
  const detail = (await repo.readNote(n.path)).detail;
  assert.ok(detail.indexOf('**Pic**') > detail.indexOf('\nN\n'), 'after the Notes section text');
  assert.ok(detail.indexOf('**Pic**') < detail.indexOf('### Refs'), 'before the sources section');
});
integrationTest('legacy Visual References section moves into Detail before the Standard sources heading on rebuild (zh and en)', async () => {
  const { canonicalDetail } = load('ai/result-utils.ts');
  const legacy = '\n\n## Visual References\n\n**Pic**\n\n![Pic](https://x/y.png)\n\nSource: https://x\n';
  for (const [language, knowledge, sources] of [['zh-TW', '背景與機制', '來源'], ['en', 'Background and mechanism', 'Sources']]) {
    const { repo, contents } = fixture(language); const n = await topicNote(repo, `Legacy ${language}`); await repo.createMap(`Legacy ${language}`, [n]);
    await repo.updateNote(n.path, { detail: canonicalDetail(`### ${knowledge}\n\nK`, language) });
    contents.set(n.path, `${contents.get(n.path).trimEnd()}${legacy}`);
    await repo.rebuildDerivedData();
    const raw = contents.get(n.path);
    assert.doesNotMatch(raw, /## Visual References/, language);
    const detail = (await repo.readNote(n.path)).detail;
    const image = detail.indexOf('![Pic](https://x/y.png)');
    assert.ok(image > detail.indexOf(`### ${knowledge}\n\nK`), `${language}: after the key knowledge text\n${detail}`);
    assert.ok(image < detail.indexOf(`### ${sources}`), `${language}: before the sources heading\n${detail}`);
    assert.match(detail, new RegExp(`\\*\\*Pic\\*\\*\\n\\n!\\[Pic\\]\\(https://x/y\\.png\\)\\n\\nSource: https://x\\n\\n### ${sources}`), language);
  }
});
integrationTest('note-style-editorial: a note that still carries the 0.29.0 headings gets the picture before its "Evidence and sources" heading (zh and en)', async () => {
  const reference = '**Pic**\n\n![Pic](https://x/y.png)\n\nSource: https://x';
  for (const [language, knowledge, sources] of [['zh-TW', '關鍵知識', '證據與來源'], ['en', 'Key knowledge', 'Evidence and sources']]) {
    const { repo } = fixture(language); const n = await topicNote(repo, `Old headings ${language}`);
    await repo.updateNote(n.path, { detail: `### ${knowledge}\n\nK\n\n### ${sources}\n\nE`, visualReferences: reference });
    const detail = (await repo.readNote(n.path)).detail;
    assert.ok(detail.indexOf('**Pic**') > detail.indexOf('\nK\n'), `${language}: after the knowledge text`);
    assert.ok(detail.indexOf('**Pic**') < detail.indexOf(`### ${sources}`), `${language}: before the old sources heading\n${detail}`);
  }
});

// Merge cards: structure merge with a real repository fixture.
const mergeHarness = async ({ details = ['Alpha detail', '', 'Gamma detail'], parentModel = 'a', parentSource = 'workspace', shim = obsidian, origin, globals = {} } = {}) => {
  const {repo,app,contents} = fixture(), path = await repo.createMap('Merge ops', []), mapDoc = await repo.readMap(path);
  const names = ['Alpha', 'Beta', 'Gamma'], kids = {};
  const parent = await repo.createNote('Parent',parentModel,mapDoc,path,parentSource); mapDoc.nodes.push(parent);
  const sources = [];
  for (const [index, name] of names.entries()) {
    const n = await repo.createNote(name,'a',mapDoc,path,'workspace',{detail: details[index]}); n.parentId = parent.id; n.x = 400; n.y = 300 - index * 100; mapDoc.nodes.push(n); sources.push(n);
    if (origin && index === 0) await repo.updateNote(n.path, { thinkingOrigin: origin });
  }
  const kid = await repo.createNote('Alpha child','a',mapDoc,path,'workspace'); kid.parentId = sources[0].id; mapDoc.nodes.push(kid);
  await repo.saveMap(path, mapDoc);
  let pending=Promise.resolve();
  const plugin={repo,settings:{...DEFAULT_SETTINGS},rebuildDerivedData:(_scope,scoped)=>(scoped??repo).rebuildDerivedData(),mutate(work){pending=pending.then(work);return pending},running:new Set(), abortChartJobs: () => {}, addChartsAfterWrite: () => {},quickExpandPending:new Set(),activeTasks:new Map(),expansionBatches:new Map(),currentModelChoice(){return {model:this.settings.cliModel,reasoning:'auto'}}};
  const {VisualAgentMapView}=load('experiences/visual-map/view.ts',{obsidian:shim},{requestAnimationFrame:run=>{run();return 1},cancelAnimationFrame(){},...globals}); const view=new VisualAgentMapView({app},plugin);
  view.path=path;view.map=mapDoc;view.render=()=>{};view.mapCamera.focusNode=()=>{};view.edgeLayer.drawEdges=()=>{};view.historyTravel.updateHistoryButtons=()=>{};
  await view.mapWrite.hydrate();
  const fm = file => { const text = contents.get(file) ?? ''; const get = key => text.match(new RegExp('^' + key + ': (.*)$', 'm'))?.[1]?.trim(); return { state: get('topic-state'), mapId: get('agent-map-id'), status: get('status') }; };
  const shape = async () => { const m = await repo.readMap(path); return { nodes: m.nodes.map(n => [n.id, n.path, n.parentId]), files: Object.fromEntries(m.nodes.map(n => [n.path, fm(n.path)])), unassigned: (await repo.collectionFiles(path,'Unassigned')).map(f => f.path).sort() }; };
  const merge = async title => { view.selection.replaceMulti(sources.map(n => n.id)); const sel = view.mergeFlow.mergeCheck(); assert.equal(sel.ok, true); await view.mergeFlow.mergeSelected(title, { path, mapId: mapDoc.id, sources: sel.sources.map(n => ({ id: n.id, path: n.path })) }); };
  return {repo,app,contents,path,mapDoc,parent,sources,kid,view,plugin,fm,shape,merge};
};
integrationTest('merging sibling topics builds the new note, moves sources to Unassigned and re-parents their children', async () => {
  const h = await mergeHarness(); const before = await h.shape(); const historyBefore = h.view.history.canUndo;
  const sourceIds = h.sources.map(n => n.id), sourcePaths = h.sources.map(n => n.path);
  await h.merge('Merged'); 
  const m = await h.repo.readMap(h.path); const merged = m.nodes.find(n => !sourceIds.includes(n.id) && n.id !== h.parent.id && n.id !== h.kid.id);
  assert.ok(merged); assert.equal(merged.parentId, h.parent.id); assert.ok(merged.path.includes('/Notes/'));
  // Reading order is Gamma (y=100), Beta (200), Alpha (300): the new card sits where Gamma was.
  assert.deepEqual([merged.x, merged.y], [400, 100]); assert.equal(m.nodes.findIndex(n => n.id === merged.id), 1);
  assert.equal(m.nodes.some(n => sourceIds.includes(n.id)), false);
  assert.equal(m.nodes.find(n => n.id === h.kid.id).parentId, merged.id);
  const note = await h.repo.readNote(merged.path);
  assert.equal(note.detail.trim(), '### Gamma\n\nGamma detail\n\n### Alpha\n\nAlpha detail'); assert.equal(h.fm(merged.path).status, 'completed');
  const unassigned = (await h.repo.collectionFiles(h.path,'Unassigned')).map(f => f.path);
  assert.equal(unassigned.length, 3);
  for (const file of unassigned) { assert.equal(h.fm(file).state, 'unassigned'); }
  assert.equal(note.sourcePaths.length, 3); assert.deepEqual([...note.sourcePaths].sort(), unassigned.slice().sort());
  assert.equal(sourcePaths.some(p => h.app.vault.getAbstractFileByPath(p)), false);
  assert.equal(h.view.selection.state.selected, merged.id); assert.equal(h.view.selection.state.multiSelectMode, false);
  assert.equal(h.view.history.undoEntry.label, 'Merge cards');
  assert.notEqual(historyBefore, undefined); assert.ok(before.nodes.length === 5);
});
integrationTest('merging empty topics gives an idea note with an empty Detail', async () => {
  const h = await mergeHarness({ details: ['', '', ''] });
  await h.merge('Blank merge');
  const merged = (await h.repo.readMap(h.path)).nodes.find(n => n.path.includes('Blank merge'));
  assert.equal(h.fm(merged.path).status, 'idea'); assert.equal((await h.repo.readNote(merged.path)).detail.trim(), '');
});
integrationTest('one undo restores the sources exactly; redo and a second undo repeat it', async () => {
  const h = await mergeHarness(); const original = await h.shape();
  await h.merge('Merged'); const merged = await h.shape();
  assert.notDeepEqual(merged.nodes, original.nodes);
  await h.view.historyTravel.travel(false); const undone = await h.shape();
  assert.deepEqual(undone.nodes, original.nodes, 'ids, original full paths and parents are back');
  for (const source of h.sources) assert.deepEqual(h.fm(source.path), { ...h.fm(source.path), state: 'active', mapId: h.mapDoc.id });
  assert.equal(undone.unassigned.length, 1, 'only the merged note waits in Unassigned');
  assert.equal(h.fm(undone.unassigned[0]).state, 'unassigned');
  assert.equal((await h.repo.readMap(h.path)).nodes.find(n => n.id === h.kid.id).parentId, h.sources[0].id);
  await h.view.historyTravel.travel(true); assert.deepEqual(await h.shape(), merged);
  await h.view.historyTravel.travel(false); assert.deepEqual(await h.shape(), undone);
  await h.view.historyTravel.travel(true); assert.deepEqual(await h.shape(), merged);
  assert.equal(h.view.history.canUndo, true); h.view.history.undo(); assert.equal(h.view.history.canUndo, false, 'the merge was exactly one history entry');
});
integrationTest('a failure while moving a source rolls the files, lifecycle and map back and parks the new note', async () => {
  const h = await mergeHarness(); const original = await h.shape(); const originalMap = JSON.stringify((await h.repo.readMap(h.path)).nodes);
  const move = h.repo.moveUnique.bind(h.repo); let calls = 0;
  h.repo.moveUnique = async (...args) => { calls++; if (calls === 2) throw new Error('disk full'); return move(...args); };
  await assert.rejects(() => h.merge('Merged'), /disk full/);
  h.repo.moveUnique = move;
  const after = await h.shape();
  assert.deepEqual(JSON.stringify((await h.repo.readMap(h.path)).nodes), originalMap);
  for (const source of h.sources) { assert.ok(h.app.vault.getAbstractFileByPath(source.path)); assert.equal(h.fm(source.path).state, 'active'); assert.equal(h.fm(source.path).mapId, h.mapDoc.id); }
  assert.equal(after.unassigned.length, 1, 'the new note is parked, not deleted');
  assert.equal(h.fm(after.unassigned[0]).state, 'unassigned');
  assert.equal(h.view.history.canUndo, false, 'no history entry after a failed merge');
  assert.deepEqual(after.nodes, original.nodes);
});
integrationTest('a failed saveMap during a merge also restores everything', async () => {
  const h = await mergeHarness(); const original = await h.shape();
  const save = h.repo.saveMap.bind(h.repo); let calls = 0;
  h.repo.saveMap = async (...args) => { calls++; if (calls === 1) throw new Error('map locked'); return save(...args); };
  await assert.rejects(() => h.merge('Merged'), /map locked/);
  h.repo.saveMap = save;
  const after = await h.shape(); assert.deepEqual(after.nodes, original.nodes);
  for (const source of h.sources) assert.equal(h.fm(source.path).state, 'active');
  assert.equal(after.unassigned.length, 1); assert.equal(h.view.history.canUndo, false);
});
integrationTest('merge is refused while a selected topic has an AI task running, and writes nothing', async () => {
  const h = await mergeHarness(); const original = await h.shape();
  h.plugin.running.add(h.sources[1].path);
  h.view.selection.replaceMulti(h.sources.map(n => n.id));
  assert.deepEqual(plain(h.view.mergeFlow.mergeCheck()), { ok: false, reason: 'ui.merge_busy' });
  await h.view.mergeFlow.mergeSelected('Merged', { path: h.path, mapId: h.mapDoc.id, sources: h.sources.map(n => ({ id: n.id, path: n.path })) });
  assert.deepEqual(await h.shape(), original); assert.equal(h.view.history.canUndo, false);
});
// Merge cards, AI merge: a stubbed model, a real repository, the real view code.
const aiMergeHarness = async (options = {}) => {
  const dom = require('../support-dom.cjs'), notices = [];
  const shim = { ...obsidian, Notice: dom.makeNotice(notices), Modal: dom.makeModal() };
  const h = await mergeHarness({ shim, globals: { createFragment: dom.createFragment }, ...options });
  h.repo.settings.cliModel = 'claude:sonnet'; h.plugin.settings.cliModel = 'claude:sonnet';
  let queue = Promise.resolve(); h.plugin.mutate = work => { const result = queue.then(work); queue = result.catch(() => {}); return result; };
  h.shim = shim; h.notices = notices; h.asks = []; h.usage = []; h.started = 0; h.failures = [];
  h.answer = async () => ({ summary: 'Merged one-liner', detail: '### Facts\n\nAlpha detail and Gamma detail', visualReferences: [], formatIssues: [], suggestions: [] });
  h.plugin.askModel = async (context, model, reasoning, signal) => { h.asks.push({ context, model, reasoning }); return h.answer(signal, context); };
  h.plugin.confirmAiUsage = async (model, run) => { h.usage.push(model); if (h.decline) return false; await run(); return true; };
  h.plugin.recordFailure = (label, error) => { h.failures.push(label); return `${label}: ${error.message}`; };
  h.files = () => [...h.contents.entries()].sort(([a], [b]) => a.localeCompare(b));
  h.snapshot = () => ({ id: h.mapDoc.id, parentId: h.parent.id, path: h.path, mapId: h.mapDoc.id, sources: h.sources.map(n => ({ id: n.id, path: n.path })) });
  h.begin = async (title = 'AI merged', signal = new AbortController().signal) => {
    h.view.selection.replaceMulti(h.sources.map(n => n.id));
    const check = h.view.mergeFlow.mergeCheck(); assert.equal(check.ok, true);
    const snapshot = { path: h.path, mapId: h.mapDoc.id, parentId: check.parentId, sources: check.sources.map(n => ({ id: n.id, path: n.path })) };
    const began = await h.view.mergeFlow.startMergeDraft(title, snapshot, () => { h.started++; }, signal);
    return { began, task: h.view.mergeFlow.mergeDrafts.tasks.get(h.path), snapshot };
  };
  h.untilSettled = async task => { await task.run; };
  // The merge is applied by the run itself (no draft step): these read what it left behind.
  h.mergedNode = async title => (await h.repo.readMap(h.path)).nodes.find(n => n.path.includes(title));
  h.marks = () => h.view.noteRecord.justDone;
  h.marked = () => h.marks().cards(h.mapDoc.id, h.view.map.nodes, h.view.notes);
  /** 「復原」 beside the marked card, as research-paint.ts presses it. */
  h.undoMade = async () => { h.view.historyTravel.undoStep(h.marks().stepOf(h.mapDoc.id)); await h.plugin.mutate(async () => {}); };
  return h;
};
const abortable = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
integrationTest('AI merge: usage notice first, a locked "merging" task while the model runs, then the result is applied with no draft step (one history step, its card marked with an Undo)', async () => {
  const h = await aiMergeHarness(); const original = await h.shape(); const files = h.files();
  let release; const gate = new Promise(resolve => { release = resolve; });
  const answer = h.answer; h.answer = async (...args) => { await gate; return answer(...args); };
  const { began, task: live } = await h.begin();
  assert.equal(began, true);
  assert.equal(h.usage.length, 1); assert.equal(h.started, 1);
  assert.equal(live.state, 'running', 'running (with Stop) before the model answers');
  for (const source of h.sources) assert.equal(h.view.runAvailability.isMerging(source.id), true, 'every selected card is merging');
  for (const other of [h.parent, h.kid]) assert.equal(h.view.runAvailability.isMerging(other.id), false, 'other cards are not');
  assert.deepEqual(h.files(), files, 'nothing is written while the model runs'); assert.deepEqual(await h.shape(), original);
  release(); await h.untilSettled(live);
  assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0, 'the task is gone once the result is written');
  for (const source of h.sources) assert.equal(h.view.runAvailability.isMerging(source.id), false);
  const merged = await h.mergedNode('AI merged'); assert.ok(merged, 'the AI result was applied without any review');
  assert.equal((await h.repo.readNote(merged.path)).summary, 'Merged one-liner');
  assert.equal(h.view.history.undoEntry.label, 'Merge cards');
  assert.equal(h.marked().length, 1, 'the merged card is marked on the map; nothing is said');
  assert.equal(h.notices.some(m => /draft/i.test(m)), false, 'no “merge draft” Notice any more');
  assert.equal(h.view.reviewMergeDraft, undefined, 'no review step exists');
  assert.equal(h.marks().stepOf(h.mapDoc.id), h.view.history.undoEntry, 'its Undo is offered while this is the newest step');
  await h.undoMade();
  assert.deepEqual((await h.shape()).nodes, original.nodes); assert.equal(h.view.history.canUndo, false);
  assert.equal(h.marks().stepOf(h.mapDoc.id), undefined, 'undone: nothing is marked');
});
integrationTest('FB1 F1: one AI merge raises the unreadable-structure Notice once (not for the check or the write); the unreadable structure file is the topic type style\'s (was: the workspace template block; grilling Q10)', async () => {
  const h = await aiMergeHarness();
  Object.assign(h.plugin.settings, { workspaceFolder: 'WS', noteStylesFolder: 'WS/S', noteStyleByKind: { topic: 'file:Bad' }, language: 'en' });
  const files = { 'WS/S/Styles/Bad.md': '---\nstructure: Bad\n---\n', 'WS/S/Structures/Bad.md': '## A\nbody\n%% never closed\nmore\n' };
  const port = { list: async folder => Object.keys(files).filter(f => f.startsWith(`${folder}/`)).map(f => f.slice(folder.length + 1)), read: async f => files[f], folderExists: folder => Object.keys(files).some(f => f.startsWith(`${folder}/`)), createFolder: async () => {}, create: async () => { throw new Error('read only'); }, trash: async () => {} };
  const { NoteStyleStore } = load('ai/note-style-store.ts');
  h.plugin.noteStyles = new NoteStyleStore({ settings: () => h.plugin.settings, port, save: async () => {} });
  await h.plugin.noteStyles.refresh();
  const { task } = await h.begin(); await h.untilSettled(task);
  assert.ok(await h.mergedNode('AI merged'), 'the merge ran');
  assert.equal(h.notices.filter(m => /Bad\.md/.test(m)).length, 1);
});
integrationTest('AI merge: its Undo does nothing once another step came after the merge', async () => {
  const h = await aiMergeHarness(); const { task } = await h.begin(); await h.untilSettled(task);
  const merged = await h.mergedNode('AI merged'); const done = await h.shape();
  h.view.history.push({ label: 'Later step', undo: async () => {}, redo: async () => {} });
  await h.undoMade();
  assert.deepEqual(await h.shape(), done, 'a later step is not undone by the stale button'); assert.equal(h.view.history.undoEntry.label, 'Later step'); assert.ok(merged);
});
integrationTest('AI merge: the model sees the sources but no Thinking Origin, with the merge task and local synthesize settings', async () => {
  const h = await aiMergeHarness({ origin: 'SECRET-ORIGIN-TEXT' });
  // Integration still sends the Origin (the option defaults on).
  const group = await h.view.cardContext.topicReferenceGroup(h.sources, 'strong');
  assert.match(JSON.stringify(group.documents), /SECRET-ORIGIN-TEXT/);
  assert.deepEqual(await h.view.cardContext.topicReferenceGroup(h.sources, 'strong', { origin: true }), group);
  const { task } = await h.begin(); await h.untilSettled(task);
  const { context } = h.asks[0]; assert.equal(h.asks.length, 1);
  const text = JSON.stringify(context.referenceGroups);
  assert.match(text, /Alpha detail/); assert.match(text, /Gamma detail/); assert.doesNotMatch(text, /SECRET-ORIGIN-TEXT/);
  assert.equal(context.referenceGroups.length, 1); assert.equal(context.mode, 'merge'); assert.equal(context.researchMode, 'local'); assert.equal(context.visualMode, 'off'); assert.equal(context.referenceDelivery, 'direct');
  assert.equal(context.task, load('experiences/visual-map/steps/fragments.ts').mergeGoalTask(h.plugin.settings.language));
});
// Map data sources play no part in an AI merge: the cards are the only material.
integrationTest('AI merge on a map with data sources: one request, only the cards, no extra block', async () => {
  const h = await aiMergeHarness();
  h.view.cardContext.readMapSourceGroups = async () => [{ id: 'files:policy.md', name: 'policy.md', location: 'policy.md', documents: [{ path: 'policy.md', content: 'MAP-SOURCE-TEXT' }] }];
  await h.untilSettled((await h.begin()).task);
  assert.equal(h.asks.length, 1);
  assert.doesNotMatch(JSON.stringify(h.asks[0].context), /MAP-SOURCE-TEXT/);
  // What the merge left out of the cards, whose writer nobody knows, stands folded at the end: that is no block of the data sources.
  assert.doesNotMatch(load('core/earlier-text.ts').withoutEarlierText((await h.repo.readNote((await h.mergedNode('AI merged')).path)).detail), /\[!note\]/);
});
integrationTest('AI merge: the result is written through the structure merge in one history step (undo, redo, undo)', async () => {
  const h = await aiMergeHarness(); const original = await h.shape();
  const { task } = await h.begin('Merged by AI'); await h.untilSettled(task);
  const m = await h.repo.readMap(h.path); const sourceIds = h.sources.map(n => n.id);
  const merged = m.nodes.find(n => n.path.includes('Merged by AI')); assert.ok(merged);
  assert.equal(m.nodes.some(n => sourceIds.includes(n.id)), false); assert.equal(merged.parentId, h.parent.id);
  assert.equal(m.nodes.find(n => n.id === h.kid.id).parentId, merged.id);
  const note = await h.repo.readNote(merged.path);
  assert.equal(note.summary, 'Merged one-liner'); assert.match(note.detail, /Alpha detail and Gamma detail/); assert.equal(h.fm(merged.path).status, 'completed');
  assert.match(h.contents.get(merged.path), /^model-source: inherited$/m); assert.equal(note.model, 'claude:sonnet');
  const unassigned = (await h.repo.collectionFiles(h.path, 'Unassigned')).map(f => f.path);
  assert.equal(unassigned.length, 3); assert.deepEqual([...note.sourcePaths].sort(), unassigned.slice().sort());
  for (const file of unassigned) assert.equal(h.fm(file).state, 'unassigned');
  assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0, 'the task ends with the write'); assert.equal(h.view.history.undoEntry.label, 'Merge cards');
  const done = await h.shape();
  await h.view.historyTravel.travel(false); assert.deepEqual((await h.shape()).nodes, original.nodes);
  await h.view.historyTravel.travel(true); assert.deepEqual(await h.shape(), done);
  await h.view.historyTravel.travel(false); assert.deepEqual((await h.shape()).nodes, original.nodes);
  h.view.history.undo(); assert.equal(h.view.history.canUndo, false, 'exactly one history entry');
});
integrationTest('AI merge: the AI names the topic in the same single request; that name is what the note and card get', async () => {
  const h = await aiMergeHarness();
  h.answer = async () => ({ summary: 'S', detail: '### Facts\n\nAlpha detail', visualReferences: [], formatIssues: [], suggestions: [{ title: 'AI chosen name', task: '', contribution: '', parentTitle: '' }] });
  const { task } = await h.begin('Fallback title'); await h.untilSettled(task);
  assert.equal(h.asks.length, 1, 'no extra AI call for the name'); assert.notEqual(h.asks[0].context.title, 'Fallback title');
  assert.equal(h.marked().length, 1, 'the merged card is marked on the map; nothing is said');
  const m = await h.repo.readMap(h.path); const merged = m.nodes.find(n => n.path.includes('AI chosen name')); assert.ok(merged);
  assert.equal(m.nodes.some(n => n.path.includes('Fallback title')), false);
  assert.equal((await h.repo.readNote(merged.path)).title, 'AI chosen name');
  assert.match(h.contents.get(merged.path), /^# AI chosen name$/m);
});
// Merge content check: a program compares numbers, links and embeds with the sources; one repair request; still failing writes nothing (V3.3 #03).
const checkedDetails = ['Alpha 42 units, see https://example.org/a', '', 'Gamma 7 units, see [[Notes/Other]]'];
const good = { summary: 'Merged one-liner', detail: '### Facts\n\nAlpha 42 units https://example.org/a and Gamma 7 units [[Notes/Other]]', visualReferences: [], formatIssues: [], suggestions: [] };
const lossy = { ...good, detail: '### Facts\n\nAlpha units and Gamma 7 units [[Notes/Other]] plus 99 invented' };
const warnings = h => h.notices.filter(m => /^Nothing was merged into/.test(m));
integrationTest('AI merge check: a faithful result is applied with one request and no warning', async () => {
  const h = await aiMergeHarness({ details: checkedDetails }); h.answer = async () => good;
  const { task } = await h.begin(); await h.untilSettled(task);
  assert.equal(h.asks.length, 1); assert.deepEqual(warnings(h), []); assert.ok(await h.mergedNode('AI merged'));
  assert.deepEqual(h.failures, []);
});
integrationTest('AI merge check: the log section of a custom template (renamed) is exempt, so a dated log line is no false positive', async () => {
  const h = await aiMergeHarness({ details: ['Alpha 42 units\n\n### 變更歷史\n- 2026-10-01：建立', '', 'Gamma 7 units'] });
  const original = h.view.cardContext.noteStyles.runStyle.bind(h.view.cardContext.noteStyles);
  h.view.cardContext.noteStyles.runStyle = request => { const style = original(request); return { ...style, template: { ...style.template, sections: style.template.sections.map(section => section.role === 'log' ? { ...section, name: '變更歷史', aliases: [] } : section) } }; };
  h.answer = async () => ({ ...good, detail: 'Alpha 42 units Gamma 7 units\n\n### 變更歷史\n- 2026-10-20：合併 2 個議題' });
  const { task } = await h.begin(); await h.untilSettled(task);
  assert.equal(h.asks.length, 1); assert.deepEqual(warnings(h), []); assert.ok(await h.mergedNode('AI merged'));
});
integrationTest('AI merge check: a dropped number or link and an invented number trigger one repair request, which then applies cleanly', async () => {
  const h = await aiMergeHarness({ details: checkedDetails }); let calls = 0;
  h.answer = async () => (++calls === 1 ? lossy : good);
  const { task } = await h.begin(); await h.untilSettled(task);
  assert.equal(h.asks.length, 2, 'the merge plus exactly one repair');
  const repair = h.asks[1].context;
  assert.equal(repair.mode, 'merge'); assert.equal(repair.researchMode, 'local'); assert.equal(repair.visualMode, 'off'); assert.equal(repair.detail, lossy.detail); assert.equal(repair.referenceGroups.length, 1);
  assert.match(repair.task, /- 42\n/); assert.match(repair.task, /- https:\/\/example\.org\/a\n/); assert.match(repair.task, /- 99\n/); assert.doesNotMatch(repair.task, /- 7\n/);
  assert.deepEqual(warnings(h), []); assert.deepEqual(h.failures, []);
  const merged = await h.mergedNode('AI merged'); assert.match((await h.repo.readNote(merged.path)).detail, /Alpha 42 units/);
  assert.equal(h.view.history.undoEntry.label, 'Merge cards'); assert.equal(h.marked().length, 1);
});
// ---- Plan E W2: the merge request shows stage and unsaved preview under its own task key ----
const mergeProgress = async (options, ask) => {
  const h = await aiMergeHarness(options);
  const { ResearchProgressStore } = load('experiences/visual-map/research-progress.ts');
  const store = new ResearchProgressStore(); h.plugin.researchProgress = store; h.store = store; h.key = `vam-task:merge:${h.path}`; h.atWrite = []; h.observers = [];
  const realMutate = h.plugin.mutate; h.plugin.mutate = work => { h.atWrite.push(store.get(h.key)); return realMutate(work); };
  h.plugin.askModel = async (context, model, reasoning, signal, onExchange, onAccepted, onWeb, observer) => { h.asks.push({ context, model, reasoning }); h.observers.push(observer); return ask({ h, signal, observer, store, call: h.asks.length }); };
  return h;
};
integrationTest('W2b merge: the request is observed, shows stage and preview under the merge key, writes nothing before success and ends the entry before the write', async () => {
  const seen = [];
  const h = await mergeProgress({}, async ({ h: harness, observer, store }) => {
    observer.onAttempt('m1', 1); observer.onStage('m1', 'writing'); observer.onPreview('m1', { summary: 'Unsaved merge summary' });
    seen.push({ entry: JSON.parse(JSON.stringify(store.get(harness.key))), files: harness.files() });
    return { summary: 'Merged one-liner', detail: '### Facts\n\nAlpha detail and Gamma detail', visualReferences: [], formatIssues: [], suggestions: [] };
  });
  const files = h.files();
  const { task } = await h.begin(); await h.untilSettled(task);
  assert.equal(h.asks.length, 1); assert.ok(h.observers[0], 'the merge request is observed');
  assert.equal(seen[0].entry.stage, 'writing'); assert.equal(seen[0].entry.preview.summary, 'Unsaved merge summary'); assert.deepEqual(seen[0].files, files, 'nothing is written while the preview shows');
  assert.equal(h.store.get(h.key), undefined, 'the entry is gone'); assert.equal(h.atWrite.length > 0 && h.atWrite.every(entry => entry === undefined), true, 'ended before the write');
  assert.ok(await h.mergedNode('AI merged'));
});
integrationTest('W2b merge: the repair request is a new attempt of the same entry (the first preview is gone) and the repair result is still used exactly as before', async () => {
  const states = [];
  const h = await mergeProgress({ details: checkedDetails }, async ({ h: harness, observer, store, call }) => {
    if (call === 1) { observer.onAttempt('m1', 1); observer.onPreview('m1', { summary: 'First draft preview' }); states.push(JSON.parse(JSON.stringify(store.get(harness.key)))); return lossy; }
    observer.onAttempt('m2', 2); states.push(JSON.parse(JSON.stringify(store.get(harness.key)))); return good;
  });
  const { task } = await h.begin(); await h.untilSettled(task);
  assert.equal(h.asks.length, 2, 'one merge and one repair, as before'); assert.ok(h.observers[0] && h.observers[1], 'both requests are observed');
  assert.equal(states[0].preview.summary, 'First draft preview');
  assert.equal(states[1].preview, undefined, 'the repair attempt starts clean'); assert.equal(states[1].stage, 'waiting');
  assert.equal(h.store.get(h.key), undefined);
  const merged = await h.mergedNode('AI merged'); assert.match((await h.repo.readNote(merged.path)).detail, /Alpha 42 units/);
});
integrationTest('W2b merge: Stop while a preview shows clears it and writes nothing; a failed request does the same', async () => {
  for (const scenario of ['stop', 'fail']) {
    const h = await mergeProgress({}, async ({ h: harness, observer }) => {
      observer.onAttempt('m1', 1); observer.onPreview('m1', { summary: 'Unsaved' });
      if (scenario === 'stop') { harness.view.mergeFlow.mergeDrafts.stop(harness.view.mergeFlow.mergeDrafts.tasks.get(harness.path)); throw Object.assign(new Error('aborted'), { name: 'AbortError' }); }
      throw new Error('provider down');
    });
    const files = h.files(); const original = await h.shape();
    const { task } = await h.begin(); if (task) await h.untilSettled(task);
    assert.equal(h.store.get(h.key), undefined, `${scenario}: cleared`); assert.deepEqual(h.files(), files, `${scenario}: nothing written`); assert.deepEqual(await h.shape(), original);
  }
});
integrationTest('AI merge check: still failing after the repair writes nothing (original notes and Map.md unchanged), lists the missing items with Retry and View draft, and logs the tokens', async () => {
  const h = await aiMergeHarness({ details: checkedDetails }); const original = await h.shape(); const files = h.files();
  h.answer = async () => lossy;
  const { task } = await h.begin(); await h.untilSettled(task);
  assert.equal(h.asks.length, 2, 'never a second repair');
  assert.equal(await h.mergedNode('AI merged'), undefined, 'nothing is merged');
  assert.deepEqual(h.files(), files, 'the original notes and Map.md are byte-identical'); assert.deepEqual(await h.shape(), original);
  assert.equal(h.view.history.canUndo, false, 'no history step');
  assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0, 'the merge lock is released'); for (const source of h.sources) assert.equal(h.view.runAvailability.isMerging(source.id), false);
  assert.equal(task.state, 'draft-failed'); assert.equal(h.view.mergeFlow.mergeDrafts.failedDraft, task, 'the draft is kept in memory');
  assert.deepEqual(h.failures, ['AI merge check: source content not preserved']);
  const listed = warnings(h); assert.equal(listed.length, 1);
  assert.match(listed[0], /^Nothing was merged into “AI merged”: 3 item\(s\)/); assert.match(listed[0], /The original cards are unchanged\./);
  assert.match(listed[0], /- 42\n/); assert.match(listed[0], /- https:\/\/example\.org\/a/); assert.match(listed[0], /- 99/);
  const notice = h.shim.Notice.all.find(n => String(n.message).startsWith('Nothing was merged into'));
  assert.deepEqual(notice.actions.map(a => a.text), ['Retry', 'View draft'], 'no Undo and no force-apply');
});
integrationTest('AI merge check: a repair that fails or makes it worse writes nothing, keeps the first result as the draft and sends one repair request only', async () => {
  const worse = { ...lossy, detail: '### Facts\n\n1234 5678 only' };
  for (const second of ['throw', worse]) {
    const h = await aiMergeHarness({ details: checkedDetails }); const files = h.files(); let calls = 0;
    h.answer = async () => { if (++calls === 1) return lossy; if (second === 'throw') throw new Error('provider down'); return second; };
    const { task } = await h.begin(); await h.untilSettled(task);
    assert.equal(h.asks.length, 2); assert.equal(await h.mergedNode('AI merged'), undefined); assert.deepEqual(h.files(), files);
    assert.match(h.view.mergeFlow.mergeDrafts.failedDraft.draft.detail, /99 invented/, 'the draft is the first result, not the worse repair');
    assert.equal(warnings(h).length, 1);
  }
});
integrationTest('AI merge check: Retry is user-triggered, goes through the usage notice again and can then merge; the old draft is dropped', async () => {
  const h = await aiMergeHarness({ details: checkedDetails }); let calls = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  h.answer = async () => (++calls <= 2 ? lossy : (await gate, good));
  const { task } = await h.begin(); await h.untilSettled(task);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.asks.length, 2, 'nothing more is asked until the user presses Retry'); assert.equal(h.usage.length, 1);
  const notice = h.shim.Notice.all.find(n => String(n.message).startsWith('Nothing was merged into'));
  notice.actions.find(a => a.text === 'Retry').click();
  for (let i = 0; i < 50 && !h.view.mergeFlow.mergeDrafts.tasks.get(h.path); i++) await new Promise(resolve => setImmediate(resolve));
  const retry = h.view.mergeFlow.mergeDrafts.tasks.get(h.path); assert.ok(retry && retry !== task, 'a new merge runs');
  assert.equal(h.usage.length, 2, 'the usage notice is asked again');
  assert.equal(h.view.mergeFlow.mergeDrafts.failedDraft, undefined, 'merging the same cards again drops the draft');
  release(); await h.untilSettled(retry);
  assert.equal(h.asks.length, 3, 'one request: the retry passed the check'); assert.ok(await h.mergedNode('AI merged'));
});
integrationTest('AI merge check: View draft opens a read-only copyable draft; closing it puts the focus back', async () => {
  const dom = require('../support-dom.cjs');
  const h = await aiMergeHarness({ details: checkedDetails }); h.answer = async () => lossy; h.view.contentEl = dom.element('div');
  const files = h.files(); const opened = []; const open = h.shim.Modal.prototype.open; h.shim.Modal.prototype.open = function () { opened.push(this); return open.call(this); };
  const { task } = await h.begin(); await h.untilSettled(task);
  const notice = h.shim.Notice.all.find(n => String(n.message).startsWith('Nothing was merged into'));
  notice.actions.find(a => a.text === 'View draft').click();
  assert.equal(opened.length, 1); const modal = opened[0];
  const area = dom.find(modal.contentEl, i => i.tag === 'textarea'); assert.ok(area);
  assert.equal(area.attrs.readonly, '', 'read-only');
  assert.match(area.value, /Merged one-liner/); assert.match(area.value, /99 invented/);
  assert.ok(dom.button(modal.contentEl, 'Copy'), 'a Copy button');
  assert.match(dom.texts(modal.contentEl).join(' '), /- 42/);
  assert.deepEqual(h.files(), files); assert.equal(await h.mergedNode('AI merged'), undefined, 'viewing applies nothing');
  modal.close(); assert.equal(dom.focusedNow(), h.view.contentEl, 'the focus goes back to the map');
});
integrationTest('AI merge check: the failure Notice lists only the kinds found and cuts a long list after five items', async () => {
  const many = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7'];
  for (const [name, check] of [['missing', { ok: false, missing: ['42'], added: [] }], ['added', { ok: false, missing: [], added: ['99'] }], ['long', { ok: false, missing: many, added: [] }]]) {
    const h = await aiMergeHarness({ details: checkedDetails }); h.view.mergeFlow.checkMergeResult = async () => check;
    const { task } = await h.begin(); await h.untilSettled(task);
    const [message] = warnings(h); assert.ok(message, name);
    if (name === 'missing') { assert.match(message, /Missing from the draft:\n- 42/); assert.doesNotMatch(message, /Not in any source/); }
    if (name === 'added') { assert.match(message, /Not in any source:\n- 99/); assert.doesNotMatch(message, /Missing from the draft/); }
    if (name === 'long') { assert.match(message, /7 item\(s\)/); assert.match(message, /- m5\n- … \(\+2\)/); assert.doesNotMatch(message, /- m6/); }
  }
});
integrationTest('AI merge check: Retry or View draft after the draft was dropped says it is gone and starts nothing', async () => {
  for (const action of ['Retry', 'View draft']) {
    const h = await aiMergeHarness({ details: checkedDetails }); h.answer = async () => lossy;
    const { task } = await h.begin(); await h.untilSettled(task);
    const notice = h.shim.Notice.all.find(n => String(n.message).startsWith('Nothing was merged into'));
    h.view.mergeFlow.mergeDrafts.dropFailed();
    notice.actions.find(a => a.text === action).click(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.notices.at(-1), 'This draft is no longer kept. Merge the cards again.', action);
    assert.equal(h.usage.length, 1, `${action}: no new merge`); assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0, action);
  }
});
integrationTest('AI merge check: Retry declined at the usage notice keeps the draft and asks nothing', async () => {
  const h = await aiMergeHarness({ details: checkedDetails }); h.answer = async () => lossy;
  const { task } = await h.begin(); await h.untilSettled(task);
  h.decline = true;
  h.shim.Notice.all.find(n => String(n.message).startsWith('Nothing was merged into')).actions.find(a => a.text === 'Retry').click();
  for (let i = 0; i < 50 && h.usage.length < 2; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.usage.length, 2, 'the usage notice is asked'); assert.equal(h.asks.length, 2, 'nothing more is asked');
  assert.equal(h.view.mergeFlow.mergeDrafts.failedDraft, task, 'the draft is kept'); assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0);
});
// The failure Notice as the user sees it: pressing an action hides that Notice (backgroundResultNotice), so only a shown one can be pressed.
const shownFailures = h => h.shim.Notice.all.filter(n => !n.hidden && String(n.message).startsWith('Nothing was merged into'));
const pressFailure = (h, text) => {
  const shown = shownFailures(h); assert.equal(shown.length, 1, `${text}: one failure Notice is on screen`);
  shown[0].actions.find(a => a.text === text).click(); assert.equal(shown[0].hidden, true, `${text}: the press hides it`);
  return shown[0];
};
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
const assertFailureShownAgain = (h, pressed, label) => {
  const shown = shownFailures(h); assert.equal(shown.length, 1, `${label}: the failure Notice is shown again`);
  assert.notEqual(shown[0], pressed); assert.equal(String(shown[0].message), String(pressed.message), `${label}: the same findings`);
  assert.deepEqual(shown[0].actions.map(a => a.text), ['Retry', 'View draft'], label); assert.equal(shown[0].timeout, 0, `${label}: it stays until dismissed`);
};
integrationTest('AI merge check: closing View draft shows the failure Notice again with Retry and View draft', async () => {
  const h = await aiMergeHarness({ details: checkedDetails }); h.answer = async () => lossy; h.view.contentEl = require('../support-dom.cjs').element('div');
  const opened = []; const open = h.shim.Modal.prototype.open; h.shim.Modal.prototype.open = function () { opened.push(this); return open.call(this); };
  const { task } = await h.begin(); await h.untilSettled(task);
  const pressed = pressFailure(h, 'View draft'); assert.equal(opened.length, 1);
  assert.equal(shownFailures(h).length, 0, 'not shown while the draft window is open');
  opened[0].close(); assertFailureShownAgain(h, pressed, 'after close');
  pressFailure(h, 'View draft'); assert.equal(opened.length, 2, 'the draft opens again from the shown Notice');
});
integrationTest('AI merge check: a Retry that does not start (usage declined, or another merge running) shows the failure Notice again and keeps the draft', async () => {
  for (const scenario of ['declined', 'merging']) {
    const h = await aiMergeHarness({ details: checkedDetails }); h.answer = async () => lossy;
    const { task } = await h.begin(); await h.untilSettled(task);
    if (scenario === 'declined') h.decline = true; else h.view.mergeFlow.mergeOpen = true;
    const pressed = pressFailure(h, 'Retry'); await settle();
    assert.equal(h.asks.length, 2, `${scenario}: nothing more is asked`); assert.equal(h.view.mergeFlow.mergeDrafts.failedDraft, task, `${scenario}: the draft is kept`);
    assertFailureShownAgain(h, pressed, scenario);
  }
});
integrationTest('AI merge check: a Retry that starts shows no stale failure Notice, while running or after it merged', async () => {
  const h = await aiMergeHarness({ details: checkedDetails }); let calls = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  h.answer = async () => (++calls <= 2 ? lossy : (await gate, good));
  const { task } = await h.begin(); await h.untilSettled(task);
  pressFailure(h, 'Retry'); await settle();
  const retry = h.view.mergeFlow.mergeDrafts.tasks.get(h.path); assert.ok(retry && retry !== task, 'the retry runs');
  assert.equal(shownFailures(h).length, 0, 'no failure Notice while the retry runs');
  release(); await h.untilSettled(retry); await settle();
  assert.ok(await h.mergedNode('AI merged')); assert.equal(shownFailures(h).length, 0, 'none after it merged');
});
integrationTest('AI merge check: merging the same cards again drops the draft and hides its failure Notice', async () => {
  const h = await aiMergeHarness({ details: checkedDetails }); h.answer = async () => lossy;
  const { task } = await h.begin(); await h.untilSettled(task);
  const [first] = shownFailures(h); assert.ok(first);
  h.answer = async () => good; const { task: again } = await h.begin();
  assert.equal(h.view.mergeFlow.mergeDrafts.failedDraft, undefined, 'the draft is dropped'); assert.equal(first.hidden, true, 'its Notice goes with it');
  await h.untilSettled(again); assert.equal(shownFailures(h).length, 0);
});
integrationTest('AI merge: a source edit after the source comparison and before the commit abandons the merge (plain and parent mode)', async () => {
  for (const mode of ['plain', 'parent']) {
    const h = await aiMergeHarness({ details: checkedDetails }); if (mode === 'parent') await parentOf(h);
    h.answer = async () => ({ ...good, suggestions: [{ title: mode === 'parent' ? 'Parent' : 'AI merged', task: '', contribution: '', parentTitle: '' }] });
    const original = await h.shape(); const parentText = h.contents.get(h.parent.path); const edited = h.sources[2].path;
    const begin = h.view.mapWrite.beginMapTransaction.bind(h.view.mapWrite);
    h.view.mapWrite.beginMapTransaction = (...args) => {
      const tx = begin(...args); const commit = tx.commit.bind(tx);
      tx.commit = async options => { await h.repo.updateNote(edited, { detail: 'Changed in the gap' }); return commit(options); };
      return tx;
    };
    const { task } = mode === 'parent' ? await parentBegin(h, 'Parent') : await h.begin(); await h.untilSettled(task);
    assert.deepEqual((await h.shape()).nodes, original.nodes, `${mode}: the map is unchanged`);
    assert.equal(h.view.history.canUndo, false, mode);
    assert.match((await h.repo.readNote(edited)).detail, /Changed in the gap/, `${mode}: the edit is kept`);
    if (mode === 'parent') assert.equal(h.contents.get(h.parent.path), parentText, 'the parent is not rewritten');
    assert.deepEqual(h.notices.filter(m => /nothing was merged/.test(m)), ['The cards were changed while AI was merging them, so nothing was merged. What AI wrote waits as a draft under “to look at” above the map.'], mode);
  }
});
integrationTest('AI merge check: Stop, closing the view or a source edit during the repair writes nothing', async () => {
  for (const scenario of ['stop', 'close', 'stale']) {
    const h = await aiMergeHarness({ details: checkedDetails }); const files = h.files(); const original = await h.shape(); let calls = 0, entered;
    const reached = new Promise(resolve => { entered = resolve; });
    h.answer = (signal) => {
      if (++calls === 1) return Promise.resolve(lossy);
      entered();
      if (scenario === 'stale') return h.repo.updateNote(h.sources[0].path, { detail: 'Changed during the repair' }).then(() => good);
      return abortable(signal);
    };
    const { task } = await h.begin(); await reached;
    if (scenario === 'stop') h.view.mergeFlow.mergeDrafts.stop(task);
    if (scenario === 'close') { h.view.closed = true; for (const t of h.view.mergeFlow.mergeDrafts.tasks.values()) t.controller.abort(); }
    await h.untilSettled(task);
    assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0, scenario); assert.equal(h.view.history.canUndo, false, scenario); assert.deepEqual((await h.shape()).nodes, original.nodes, scenario);
    if (scenario === 'stale') { assert.deepEqual(h.notices.filter(m => /nothing was merged/.test(m)), ['The cards were changed while AI was merging them, so nothing was merged. What AI wrote waits as a draft under “to look at” above the map.']); assert.notDeepEqual(h.files(), files); }
    else { assert.deepEqual(h.files(), files, scenario); assert.equal(h.notices.length, 0, scenario); }
    assert.equal(h.asks.length, 2, scenario);
  }
});
integrationTest('AI merge check, parent mode: a check still failing after the repair leaves the parent untouched, keeps the draft and pushes no undo', async () => {
  const h = await aiMergeHarness({ details: checkedDetails }); await parentOf(h);
  const text = h.contents.get(h.parent.path); const original = await h.shape(); const files = h.files();
  h.answer = async () => ({ ...lossy, suggestions: [{ title: 'Parent', task: '', contribution: '', parentTitle: '' }] });
  const { task } = await parentBegin(h, 'Parent'); await h.untilSettled(task);
  assert.equal(h.asks.length, 2); assert.equal(warnings(h).length, 1);
  assert.equal(h.contents.get(h.parent.path), text, 'the parent note is byte-identical'); assert.doesNotMatch((await h.repo.readNote(h.parent.path)).detail, /99 invented/);
  assert.deepEqual(h.files(), files); assert.deepEqual(await h.shape(), original);
  assert.equal(h.view.history.canUndo, false, 'no undo step');
  assert.equal(h.view.mergeFlow.mergeDrafts.failedDraft, task, 'the draft is kept'); assert.match(task.draft.detail, /99 invented/);
});
// Merge into a parent topic: the parent keeps its card; the selected direct subtopics are merged into its note.
const parentOf = async (h, withOrigin = true) => {
  await h.repo.updateNote(h.parent.path, { summary: 'Parent summary', detail: 'Parent detail', prompt: 'Parent prompt', ...(withOrigin ? { thinkingOrigin: 'PARENT-ORIGIN' } : {}) });
  h.parent.x = 100; h.parent.y = 250; await h.repo.saveMap(h.path, { ...h.mapDoc, nodes: h.mapDoc.nodes }); await h.view.mapWrite.hydrate();
  h.view.map = await h.repo.readMap(h.path); await h.repo.rebuildDerivedData(); await h.view.mapWrite.hydrate();
};
const parentSnapshot = (h, kids = [h.sources[0], h.sources[2]]) => {
  h.view.selection.replaceMulti([h.parent.id, ...kids.map(n => n.id)]);
  const check = h.view.mergeFlow.mergeCheck(); assert.equal(check.ok, true); assert.equal(check.targetId, h.parent.id); assert.equal(check.sources[0].id, h.parent.id);
  return { path: h.path, mapId: h.mapDoc.id, parentId: check.parentId, targetId: check.targetId, sources: check.sources.map(n => ({ id: n.id, path: n.path })) };
};
const parentMerge = (h, title, kids) => h.view.mergeFlow.mergeSelected(title, parentSnapshot(h, kids));
integrationTest('parent merge (structure): the parent keeps its card, id, path, place, Prompt and Origin; subtopics go to Unassigned and their children move up', async () => {
  const h = await mergeHarness({ origin: 'SECRET' }); await parentOf(h);
  const original = await h.shape(); const originalMap = (await h.repo.readMap(h.path)).nodes;
  const parentBefore = originalMap.find(n => n.id === h.parent.id);
  await parentMerge(h, 'Parent');
  const m = await h.repo.readMap(h.path); const parent = m.nodes.find(n => n.id === h.parent.id);
  assert.deepEqual([parent.path, parent.x, parent.y, parent.parentId, parent.collapsed], [parentBefore.path, parentBefore.x, parentBefore.y, parentBefore.parentId, parentBefore.collapsed]);
  assert.equal(m.nodes.some(n => n.id === h.sources[0].id || n.id === h.sources[2].id), false);
  assert.equal(m.nodes.find(n => n.id === h.sources[1].id).parentId, h.parent.id, 'the unselected subtopic is untouched');
  assert.equal(m.nodes.find(n => n.id === h.kid.id).parentId, h.parent.id, 'a selected subtopic’s child moves under the parent');
  const note = await h.repo.readNote(parent.path);
  assert.equal(note.detail.trim(), '### Parent\n\nParent detail\n\n### Gamma\n\nGamma detail\n\n### Alpha\n\nAlpha detail');
  assert.equal(note.summary, 'Parent summary'); assert.equal(note.prompt, 'Parent prompt'); assert.equal(note.thinkingOrigin, 'PARENT-ORIGIN'); assert.equal(note.title, 'Parent');
  const unassigned = (await h.repo.collectionFiles(h.path, 'Unassigned')).map(f => f.path);
  assert.equal(unassigned.length, 2); assert.deepEqual([...note.sourcePaths].sort(), unassigned.slice().sort());
  for (const file of unassigned) assert.equal(h.fm(file).state, 'unassigned');
  assert.equal(h.view.history.undoEntry.label, 'Merge cards'); assert.equal(h.view.selection.state.selected, h.parent.id);
  assert.notDeepEqual((await h.shape()).nodes, original.nodes);
});
integrationTest('a merge shows the level of its weakest card, into a researched or a blank parent and into a new card; a later edit makes it 低', async () => {
  const { trustLevel } = load('core/card-trust.ts', { obsidian });
  const lookedUp = { researchRetrievedAt: '2026-12-22T10:00:00.000Z', researchChecked: 'part' };
  const fill = (h, card, name, extra) => h.repo.updateNote(card.path, { status: 'completed', researchMode: 'research', aiDetail: 'rewrite', summary: `Found ${name}`, detail: `Found ${name}, https://example.com/${name}`, ...extra });
  for (const into of ['researched parent', 'blank parent', 'new card'])
    for (const [all, level] of [[true, 2], [false, 1]]) {
      const h = await mergeHarness(), kids = [h.sources[0], h.sources[2]], label = `${into}, every card compared with its pages: ${all}`;
      await fill(h, kids[0], 'a', lookedUp); await fill(h, kids[1], 'b', all ? lookedUp : { webBasis: 'memory' });
      if (into === 'researched parent') await fill(h, h.parent, 'parent', lookedUp);
      else await h.repo.updateNote(h.parent.path, { researchMode: 'research' });
      await h.view.mapWrite.hydrate();
      const before = new Set((await h.repo.readMap(h.path)).nodes.map(node => node.id));
      let path = h.parent.path;
      if (into === 'new card') {
        await h.view.mergeFlow.mergeSelected('Merged', { path: h.path, mapId: h.mapDoc.id, sources: kids.map(n => ({ id: n.id, path: n.path })) });
        path = (await h.repo.readMap(h.path)).nodes.find(node => !before.has(node.id)).path;
      } else await parentMerge(h, 'Parent', kids);
      const note = await h.repo.readNote(path);
      assert.match(note.detail, /Found a[\s\S]*Found b|Found b[\s\S]*Found a/);
      assert.equal(trustLevel(note), level, label);
      assert.equal(trustLevel({ ...note, detail: `${note.detail}\n\nMy own words.` }), 1, `${label}, edited`);
    }
});
integrationTest('a merge into a new card brings along the summary of a card that has nothing else, and counts it in the level', async () => {
  const { trustLevel } = load('core/card-trust.ts', { obsidian });
  const h = await mergeHarness(), kids = [h.sources[0], h.sources[1]];
  await h.repo.updateNote(kids[0].path, { status: 'completed', researchMode: 'research', aiDetail: 'rewrite', summary: 'Found a', detail: 'Found a', researchRetrievedAt: '2026-12-22T10:00:00.000Z', researchChecked: 'part' });
  await h.repo.updateNote(kids[1].path, { summary: 'My own guess' });
  await h.view.mapWrite.hydrate();
  const before = new Set((await h.repo.readMap(h.path)).nodes.map(node => node.id));
  await h.view.mergeFlow.mergeSelected('Merged', { path: h.path, mapId: h.mapDoc.id, sources: kids.map(n => ({ id: n.id, path: n.path })) });
  const note = await h.repo.readNote((await h.repo.readMap(h.path)).nodes.find(node => !before.has(node.id)).path);
  assert.ok(['Found a. My own guess', 'My own guess. Found a'].includes(note.summary), note.summary);
  assert.equal(trustLevel(note), 1);
});
integrationTest('parent merge (structure): a new name changes only the title, never the path or id', async () => {
  const h = await mergeHarness(); await parentOf(h); const path = h.parent.path;
  await parentMerge(h, '  Renamed parent ');
  const parent = (await h.repo.readMap(h.path)).nodes.find(n => n.id === h.parent.id);
  assert.equal(parent.path, path); assert.equal((await h.repo.readNote(path)).title, 'Renamed parent'); assert.match(h.contents.get(path), /^# Renamed parent$/m);
});
integrationTest('parent merge: one undo restores the parent text byte for byte; redo and a second undo repeat it', async () => {
  const h = await mergeHarness(); await parentOf(h);
  const text = h.contents.get(h.parent.path); const original = await h.shape();
  await parentMerge(h, 'Renamed parent'); const merged = await h.shape(); const mergedText = h.contents.get(h.parent.path);
  assert.notEqual(mergedText, text);
  await h.view.historyTravel.travel(false);
  assert.equal(h.contents.get(h.parent.path), text, 'the parent file is exactly as before'); assert.deepEqual(await h.shape(), original);
  assert.equal((await h.repo.readMap(h.path)).nodes.find(n => n.id === h.kid.id).parentId, h.sources[0].id);
  for (const source of h.sources) assert.equal(h.fm(source.path).state, 'active');
  await h.view.historyTravel.travel(true); assert.deepEqual(await h.shape(), merged); assert.equal((await h.repo.readNote(h.parent.path)).title, 'Renamed parent');
  await h.view.historyTravel.travel(false); assert.equal(h.contents.get(h.parent.path), text); assert.deepEqual(await h.shape(), original);
  h.view.history.undo(); assert.equal(h.view.history.canUndo, false, 'the merge was exactly one history entry');
});
integrationTest('parent merge: undo and redo are refused, before any file moves, when the parent was edited since', async () => {
  const h = await mergeHarness(); await parentOf(h);
  await parentMerge(h, 'Parent'); const merged = await h.shape();
  await h.repo.updateNote(h.parent.path, { summary: 'Edited later' }); const editedText = h.contents.get(h.parent.path);
  await assert.rejects(() => h.view.historyTravel.travel(false), /merged card was edited/);
  assert.deepEqual(await h.shape(), merged); assert.equal(h.contents.get(h.parent.path), editedText); assert.equal(h.view.history.canUndo, true, 'the entry is still undoable');
  await h.repo.updateNote(h.parent.path, { detail: 'Detail edited later' }); 
  await assert.rejects(() => h.view.historyTravel.travel(false), /merged card was edited/);
  assert.deepEqual(await h.shape(), merged);
});
integrationTest('parent merge: redo is refused when the parent was edited after the undo', async () => {
  const h = await mergeHarness(); await parentOf(h);
  await parentMerge(h, 'Parent'); await h.view.historyTravel.travel(false); const undone = await h.shape();
  await h.repo.updateNote(h.parent.path, { summary: 'Edited after undo' });
  await assert.rejects(() => h.view.historyTravel.travel(true), /merged card was edited/);
  assert.deepEqual(await h.shape(), undone); assert.equal((await h.repo.readNote(h.parent.path)).summary, 'Edited after undo');
});
integrationTest('parent merge: a failure while moving a subtopic puts the parent text, files and map back, with no history', async () => {
  const h = await mergeHarness(); await parentOf(h);
  const text = h.contents.get(h.parent.path); const original = await h.shape(); const originalMap = JSON.stringify((await h.repo.readMap(h.path)).nodes);
  const move = h.repo.moveUnique; let calls = 0;
  h.repo.moveUnique = async function (...args) { calls++; if (calls === 2) throw new Error('disk full'); return move.apply(this, args); };
  await assert.rejects(() => parentMerge(h, 'Renamed parent'), /disk full/);
  h.repo.moveUnique = move;
  assert.equal(h.contents.get(h.parent.path), text, 'the parent file is exactly as before'); assert.deepEqual(await h.shape(), original);
  assert.equal(JSON.stringify((await h.repo.readMap(h.path)).nodes), originalMap); assert.equal(h.view.history.canUndo, false);
  for (const source of h.sources) assert.equal(h.fm(source.path).state, 'active');
});
integrationTest('parent merge: a failed saveMap also restores the parent text and files', async () => {
  const h = await mergeHarness(); await parentOf(h);
  const text = h.contents.get(h.parent.path); const original = await h.shape();
  const save = h.repo.saveMap.bind(h.repo); let calls = 0;
  h.repo.saveMap = async (...args) => { calls++; if (calls === 1) throw new Error('map locked'); return save(...args); };
  await assert.rejects(() => parentMerge(h, 'Parent'), /map locked/);
  h.repo.saveMap = save;
  assert.equal(h.contents.get(h.parent.path), text); assert.deepEqual(await h.shape(), original); assert.equal(h.view.history.canUndo, false);
});
integrationTest('parent merge: busy on the parent or a subtopic is refused and writes nothing', async () => {
  const h = await mergeHarness(); await parentOf(h); const original = await h.shape(); const text = h.contents.get(h.parent.path);
  h.plugin.running.add(h.parent.path);
  h.view.selection.replaceMulti([h.parent.id, h.sources[0].id]);
  assert.deepEqual(plain(h.view.mergeFlow.mergeCheck()), { ok: false, reason: 'ui.merge_busy' });
  await h.view.mergeFlow.mergeSelected('Parent', { path: h.path, mapId: h.mapDoc.id, targetId: h.parent.id, sources: [h.parent, h.sources[0]].map(n => ({ id: n.id, path: n.path })) });
  assert.deepEqual(await h.shape(), original); assert.equal(h.contents.get(h.parent.path), text); assert.equal(h.view.history.canUndo, false);
});
// MapTransaction 04, Packet 2: both merge modes run through the transaction (undo/redo refuse stale, restore rebuild failures, keep the viewport).
const STALE = /can no longer be undone or redone/;
const ROLLBACK_FAILED = 'Merge failed and could not be fully undone. Check the Unassigned folder.';
const REFRESH_FAILED = 'Merged, but the view failed to refresh. Reopen the map.';
// A structure write that is not in history (the view's map is kept in step, so no conflict window opens).
const outsideWrite = async h => {
  const disk = await h.repo.readMap(h.path); disk.nodes.find(n => n.id === h.parent.id).collapsed = true;
  await h.repo.saveMap(h.path, disk); h.view.map = await h.repo.readMap(h.path);
};
integrationTest('V1: synthesis merge, then an unrelated structure write, then undo is refused (stale) and keeps that write', async () => {
  const h = await mergeHarness(); await h.merge('Merged'); await outsideWrite(h);
  const files = new Map(h.contents), mapText = h.contents.get(h.path);
  await assert.rejects(() => h.view.historyTravel.travel(false), STALE);
  assert.deepEqual(new Map(h.contents), files, 'no file changed'); assert.equal(h.contents.get(h.path), mapText);
  assert.equal((await h.repo.readMap(h.path)).nodes.find(n => n.id === h.parent.id).collapsed, true, 'the outside write survives');
  assert.equal(h.view.history.canUndo, true); assert.equal(h.view.history.canRedo, false, 'the history pointer is back');
});
integrationTest('V2: parent merge, then an unrelated structure write, then undo is refused (stale) and leaves the parent note as merged', async () => {
  const h = await mergeHarness(); await parentOf(h); await parentMerge(h, 'Renamed parent');
  const mergedText = h.contents.get(h.parent.path); await outsideWrite(h);
  const files = new Map(h.contents);
  await assert.rejects(() => h.view.historyTravel.travel(false), STALE);
  assert.equal(h.contents.get(h.parent.path), mergedText, 'the parent note is not rewritten'); assert.deepEqual(new Map(h.contents), files);
  assert.equal((await h.repo.readMap(h.path)).nodes.find(n => n.id === h.parent.id).collapsed, true);
  assert.equal(h.view.history.canUndo, true); assert.equal(h.view.history.canRedo, false);
});
integrationTest('V3: synthesis merge whose rebuild fails inside the commit is rolled back as a whole (new note parked, no history entry)', async () => {
  const h = await mergeHarness(); const original = await h.shape(); const mapText = h.contents.get(h.path);
  const rebuild = h.plugin.rebuildDerivedData; let calls = 0;
  h.plugin.rebuildDerivedData = async () => { if (++calls === 1) throw new Error('rebuild broke'); return rebuild(); };
  await assert.rejects(() => h.merge('Merged'), /rebuild broke/);
  const after = await h.shape();
  assert.deepEqual(after.nodes, original.nodes); assert.equal(h.contents.get(h.path), mapText);
  for (const source of h.sources) assert.equal(h.fm(source.path).state, 'active');
  assert.equal(after.unassigned.length, 1, 'the new note waits in Unassigned'); assert.equal(h.fm(after.unassigned[0]).state, 'unassigned');
  assert.equal(h.view.history.canUndo, false, 'no history entry');
});
integrationTest('V4a: synthesis merge whose view refresh (hydrate) fails keeps the merge and its history entry and shows the refresh Notice', async () => {
  const h = await aiMergeHarness(); h.view.mapWrite.hydrate = async () => { throw new Error('hydrate broke'); };
  await h.merge('Merged');
  assert.deepEqual(h.notices.filter(m => m === REFRESH_FAILED), [REFRESH_FAILED]);
  assert.equal(h.view.history.canUndo, true); assert.equal(h.view.history.undoEntry.label, 'Merge cards');
  const m = await h.repo.readMap(h.path); assert.equal(m.nodes.some(n => h.sources.some(s => s.id === n.id)), false, 'Map.md is the merged one');
});
integrationTest('V4b: parent merge whose view refresh (hydrate) fails keeps the merge and its history entry and shows the refresh Notice', async () => {
  const h = await aiMergeHarness(); await parentOf(h); h.view.mapWrite.hydrate = async () => { throw new Error('hydrate broke'); };
  await parentMerge(h, 'Parent');
  assert.deepEqual(h.notices.filter(m => m === REFRESH_FAILED), [REFRESH_FAILED]);
  assert.equal(h.view.history.canUndo, true);
  const m = await h.repo.readMap(h.path); assert.equal(m.nodes.some(n => n.id === h.sources[0].id), false, 'Map.md is the merged one');
  assert.match((await h.repo.readNote(h.parent.path)).detail, /Alpha detail/);
});
integrationTest('V5: a failed merge that cannot restore itself throws the rollback-failed AggregateError', async () => {
  const h = await mergeHarness();
  const moveUnique = h.repo.moveUnique.bind(h.repo), moveExact = h.repo.moveExact.bind(h.repo); let calls = 0;
  h.repo.moveUnique = async (...args) => { if (++calls === 2) throw new Error('disk full'); return moveUnique(...args); };
  h.repo.moveExact = async () => { throw new Error('restore blocked'); };
  const error = await h.merge('Merged').then(() => assert.fail('expected a rejection'), e => e);
  h.repo.moveUnique = moveUnique; h.repo.moveExact = moveExact;
  assert.equal(error.name, 'AggregateError'); assert.equal(error.message, ROLLBACK_FAILED); assert.equal(error.kind, 'rollback-failed');
  assert.match(String(error.errors[0]), /disk full/);
  assert.equal(h.view.history.canUndo, false);
});
integrationTest('V5b: a synthesis merge whose new note cannot be parked throws rollback-failed with the original error first', async () => {
  const h = await mergeHarness();
  const rebuild = h.plugin.rebuildDerivedData; let rebuilds = 0;
  h.plugin.rebuildDerivedData = async () => { if (++rebuilds === 1) throw new Error('rebuild broke'); return rebuild(); };
  const moveUnique = h.repo.moveUnique.bind(h.repo);
  h.repo.moveUnique = async (path, ...rest) => { if (path.includes('/Merged')) throw new Error('park blocked'); return moveUnique(path, ...rest); };
  const error = await h.merge('Merged').then(() => assert.fail('expected a rejection'), e => e);
  h.repo.moveUnique = moveUnique;
  assert.equal(error.name, 'AggregateError'); assert.equal(error.message, ROLLBACK_FAILED); assert.equal(error.kind, 'rollback-failed');
  assert.deepEqual(plain(error.errors.map(e => e.message)), ['rebuild broke', 'park blocked']);
  assert.equal(h.view.history.canUndo, false);
});
integrationTest('V5c: a merge whose rollback and parking both fail keeps one flat error list, the original error first', async () => {
  const h = await mergeHarness();
  const moveUnique = h.repo.moveUnique.bind(h.repo), moveExact = h.repo.moveExact.bind(h.repo); let calls = 0;
  h.repo.moveUnique = async (path, ...rest) => {
    if (path.includes('/Merged')) throw new Error('park blocked');
    if (++calls === 2) throw new Error('disk full');
    return moveUnique(path, ...rest);
  };
  h.repo.moveExact = async () => { throw new Error('restore blocked'); };
  const error = await h.merge('Merged').then(() => assert.fail('expected a rejection'), e => e);
  h.repo.moveUnique = moveUnique; h.repo.moveExact = moveExact;
  assert.equal(error.name, 'AggregateError'); assert.equal(error.message, ROLLBACK_FAILED); assert.equal(error.kind, 'rollback-failed');
  assert.match(String(error.errors[0]), /disk full/);
  assert.equal(error.errors.every(e => !(e instanceof AggregateError)), true, 'no nested AggregateError');
  assert.equal(error.errors.at(-1).message, 'park blocked');
});
integrationTest('V5d: undo and redo that cannot restore themselves are rewrapped as the rollback-failed AggregateError', async () => {
  const check = async (h, direction, label) => {
    const error = await h.view.historyTravel.travel(direction).then(() => assert.fail(`expected a rejection (${label})`), e => e);
    assert.equal(error.name, 'AggregateError'); assert.equal(error.message, ROLLBACK_FAILED); assert.equal(error.kind, 'rollback-failed');
    assert.match(error.errors[0].message, new RegExp(`${label} blocked`));
  };
  // Undo moves the sources back with moveExact: the 1st works, the 2nd fails, and putting the 1st back fails too.
  const undoing = await mergeHarness(); await undoing.merge('Merged');
  const moveExact = undoing.repo.moveExact.bind(undoing.repo); let exact = 0;
  undoing.repo.moveExact = async (...args) => { if (++exact >= 2) throw new Error(`undo blocked ${exact}`); return moveExact(...args); };
  await check(undoing, false, 'undo');
  // Redo moves the sources to their parking paths with moveExact too: same shape, in a merge that was undone first.
  const redoing = await mergeHarness(); await redoing.merge('Merged'); await redoing.view.historyTravel.travel(false);
  const redoMove = redoing.repo.moveExact.bind(redoing.repo); let again = 0;
  redoing.repo.moveExact = async (...args) => { if (++again >= 2) throw new Error(`redo blocked ${again}`); return redoMove(...args); };
  await check(redoing, true, 'redo');
});
integrationTest('V6: parent merge undo whose Map.md write fails puts the merged note and files back and keeps the entry undoable', async () => {
  const h = await mergeHarness(); await parentOf(h); const text = h.contents.get(h.parent.path); const original = await h.shape();
  await parentMerge(h, 'Renamed parent'); const merged = await h.shape(); const mergedText = h.contents.get(h.parent.path);
  const save = h.repo.saveMap.bind(h.repo);
  h.repo.saveMap = async () => { throw new Error('map locked'); };
  await assert.rejects(() => h.view.historyTravel.travel(false), /map locked/);
  h.repo.saveMap = save;
  assert.equal(h.contents.get(h.parent.path), mergedText, 'the parent note is the merged text again'); assert.deepEqual(await h.shape(), merged, 'subtopics wait in Unassigned');
  assert.equal(h.view.history.canUndo, true, 'the history pointer is back');
  await h.view.historyTravel.travel(false); assert.equal(h.contents.get(h.parent.path), text); assert.deepEqual(await h.shape(), original);
});
integrationTest('V7: synthesis merge, undo, the parked new note moved away outside, redo is refused (stale) and writes nothing', async () => {
  const h = await mergeHarness(); await h.merge('Merged'); await h.view.historyTravel.travel(false);
  const [parked] = (await h.shape()).unassigned;
  await h.repo.moveExact(parked, `${h.path.replace(/\/Map\.md$/, '')}/Notes/Elsewhere.md`);
  const files = new Map(h.contents);
  await assert.rejects(() => h.view.historyTravel.travel(true), STALE);
  assert.deepEqual(new Map(h.contents), files); assert.equal(h.view.history.canRedo, true, 'redo is still pending');
});
integrationTest('V8: undoing a merge clears the selection when the merged card leaves the map', async () => {
  const h = await mergeHarness(); await h.merge('Merged');
  const merged = (await h.repo.readMap(h.path)).nodes.find(n => n.path.includes('Merged')); assert.equal(h.view.selection.state.selected, merged.id);
  await h.view.historyTravel.travel(false); assert.equal(h.view.selection.state.selected, null);
});
integrationTest('V9: a viewport panned before undo (and redo) stays as panned', async () => {
  const h = await mergeHarness(); await h.merge('Merged');
  h.view.map.viewport = { x: 321, y: -45, zoom: 1.5 };
  await h.view.historyTravel.travel(false); assert.deepEqual(plain(h.view.map.viewport), { x: 321, y: -45, zoom: 1.5 });
  h.view.map.viewport = { x: 7, y: 8, zoom: 0.5 };
  await h.view.historyTravel.travel(true); assert.deepEqual(plain(h.view.map.viewport), { x: 7, y: 8, zoom: 0.5 });
});
integrationTest('V10: the conflict window keeps a file version that lacks the sources: nothing is merged, the new note is parked, no history', async () => {
  const h = await mergeHarness();
  const disk = await h.repo.readMap(h.path); disk.nodes = disk.nodes.filter(n => n.id !== h.sources[1].id); disk.title = 'Edited elsewhere';
  await h.repo.saveMap(h.path, disk);
  h.view.mapWrite.resolveMapConflict = async function () { this.session.map = await h.repo.readMap(h.path); this.history.clear(); return true; };
  await assert.rejects(() => h.merge('Merged'), /note is missing/);
  const after = await h.shape(); assert.deepEqual(after.nodes, disk.nodes.map(n => [n.id, n.path, n.parentId]));
  for (const source of h.sources) { assert.ok(h.app.vault.getAbstractFileByPath(source.path)); assert.equal(h.fm(source.path).state, 'active'); }
  assert.equal((await h.repo.readMap(h.path)).title, 'Edited elsewhere');
  assert.equal(after.unassigned.length, 1, 'the new note is parked'); assert.equal(h.view.history.canUndo, false);
});
integrationTest('V11: a guard refusal carries kind "guard" and the merged-topic message, on undo and on redo', async () => {
  const h = await mergeHarness(); await parentOf(h); await parentMerge(h, 'Parent');
  await h.repo.updateNote(h.parent.path, { summary: 'Edited later' });
  const refused = await h.view.historyTravel.travel(false).then(() => assert.fail('expected a rejection'), e => e);
  assert.equal(refused.kind, 'guard'); assert.match(refused.message, /merged card was edited/); assert.equal(h.view.history.canUndo, true);
  await h.repo.updateNote(h.parent.path, { summary: 'Parent summary' });
  await h.view.historyTravel.travel(false); await h.repo.updateNote(h.parent.path, { summary: 'Edited after undo' });
  const redo = await h.view.historyTravel.travel(true).then(() => assert.fail('expected a rejection'), e => e);
  assert.equal(redo.kind, 'guard'); assert.match(redo.message, /merged card was edited/); assert.equal(h.view.history.canRedo, true);
});
const parentBegin = async (h, title) => {
  const snapshot = parentSnapshot(h);
  const began = await h.view.mergeFlow.startMergeDraft(title, snapshot, () => { h.started++; }, new AbortController().signal);
  return { began, task: h.view.mergeFlow.mergeDrafts.tasks.get(h.path), snapshot };
};
integrationTest('parent merge (AI): one request with the parent first and no Thinking Origin; the result replaces Summary and Detail only, applied directly; undo restores the text', async () => {
  const h = await aiMergeHarness({ origin: 'SECRET-ORIGIN-TEXT', parentModel: 'claude:haiku', parentSource: 'manual' }); await parentOf(h);
  const text = h.contents.get(h.parent.path); const original = await h.shape();
  h.answer = async () => ({ summary: 'Merged one-liner', detail: '### Facts\n\nParent detail and Gamma detail', visualReferences: [], formatIssues: [], suggestions: [{ title: 'Parent', task: '', contribution: '', parentTitle: '' }] });
  const { began, task } = await parentBegin(h, 'Parent'); assert.equal(began, true); await h.untilSettled(task);
  assert.equal(h.asks.length, 1); assert.equal(h.asks[0].model, 'claude:sonnet', 'the settings model, not the one an old parent stored'); assert.deepEqual(h.usage, ['claude:sonnet']);
  const group = h.asks[0].context.referenceGroups[0]; assert.equal(group.documents[0].path, h.parent.path); assert.equal(group.documents.length, 3);
  assert.doesNotMatch(JSON.stringify(h.asks[0].context), /SECRET-ORIGIN-TEXT|PARENT-ORIGIN/); assert.match(JSON.stringify(group.documents[0]), /Parent detail/);
  assert.equal(task.targetId, h.parent.id); assert.equal(task.title, 'Parent');
  const note = await h.repo.readNote(h.parent.path);
  assert.equal(note.summary, 'Merged one-liner'); assert.match(note.detail, /Parent detail and Gamma detail/); assert.equal(note.title, 'Parent'); assert.equal(h.fm(h.parent.path).status, 'completed');
  assert.equal(note.prompt, 'Parent prompt', 'the parent’s own Prompt is kept'); assert.equal(note.thinkingOrigin, 'PARENT-ORIGIN'); assert.match(h.contents.get(h.parent.path), /^model: claude:haiku\nmodel-source: manual$/m, 'the old lines stay in the file');
  assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0); assert.equal((await h.repo.readMap(h.path)).nodes.find(n => n.id === h.parent.id).path, h.parent.path);
  assert.equal((await h.repo.collectionFiles(h.path, 'Unassigned')).length, 2);
  const done = await h.shape();
  await h.view.historyTravel.travel(false); assert.equal(h.contents.get(h.parent.path), text); assert.deepEqual(await h.shape(), original);
  await h.view.historyTravel.travel(true); assert.deepEqual(await h.shape(), done); assert.equal((await h.repo.readNote(h.parent.path)).summary, 'Merged one-liner');
  await h.view.historyTravel.travel(false); assert.equal(h.contents.get(h.parent.path), text);
});
integrationTest('parent merge (AI): the AI’s different name renames the parent’s title only, never its path or id', async () => {
  const h = await aiMergeHarness(); await parentOf(h); const path = h.parent.path;
  h.answer = async () => ({ summary: 'S', detail: '### Facts\n\nx', visualReferences: [], formatIssues: [], suggestions: [{ title: 'AI parent name', task: '', contribution: '', parentTitle: '' }] });
  const { task } = await parentBegin(h, 'Parent'); await h.untilSettled(task);
  assert.equal(task.title, 'AI parent name'); assert.equal(h.asks.length, 1);
  assert.equal((await h.repo.readMap(h.path)).nodes.find(n => n.id === h.parent.id).path, path);
  assert.equal((await h.repo.readNote(path)).title, 'AI parent name'); assert.match(h.contents.get(path), /^# AI parent name$/m);
  assert.equal(h.marked().length, 1, 'the merged card is marked on the map; nothing is said');
});
integrationTest('parent merge (AI): editing the parent while the AI runs keeps the result as a draft: nothing is written and the task is cleared', async () => {
  for (const edit of [h => h.repo.updateNote(h.parent.path, { detail: 'Edited during the run' }), h => h.repo.updateNote(h.sources[0].path, { detail: 'Child edited during the run' })]) {
    const h = await aiMergeHarness(); await parentOf(h); const before = h.files(); const original = await h.shape();
    let release; const gate = new Promise(resolve => { release = resolve; });
    h.answer = async () => { await gate; return { summary: 'S', detail: 'D', visualReferences: [], formatIssues: [], suggestions: [] }; };
    const { task } = await parentBegin(h, 'Parent'); await edit(h); const edited = h.files(); release(); await h.untilSettled(task);
    assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0, 'the task is cleared'); assert.ok(h.notices.includes('The cards were changed while AI was merging them, so nothing was merged. What AI wrote waits as a draft under “to look at” above the map.')); assert.deepEqual(h.files(), edited); assert.notDeepEqual(edited, before); assert.deepEqual((await h.shape()).nodes, original.nodes); assert.equal(h.view.history.canUndo, false);
  }
});
integrationTest('parent merge (AI): a kept draft that is taken backs up the parent whole first, keeps a name given to it meanwhile, and one undo brings its words back', async () => {
  const run = async (backup = true) => {
    const h = await aiMergeHarness(); await parentOf(h); const saves = [];
    h.plugin.backupBookNote = async (path, text) => { saves.push([path, text]); return backup ? { ok: true, path: 'b.md' } : { ok: false }; };
    let release; const gate = new Promise(resolve => { release = resolve; });
    h.answer = async () => { await gate; return { summary: 'S', detail: 'Merged D', visualReferences: [], formatIssues: [], suggestions: [{ title: 'AI name', task: '', contribution: '', parentTitle: '' }] }; };
    const { task } = await parentBegin(h, 'Parent');
    await h.repo.updateNote(h.parent.path, { title: 'My name', detail: 'My own words' }); await h.view.mapWrite.hydrate();
    release(); await h.untilSettled(task);
    const [draft] = [...h.view.noteRecord.justDone.draftsOn(h.view.map.id, h.view.map.nodes).values()];
    return { h, saves, draft, edited: h.contents.get(h.parent.path) };
  };
  const { h, saves, draft, edited } = await run();
  assert.equal(draft.title, 'My name'); assert.match(draft.about, /replaces the text of the parent card/);
  assert.equal(await draft.use(), undefined);
  assert.deepEqual(saves, [[h.parent.path, edited]]);
  const note = await h.repo.readNote(h.parent.path); assert.match(note.detail, /Merged D/); assert.equal(note.title, 'My name');
  await h.view.historyTravel.travel(false); assert.equal(h.contents.get(h.parent.path), edited);
  const refused = await run(false);
  assert.match(await refused.draft.use(), /back/i); assert.equal(refused.h.contents.get(refused.h.parent.path), refused.edited);
  assert.equal(refused.h.view.mergeFlow.mergeDrafts.tasks.size, 0);
});
integrationTest('AI merge: a missing, blank or over-long AI name falls back to the first source title', async () => {
  for (const suggestions of [[], [{ title: '  ', task: '', contribution: '', parentTitle: '' }], [{ title: 'x'.repeat(200), task: '', contribution: '', parentTitle: '' }]]) {
    const h = await aiMergeHarness();
    h.answer = async () => ({ summary: 'S', detail: 'D', visualReferences: [], formatIssues: [], suggestions });
    const { task } = await h.begin('Fallback title'); await h.untilSettled(task);
    assert.equal(task.title, 'Fallback title');
    assert.ok((await h.repo.readMap(h.path)).nodes.some(n => n.path.includes('Fallback title')));
    assert.equal(h.marked().length, 1, 'the merged card is marked on the map; nothing is said');
  }
});
integrationTest('AI merge model: the usage notice, the request and the new note use the settings model, under an old manual parent too', async () => {
  for (const parent of [{}, { parentModel: 'claude:haiku', parentSource: 'manual' }]) {
    const h = await aiMergeHarness(parent);
    const { task } = await h.begin('M'); await h.untilSettled(task);
    assert.deepEqual([h.usage, h.asks.map(a => a.model), task.model], [['claude:sonnet'], ['claude:sonnet'], 'claude:sonnet']);
    assert.equal(h.asks[0].reasoning, h.plugin.currentModelChoice().reasoning);
    const merged = (await h.repo.readMap(h.path)).nodes.find(n => n.path.endsWith('M.md'));
    assert.match(h.contents.get(merged.path), /^model: claude:sonnet\nmodel-source: inherited$/m);
  }
});
integrationTest('structure merge: the new note is made with the settings model, under an old manual parent too', async () => {
  for (const parent of [{}, { parentModel: 'claude:haiku', parentSource: 'manual' }]) {
    const h = await mergeHarness(parent); h.plugin.settings.cliModel = 'claude:opus';
    await h.merge('Plain');
    const merged = (await h.repo.readMap(h.path)).nodes.find(n => n.path.includes('Plain'));
    assert.match(h.contents.get(merged.path), /^model: claude:opus\nmodel-source: inherited$/m);
  }
});
integrationTest('AI merge: declining the usage notice, or closing before it is answered, starts nothing', async () => {
  const h = await aiMergeHarness(); const files = h.files(); h.decline = true;
  const out = await h.begin();
  assert.equal(out.began, false); assert.equal(h.started, 0); assert.equal(h.asks.length, 0); assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0); assert.deepEqual(h.files(), files);
  h.decline = false; const gone = new AbortController(); gone.abort();
  const closed = await h.begin('x', gone.signal);
  assert.equal(closed.began, false); assert.equal(h.asks.length, 0); assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0);
});
integrationTest('AI merge: Stop before or after the request, an AI failure and closing the view leave every file and the map untouched and clear the merging state', async () => {
  for (const scenario of ['stop', 'fail', 'close']) {
    const h = await aiMergeHarness(); const original = await h.shape(); const files = h.files();
    h.answer = signal => scenario === 'fail' ? Promise.reject(new Error('provider down')) : abortable(signal);
    const { task } = await h.begin();
    assert.equal(task.state, 'running');
    if (scenario === 'stop') h.view.mergeFlow.mergeDrafts.stop(task);
    if (scenario === 'close') { while (!h.asks.length) await new Promise(r => setImmediate(r)); h.view.closed = true; for (const t of h.view.mergeFlow.mergeDrafts.tasks.values()) t.controller.abort(); }
    await h.untilSettled(task);
    assert.deepEqual(h.files(), files, scenario); assert.deepEqual(await h.shape(), original, scenario); assert.equal(h.view.history.canUndo, false, scenario);
    assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0, `${scenario}: the merging state is cleared`);
    for (const source of h.sources) assert.equal(h.view.runAvailability.isMerging(source.id), false, `${scenario}: cards are free again`);
    if (scenario === 'fail') { assert.deepEqual(h.failures, ['AI merge failed']); assert.ok(h.notices.some(m => /AI merge failed: provider down/.test(m))); }
    else assert.equal(h.notices.some(m => /Merged into|AI merge failed/.test(m)), false, `${scenario}: no Notice`);
  }
});
integrationTest('AI merge: a result that arrives after Stop is dropped (no task, no Notice, no write)', async () => {
  const h = await aiMergeHarness(); const files = h.files(); let release;
  h.answer = () => new Promise(resolve => { release = () => resolve({ summary: 'late', detail: 'late', visualReferences: [], formatIssues: [], suggestions: [] }); });
  const { task } = await h.begin(); await new Promise(r => setImmediate(r));
  h.view.mergeFlow.mergeDrafts.stop(task); release(); await h.untilSettled(task);
  assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0); assert.equal(task.state, 'running'); assert.equal(h.notices.length, 0); assert.deepEqual(h.files(), files);
});
integrationTest('AI merge: a source that changes while the model runs keeps the answer as a draft, writes nothing and clears the task', async () => {
  const h = await aiMergeHarness(); const files = h.files();
  h.answer = async () => { await h.repo.updateNote(h.sources[0].path, { detail: 'Changed meanwhile' }); return { summary: 's', detail: 'd', visualReferences: [], formatIssues: [], suggestions: [] }; };
  const { task } = await h.begin(); await h.untilSettled(task);
  assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0); assert.deepEqual(h.notices.filter(m => /nothing was merged/.test(m)), ['The cards were changed while AI was merging them, so nothing was merged. What AI wrote waits as a draft under “to look at” above the map.']);
  assert.equal(h.notices.some(m => /Merged into/.test(m)), false);
  assert.equal(h.view.history.canUndo, false); assert.equal((await h.repo.readMap(h.path)).nodes.length, 5);
  assert.notDeepEqual(h.files(), files, 'only the test edit changed a file');
  for (const source of h.sources) assert.equal(h.view.runAvailability.isMerging(source.id), false);
});
integrationTest('AI merge: when the sources or the map change during the run (source removed, another map) nothing is written, the task is cleared and the stale Notice shows', async () => {
  const cases = {
    removed: async h => { h.view.map.nodes = h.view.map.nodes.filter(n => n.id !== h.sources[1].id); },
    otherMap: async h => { h.view.map = { ...h.view.map, id: 'another-map' }; }
  };
  for (const [name, change] of Object.entries(cases)) {
    const h = await aiMergeHarness(); let files, nodes;
    h.answer = async () => { await change(h); files = h.files(); nodes = JSON.stringify(h.view.map.nodes); return { summary: 's', detail: 'd', visualReferences: [], formatIssues: [], suggestions: [] }; };
    const { task } = await h.begin();
    await h.untilSettled(task);
    assert.deepEqual(h.files(), files, `${name}: no file created or moved`); assert.equal(JSON.stringify(h.view.map.nodes), nodes, name);
    assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0, name); assert.equal(h.view.history.canUndo, false, name);
    assert.deepEqual(h.notices.filter(m => /nothing was merged/.test(m)), ['A source card changed or left the map, so nothing was merged. To merge, select the cards again.'], name);
    assert.equal((await h.repo.readMap(h.path)).nodes.length, 5, name);
  }
});
integrationTest('AI merge: a map that was moved to another folder during the run is still that map: nothing is written and the answer waits as a draft', async () => {
  const h = await aiMergeHarness(); let files;
  h.answer = async () => { h.view.path = 'Agent Workspace/Topics/other/Map.md'; files = h.files(); return { summary: 's', detail: 'd', visualReferences: [], formatIssues: [], suggestions: [] }; };
  const { task } = await h.begin(); await h.untilSettled(task);
  assert.deepEqual(h.files(), files); assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0); assert.equal(h.view.history.canUndo, false);
  assert.equal(h.view.noteRecord.justDone.draftsOn(h.view.map.id, h.view.map.nodes).size, 1);
});
integrationTest('AI merge: a second Merge press while the merge runs only reports it; afterwards the cards can be merged again', async () => {
  const h = await aiMergeHarness(); let release;
  h.answer = () => new Promise(resolve => { release = () => resolve({ summary: 's', detail: 'd', visualReferences: [], formatIssues: [], suggestions: [] }); });
  const { task } = await h.begin(); await new Promise(r => setImmediate(r));
  h.view.selection.replaceMulti(h.sources.map(n => n.id));
  h.view.mergeFlow.openMerge(); assert.deepEqual(h.notices.slice(-1), ['Merging; try again when it finishes'], 'the merge-specific Notice, not “AI running…”');
  assert.deepEqual(plain(h.view.mergeFlow.mergeCheck()), { ok: false, reason: 'ui.merge_busy' }, 'the sources stay locked while it runs');
  release(); await h.untilSettled(task);
  assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0);
});
integrationTest('AI merge: reference progress messages repaint nothing; the run still ends written, or with its failure shown', async () => {
  for (const outcome of ['done', 'failed']) {
    const h = await aiMergeHarness(); let renders = 0, during = -1;
    h.view.render = () => { renders++; };
    const answer = h.answer;
    h.answer = async (signal, context) => {
      const before = renders;
      for (const message of ['Reading references 1/2', 'Reading references 2/2', '']) context.onProgress?.(message);
      during = renders - before;
      if (outcome === 'failed') throw new Error('model down');
      return answer(signal, context);
    };
    const { task } = await h.begin(); const rendersAtStart = renders; await h.untilSettled(task);
    assert.equal(during, 0, `${outcome}: progress messages trigger no whole-view render`);
    assert.ok(renders > rendersAtStart, `${outcome}: the end of the run still repaints`);
    assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0, `${outcome}: the task is cleared`);
    if (outcome === 'done') { assert.ok(await h.mergedNode('AI merged')); assert.equal(h.marked().length, 1, 'the merged card is marked on the map; nothing is said'); }
    else { assert.deepEqual(h.failures, ['AI merge failed']); assert.ok(h.notices.some(m => /AI merge failed: model down/.test(m))); assert.equal(await h.mergedNode('AI merged'), undefined); }
  }
});
integrationTest('AI merge: a failure while moving a source rolls everything back, shows the error and leaves no task to retry', async () => {
  const h = await aiMergeHarness(); const original = await h.shape(); const nodes = JSON.stringify((await h.repo.readMap(h.path)).nodes);
  const move = h.repo.moveUnique.bind(h.repo); let calls = 0;
  h.repo.moveUnique = async (...args) => { calls++; if (calls === 2) throw new Error('disk full'); return move(...args); };
  const { task } = await h.begin(); await h.untilSettled(task);
  h.repo.moveUnique = move;
  const after = await h.shape();
  assert.equal(JSON.stringify((await h.repo.readMap(h.path)).nodes), nodes); assert.deepEqual(after.nodes, original.nodes);
  for (const source of h.sources) { assert.ok(h.app.vault.getAbstractFileByPath(source.path)); assert.equal(h.fm(source.path).state, 'active'); }
  assert.equal(after.unassigned.length, 1, 'the new note is parked, not deleted'); assert.equal(h.view.history.canUndo, false);
  assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0, 'no draft state is left to retry'); assert.deepEqual(h.failures, ['AI merge failed']); assert.ok(h.notices.some(m => /AI merge failed: disk full/.test(m)));
  assert.equal(h.notices.some(m => /Merged into/.test(m)), false);
  for (const source of h.sources) assert.equal(h.view.runAvailability.isMerging(source.id), false, 'the next merge is not blocked');
  const again = await h.begin('Second try'); await h.untilSettled(again.task);
  assert.equal((await h.repo.readMap(h.path)).nodes.some(n => h.sources.some(s => s.id === n.id)), false);
});
integrationTest('AI merge lock: while merging, delete, remove, move, copy and structure suggestions on the merging cards are refused with a Notice and write nothing; other cards are not affected', async () => {
  const h = await aiMergeHarness(); let release; const gate = new Promise(resolve => { release = resolve; });
  const answer = h.answer; h.answer = async (...args) => { await gate; return answer(...args); };
  const { task } = await h.begin(); const [alpha, beta, gamma] = h.sources;
  const locked = 'Merging; try again when it finishes';
  const state = async () => ({ files: h.files(), nodes: JSON.stringify((await h.repo.readMap(h.path)).nodes), undo: h.view.history.canUndo });
  const refused = async (label, run) => {
    const before = await state(); const count = h.notices.filter(m => m === locked).length;
    await run();
    assert.deepEqual(await state(), before, `${label}: nothing written`); assert.equal(h.notices.filter(m => m === locked).length, count + 1, `${label}: the Notice shows`);
  };
  await refused('remove one merging card', () => h.view.topicRemoval.removeToUnassigned(alpha, false));
  await refused('remove a branch containing merging cards', () => h.view.topicRemoval.removeToUnassigned(h.parent, true));
  await refused('adopt into a merging card', () => h.view.topicRemoval.removeToUnassigned(h.kid, false, beta.id));
  h.view.selection.replaceMulti([beta.id]);
  await refused('remove selected', () => h.view.topicRemoval.removeSelected());
  await refused('move one card', () => h.view.topicMove.moveTopic(gamma, h.parent));
  await refused('move under a merging card', () => h.view.topicMove.moveTopic(h.kid, gamma));
  await refused('move selected', () => h.view.topicMove.moveBranches(h.view.topicRemoval.selectedRoots(), h.parent));
  await refused('copy selected', () => h.view.topicMove.copySelected(h.parent));
  h.view.selection.replaceMulti([h.kid.id]);
  await refused('move something under a merging card (multi)', () => h.view.topicMove.moveBranches(h.view.topicRemoval.selectedRoots(), alpha));
  for (const suggestion of [{ kind: 'move', targetId: alpha.id, newParentId: h.parent.id }, { kind: 'move', targetId: h.kid.id, newParentId: beta.id }, { kind: 'merge', targetId: h.kid.id, mergeIntoId: gamma.id }, { kind: 'reduce', targetId: beta.id }])
    await assert.rejects(() => h.view.reviewControl.applyStructureSuggestion(suggestion, '', () => null), /Merging; try again when it finishes/);
  const before = await state();
  // A card that is not part of the merge is unaffected, and so is the merge.
  h.view.selection.replaceMulti([]); await h.view.topicMove.moveTopic(h.kid, h.parent);
  assert.equal((await h.repo.readMap(h.path)).nodes.find(n => n.id === h.kid.id).parentId, h.parent.id);
  assert.notDeepEqual(await state(), before);
  release(); await h.untilSettled(task);
  assert.ok(await h.mergedNode('AI merged'));
  assert.equal(h.view.mergeFlow.mergeDrafts.tasks.size, 0);
  h.notices.length = 0; await h.view.topicRemoval.removeToUnassigned(h.kid, false);
  assert.equal(h.notices.includes(locked), false, 'after the merge the lock is gone');
});
integrationTest('AI merge lock at the door: Delete, Remove selected, Move to, Copy to, structure suggestions, Apply parent, Merge again and Drag show the Notice at once and open no dialog', async () => {
  const h = await aiMergeHarness(); let release; const gate = new Promise(resolve => { release = resolve; });
  const answer = h.answer; h.answer = async (...args) => { await gate; return answer(...args); };
  let opened = 0; const open = h.shim.Modal.prototype.open; h.shim.Modal.prototype.open = function () { opened++; };
  const { task } = await h.begin(); const [alpha, beta] = h.sources; const locked = 'Merging; try again when it finishes';
  const seen = async (label, run) => { const count = h.notices.filter(m => m === locked).length; await run(); assert.equal(h.notices.filter(m => m === locked).length, count + 1, `${label}: Notice`); assert.equal(opened, 0, `${label}: no dialog`); };
  await seen('Delete (card)', () => h.view.topicRemoval.confirmRemoveNode(alpha));
  await seen('Delete (a branch containing merging cards)', () => h.view.topicRemoval.confirmRemoveNode(h.parent));
  h.view.selection.replaceMulti([beta.id]);
  await seen('Remove selected', () => h.view.topicRemoval.removeSelectedNow());
  await seen('Move to', () => h.view.topicMove.chooseSelectedParent(false));
  await seen('Copy to', () => h.view.topicMove.chooseSelectedParent(true));
  await seen('Merge again', () => { h.view.selection.replaceMulti(h.sources.map(n => n.id)); h.view.mergeFlow.openMerge(); });
  await assert.rejects(() => h.view.reviewControl.applyStructureSuggestion({ kind: 'reduce', targetId: alpha.id }, '', () => null), /Merging/);
  assert.equal(opened, 0, 'a structure suggestion opens no dialog'); assert.ok(h.notices.filter(m => m === locked).length > 6);
  // A card outside the merge still opens its delete dialog.
  await h.view.topicRemoval.confirmRemoveNode(h.kid); assert.equal(opened, 1);
  h.shim.Modal.prototype.open = open; release(); await h.untilSettled(task);
});
integrationTest('AI merge lock: the shared check refuses only merging cards and shows one Notice', async () => {
  const h = await aiMergeHarness(); let release; const gate = new Promise(resolve => { release = resolve; });
  const answer = h.answer; h.answer = async (...args) => { await gate; return answer(...args); };
  const { task } = await h.begin(); const before = JSON.stringify((await h.repo.readMap(h.path)).nodes);
  const view = h.view; const unlocked = [h.sources[0].id, h.parent.id].filter(id => view.runAvailability.isMerging(id));
  assert.deepEqual(unlocked, [h.sources[0].id]);
  assert.equal(view.runAvailability.mergeUnlocked([h.sources[0].id, h.parent.id]), false); assert.equal(view.runAvailability.mergeUnlocked([h.kid.id, h.parent.id]), true);
  assert.equal(h.notices.filter(m => m === 'Merging; try again when it finishes').length, 1, 'only the refused check shows the Notice');
  assert.equal(JSON.stringify((await h.repo.readMap(h.path)).nodes), before);
  release(); await h.untilSettled(task);
});
async function modelTree(sources, stored = 'gpt-5.6-luna') {
  const { repo, app, contents } = fixture(); repo.settings.cliModel = 'claude:sonnet';
  const mapPath = 'Agent Workspace/Topics/map-a/Map.md', mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a'); await app.vault.create(mapPath, core.serializeMap(mapDoc));
  const nodes = [];
  for (const [index, [source, model]] of sources.entries()) {
    const created = await repo.createNote(`T${index}`, model ?? stored, mapDoc, mapPath, source);
    created.parentId = index ? nodes[index - 1].id : null; mapDoc.nodes.push(created); nodes.push(created);
  }
  await repo.saveMap(mapPath, mapDoc);
  return { repo, contents, nodes, mapDoc, mapPath };
}
integrationTest('a workspace topic runs on the current workspace model; the stored snapshot is never rewritten', async () => {
  const { repo, contents, nodes } = await modelTree([['workspace']]);
  const before = contents.get(nodes[0].path);
  const note = await repo.readNote(nodes[0].path);
  assert.equal(note.model, 'claude:sonnet');
  assert.match(before, /model: gpt-5\.6-luna/);
  assert.equal(contents.get(nodes[0].path), before);
  repo.settings.cliModel = 'claude:opus';
  assert.equal((await repo.readNote(nodes[0].path)).model, 'claude:opus');
});
integrationTest('an old manual topic and the topics under it follow the settings, and reading rewrites nothing', async () => {
  const { repo, contents, nodes } = await modelTree([['workspace'], ['manual', 'claude:haiku'], ['inherited'], ['inherited']]);
  const before = nodes.map(node => contents.get(node.path));
  for (const node of nodes) assert.equal((await repo.readNote(node.path)).model, 'claude:sonnet');
  assert.deepEqual(nodes.map(node => contents.get(node.path)), before);
});
integrationTest('editing an old manual note leaves its model, model-source and reasoning-level lines as they were', async () => {
  const { repo, contents, nodes } = await modelTree([['workspace']]), path = nodes[0].path;
  await oldManualModel(repo, path, 'gpt-old', 'high');
  const lines = () => contents.get(path).split('\n').filter(line => /^(model|model-source|reasoning-level):/.test(line));
  const before = lines();
  assert.deepEqual(before, ['model: gpt-old', 'model-source: manual', 'reasoning-level: high']);
  await repo.updateNote(path, { summary: 'Edited', title: 'New title' });
  const note = await repo.readNote(path);
  assert.equal(note.summary, 'Edited'); assert.equal(note.model, 'claude:sonnet');
  assert.deepEqual(lines(), before);
});
integrationTest('hydrate context indexes note paths', async () => {
  const { createNoteReadContext } = load('core/note-read-context.ts');
  const { repo, mapDoc, nodes } = await modelTree([['manual', 'claude:opus'], ['inherited'], ['manual', 'claude:haiku'], ['inherited']]);
  const ctx = createNoteReadContext(mapDoc);
  assert.equal(ctx.nodesByPath.get(nodes[3].path).id, nodes[3].id);
  let scans = 0;
  const find = mapDoc.nodes.find.bind(mapDoc.nodes), some = mapDoc.nodes.some.bind(mapDoc.nodes);
  mapDoc.nodes.find = (...args) => { scans++; return find(...args); };
  mapDoc.nodes.some = (...args) => { scans++; return some(...args); };
  await repo.readNote(nodes[1].path, mapDoc, ctx);
  await repo.readNote(nodes[3].path, mapDoc, ctx);
  assert.equal(scans, 0, 'matching context avoids linear path searches');
  const duplicate = { ...nodes[3], id: 'another-id' };
  assert.equal(createNoteReadContext({ nodes: [nodes[3], duplicate] }).nodesByPath.get(nodes[3].path).id, nodes[3].id);
});
integrationTest('hydrate-context reads use cachedRead; snapshot and no-context reads use disk read', async () => {
  const { createNoteReadContext } = load('core/note-read-context.ts');
  const { repo, mapDoc, nodes } = await modelTree([['manual', 'claude:opus'], ['inherited']]), app = repo.app;
  const calls = [];
  for (const method of ['read', 'cachedRead']) { const original = app.vault[method].bind(app.vault); app.vault[method] = async file => { calls.push(`${method}:${file.path}`); return original(file); }; }
  await repo.readNote(nodes[1].path, mapDoc, createNoteReadContext(mapDoc));
  assert.ok(calls.length > 0 && calls.every(item => item.startsWith('cachedRead:')), `hydrate context reads via cachedRead only: ${calls}`);
  calls.length = 0;
  await repo.readNote(nodes[1].path, mapDoc);
  assert.ok(calls.length > 0 && calls.every(item => item.startsWith('read:')), `no-context readNote reads disk: ${calls}`);
  calls.length = 0;
  await repo.readNoteSnapshot(nodes[1].path, mapDoc);
  assert.ok(calls.length > 0 && calls.every(item => item.startsWith('read:')), `readNoteSnapshot reads disk: ${calls}`);
});
// P1.10a removed the goal and AI grading, but maps written by older versions keep their keys: every save leaves them as they were.
integrationTest('legacy goal, relevance and marker keys survive a topic rename, a summary edit and a map save', async () => {
  const { repo, contents } = fixture('en');
  const fm = text => obsidian.parseYaml(text.match(/^---\r?\n([\s\S]*?)\r?\n---/)[1]);
  const mapPath = await repo.createMap('Cooking'), map = await repo.readMap(mapPath);
  const note = await repo.createNote('Sear', 'model-a', map, mapPath, 'workspace');
  map.nodes.push(note); await repo.saveMap(mapPath, map);
  const mapKeys = { 'relevance-goal': 'Cook a steak', 'relevance-goal-history': ['2025-01-02: Cook a steak'], 'relevance-context': 'on a grill', 'relevance-level': 'beginner', 'x-custom': 'keep' };
  const noteKeys = { 'relevance-tier': 'core', 'relevance-manual': true, 'relevance-reason': 'Old reason', 'topic-markers': ['done', 'priority-2', 'progress-50', 'flag-red', 'smile', 'question'], 'x-custom': 'keep' };
  contents.set(mapPath, contents.get(mapPath).replace(/^---\n/, '---\nrelevance-goal: "Cook a steak"\nrelevance-goal-history:\n  - "2025-01-02: Cook a steak"\nrelevance-context: "on a grill"\nrelevance-level: "beginner"\nx-custom: keep\n'));
  contents.set(note.path, contents.get(note.path).replace(/^---\n/, '---\nrelevance-tier: core\nrelevance-manual: true\nrelevance-reason: "Old reason"\ntopic-markers:\n  - done\n  - priority-2\n  - progress-50\n  - flag-red\n  - smile\n  - question\nx-custom: keep\n'));
  const renamed = await repo.renameNote(note.path, 'Sear hard');
  await repo.updateNote(renamed, { summary: 'Hot pan, dry meat' });
  const opened = await repo.readMap(mapPath);
  opened.nodes[0] = { ...opened.nodes[0], path: renamed, x: 320, y: 140 };
  await repo.saveMap(mapPath, opened);
  const reopened = await repo.readMap(mapPath), reread = await repo.readNote(renamed);
  assert.equal(reopened.nodes[0].path, renamed); assert.equal(reopened.nodes[0].x, 320); assert.equal(reread.title, 'Sear hard'); assert.equal(reread.summary, 'Hot pan, dry meat');
  const mapFm = fm(contents.get(mapPath)), noteFm = fm(contents.get(renamed));
  for (const [key, value] of Object.entries(mapKeys)) assert.deepEqual(mapFm[key], value, `Map.md ${key}`);
  for (const [key, value] of Object.entries(noteKeys)) assert.deepEqual(noteFm[key], value, `Topic Note ${key}`);
  // P1.10b: toggling a status marker keeps the removed priority, progress, flag and face values and the relevance keys.
  assert.deepEqual([...reread.markers], ['done']);
  await repo.writeTopicMarkers(renamed, 'star');
  const toggledFm = fm(contents.get(renamed));
  assert.deepEqual(toggledFm['topic-markers'], ['done', 'priority-2', 'progress-50', 'flag-red', 'smile', 'question', 'star']);
  for (const key of ['relevance-tier', 'relevance-manual', 'relevance-reason', 'x-custom']) assert.deepEqual(toggledFm[key], noteKeys[key], `after a toggle: ${key}`);
  assert.deepEqual([...(await repo.readNote(renamed)).markers], ['done', 'star']);
});
integrationTest('diagrams that were made text are drawn again in the notes, listed first, saved first, and undone byte for byte', async () => {
  const { repo, contents, app } = fixture();
  const { planMathRepair, applyMathRepair, undoMathRepair, repairNoteDiagrams } = load('experiences/visual-map/math-repair.ts');
  const a = await topicNote(repo, 'A', 'model-a', 'map-a'); const b = await topicNote(repo, 'B', 'model-a', 'map-b');
  contents.set(a.path, contents.get(a.path) + '\n```text\nflowchart TD\n  A --> B\n  style A fill:#f00\n```\n\n\\(keep\\)\n');
  const [oldA, oldB] = [contents.get(a.path), contents.get(b.path)], files = await repo.markedFiles('agent-map-node'), saved = [];
  const plan = await planMathRepair(app.vault, files, text => repairNoteDiagrams(text, async () => 'ok'));
  assert.deepEqual([plan.items.map(item => item.file.path).join(), contents.get(a.path) === oldA], [a.path, true]);
  const result = await applyMathRepair(app.vault, plan, async (path, text) => { saved.push([path, text === oldA]); return { ok: true }; });
  assert.deepEqual([result.changed, plain(saved)], [1, [[a.path, true]]]);
  assert.equal(contents.get(a.path), oldA.replace('```text', '```mermaid').replace('  style A fill:#f00\n', ''));
  assert.equal(contents.get(b.path), oldB);
  await undoMathRepair(app.vault, result.written);
  assert.equal(contents.get(a.path), oldA);
});
integrationTest('math repair rewrites note bodies only, skips changed notes, and is idempotent', async () => {
  const { repo, contents, files, app } = fixture();
  const { planMathRepair, applyMathRepair, undoMathRepair, repairNoteMath } = load('experiences/visual-map/math-repair.ts');
  const a = await topicNote(repo, 'A', 'model-a', 'map-a'); const b = await topicNote(repo, 'B', 'model-a', 'map-b'); const c = await topicNote(repo, 'C', 'model-a', 'map-c');
  const math = 'Energy \\(E=mc^2\\) and\n\\[\na+b\n\\]\n\n`\\(code\\)`\n\n```\n\\(fenced\\)\n```\n\n\\[text\\](url)\n';
  contents.set(a.path, contents.get(a.path) + '\n' + math);
  contents.set(b.path, contents.get(b.path) + '\n' + math);
  const fmOf = text => text.match(/^---\n[\s\S]*?\n---\n/)[0];
  const frontA = fmOf(contents.get(a.path)).replace('---\n', '---\nnote: \\(keep\\)\n');
  contents.set(a.path, contents.get(a.path).replace(fmOf(contents.get(a.path)), frontA));
  // A non-VAM file with math is not offered.
  files.set('Other/plain.md', Object.assign(new obsidian.TFile('Other/plain.md'), {})); contents.set('Other/plain.md', math);
  const topicFiles = await repo.markedFiles('agent-map-node');
  assert.equal(topicFiles.some(f => f.path === 'Other/plain.md'), false);
  const plan = await planMathRepair(app.vault, topicFiles);
  assert.equal(plan.items.length, 2); assert.ok(plan.examples.length <= 5);
  // Cancel: planning alone writes nothing.
  assert.equal(contents.get('Other/plain.md'), math); assert.ok(contents.get(a.path).includes('\\(E=mc^2\\)'));
  // b changes on disk between preview and write -> skipped.
  contents.set(b.path, contents.get(b.path) + '\nedited later\n');
  const beforeFront = fmOf(contents.get(a.path)); const beforeC = contents.get(c.path);
  const beforeA = contents.get(a.path), saved = [];
  // No earlier version could be saved: nothing is written.
  const none = await applyMathRepair(app.vault, plan, async () => ({ ok: false }));
  assert.deepEqual([none.changed, none.unsaved, contents.get(a.path) === beforeA], [0, 2, true]);
  const result = await applyMathRepair(app.vault, plan, async (path, text) => { saved.push([path, text === contents.get(path)]); return { ok: true }; });
  assert.deepEqual([result.changed, result.skipped, result.unsaved], [1, 1, 0]);
  assert.deepEqual(saved.find(([path]) => path === a.path), [a.path, true], 'the text before the repair was saved first');
  const after = contents.get(a.path);
  assert.equal(fmOf(after), beforeFront, 'frontmatter byte-identical');
  assert.ok(after.includes('Energy $E=mc^2$ and\n$$\na+b\n$$'));
  assert.ok(after.includes('`\\(code\\)`') && after.includes('```\n\\(fenced\\)\n```') && after.includes('\\[text\\](url)'));
  assert.ok(contents.get(b.path).includes('\\(E=mc^2\\)'), 'changed note untouched');
  assert.equal(contents.get(c.path), beforeC); assert.equal(contents.get('Other/plain.md'), math);
  // Idempotent: a second pass over the repaired note finds nothing, and the repair is a fixed point.
  assert.equal(repairNoteMath(after), after);
  const again = await planMathRepair(app.vault, [files.get(a.path)]);
  assert.equal(again.items.length, 0);
  // Undo: a note edited since keeps its text; otherwise it is byte for byte what it was.
  contents.set(a.path, after + 'typed later\n');
  assert.deepEqual(plain(await undoMathRepair(app.vault, result.written)), { undone: 0, kept: 1 });
  contents.set(a.path, after);
  assert.deepEqual(plain(await undoMathRepair(app.vault, result.written)), { undone: 1, kept: 0 });
  assert.equal(contents.get(a.path), beforeA);
});
integrationTest('math repair keeps CRLF frontmatter byte-identical and handles notes without frontmatter', () => {
  const { repairNoteMath } = load('experiences/visual-map/math-repair.ts');
  const crlf = '---\r\ntitle: \\(x\\)\r\n---\r\nSee \\(a\\)\r\n';
  assert.equal(repairNoteMath(crlf), '---\r\ntitle: \\(x\\)\r\n---\r\nSee $a$\r\n');
  assert.equal(repairNoteMath('See \\(a\\)'), 'See $a$');
  assert.equal(repairNoteMath('No math here'), 'No math here');
});
integrationTest('math repair keeps a leading BOM and treats the frontmatter after it as frontmatter', () => {
  const { repairNoteMath } = load('experiences/visual-map/math-repair.ts');
  assert.equal(repairNoteMath('﻿---\ntitle: \\(x\\)\n---\nSee \\(a\\)\n'), '﻿---\ntitle: \\(x\\)\n---\nSee $a$\n');
});
integrationTest('math repair: a note that fails half-way costs the others neither their repair nor their undo', async () => {
  const { repo, contents, files, app } = fixture();
  const { planMathRepair, applyMathRepair, undoMathRepair } = load('experiences/visual-map/math-repair.ts');
  const notes = [];
  for (const name of ['One', 'Two', 'Three']) { const n = await topicNote(repo, name, 'model-a', `map-${name}`); contents.set(n.path, contents.get(n.path) + '\nSee \\(a\\)\n'); notes.push(n.path); }
  const old = new Map(contents), plan = await planMathRepair(app.vault, notes.map(path => files.get(path)));
  let gone = notes[1];
  const vault = { ...app.vault, getAbstractFileByPath: path => files.get(path), process: async (file, change) => { if (file.path === gone) throw new Error('gone'); return app.vault.process(file, change); } };
  const done = await applyMathRepair(vault, plan, async () => ({ ok: true }));
  assert.deepEqual([done.changed, done.skipped], [2, 1]);
  gone = notes[0];
  assert.deepEqual(JSON.parse(JSON.stringify(await undoMathRepair(vault, done.written))), { undone: 1, kept: 1 });
  assert.equal(contents.get(notes[2]), old.get(notes[2]));
});
integrationTest('math repair repairs a BOM note when read() drops the BOM but process() keeps it, and a second run finds nothing', async () => {
  const { repo, contents, files, app } = fixture();
  const { planMathRepair, applyMathRepair } = load('experiences/visual-map/math-repair.ts');
  const n = await topicNote(repo, 'Bom', 'model-a', 'map-bom');
  const text = contents.get(n.path) + '\nSee \\(a\\)\n';
  contents.set(n.path, '﻿' + text);
  const vault = { ...app.vault, read: async file => contents.get(file.path).replace(/^﻿/, '') };
  const plan = await planMathRepair(vault, [files.get(n.path)]);
  assert.equal(plan.items.length, 1);
  const repaired = await applyMathRepair(vault, plan, async () => ({ ok: true }));
  assert.deepEqual([repaired.changed, repaired.skipped], [1, 0]);
  const after = contents.get(n.path);
  assert.ok(after.startsWith('﻿---\n') && after.endsWith('See $a$\n'));
  assert.equal(after.match(/^﻿---\n[\s\S]*?\n---\n/)[0], ('﻿' + text).match(/^﻿---\n[\s\S]*?\n---\n/)[0]);
  assert.equal((await planMathRepair(vault, [files.get(n.path)])).items.length, 0);
});

// ---- Simplified Chinese interface (multilingual P3): notes only ever carry zh-TW or en fixed text, never "预览". ----
const vaultText = contents => [...contents.values()].join('\n');
const countOf = (text, pattern) => (text.match(pattern) ?? []).length;
const SIMPLIFIED_FIXED_TEXT = /预览|尚未形成结论|所属主题|来源议题|核心结论/;
integrationTest('a Simplified Chinese interface creates notes with Traditional fixed text and never writes 预览', async () => {
  const { repo, contents } = fixture('zh-CN');
  const mapPath = await repo.createMap('Travel'), map = await repo.readMap(mapPath);
  const note = await repo.createNote('Route', 'model-a', map, mapPath, 'workspace');
  map.nodes.push(note); await repo.saveMap(mapPath, map); await repo.rebuildDerivedData();
  await repo.updateNote(note.path, { summary: '简体结论', detail: '正文', sourcePaths: ['Source.md'] });
  await repo.rebuildDerivedData();
  const markdown = contents.get(note.path);
  assert.match(markdown, /> \[!info\]- 預覽\n> 简体结论/, 'the Preview section heading is the zh-TW one');
  assert.equal(countOf(markdown, /\[!info\]- 預覽/g), 1);
  assert.equal(countOf(markdown, /Preview/g), 0);
  assert.match(markdown, /- 所屬主題：\[\[/, 'relation labels are zh-TW');
  assert.doesNotMatch(vaultText(contents), SIMPLIFIED_FIXED_TEXT, 'no Simplified fixed text anywhere in the vault');
  assert.equal(countOf(vaultText(contents), /预览/g), 0, 'vault grep for 预览 finds nothing');
  const copy = await repo.duplicateNote(note.path, map, mapPath);
  assert.doesNotMatch(contents.get(copy.path), SIMPLIFIED_FIXED_TEXT);
  assert.equal((await repo.readNote(note.path)).preview, '简体结论');
});
integrationTest('switching the interface to Simplified Chinese keeps exactly one Preview section per note, in the note language', async () => {
  for (const [created, heading, other, summary] of [['zh-TW', '預覽', 'Preview', '繁體結論'], ['en', 'Preview', '預覽', 'English conclusion']]) {
    const { repo, contents } = fixture(created);
    const mapPath = await repo.createMap('Travel'), map = await repo.readMap(mapPath);
    const note = await repo.createNote('Route', 'model-a', map, mapPath, 'workspace');
    map.nodes.push(note); await repo.saveMap(mapPath, map);
    await repo.updateNote(note.path, { summary });
    repo.settings.language = 'zh-CN';
    await repo.rebuildDerivedData();
    await repo.updateNote(note.path, { summary: `${summary} v2`, preview: `${summary} v2`, detail: 'More detail' });
    await repo.rebuildDerivedData();
    const markdown = contents.get(note.path);
    assert.equal(countOf(markdown, new RegExp(`\\[!info\\]- ${heading}`, 'g')), 1, `${created}: one ${heading}`);
    assert.equal(countOf(markdown, new RegExp(`${other}`, 'g')), 0, `${created}: no ${other}`);
    assert.equal(countOf(markdown, /预览/g), 0, `${created}: no 预览`);
    assert.equal((await repo.readNote(note.path)).preview, `${summary} v2`);
  }
});
integrationTest('switching the interface language never rewrites an existing note (content hash)', async () => {
  const crypto = require('node:crypto');
  const hashes = contents => Object.fromEntries([...contents].map(([file, text]) => [file, crypto.createHash('sha256').update(text).digest('hex')]));
  for (const created of ['zh-TW', 'en']) {
    const { repo, contents } = fixture(created);
    const mapPath = await repo.createMap('Travel'), map = await repo.readMap(mapPath);
    const note = await repo.createNote('Route', 'model-a', map, mapPath, 'workspace');
    map.nodes.push(note); await repo.saveMap(mapPath, map);
    await repo.updateNote(note.path, { summary: 'Conclusion', detail: 'Detail', sourcePaths: ['Source.md'] });
    await repo.rebuildDerivedData();
    const before = hashes(contents);
    for (const next of ['zh-CN', 'en', 'zh-TW', 'zh-CN']) {
      repo.settings.language = next;
      assert.deepEqual(hashes(contents), before, `${created} -> ${next}: switching alone writes nothing`);
      await repo.rebuildDerivedData();
      assert.deepEqual(hashes(contents), before, `${created} -> ${next}: a rebuild after the switch keeps every note as it was`);
    }
  }
});
// ---- hypothesis-evidence: topic-kind and hypothesis-strength frontmatter ----
test('hypothesis-evidence: readTopicKind and readHypothesisStrength treat invalid values as ordinary topic / none', () => {
  const { readTopicKind, readHypothesisStrength } = load('note-values.ts');
  assert.equal(readTopicKind({}), 'topic');
  for (const bad of ['Hypothesis', 'fact', '', 5, null, ['hypothesis']]) assert.equal(readTopicKind({ 'topic-kind': bad }), 'topic');
  assert.equal(readTopicKind({ 'topic-kind': 'hypothesis' }), 'hypothesis');
  assert.equal(readHypothesisStrength({ 'topic-kind': 'hypothesis' }), 'none', 'missing strength is none');
  for (const bad of ['huge', '', 2, null, ['strong']]) assert.equal(readHypothesisStrength({ 'topic-kind': 'hypothesis', 'hypothesis-strength': bad }), 'none');
  for (const ok of ['none', 'weak', 'medium', 'strong']) assert.equal(readHypothesisStrength({ 'topic-kind': 'hypothesis', 'hypothesis-strength': ok }), ok);
  assert.equal(readHypothesisStrength({ 'hypothesis-strength': 'strong' }), undefined, 'a non-hypothesis ignores a strength');
  assert.equal(readHypothesisStrength({ 'topic-kind': 'bogus', 'hypothesis-strength': 'strong' }), undefined);
});
integrationTest('hypothesis-evidence: createNote writes the hypothesis keys only when asked, and readNote reads them back', async () => {
  const { repo, contents } = fixture(); const mapDoc = { ...map([]), id: 'map-a' };
  const plainNote = await repo.createNote('Fact', 'model-a', mapDoc, 'Map.md', 'workspace');
  assert.doesNotMatch(contents.get(plainNote.path), /topic-kind|hypothesis-strength/, 'an ordinary topic writes neither key');
  const read = await repo.readNote(plainNote.path); assert.equal(read.topicKind, undefined); assert.equal(read.hypothesisStrength, undefined);
  const h = await repo.createNote('Claim', 'model-a', mapDoc, 'Map.md', 'workspace', { hypothesis: true });
  assert.match(contents.get(h.path), /topic-kind: hypothesis/); assert.match(contents.get(h.path), /hypothesis-strength: none/); assert.match(contents.get(h.path), /hypothesis-leaning: undecided/);
  const note = await repo.readNote(h.path); assert.equal(note.topicKind, 'hypothesis'); assert.equal(note.hypothesisStrength, 'none'); assert.equal(note.hypothesisLeaning, 'undecided');
});
integrationTest('hypothesis-evidence: writeHypothesisStrength changes only its key, keeps updated, and survives note updates', async () => {
  const { repo, contents } = fixture(); const mapDoc = { ...map([]), id: 'map-a' };
  const h = await repo.createNote('Claim', 'model-a', mapDoc, 'Map.md', 'workspace', { hypothesis: true });
  const before = contents.get(h.path); const updated = (await repo.readNote(h.path)).updated;
  await repo.writeHypothesisStrength(h.path, 'strong');
  const after = contents.get(h.path);
  assert.equal(after, before.replace('hypothesis-strength: none', 'hypothesis-strength: "strong"'), 'only that line changes');
  assert.equal((await repo.readNote(h.path)).hypothesisStrength, 'strong'); assert.equal((await repo.readNote(h.path)).updated, updated);
  await repo.updateNote(h.path, { status: 'completed' });
  const kept = await repo.readNote(h.path); assert.equal(kept.topicKind, 'hypothesis'); assert.equal(kept.hypothesisStrength, 'strong');
  contents.set(h.path, after.replace('"strong"', 'bogus'));
  assert.equal((await repo.readNote(h.path)).hypothesisStrength, 'none', 'an invalid stored strength reads as none');
});
// ---- hypothesis-evidence (V1.6 P9): six topic kinds in notes ----
const HE_KINDS = ['topic', 'action', 'atomic', 'hypothesis', 'evidence', 'conclusion'];
test('hypothesis-evidence: readTopicKind reads the six kinds and treats fact / number / list as an ordinary topic', () => {
  const { readTopicKind, TOPIC_KINDS } = load('note-values.ts');
  assert.deepEqual([...TOPIC_KINDS], HE_KINDS);
  for (const kind of HE_KINDS) assert.equal(readTopicKind({ 'topic-kind': kind }), kind);
  for (const bad of ['fact', 'Action', 'topic ', 5, null, true, ['action'], {}]) assert.equal(readTopicKind({ 'topic-kind': bad }), 'topic');
  assert.equal(readTopicKind({}), 'topic');
});
test('hypothesis-evidence: hypothesis-strength maybe reads as none, and only a hypothesis has a strength', () => {
  const { readHypothesisStrength } = load('note-values.ts');
  assert.equal(readHypothesisStrength({ 'topic-kind': 'hypothesis', 'hypothesis-strength': 'maybe' }), 'none');
  for (const kind of ['topic', 'action', 'atomic', 'evidence', 'conclusion']) assert.equal(readHypothesisStrength({ 'topic-kind': kind, 'hypothesis-strength': 'strong' }), undefined, kind);
});
integrationTest('hypothesis-evidence: createNote writes topic-kind for each of the six kinds; only a hypothesis gets a strength', async () => {
  const { repo, contents } = fixture(); const mapDoc = { ...map([]), id: 'map-a' };
  for (const kind of HE_KINDS) {
    const n = await repo.createNote(`K ${kind}`, 'model-a', mapDoc, 'Map.md', 'workspace', { topicKind: kind });
    const text = contents.get(n.path);
    if (kind === 'topic') assert.doesNotMatch(text, /topic-kind|hypothesis-strength|hypothesis-leaning/, 'an ordinary topic writes neither key');
    else assert.match(text, new RegExp(`^topic-kind: ${kind}$`, 'm'));
    if (kind === 'hypothesis') { assert.match(text, /^hypothesis-strength: none$/m); assert.match(text, /^hypothesis-leaning: undecided$/m); }
    else assert.doesNotMatch(text, /hypothesis-strength|hypothesis-leaning/, kind);
  }
});
integrationTest('hypothesis-evidence: readNote returns topicKind for the five non-ordinary kinds and strength only for a hypothesis', async () => {
  const { repo } = fixture(); const mapDoc = { ...map([]), id: 'map-a' };
  for (const kind of HE_KINDS) {
    const n = await repo.createNote(`R ${kind}`, 'model-a', mapDoc, 'Map.md', 'workspace', { topicKind: kind });
    const read = await repo.readNote(n.path);
    assert.equal(read.topicKind, kind === 'topic' ? undefined : kind, kind);
    assert.equal(read.hypothesisStrength, kind === 'hypothesis' ? 'none' : undefined, kind);
  }
});
integrationTest('hypothesis-evidence: writeTopicKind to topic removes only the topic-kind line, every other byte and updated stay', async () => {
  const { repo, contents } = fixture(); const mapDoc = { ...map([]), id: 'map-a' };
  const n = await repo.createNote('Claim', 'model-a', mapDoc, 'Map.md', 'workspace', { topicKind: 'action' });
  const before = contents.get(n.path); const updated = (await repo.readNote(n.path)).updated;
  assert.match(before, /^topic-kind: action\n/m);
  await repo.writeTopicKind(n.path, 'topic');
  assert.equal(contents.get(n.path), before.replace('topic-kind: action\n', ''), 'only the topic-kind line is gone');
  assert.equal((await repo.readNote(n.path)).updated, updated);
  assert.equal((await repo.readNote(n.path)).topicKind, undefined);
});
integrationTest('hypothesis-evidence: writeTopicKind changes only its line; hypothesis -> evidence -> hypothesis keeps the strength in the file', async () => {
  const { repo, contents } = fixture(); const mapDoc = { ...map([]), id: 'map-a' };
  const n = await repo.createNote('Claim', 'model-a', mapDoc, 'Map.md', 'workspace', { topicKind: 'hypothesis' });
  await repo.writeHypothesisStrength(n.path, 'strong');
  const start = contents.get(n.path); const updated = (await repo.readNote(n.path)).updated;
  await repo.writeTopicKind(n.path, 'evidence');
  const mid = contents.get(n.path);
  assert.equal(mid.split('\n').filter(l => !/^topic-kind:/.test(l)).join('\n'), start.split('\n').filter(l => !/^topic-kind:/.test(l)).join('\n'), 'no other line differs');
  assert.match(mid, /hypothesis-strength: "?strong"?/);
  const asEvidence = await repo.readNote(n.path); assert.equal(asEvidence.topicKind, 'evidence'); assert.equal(asEvidence.hypothesisStrength, undefined);
  await repo.writeTopicKind(n.path, 'hypothesis');
  const back = await repo.readNote(n.path);
  assert.equal(back.topicKind, 'hypothesis'); assert.equal(back.hypothesisStrength, 'strong', 'the strength came back'); assert.equal(back.updated, updated);
  assert.equal(contents.get(n.path).replace('topic-kind: "hypothesis"', 'topic-kind: hypothesis'), start, 'back to the start, byte for byte (setFrontmatterKeys only adds quotes on the rewritten line)');
});
integrationTest('hypothesis-evidence: switching to a hypothesis without a strength line does not add one and reads none', async () => {
  const { repo, contents } = fixture(); const mapDoc = { ...map([]), id: 'map-a' };
  const n = await repo.createNote('Claim', 'model-a', mapDoc, 'Map.md', 'workspace', { topicKind: 'atomic' });
  await repo.writeTopicKind(n.path, 'hypothesis');
  assert.doesNotMatch(contents.get(n.path), /hypothesis-strength/);
  assert.equal((await repo.readNote(n.path)).hypothesisStrength, 'none');
  assert.doesNotMatch(contents.get(n.path), /hypothesis-leaning/); assert.equal((await repo.readNote(n.path)).hypothesisLeaning, 'undecided');
});
// ---- hypothesis-leaning (P1): leaning key, strength none, consistency rule ----
test('hypothesis-leaning: readHypothesisLeaning reads the three values, treats missing or invalid as undecided, and ignores a non-hypothesis', () => {
  const { readHypothesisLeaning, HYPOTHESIS_LEANINGS, HYPOTHESIS_STRENGTHS } = load('note-values.ts');
  assert.deepEqual([...HYPOTHESIS_LEANINGS], ['supported', 'undecided', 'refuted']);
  assert.deepEqual([...HYPOTHESIS_STRENGTHS], ['none', 'weak', 'medium', 'strong']);
  const h = { 'topic-kind': 'hypothesis' };
  assert.equal(readHypothesisLeaning(h), 'undecided');
  for (const bad of ['Supported', 'maybe', '', 3, null, ['refuted']]) assert.equal(readHypothesisLeaning({ ...h, 'hypothesis-leaning': bad }), 'undecided');
  for (const ok of ['supported', 'undecided', 'refuted']) assert.equal(readHypothesisLeaning({ ...h, 'hypothesis-leaning': ok }), ok);
  for (const kind of ['topic', 'action', 'atomic', 'evidence', 'conclusion']) assert.equal(readHypothesisLeaning({ 'topic-kind': kind, 'hypothesis-leaning': 'supported' }), undefined, kind);
  assert.equal(readHypothesisLeaning({ 'hypothesis-leaning': 'supported' }), undefined);
});
test('hypothesis-leaning: a leaning with strength none or missing reads as weak; undecided keeps any strength', () => {
  const { readHypothesisStrength } = load('note-values.ts');
  const h = { 'topic-kind': 'hypothesis' };
  for (const leaning of ['supported', 'refuted']) {
    assert.equal(readHypothesisStrength({ ...h, 'hypothesis-leaning': leaning }), 'weak', `${leaning} + missing`);
    assert.equal(readHypothesisStrength({ ...h, 'hypothesis-leaning': leaning, 'hypothesis-strength': 'none' }), 'weak', `${leaning} + none`);
    assert.equal(readHypothesisStrength({ ...h, 'hypothesis-leaning': leaning, 'hypothesis-strength': 'strong' }), 'strong');
  }
  for (const strength of ['none', 'weak', 'medium', 'strong']) assert.equal(readHypothesisStrength({ ...h, 'hypothesis-leaning': 'undecided', 'hypothesis-strength': strength }), strength, `undecided + ${strength}`);
  assert.equal(readHypothesisStrength({ ...h, 'hypothesis-leaning': 'bogus' }), 'none', 'an invalid leaning is undecided');
});
test('hypothesis-leaning: resolveHypothesisWrite lifts none to weak only under a leaning', () => {
  const { resolveHypothesisWrite } = load('note-values.ts'); const plain = value => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(resolveHypothesisWrite({ leaning: 'undecided', strength: 'none' }, { leaning: 'supported' })), { leaning: 'supported', strength: 'weak' });
  assert.deepEqual(plain(resolveHypothesisWrite({ leaning: 'undecided', strength: 'medium' }, { leaning: 'refuted' })), { leaning: 'refuted', strength: 'medium' });
  assert.deepEqual(plain(resolveHypothesisWrite({ leaning: 'supported', strength: 'weak' }, { strength: 'none' })), { leaning: 'supported', strength: 'weak' });
  assert.deepEqual(plain(resolveHypothesisWrite({ leaning: 'undecided', strength: 'strong' }, { strength: 'none' })), { leaning: 'undecided', strength: 'none' });
  assert.deepEqual(plain(resolveHypothesisWrite({ leaning: 'refuted', strength: 'strong' }, { leaning: 'undecided' })), { leaning: 'undecided', strength: 'strong' });
});
integrationTest('hypothesis-leaning: createNote writes undecided and none for a hypothesis only, honours an initial leaning, lifts none to weak', async () => {
  const { repo, contents } = fixture(); const mapDoc = { ...map([]), id: 'map-a' };
  const h = await repo.createNote('Claim', 'model-a', mapDoc, 'Map.md', 'workspace', { topicKind: 'hypothesis' });
  assert.match(contents.get(h.path), /^hypothesis-leaning: undecided$/m); assert.match(contents.get(h.path), /^hypothesis-strength: none$/m);
  const s = await repo.createNote('Claim 2', 'model-a', mapDoc, 'Map.md', 'workspace', { topicKind: 'hypothesis', hypothesisLeaning: 'supported' });
  const read = await repo.readNote(s.path); assert.equal(read.hypothesisLeaning, 'supported'); assert.equal(read.hypothesisStrength, 'weak');
  assert.match(contents.get(s.path), /^hypothesis-strength: weak$/m, 'written as weak, not none');
  const m = await repo.createNote('Claim 3', 'model-a', mapDoc, 'Map.md', 'workspace', { topicKind: 'hypothesis', hypothesisStrength: 'strong' });
  assert.equal((await repo.readNote(m.path)).hypothesisLeaning, 'undecided'); assert.equal((await repo.readNote(m.path)).hypothesisStrength, 'strong');
  const e = await repo.createNote('Ev', 'model-a', mapDoc, 'Map.md', 'workspace', { topicKind: 'evidence', hypothesisLeaning: 'refuted', hypothesisStrength: 'strong' });
  assert.doesNotMatch(contents.get(e.path), /hypothesis-/, 'a non-hypothesis writes neither key');
});
integrationTest('hypothesis-leaning: writeHypothesisLeaning changes only the leaning and, if strength was none or missing, the strength in the same write', async () => {
  const { repo, contents } = fixture(); const mapDoc = { ...map([]), id: 'map-a' };
  const h = await repo.createNote('Claim', 'model-a', mapDoc, 'Map.md', 'workspace', { topicKind: 'hypothesis' });
  const start = contents.get(h.path); const updated = (await repo.readNote(h.path)).updated;
  const lines = text => text.split('\n').filter(l => !/^hypothesis-(leaning|strength):/.test(l)).join('\n');
  await repo.writeHypothesisLeaning(h.path, 'supported');
  let note = await repo.readNote(h.path);
  assert.equal(note.hypothesisLeaning, 'supported'); assert.equal(note.hypothesisStrength, 'weak'); assert.equal(note.updated, updated);
  assert.match(contents.get(h.path), /hypothesis-strength: "?weak"?/, 'strength written to weak in the same write');
  assert.equal(lines(contents.get(h.path)), lines(start), 'no other line changes');
  await repo.writeHypothesisStrength(h.path, 'medium');
  await repo.writeHypothesisLeaning(h.path, 'refuted');
  assert.match(contents.get(h.path), /hypothesis-strength: "?medium"?/, 'a real strength is kept');
  await repo.writeHypothesisLeaning(h.path, 'undecided');
  note = await repo.readNote(h.path); assert.equal(note.hypothesisLeaning, 'undecided'); assert.equal(note.hypothesisStrength, 'medium');
  await repo.writeHypothesisStrength(h.path, 'none');
  assert.equal((await repo.readNote(h.path)).hypothesisStrength, 'none', 'undecided accepts none');
  await repo.writeHypothesisLeaning(h.path, 'supported');
  await repo.writeHypothesisStrength(h.path, 'none');
  assert.equal((await repo.readNote(h.path)).hypothesisStrength, 'weak', 'a none written under a leaning becomes weak');
  assert.match(contents.get(h.path), /hypothesis-strength: "?weak"?/);
});
integrationTest('hypothesis-leaning: writeHypothesisLeaning on a note with no strength key writes weak; going undecided adds no strength key', async () => {
  const { repo, contents } = fixture(); const mapDoc = { ...map([]), id: 'map-a' };
  const n = await repo.createNote('Claim', 'model-a', mapDoc, 'Map.md', 'workspace', { topicKind: 'atomic' });
  await repo.writeTopicKind(n.path, 'hypothesis');
  await repo.writeHypothesisLeaning(n.path, 'undecided');
  assert.doesNotMatch(contents.get(n.path), /hypothesis-strength/); assert.match(contents.get(n.path), /hypothesis-leaning/);
  await repo.writeHypothesisLeaning(n.path, 'refuted');
  assert.match(contents.get(n.path), /hypothesis-strength: "?weak"?/);
});
integrationTest('hypothesis-leaning: switching the type keeps both keys and never adds them; a non-hypothesis ignores a stored leaning', async () => {
  const { repo, contents } = fixture(); const mapDoc = { ...map([]), id: 'map-a' };
  const h = await repo.createNote('Claim', 'model-a', mapDoc, 'Map.md', 'workspace', { topicKind: 'hypothesis', hypothesisLeaning: 'refuted' });
  await repo.writeTopicKind(h.path, 'evidence');
  assert.match(contents.get(h.path), /hypothesis-leaning: refuted/); assert.match(contents.get(h.path), /hypothesis-strength: weak/);
  const asEvidence = await repo.readNote(h.path); assert.equal(asEvidence.hypothesisLeaning, undefined); assert.equal(asEvidence.hypothesisStrength, undefined);
  await repo.writeTopicKind(h.path, 'hypothesis');
  assert.equal((await repo.readNote(h.path)).hypothesisLeaning, 'refuted');
  const a = await repo.createNote('Atom', 'model-a', mapDoc, 'Map.md', 'workspace', { topicKind: 'atomic' });
  await repo.writeTopicKind(a.path, 'hypothesis');
  assert.doesNotMatch(contents.get(a.path), /hypothesis-leaning|hypothesis-strength/, 'switching to hypothesis adds nothing');
});
integrationTest('hypothesis-leaning: reading an old 0.29 hypothesis note writes nothing and keeps weak', async () => {
  const { repo, contents } = fixture(); const mapDoc = { ...map([]), id: 'map-a' };
  const h = await repo.createNote('Claim', 'model-a', mapDoc, 'Map.md', 'workspace', { topicKind: 'hypothesis' });
  contents.set(h.path, contents.get(h.path).replace(/^hypothesis-leaning:.*\n/m, '').replace('hypothesis-strength: none', 'hypothesis-strength: weak'));
  const before = contents.get(h.path);
  const note = await repo.readNote(h.path);
  assert.equal(note.hypothesisStrength, 'weak'); assert.equal(note.hypothesisLeaning, 'undecided');
  await repo.readNote(h.path);
  assert.equal(contents.get(h.path), before, 'reading writes nothing');
  contents.set(h.path, before.replace(/^hypothesis-strength:.*\n/m, ''));
  assert.equal((await repo.readNote(h.path)).hypothesisStrength, 'none', 'only a missing strength key turns into none');
});
integrationTest('topic-markers: readNote reads only whitelisted ids and a note without markers has no markers field', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo);
  assert.equal('markers' in (await repo.readNote(n.path)), false, 'no markers key when none are set');
  const withValue = value => contents.set(n.path, contents.get(n.path).replace(/^topic-markers:.*\n(  - .*\n)*/m, '').replace('---\n', `---\ntopic-markers: ${value}\n`));
  withValue('done');
  assert.equal('markers' in (await repo.readNote(n.path)), false, 'a string value reads as nothing');
  withValue('[Done, 3, star, star]');
  assert.deepEqual([...(await repo.readNote(n.path)).markers], ['star']);
  withValue('{}');
  assert.equal('markers' in (await repo.readNote(n.path)), false);
  withValue('["<img onerror=x>", done]');
  assert.deepEqual([...(await repo.readNote(n.path)).markers], ['done']);
});
integrationTest('topic-markers: writeTopicMarkers toggles, keeps unknown values, removes the key when empty, and leaves updated alone', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo);
  const updatedLine = () => contents.get(n.path).match(/^updated:.*$/m)?.[0];
  const before = updatedLine();
  contents.set(n.path, contents.get(n.path).replace('---\n', '---\ncustom: retain me\ntopic-markers: [future-x, star]\n'));
  await repo.writeTopicMarkers(n.path, 'done');
  assert.deepEqual([...(await repo.readNote(n.path)).markers], ['done', 'star']);
  assert.match(contents.get(n.path), /"future-x"/, 'an unknown value is kept');
  assert.match(contents.get(n.path), /custom: retain me/);
  await repo.writeTopicMarkers(n.path, 'done');
  await repo.writeTopicMarkers(n.path, 'star');
  assert.match(contents.get(n.path), /"future-x"/);
  contents.set(n.path, contents.get(n.path).replace(/^topic-markers:\n(  - .*\n)+/m, ''));
  assert.equal(/topic-markers/.test(contents.get(n.path)), false);
  await repo.writeTopicMarkers(n.path, 'star');
  await repo.writeTopicMarkers(n.path, 'star');
  assert.equal(/topic-markers/.test(contents.get(n.path)), false, 'emptying the list deletes the key');
  assert.equal(updatedLine(), before, 'updated is not changed');
});
integrationTest('topic-style: readNote reads whitelisted tokens only and a note without style has no style field', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo);
  assert.equal('style' in (await repo.readNote(n.path)), false, 'no style key when none is set');
  contents.set(n.path, contents.get(n.path).replace('---\n', '---\ntopic-style: ["BOLD", 3, "text-large", "text-small", "bold"]\n'));
  assert.deepEqual([...(await repo.readNote(n.path)).style], ['bold', 'text-large']);
  contents.set(n.path, contents.get(n.path).replace(/^topic-style:.*\n/m, 'topic-style: ["BOLD", 3]\n'));
  assert.equal('style' in (await repo.readNote(n.path)), false, 'unknown values read as nothing');
});
integrationTest('topic-style: writeTopicStyle toggles and sets, keeps unknown values, removes the key when empty, leaves updated and untouched notes alone', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo);
  const updatedLine = () => contents.get(n.path).match(/^updated:.*$/m)?.[0];
  const before = updatedLine();
  const pristine = contents.get(n.path);
  await repo.writeTopicStyle(n.path, { set: [] });
  assert.equal(contents.get(n.path), pristine, 'no style and nothing to set: bytes unchanged');
  contents.set(n.path, contents.get(n.path).replace('---\n', '---\ncustom: retain me\ntopic-style: [future-x, text-small]\n'));
  await repo.writeTopicStyle(n.path, { toggle: 'bold' });
  assert.deepEqual([...(await repo.readNote(n.path)).style], ['bold', 'text-small']);
  assert.match(contents.get(n.path), /"future-x"/, 'an unknown value is kept');
  assert.match(contents.get(n.path), /custom: retain me/);
  await repo.writeTopicStyle(n.path, { toggle: 'text-large' });
  assert.deepEqual([...(await repo.readNote(n.path)).style], ['bold', 'text-large'], 'text size is one choice');
  await repo.writeTopicStyle(n.path, { toggle: 'text-large' });
  await repo.writeTopicStyle(n.path, { toggle: 'bold' });
  assert.equal('style' in (await repo.readNote(n.path)), false);
  assert.match(contents.get(n.path), /"future-x"/, 'clearing keeps the unknown value');
  await repo.writeTopicStyle(n.path, { set: ['line-thick'] });
  assert.deepEqual([...(await repo.readNote(n.path)).style], ['line-thick']);
  contents.set(n.path, contents.get(n.path).replace(/^topic-style:\n(  - .*\n)+/m, ''));
  await repo.writeTopicStyle(n.path, { toggle: 'border-thick' });
  await repo.writeTopicStyle(n.path, { toggle: 'border-thick' });
  assert.equal(/topic-style/.test(contents.get(n.path)), false, 'emptying the list deletes the key');
  assert.equal(updatedLine(), before, 'updated is not changed');
});
integrationTest('topic-links: readNote reads only valid http(s) links and a note without links has no links field', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo);
  assert.equal('links' in (await repo.readNote(n.path)), false, 'no links key when none are set');
  const withValue = value => contents.set(n.path, contents.get(n.path).replace(/^topic-links:.*\n(  - .*\n)*/m, '').replace('---\n', `---\ntopic-links: ${value}\n`));
  withValue('["javascript:alert(1)", "data:text/html,x", 3]');
  assert.equal('links' in (await repo.readNote(n.path)), false, 'unsafe values read as nothing');
  withValue('["  https://Example.com/a ", "https://example.com/a", "JaVaScRiPt:x"]');
  assert.deepEqual([...(await repo.readNote(n.path)).links], ['https://example.com/a']);
  withValue('{}');
  assert.equal('links' in (await repo.readNote(n.path)), false);
});

integrationTest('topic-links: writeTopicLinks adds, removes, reports invalid/duplicate/too-many without writing, keeps unknown values, deletes the key when empty, leaves updated alone', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo);
  const updatedLine = () => contents.get(n.path).match(/^updated:.*$/m)?.[0];
  const before = updatedLine();
  contents.set(n.path, contents.get(n.path).replace('---\n', '---\ncustom: retain me\ntopic-links: [future-x, "https://a.example/"]\n'));
  const added = await repo.writeTopicLinks(n.path, { add: ' HTTPS://B.example/p ' });
  assert.equal(added.ok, true);
  assert.deepEqual([...added.next], ['future-x', 'https://a.example/', 'https://b.example/p']);
  assert.deepEqual([...(await repo.readNote(n.path)).links], ['https://a.example/', 'https://b.example/p']);
  assert.match(contents.get(n.path), /"future-x"/, 'an unknown value is kept');
  assert.match(contents.get(n.path), /custom: retain me/);
  const snapshot = contents.get(n.path);
  assert.equal((await repo.writeTopicLinks(n.path, { add: 'javascript:alert(1)' })).reason, 'invalid');
  assert.equal((await repo.writeTopicLinks(n.path, { add: 'https://A.example' })).reason, 'duplicate');
  assert.equal(contents.get(n.path), snapshot, 'a refused add writes nothing');
  await repo.writeTopicLinks(n.path, { remove: { href: 'https://wrong.example/' } });
  assert.deepEqual([...(await repo.readNote(n.path)).links], ['https://a.example/', 'https://b.example/p'], 'a mismatched href removes nothing');
  await repo.writeTopicLinks(n.path, { remove: { href: 'https://a.example/' } });
  await repo.writeTopicLinks(n.path, { remove: { href: 'https://b.example/p' } });
  assert.deepEqual([...(await repo.readNote(n.path)).links ?? []], []);
  assert.match(contents.get(n.path), /"future-x"/);
  await repo.writeTopicLinks(n.path, { remove: { href: 'x' } });
  contents.set(n.path, contents.get(n.path).replace(/^topic-links:\n(  - .*\n)+/m, ''));
  await repo.writeTopicLinks(n.path, { add: 'https://only.example' });
  await repo.writeTopicLinks(n.path, { remove: { href: 'https://only.example/' } });
  assert.equal(/topic-links/.test(contents.get(n.path)), false, 'emptying the list deletes the key');
  for (let i = 0; i < 20; i++) await repo.writeTopicLinks(n.path, { add: `https://e${i}.example/` });
  assert.equal((await repo.writeTopicLinks(n.path, { add: 'https://over.example/' })).reason, 'too-many');
  assert.equal((await repo.readNote(n.path)).links.length, 20);
  assert.equal(updatedLine(), before, 'updated is not changed');
});

integrationTest('topic-markers: only status ids are read, in whitelist order; the removed priority, progress, flag and face ids are unknown values a toggle keeps (P1.10b)', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo);
  contents.set(n.path, contents.get(n.path).replace('---\n', '---\ntopic-markers: [smile, star, future-x, flag-blue, progress-75, progress-25, priority-4, priority-1, warning]\n'));
  assert.deepEqual([...(await repo.readNote(n.path)).markers], ['warning', 'star']);
  await repo.writeTopicMarkers(n.path, 'done');
  assert.deepEqual([...(await repo.readNote(n.path)).markers], ['done', 'warning', 'star']);
  for (const kept of ['smile', 'future-x', 'flag-blue', 'progress-75', 'progress-25', 'priority-4', 'priority-1']) assert.match(contents.get(n.path), new RegExp(`"${kept}"`), `${kept} kept`);
});
integrationTest('topic-color: readNote reads only an exact whitelisted string and a note without a colour has no color field', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo);
  assert.equal('color' in (await repo.readNote(n.path)), false, 'no color key when none is set');
  const withValue = value => contents.set(n.path, contents.get(n.path).replace(/^topic-color:.*\n(  - .*\n)*/m, '').replace('---\n', `---\ntopic-color: ${value}\n`));
  for (const bad of ['Red', '["red"]', '3', '"red; background:url(x)"', '"<img onerror>"', '{}', '[red, blue]']) {
    withValue(bad);
    assert.equal('color' in (await repo.readNote(n.path)), false, `${bad} reads as no colour`);
  }
  withValue('purple');
  assert.equal((await repo.readNote(n.path)).color, 'purple');
});
integrationTest('topic-color: writeTopicColor sets, overwrites an unknown old value, removes the key on null, keeps other lines and leaves updated alone', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo);
  const updatedLine = () => contents.get(n.path).match(/^updated:.*$/m)?.[0];
  const original = contents.get(n.path);
  const before = updatedLine();
  await repo.writeTopicColor(n.path, 'blue');
  assert.equal((await repo.readNote(n.path)).color, 'blue');
  assert.equal(updatedLine(), before, 'updated is not bumped');
  contents.set(n.path, contents.get(n.path).replace(/^topic-color:.*$/m, 'topic-color: Mystery'));
  await repo.writeTopicColor(n.path, 'green');
  assert.equal((await repo.readNote(n.path)).color, 'green');
  assert.doesNotMatch(contents.get(n.path), /Mystery/, 'an explicit choice overwrites the unreadable value');
  contents.set(n.path, contents.get(n.path).replace('---\n', '---\ncustom: retain me\n'));
  await repo.writeTopicColor(n.path, null);
  assert.doesNotMatch(contents.get(n.path), /topic-color/, 'the key is removed');
  assert.match(contents.get(n.path), /custom: retain me/);
  assert.equal('color' in (await repo.readNote(n.path)), false);
  assert.equal(contents.get(n.path), original.replace('---\n', '---\ncustom: retain me\n'), 'everything else is byte-identical');
});
async function copySource(content, name = 'beta') {
  const { repo, app, contents } = fixture();
  const mapPath = 'Agent Workspace/Topics/map-a/Map.md';
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  const sourcePath = `Agent Workspace/Topics/map-a/Notes/${name}.md`;
  await app.vault.create(sourcePath, content);
  const read = async copy => app.vault.read(app.vault.getAbstractFileByPath(copy.path));
  return { repo, app, contents, mapDoc, mapPath, sourcePath, read };
}
integrationTest('duplicating a note that only has a body heading uses that heading as the title, for a paste and for Copy to… (#06)', async () => {
  const { repo, mapDoc, mapPath, sourcePath, read } = await copySource('---\nagent-map-node: true\nnode-id: original\ntopic-id: map-a\n---\n# Fixture Beta\n\nBody\n', 'beta');
  const pasted = await repo.duplicateNote(sourcePath, mapDoc, mapPath, { keepTitle: true });
  assert.equal(pasted.path.split('/').at(-1), 'Fixture Beta.md');
  assert.match(await read(pasted), /^title: Fixture Beta$/m);
  assert.match(await read(pasted), /^# Fixture Beta$/m);
  const copied = await repo.duplicateNote(sourcePath, mapDoc, mapPath);
  assert.equal(copied.path.split('/').at(-1), 'Fixture Beta copy.md');
  assert.match(await read(copied), /^title: Fixture Beta copy$/m);
  assert.match(await read(copied), /^# Fixture Beta copy$/m);
});
integrationTest('duplicating a note takes the title from the front matter without a heading, and from the filename with neither (#06)', async () => {
  const front = await copySource('---\nagent-map-node: true\nnode-id: original\ntitle: From Front\n---\nBody only\n', 'file-name');
  const a = await front.repo.duplicateNote(front.sourcePath, front.mapDoc, front.mapPath, { keepTitle: true });
  assert.match(await front.read(a), /^title: From Front$/m);
  const none = await copySource('---\nagent-map-node: true\nnode-id: original\n---\nBody only\n', 'file-name');
  const b = await none.repo.duplicateNote(none.sourcePath, none.mapDoc, none.mapPath, { keepTitle: true });
  assert.match(await none.read(b), /^title: file-name$/m);
});
integrationTest('the rebuild after a paste leaves a source note without a frontmatter title byte-identical; an existing title still follows the heading', async () => {
  const { repo, contents, mapDoc, mapPath, sourcePath } = await copySource('---\nagent-map-node: true\nnode-id: original\ntopic-id: map-a\ntitle: Fixture Beta\n---\n# Fixture Beta\n\nBody\n', 'beta');
  await repo.rebuildDerivedData();
  const settled = contents.get(sourcePath).replace(/^title: .*\n/m, '');
  contents.set(sourcePath, settled);
  await repo.duplicateNote(sourcePath, mapDoc, mapPath, { keepTitle: true });
  await repo.rebuildDerivedData();
  assert.equal(contents.get(sourcePath), settled, 'the source gains no title line');
  contents.set(sourcePath, settled.replace('---\n#', 'title: Old Name\n---\n#'));
  await repo.rebuildDerivedData();
  assert.match(contents.get(sourcePath), /^title: Fixture Beta$/m, 'a stale title is synced to the heading');
});
integrationTest('a copied note title with $ replacement patterns reaches the body heading verbatim (#25)', async () => {
  for (const title of ['Cost $& plan', 'Cost $1 plan', 'Cost $$ plan', 'Cost $` plan']) {
    const { repo, mapDoc, mapPath, sourcePath, read } = await copySource(`---\nagent-map-node: true\nnode-id: original\ntopic-id: map-a\n---\n# ${title}\n\nBody\n`, 'cost');
    const copy = await repo.duplicateNote(sourcePath, mapDoc, mapPath, { keepTitle: true });
    assert.ok((await read(copy)).split('\n').includes(`# ${title}`), `heading kept for ${title}`);
  }
});
integrationTest('C3: mapSwitcherItems gives each readable map its topic count, Map.md modification time and the folder its topic folder is in', async () => {
  const { repo, app } = fixture(); const n = await topicNote(repo);
  const withTopic = await repo.createMap('Map A', [n]);
  const empty = await repo.createMap('Map B');
  app.vault.getAbstractFileByPath(withTopic).stat.mtime = 1700000000000;
  const items = plain(await repo.mapSwitcherItems());
  const byPath = new Map(items.map(item => [item.mapPath, item]));
  assert.equal(byPath.get(withTopic).title, 'Map A');
  assert.equal(byPath.get(withTopic).topicCount, 1);
  assert.equal(byPath.get(withTopic).modified, 1700000000000);
  assert.equal(byPath.get(empty).topicCount, 0);
  const root = withTopic.slice(0, withTopic.lastIndexOf('/'));
  assert.equal(byPath.get(withTopic).folder, root.slice(0, root.lastIndexOf('/')), 'the folder holding the topic folder');
});
// ---- C8: section headings in the note's language; old English notes keep reading and keep their headings ----------
const c8Strip = text => text.replace(/^updated:.*\n/m, '');
const c8Legacy = (extra = '') => `---\nagent-map-node: true\nnode-id: legacy-1\ntitle: Old note\nsummary: Old summary\nstatus: completed\ncssclasses:\n  - visual-agent-map-node\n---\n# Old note\n\n## Current Summary\n\nOld summary\n\n> [!info]- 預覽\n> Old preview\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\n### Facts\n\nOld detail\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Old task\n\n## Rules\n\nOld rule\n\n## Working Findings\n\nOld finding\n${extra}`;
integrationTest('C8 old format: a note with English headings and the current markers reads every section under the zh-TW interface, and writes keep its English headings', async () => {
  const { repo, contents, app } = fixture();
  const path = 'Agent Workspace/Topics/map-a/Notes/Old note.md';
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(path, c8Legacy('\n## 規則\n\nMy own heading that only reads like a managed one\n'));
  let note = await repo.readNote(path);
  assert.equal(note.summary, 'Old summary'); assert.equal(note.detail, '### Facts\n\nOld detail'); assert.equal(note.prompt, 'Old task');
  assert.equal(note.rules, 'Old rule'); assert.equal(note.newFindings, 'Old finding'); assert.equal(note.preview, 'Old preview');
  await repo.updateNote(path, { summary: 'New summary', detail: 'New detail' });
  const text = contents.get(path);
  for (const heading of ['## Current Summary', '## Detail', '> [!info]- Prompt', '## Rules', '## Working Findings']) assert.ok(text.includes(heading), `${heading} stays`);
  assert.doesNotMatch(text, /目前摘要|詳細內容|\[!info\]- 提示|進行中的發現/, 'no forced migration');
  assert.match(text, /## 規則\n\nMy own heading/, 'a user heading in an English note is the user\'s own section, not Rules');
  note = await repo.readNote(path);
  assert.equal(note.rules, 'Old rule'); assert.equal(note.summary, 'New summary'); assert.equal(note.detail, 'New detail');
  const once = c8Strip(contents.get(path));
  await repo.updateNote(path, {}); await repo.rebuildDerivedData();
  assert.equal(c8Strip(contents.get(path)), once, 'a write that changes nothing leaves the old note as it was');
});
integrationTest('C8 new format: a note made under zh-TW gets zh-TW headings and the Prompt callout title 提示, and every section reads back', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo, '新議題');
  await repo.updateNote(n.path, { summary: '結論', detail: '### 重點\n\n## 目前摘要 (a line in Detail is content)\n\n正文', prompt: '研究這個', rules: '只用中文', newFindings: '發現', thinkingOrigin: '來源文字\n## 目前摘要' });
  const text = contents.get(n.path);
  for (const heading of ['## 目前摘要\n\n結論', '## 詳細內容\n\n<!-- visual-agent-map:detail:start -->', '> [!info]- 提示\n> 研究這個', '## 規則\n\n只用中文', '## 進行中的發現\n\n發現', '## 思考起點\n\n> 來源文字'])
    assert.ok(text.includes(heading), `${JSON.stringify(heading)} in\n${text}`);
  assert.doesNotMatch(text, /^## (Current Summary|Detail|Rules|Working Findings|Thinking Origin)\s*$|\[!info\]- Prompt/m);
  assert.match(text, /## 目前摘要 \(a line in Detail is content\)/, 'Detail text is never renamed');
  const note = await repo.readNote(n.path);
  assert.equal(note.summary, '結論'); assert.equal(note.prompt, '研究這個'); assert.equal(note.rules, '只用中文'); assert.equal(note.newFindings, '發現');
  assert.equal(note.thinkingOrigin, '來源文字\n## 目前摘要'); assert.match(note.detail, /^### 重點/);
  const once = c8Strip(contents.get(n.path));
  await repo.updateNote(n.path, {});
  assert.equal(c8Strip(contents.get(n.path)), once, 'writing the same note again changes nothing');
  await repo.createMap('Map A', [n]); await repo.rebuildDerivedData();
  const owned = c8Strip(contents.get(n.path));
  assert.match(owned, /## 關聯連結/, 'the rebuild writes Reference Links in the note\'s heading language');
  await repo.rebuildDerivedData();
  assert.equal(c8Strip(contents.get(n.path)), owned, 'a second rebuild changes nothing');
});
integrationTest('C8 language switch: a note keeps the heading language it was written in; new notes follow the interface (zh-CN gets Simplified headings, English content keeps English ones)', async () => {
  const { repo, contents } = fixture(); const tw = await topicNote(repo, '繁中議題');
  repo.settings.language = 'en';
  await repo.updateNote(tw.path, { summary: 'Written after the switch', newFindings: 'More' });
  assert.match(contents.get(tw.path), /## 目前摘要\n\nWritten after the switch/);
  assert.match(contents.get(tw.path), /## 進行中的發現\n\nMore/);
  assert.equal((await repo.readNote(tw.path)).summary, 'Written after the switch');
  const en = await topicNote(repo, 'English topic', 'model-a', 'map-b');
  assert.match(contents.get(en.path), /## Current Summary\n[\s\S]*## Detail\n/);
  repo.settings.language = 'zh-CN';
  const cn = await topicNote(repo, '简体议题', 'model-a', 'map-c');
  await repo.updateNote(cn.path, { rules: '规则内容' });
  assert.match(contents.get(cn.path), /## 当前摘要\n[\s\S]*## 详细内容\n[\s\S]*## 规则\n\n规则内容/);
  repo.settings.language = 'zh-TW';
  await repo.updateNote(cn.path, { summary: '切換後' }); await repo.updateNote(en.path, { summary: 'Still English' });
  assert.match(contents.get(cn.path), /## 当前摘要\n\n切換後/, 'zh-CN headings stay Simplified');
  assert.match(contents.get(en.path), /## Current Summary\n\nStill English/, 'English headings stay English');
  assert.equal((await repo.readNote(cn.path)).rules, '规则内容');
});
test('C8 heading language: only the managed Detail heading decides; the marker line is hidden in Live Preview and when shown as text', () => {
  const { noteHeadingLanguage, localizeHeadings } = load('repository.ts', { obsidian });
  const body = heading => `# T\n\n## Current Summary\n\nx\n\n## ${heading}\n\n<!-- visual-agent-map:detail:start -->\nd\n<!-- visual-agent-map:detail:end -->\n`;
  assert.equal(noteHeadingLanguage(body('Detail')), 'en');
  assert.equal(noteHeadingLanguage(body('詳細內容')), 'zh-TW');
  assert.equal(noteHeadingLanguage(body('详细内容')), 'zh-CN');
  assert.equal(noteHeadingLanguage('# T\n\n## 詳細內容\n\nno marker'), 'en', 'no marker: an older note, English');
  const { noteHeadingsOf, LANGUAGES } = load('i18n.ts');
  assert.equal(localizeHeadings(body('Detail'), noteHeadingsOf('en')), body('Detail'));
  const fenced = '## Current Summary\n\n```\n## Current Summary\n```\n';
  assert.equal(localizeHeadings(fenced, noteHeadingsOf('zh-TW')), '## 目前摘要\n\n```\n## Current Summary\n```\n', 'code is never renamed');
  // Every registered row names every heading, and no two rows share a Detail heading (it decides a note's set).
  const details = LANGUAGES.map(row => row.noteHeadings.Detail);
  assert.equal(new Set(details).size, details.length);
  for (const row of LANGUAGES) assert.deepEqual(Object.keys(row.noteHeadings).sort(), Object.keys(noteHeadingsOf('en')).sort(), row.id);
  const { INTERNAL_MARKER_LINE } = load('experiences/markdown-context/internal-markers.ts', { obsidian: { ...obsidian, editorLivePreviewField: {} } });
  for (const line of ['<!-- visual-agent-map:detail:start -->', '<!-- visual-agent-map:references:end -->', '<!-- aim-open-items ["a","b"] -->', '<!-- vam-plain:p75n498 -->', '<!-- /vam-plain-detail:kid -->']) assert.ok(INTERNAL_MARKER_LINE.test(line), line);
  assert.equal(INTERNAL_MARKER_LINE.test('<!-- a user comment -->'), false, 'a user comment is left alone');
  // Obsidian 1.15 gives every Live Preview line `display: block` through `.markdown-source-view.mod-cm6 .cm-content > *`
  // (specificity 0,3,0); the hiding rule must out-rank it, or the markers stay visible in Live Preview.
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'styles.css'), 'utf8');
  assert.match(css, /^\.markdown-source-view\.mod-cm6 \.cm-content > \.cm-line\.vam-internal-marker-line, \.vam-internal-marker-only \{ display: none; \}$/m);
});
integrationTest('C8 review: an unclosed code fence in Detail does not hide the localized sections after it; a renamed Detail heading keeps the note on its heading set', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo, '圍欄');
  await repo.updateNote(n.path, { summary: 'S', prompt: 'P1', rules: 'R1', newFindings: 'F1', thinkingOrigin: 'O1' });
  await repo.updateNote(n.path, { detail: '```\ncode without a closing fence' });
  let note = await repo.readNote(n.path);
  assert.equal(note.rules, 'R1'); assert.equal(note.newFindings, 'F1'); assert.equal(note.prompt, 'P1'); assert.equal(note.thinkingOrigin, 'O1');
  await repo.updateNote(n.path, { rules: 'R2', newFindings: 'F2' });
  let text = contents.get(n.path);
  assert.equal((text.match(/^## 規則$/gm) || []).length, 1, text);
  assert.doesNotMatch(text, /^## (Rules|Working Findings|Current Summary)$/m, 'no second, English copy of a section');
  assert.match(text, /## 規則\n\nR2/); assert.doesNotMatch(text, /R1|F1/);
  // The user renames the Detail heading: the summary heading still says the note is zh-TW.
  contents.set(n.path, contents.get(n.path).replace('## 詳細內容\n', '## 詳細內容（AI）\n'));
  note = await repo.readNote(n.path);
  assert.equal(note.rules, 'R2'); assert.equal(note.newFindings, 'F2');
  await repo.updateNote(n.path, { summary: 'S2' });
  text = contents.get(n.path);
  assert.doesNotMatch(text, /^## (Current Summary|Detail|Rules|Working Findings)$/m, text);
  assert.equal((text.match(/^## 目前摘要$/gm) || []).length, 1);
  assert.equal((await repo.readNote(n.path)).summary, 'S2');
});
const NO_MARKERS = /<!-- visual-agent-map:detail:(start|end) -->\n?/g;
integrationTest('C8 review: a zh-TW note whose Detail markers were deleted still reads, and writes and rebuilds never add a second managed heading pair', async () => {
  const { repo, contents } = fixture(); const n = await topicNote(repo, '標記');
  await repo.updateNote(n.path, { summary: 'S1', detail: 'D1', rules: 'R1' });
  contents.set(n.path, contents.get(n.path).replace(NO_MARKERS, ''));
  assert.doesNotMatch(contents.get(n.path), /visual-agent-map:detail/);
  const note = await repo.readNote(n.path);
  assert.equal(note.summary, 'S1'); assert.equal(note.detail, 'D1'); assert.equal(note.rules, 'R1');
  const headings = ['目前摘要', '詳細內容', '規則'];
  const once = (text) => { for (const h of headings) assert.equal((text.match(new RegExp(`^## ${h}$`, 'gm')) || []).length, 1, `${h}\n${text}`); assert.doesNotMatch(text, /^## (Current Summary|Detail|Rules)$/m, text); };
  await repo.updateNote(n.path, { summary: 'S2' });
  once(contents.get(n.path));
  await repo.rebuildDerivedData(); await repo.rebuildDerivedData();
  const text = contents.get(n.path);
  once(text);
  assert.match(text, /D1/); assert.match(text, /R1/);
  const after = await repo.readNote(n.path);
  assert.equal(after.summary, 'S2'); assert.equal(after.detail, 'D1'); assert.equal(after.rules, 'R1');
});
integrationTest('C8 review: without Detail markers an English note stays English and its user-written 規則 / 詳細內容 headings are untouched; a zh-TW note with only a Detail heading is not adopted', async () => {
  const { repo, contents } = fixture(); repo.settings.language = 'en'; const n = await topicNote(repo, 'eng');
  await repo.updateNote(n.path, { summary: 'S1', detail: 'D1', rules: 'R1' });
  contents.set(n.path, contents.get(n.path).replace(NO_MARKERS, '') + '\n## 規則\n\nmine\n\n## 詳細內容\n\nmine too\n');
  const { noteHeadingLanguage } = load('repository.ts', { obsidian });
  const before = contents.get(n.path);
  assert.match(before, /^## Current Summary$/m);
  {
    assert.equal(noteHeadingLanguage(before), 'en');
    await repo.updateNote(n.path, { summary: 'S2' });
    const text = contents.get(n.path);
    assert.match(text, /## 規則\n\nmine\n\n## 詳細內容\n\nmine too\n/);
    assert.doesNotMatch(text, /^## 目前摘要$/m);
  }
  // zh-TW detail heading without the zh-TW summary heading and without markers: today's behaviour (English)
  assert.equal(noteHeadingLanguage('# T\n\n## 詳細內容\n\nx\n\n## 規則\n\ny'), 'en');
  assert.equal(noteHeadingLanguage('# T\n\n## 目前摘要\n\n```\n## 詳細內容\n```\n'), 'en', 'a heading inside fenced code does not count');
  assert.equal(noteHeadingLanguage('# T\n\n## 目前摘要\n\n## 詳細內容\n\nx'), 'zh-TW');
  assert.equal(noteHeadingLanguage('# T\n\n## Current Summary\n\n## 目前摘要\n\n## 詳細內容\n\nx'), 'en', 'an English managed heading keeps it English');
});
integrationTest('deleting many non-node notes scans the maps once; a hit, a broken Map.md and non-VAM notes behave as before', async () => {
  const { repo, app, contents } = fixture();
  const path = await repo.createMap('Perf', []), map = await repo.readMap(path);
  const node = await repo.createNote('Tracked', 'a', map, path, 'workspace'); map.nodes.push(node); await repo.saveMap(path, map);
  const gone = Array.from({ length: 50 }, (_, index) => `Personal/gone-${index}.md`);
  const reads = [];
  for (const method of ['read', 'cachedRead']) { const original = app.vault[method].bind(app.vault); app.vault[method] = async file => { reads.push(file.path); return original(file); }; }
  assert.equal(await repo.anyMapNodePath(gone), false);
  assert.equal(reads.filter(item => item === path).length, 1, 'all maps are scanned once for 50 deleted paths');
  reads.length = 0;
  assert.equal(await repo.anyMapNodePath([...gone, node.path]), true);
  assert.equal(reads.filter(item => item === path).length, 1);
  assert.equal(await repo.anyMapNodePath([]), false);
  const second = await repo.createMap('Broken', []);
  contents.set(second, contents.get(second).replace(/```[\s\S]*$/, '```\n{ not json\n```\n'));
  const failures = []; repo.onUnreadableMaps = list => failures.push(...list);
  assert.equal(await repo.anyMapNodePath(gone), false, 'a broken Map.md is skipped, not fatal');
  assert.equal(failures.length, 1, 'the broken map is reported once per scan');
  assert.equal(await repo.anyMapNodePath([node.path]), true);
});
integrationTest('reference update reads each affected note once, and skips non-VAM and unmarked notes', async () => {
  const { repo, app } = fixture();
  const path = await repo.createMap('Perf', []), map = await repo.readMap(path);
  const a = await repo.createNote('A', 'a', map, path, 'workspace'), b = await repo.createNote('B', 'b', map, path, 'workspace');
  map.nodes.push(a, b); await repo.saveMap(path, map);
  await repo.updateNote(a.path, { sourcePaths: ['Personal/old.md'] });
  await app.vault.create('Personal/plain.md', '# Plain\n\nsource-notes: Personal/old.md');
  const reads = [];
  const original = app.vault.read.bind(app.vault); app.vault.read = async file => { reads.push(file.path); return original(file); };
  await repo.replaceSourcePath('Personal/old.md', 'Personal/new.md');
  assert.equal(reads.filter(item => item === a.path).length, 1, 'the affected note is read once');
  assert.equal(reads.includes('Personal/plain.md'), false);
  assert.deepEqual((await repo.readNote(a.path)).sourcePaths, ['Personal/new.md']);
});

integrationTest('reference and source paths are rebased together in one note write', async () => {
  const { repo, app } = fixture();
  const both = await topicNote(repo, 'Both paths'), source = await topicNote(repo, 'Source only'), reference = await topicNote(repo, 'Reference only');
  const old = 'Personal/old.md', next = 'Personal/new.md', keep = 'Personal/keep.md';
  await repo.updateNote(both.path, { sourcePaths: [old, keep], referencePaths: [old, keep] });
  await repo.updateNote(source.path, { sourcePaths: [old], referencePaths: [keep] });
  await repo.updateNote(reference.path, { sourcePaths: [keep], referencePaths: [old] });
  const writes = [];
  const process = app.vault.process.bind(app.vault);
  app.vault.process = async (file, change) => { writes.push(file.path); return process(file, change); };
  await repo.replaceSourcePath(old, next);
  assert.deepEqual(writes.sort(), [both.path, source.path, reference.path].sort());
  const read = async path => { const note = await repo.readNote(path); return [Array.from(note.sourcePaths), Array.from(note.referencePaths)]; };
  assert.deepEqual(await read(both.path), [[next, keep], [next, keep]]);
  assert.deepEqual(await read(source.path), [[next], [keep]]);
  assert.deepEqual(await read(reference.path), [[keep], [next]]);
  writes.length = 0;
  await repo.replaceSourcePath(old, next);
  assert.deepEqual(writes, [], 'a repeated rename does not write unchanged notes');
});

test('social video cards: a Facebook or Instagram video link or image in rendered Markdown becomes a click-to-play card; other links stay', () => {
  const { parse, serialize, El } = require('../support-html-dom.cjs');
  const cards = load('experiences/markdown-context/social-video-cards.ts');
  const saved = ['addEventListener', 'replaceChildren', 'textContent'].map(key => [key, Object.getOwnPropertyDescriptor(El.prototype, key)]);
  try {
  El.prototype.addEventListener = function (type, fn) { (this.handlers ??= {})[type] = fn; };
  El.prototype.replaceChildren = function (...nodes) { for (const kid of [...this.childNodes]) this.removeChild(kid); this.append(...nodes); };
  Object.defineProperty(El.prototype, 'textContent', { configurable: true, get() { return this.childNodes.map(kid => kid.nodeType === 3 ? kid.nodeValue : kid.textContent ?? '').join(''); }, set(value) { for (const kid of [...this.childNodes]) this.removeChild(kid); this.appendChild(this.ownerDocument.createTextNode(value)); } });
  const root = parse('<div><p><a href="https://www.instagram.com/reel/DgF28H6PcXh/">My reel</a></p><p><img src="https://www.facebook.com/facebook/videos/1128464476453508/" alt=""></p><p><a href="https://www.facebook.com/facebook">page</a> <a href="https://www.facebook.com.evil.example/x/videos/1128464476453508/">fake</a></p></div>');
  const labels = { play: site => `Play ${site}`, note: site => `Connects to ${site} on play`, open: site => `Open on ${site}` };
  const div = root.childNodes[0];
  assert.equal(cards.upgradeSocialVideoLinks(div, labels), 2);
  const html = serialize(div);
  assert.ok(html.includes('<a href="https://www.facebook.com/facebook">page</a>'), 'a page that is not a video stays a link');
  assert.ok(html.includes('evil.example/x/videos/1128464476453508/">fake</a>'), 'a look-alike host stays a link');
  assert.ok(!/<iframe/.test(html), 'nothing loads before the click');
  const all = node => node.childNodes.flatMap(kid => kid.nodeType === 1 ? [kid, ...all(kid)] : []);
  const found = all(div).filter(el => el.getAttribute('class') === 'vam-social-video-card');
  assert.equal(found.length, 2);
  const [ig, fb] = found;
  assert.equal(ig.childNodes[0].getAttribute('class'), 'vam-social-video-stage vam-social-video-tall', 'an Instagram reel is portrait');
  const button = ig.childNodes[0].childNodes[0];
  assert.equal(button.getAttribute('aria-label'), 'Play Instagram: My reel');
  const open = ig.childNodes[2];
  assert.equal(open.getAttribute('href'), 'https://www.instagram.com/reel/DgF28H6PcXh/');
  assert.equal(open.getAttribute('target'), '_blank');
  assert.equal(open.textContent, 'Open on Instagram');
  assert.equal(fb.childNodes[1].textContent, 'Connects to Facebook on play');
  button.handlers.click();
  const frame = ig.childNodes[0].childNodes[0];
  assert.equal(frame.localName, 'iframe');
  assert.equal(frame.getAttribute('src'), 'https://www.instagram.com/reel/DgF28H6PcXh/embed');
  assert.equal(frame.getAttribute('referrerpolicy'), 'strict-origin-when-cross-origin');
  fb.childNodes[0].childNodes[0].handlers.click();
  assert.equal(fb.childNodes[0].childNodes[0].getAttribute('src'), 'https://www.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Ffacebook%2Fvideos%2F1128464476453508%2F&show_text=false');
  } finally {
    for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(El.prototype, key, descriptor); else delete El.prototype[key]; }
  }
});

test('social video cards: only the notes of cards play; every other file of the user, and a canvas text, stays as it is', () => {
  const { isCardText } = load('experiences/markdown-context/social-video-cards.ts');
  const files = { 'Maps/A/Notes/card.md': { 'agent-map-node': true }, 'Maps/A/Notes/typed.md': { 'agent-map-node': 'true' }, 'Maps/A/Map.md': { 'visual-agent-map': true }, 'Diary.md': undefined, 'Off.md': { 'agent-map-node': false }, 'Board.canvas': undefined };
  const app = { vault: { getAbstractFileByPath: path => (path in files ? { path } : null) }, metadataCache: { getCache: path => (path in files ? { frontmatter: files[path] } : null) } };
  const plays = path => isCardText(app, path);
  assert.deepEqual(Object.keys(files).filter(plays), ['Maps/A/Notes/card.md', 'Maps/A/Notes/typed.md']);
  assert.ok(!plays(''), 'a text card of a canvas has no path');
  assert.ok(plays('Maps/A/Notes/not written yet.md'), 'a card whose file is still being written');
  assert.match(fs.readFileSync(path.join(root, 'main.ts'), 'utf8'), /^ +registerSocialVideos\(this\);$/m);
  assert.match(fs.readFileSync(path.join(root, 'experiences/markdown-context/social-video-cards.ts'), 'utf8'), /if \(isCardText\(plugin\.app, sourcePath\)\) playSocialVideos\(element\);/);
  assert.match(fs.readFileSync(path.join(root, 'experiences/visual-map/old-version-view.ts'), 'utf8'), /if \(isCard\) playSocialVideos\(body\);/, 'an earlier version is drawn without a path');
});

integrationTest('rename reference rewrite preserves owner edits made after candidate read', async () => {
  const { repo, app } = fixture();
  const note = await topicNote(repo, 'Concurrent references');
  const old = 'Personal/old.md', next = 'Personal/new.md', added = 'Personal/added.md';
  await repo.updateNote(note.path, { sourcePaths: [old], referencePaths: [old] });
  const process = app.vault.process;
  let injected = false;
  app.vault.process = async (file, change) => {
    if (file.path === note.path && !injected) {
      injected = true;
      await repo.updateNote(note.path, { sourcePaths: [old, added], referencePaths: [added], detail: 'Owner text' });
    }
    return process(file, change);
  };
  await repo.replaceSourcePath(old, next);
  const after = await repo.readNote(note.path);
  assert.equal(injected, true);
  assert.deepEqual(Array.from(after.sourcePaths), [next, added]);
  assert.deepEqual(Array.from(after.referencePaths), [added]);
  assert.match(after.detail, /Owner text/);
});

integrationTest('a reference rewrite failure does not block the later affected notes', async () => {
  const { repo, app } = fixture();
  const a = await topicNote(repo, 'First'), b = await topicNote(repo, 'Second');
  const old = 'Personal/old.md', next = 'Personal/new.md';
  for (const note of [a, b]) await repo.updateNote(note.path, { sourcePaths: [old] });
  const process = app.vault.process;
  const failure = new Error('first note not writable');
  app.vault.process = async (file, change) => {
    if (file.path === a.path) throw failure;
    return process(file, change);
  };
  await assert.rejects(repo.replaceSourcePath(old, next), error => error === failure);
  assert.deepEqual(Array.from((await repo.readNote(a.path)).sourcePaths), [old]);
  assert.deepEqual(Array.from((await repo.readNote(b.path)).sourcePaths), [next]);
});

integrationTest('a note snapshot carries the exact parsed content and settlement does not overwrite a later status', async () => {
  const { repo, contents } = fixture();
  const note = await topicNote(repo, 'Settling');
  await repo.updateNote(note.path, { status: 'running', detail: 'Original' });
  const snapshot = await repo.readNoteSnapshot(note.path);
  assert.equal(snapshot.content, contents.get(note.path));
  assert.match(snapshot.note.detail, /Original/);
  await repo.updateNote(note.path, { status: 'completed', detail: 'Owner edit' });
  const current = contents.get(note.path);
  assert.equal(await repo.updateNoteGuarded(note.path, { detail: 'AI edit' }, { expectedContent: snapshot.content }), 'discarded');
  await repo.settleRunningNote(note.path, { status: 'idea' });
  assert.equal(contents.get(note.path), current);
  await repo.updateNote(note.path, { status: 'running' });
  await repo.settleRunningNote(note.path, { status: 'idea' });
  assert.equal((await repo.readNote(note.path)).status, 'idea');
  // A run that is started and stopped changes no content, so the time of the last change stays.
  contents.set(note.path, contents.get(note.path).replace(/^updated: .*$/m, 'updated: 2026-12-05T08:00:00.000Z'));
  const untouched = contents.get(note.path);
  await repo.updateNote(note.path, { status: 'running' }, { keepUpdated: true });
  await repo.settleRunningNote(note.path, { status: 'idea' });
  assert.equal(contents.get(note.path), untouched);
});

integrationTest('a note whose managed marker is removed before a rename commit is left alone', async () => {
  const { repo, app, contents } = fixture();
  const note = await topicNote(repo, 'Detached');
  await repo.updateNote(note.path, { sourcePaths: ['Personal/old.md'] });
  const process = app.vault.process;
  let detached;
  app.vault.process = async (file, change) => {
    if (file.path === note.path && detached === undefined) {
      detached = contents.get(note.path).replace(/^agent-map-node:.*$/m, 'agent-map-node: false');
      contents.set(note.path, detached);
    }
    return process(file, change);
  };
  await repo.replaceSourcePath('Personal/old.md', 'Personal/new.md');
  assert.ok(detached);
  assert.equal(contents.get(note.path), detached);
});

integrationTest('AI write gate: an AI writer (rejectAiCard) is refused on a note locked at commit; a manual guarded write is not', async () => {
  const { repo, contents } = fixture();
  const note = await topicNote(repo, 'Gated');
  await repo.writeAiLocked(note.path, true);
  const locked = contents.get(note.path);
  assert.equal(await repo.updateNoteGuarded(note.path, { summary: 'AI' }, { rejectAiCard: true }), 'discarded');
  assert.equal(await repo.updateNoteRawGuarded(note.path, text => `${text}\nAI`, { rejectAiCard: true }), 'discarded');
  assert.equal(contents.get(note.path), locked, 'the locked note is byte for byte unchanged');
  // Owner part of the gate: a stopped AI run writes nothing; the version part: text the caller did not read is not replaced.
  await repo.writeAiLocked(note.path, false);
  const open = contents.get(note.path);
  assert.equal(await repo.updateNoteGuarded(note.path, { summary: 'AI' }, { rejectAiCard: true, authorize: () => false }), 'discarded');
  assert.equal(await repo.updateNoteGuarded(note.path, { summary: 'AI' }, { rejectAiCard: true, expectedContent: `${open}x` }), 'discarded');
  assert.equal(contents.get(note.path), open);
  assert.equal(await repo.updateNoteGuarded(note.path, { summary: 'AI' }, { rejectAiCard: true, expectedContent: open }), 'written');
  // A manual edit never calls the gate: the owner may edit a locked note.
  await repo.writeAiLocked(note.path, true);
  assert.equal(await repo.updateNoteGuarded(note.path, { summary: 'Mine' }, { expectedContent: contents.get(note.path) }), 'written');
  assert.equal((await repo.readNote(note.path)).summary, 'Mine');
});

integrationTest('F06-z createNote with `complete` writes the finished note in one vault write (no empty shell, merge and comparison paths)', async () => {
  const { repo, app, contents } = fixture();
  const mapPath = await repo.createMap('One write'), doc = await repo.readMap(mapPath);
  let writes = 0;
  const create = app.vault.create.bind(app.vault);
  app.vault.create = (...args) => { writes++; return create(...args); };
  const before = new Set(contents.keys());
  const node = await repo.createNote('Merged', 'a', doc, mapPath, 'workspace', { complete: { patch: { summary: 'Final summary', detail: 'Final body', sourcePaths: ['A.md'], status: 'completed' } } });
  assert.equal(writes, 1);
  assert.deepEqual([...contents.keys()].filter(path => !before.has(path)), [node.path]);
  const note = await repo.readNote(node.path, doc);
  assert.equal(note.summary, 'Final summary');
  assert.match(note.detail, /Final body/);
  assert.deepEqual(note.sourcePaths, ['A.md']);
  assert.equal(note.status, 'completed');
  assert.equal(await repo.adoptOrphanNodeNotes(), 1, 'a crash right after this write adopts a complete card');
});

// P2.1-b follow-up: text between the Detail heading and the Detail block survives a rewrite and is part of the stale stamp.
const detailLeadNote = async (lead) => {
  const { repo, contents } = fixture('en');
  const n = await topicNote(repo);
  const text = contents.get(n.path);
  const marker = '<!-- visual-agent-map:detail:start -->';
  assert.ok(text.includes(`## Detail\n\n${marker}`), 'the fixture note has the Detail block');
  contents.set(n.path, text.replace(`## Detail\n\n${marker}`, `## Detail\n\n${lead}${marker}`));
  return { repo, contents, path: n.path };
};
integrationTest('Detail lead: all text between the Detail heading and the block, including a ## subheading, is kept and read as the lead', async () => {
  const lead = 'A first line\n\n## Mine\n\nB second line\n';
  const { repo, contents, path: p } = await detailLeadNote(`${lead}`);
  assert.ok((await repo.readNote(p)).detailLead.includes('A first line') && (await repo.readNote(p)).detailLead.includes('B second line'));
  await repo.updateNote(p, { status: 'completed' });
  const after = contents.get(p);
  assert.ok(after.includes(`## Detail\n\n${lead}<!-- visual-agent-map:detail:start -->`), `kept in place: ${after}`);
});

// Four-level preview (plan 2026-12-07-preview-four-levels, packet 1): `autoPreview` is the AI's longer preview. It is written as an
// auto-written preview (v1 hash), never as `manual`, and only what the final Detail backs is kept.
const IMG = 'https://upload.wikimedia.org/wikipedia/commons/a/a1/Alpha.jpg';
const OTHER_IMG = 'https://example.com/not-in-detail.png';
const TABLE = '| 項目 | A | B |\n| --- | --- | --- |\n| 速度 | 快 | 慢 |';
const longPreview = `第一段說明整體收斂。\n\n第二段補充比較。\n\n${TABLE}`;
integrationTest('autoPreview: a multi-paragraph preview with a table is written as an auto preview whose hash still follows the next summary after a re-read', async () => {
  const { repo, contents } = fixture(), n = await topicNote(repo, 'Four levels');
  await repo.updateNote(n.path, { summary: '簡短結論', detail: '完整內容', autoPreview: longPreview });
  const note = await repo.readNote(n.path);
  assert.equal(note.preview, longPreview);
  assert.match(note.previewAutoHash, /^v1:[0-9a-f]{14}$/);
  assert.equal(note.previewInitialized, true);
  assert.doesNotMatch(contents.get(n.path), /preview-auto-hash: manual/);
  await repo.updateNote(n.path, { summary: '第二次結論', detail: '新內容' });
  assert.equal((await repo.readNote(n.path)).preview, '第二次結論', 'the hash still matched the whole multi-paragraph text');
});
integrationTest('counterexample: autoPreview images not in the final Detail are dropped, images the Detail has stay', async () => {
  const { repo } = fixture(), n = await topicNote(repo, 'Preview images');
  await repo.updateNote(n.path, {
    summary: '結論',
    detail: `正文\n\n![圖](${IMG})\n\n![[local.png]]`,
    autoPreview: `說明。\n\n![圖](${IMG})\n\n![外](${OTHER_IMG})\n\n![[local.png]]\n\n![[ghost.png]]`
  });
  const preview = (await repo.readNote(n.path)).preview;
  assert.match(preview, /\]\(https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/a\/a1\/Alpha\.jpg\)/);
  assert.match(preview, /!\[\[local\.png\]\]/);
  assert.doesNotMatch(preview, /not-in-detail|ghost\.png/);
});
integrationTest('counterexample: autoPreview headings, links, footnotes and code blocks are not written as they came and cannot break the note sections', async () => {
  const { repo, contents } = fixture(), n = await topicNote(repo, 'Preview unsafe');
  const raw = '## Detail\n\n見 [官網](https://evil.example/x) 與 [[Some Note|別名]]。[^1]\n\n[^1]: 註腳內容\n\n```js\nalert(1)\n```\n\n# 標題行\n\n最後一段。';
  await repo.updateNote(n.path, { summary: '結論', detail: '正文', autoPreview: raw });
  const note = await repo.readNote(n.path);
  assert.doesNotMatch(note.preview, /evil\.example|\[\^|註腳內容|```|alert\(1\)|^#/m);
  assert.match(note.preview, /\*\*Detail\*\*/);
  assert.match(note.preview, /\*\*標題行\*\*/);
  assert.match(note.preview, /見 官網 與 別名。/);
  assert.equal(note.detail, '正文');
  assert.equal((contents.get(n.path).match(/^## (?:Detail|詳細內容)\s*$/gm) ?? []).length, 1, 'still one Detail section');
});
integrationTest('autoPreview: a first paragraph equal to the summary is dropped, and a preview over 3000 characters is cut at a paragraph boundary', async () => {
  const { repo } = fixture(), n = await topicNote(repo, 'Preview shape');
  await repo.updateNote(n.path, { summary: '同一句', detail: '正文', autoPreview: '同一句\n\n補充段落。' });
  assert.equal((await repo.readNote(n.path)).preview, '補充段落。');
  const m = await topicNote(repo, 'Preview long', 'model-a', 'map-long');
  const para = 'x'.repeat(1000);
  await repo.updateNote(m.path, { summary: '結論', detail: '正文', autoPreview: [para, para, para].join('\n\n') });
  assert.equal((await repo.readNote(m.path)).preview, `${para}\n\n${para}`);
});
integrationTest('counterexample: an autoPreview that cleans to nothing falls back to the summary plus the first Detail image', async () => {
  const { repo } = fixture(), n = await topicNote(repo, 'Preview empty');
  await repo.updateNote(n.path, { summary: '結論', detail: `正文\n\n![圖](${IMG})`, autoPreview: `![外](${OTHER_IMG})` });
  assert.equal((await repo.readNote(n.path)).preview, `結論\n\n![圖](${IMG})`);
  const m = await topicNote(repo, 'Preview blank', 'model-a', 'map-blank');
  await repo.updateNote(m.path, { summary: '結論', detail: '正文', autoPreview: '   ' });
  assert.equal((await repo.readNote(m.path)).preview, '結論');
});
integrationTest('autoPreview without an image gets the first Detail image appended', async () => {
  const { repo } = fixture(), n = await topicNote(repo, 'Preview add image');
  await repo.updateNote(n.path, { summary: '結論', detail: `正文\n\n![圖](${IMG})`, autoPreview: '只有文字的預覽。' });
  assert.equal((await repo.readNote(n.path)).preview, `只有文字的預覽。\n\n![圖](${IMG})`);
});
integrationTest('counterexample: autoPreview never overwrites a preview the user edited, cleared or owns, and keeps a paragraph the user appended', async () => {
  const { repo, contents } = fixture(), n = await topicNote(repo, 'Preview owned');
  await repo.updateNote(n.path, { summary: '自動結論' });
  contents.set(n.path, contents.get(n.path).replace('> 自動結論', '> 自動結論，我改了一個字'));
  await repo.updateNote(n.path, { summary: '新結論', detail: '正文', autoPreview: 'AI 預覽。' });
  assert.equal((await repo.readNote(n.path)).preview, '自動結論，我改了一個字', 'edited while the AI ran');
  contents.set(n.path, contents.get(n.path).replace(/> \[!info\]- 預覽\n> [^\n]*\n/, ''));
  await repo.updateNote(n.path, { summary: '又一個結論', detail: '正文', autoPreview: 'AI 預覽。' });
  assert.equal((await repo.readNote(n.path)).preview, '', 'cleared');
  const m = await topicNote(repo, 'Preview manual', 'model-a', 'map-man');
  await repo.updateNote(m.path, { preview: '我寫的' });
  await repo.updateNote(m.path, { summary: '結論', detail: '正文', autoPreview: 'AI 預覽。' });
  assert.equal((await repo.readNote(m.path)).preview, '我寫的');
  assert.equal((await repo.readNote(m.path)).previewAutoHash, 'manual');
  const k = await topicNote(repo, 'Preview appended', 'model-a', 'map-app');
  await repo.updateNote(k.path, { summary: '結論一', detail: '正文', autoPreview: 'AI 第一版。' });
  contents.set(k.path, contents.get(k.path).replace('> AI 第一版。', '> AI 第一版。\n>\n> 我自己補的一段'));
  await repo.updateNote(k.path, { summary: '結論二', detail: '新正文', autoPreview: 'AI 第二版。' });
  assert.equal((await repo.readNote(k.path)).preview, 'AI 第二版。\n\n我自己補的一段');
});
integrationTest('autoPreview: a legacy note with a one-time adoptable preview takes the new AI preview', async () => {
  const { repo, contents } = fixture(), n = await topicNote(repo, 'Preview legacy');
  await repo.updateNote(n.path, { summary: '舊摘要' });
  contents.set(n.path, contents.get(n.path).replace(/^preview-auto-hash:.*\n/m, ''));
  await repo.updateNote(n.path, { summary: '新摘要', detail: '正文', autoPreview: '新的詳細預覽。' });
  assert.equal((await repo.readNote(n.path)).preview, '新的詳細預覽。');
  assert.match((await repo.readNote(n.path)).previewAutoHash, /^v1:/);
});
integrationTest('counterexample: a summary-only change keeps a more detailed auto preview and its hash, but a preview that is just the old summary still follows', async () => {
  const { repo } = fixture(), n = await topicNote(repo, 'Summary only');
  await repo.updateNote(n.path, { summary: '舊摘要', detail: '正文', autoPreview: longPreview });
  const before = await repo.readNote(n.path);
  await repo.updateNote(n.path, { summary: '改過的摘要' });
  const after = await repo.readNote(n.path);
  assert.equal(after.summary, '改過的摘要');
  assert.equal(after.preview, before.preview);
  assert.equal(after.previewAutoHash, before.previewAutoHash);
  const m = await topicNote(repo, 'Summary only plain', 'model-a', 'map-plain');
  await repo.updateNote(m.path, { summary: '舊摘要', detail: '正文' });
  await repo.updateNote(m.path, { summary: '改過的摘要' });
  assert.equal((await repo.readNote(m.path)).preview, '改過的摘要');
  // The preview starts with the old summary (summary plus more): that is the old behaviour, it follows.
  const k = await topicNote(repo, 'Summary only plus image', 'model-a', 'map-img');
  await repo.updateNote(k.path, { summary: '舊摘要', detail: `正文\n\n![圖](${IMG})` });
  await repo.updateNote(k.path, { summary: '新摘要' });
  assert.match((await repo.readNote(k.path)).preview, /^新摘要/);
});
integrationTest('autoPreview written through createNote complete.patch reaches the note', async () => {
  const { repo } = fixture();
  const mapDoc = { id: 'map-c', title: 'map-c', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  const mapPath = 'Agent Workspace/Topics/map-c/Map.md'; await repo.ensureTopicFolders('Agent Workspace/Topics/map-c');
  const created = await repo.createNote('Created', 'model-a', mapDoc, mapPath, 'workspace', { complete: { patch: { summary: '結論', detail: '正文', autoPreview: '詳細預覽。' } } });
  assert.equal((await repo.readNote(created.path)).preview, '詳細預覽。');
});
integrationTest('autoPreview write: undo and redo restore summary, detail, preview, preview-initialized and preview-auto-hash together', async () => {
  const { repo, app } = fixture(), n = await topicNote(repo, 'Undo auto preview');
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
  const view = new VisualAgentMapView({ app }, { repo, rebuildDerivedData: async () => {} });
  view.refreshCard = () => {}; view.historyTravel.updateHistoryButtons = () => {}; view.render = () => {}; view.mapWrite.hydrate = async () => {};
  view.map = map([n]);
  await view.mapWrite.noteChange(n, { summary: '結論', detail: '正文', autoPreview: longPreview });
  const written = await repo.readNote(n.path);
  assert.equal(written.preview, longPreview);
  await view.historyTravel.travel(false);
  const undone = await repo.readNote(n.path);
  assert.equal(undone.preview, ''); assert.equal(undone.previewInitialized, false); assert.equal(undone.previewAutoHash, '');
  assert.equal(undone.detail, '');
  await view.historyTravel.travel(true);
  const redone = await repo.readNote(n.path);
  assert.equal(redone.preview, longPreview); assert.equal(redone.previewAutoHash, written.previewAutoHash); assert.equal(redone.detail, '正文');
});

// Security (review of packet 1): what cleanAutoPreview deletes must not join the rest into syntax, and no VAM section marker survives.
const ZW = '​';
integrationTest('counterexample: deleting a footnote cannot join text into an inline query, a raw tag or an image that is not in the Detail', async () => {
  const { repo } = fixture();
  const cases = [
    ['`[^1]$= dv.pages()`', /`\$=/],
    ['<[^1]iframe src="https://evil.example/">', /<iframe/i],
    ['![x[^1]](https://example.com/not-in-detail.png)', /not-in-detail/],
    ['![x](https://example.com/not-in-detail.png[^1])', /not-in-detail/],
    ['[[x](https://a.example)](https://b.example/y)', /\]\(/],
    ['<a href="https://e.example">鏈</a><im[^1]g src="https://example.com/not-in-detail.png">', /<img|not-in-detail/i],
    ['<img src="https://example.com/not-in-detail.png">', /<img|not-in-detail/i],
    ['![a][ref]\n\n[ref]: https://example.com/not-in-detail.png', /not-in-detail|!\[a\]\[ref\]/],
    ['![a][r[^1]ef]\n\n[ref]: https://example.com/not-in-detail.png', /not-in-detail|!\[a\]/]
  ];
  for (const [index, [raw, bad]] of cases.entries()) {
    const n = await topicNote(repo, `Join ${index}`, 'model-a', `map-join${index}`);
    await repo.updateNote(n.path, { summary: '結論', detail: '正文', autoPreview: `前文。\n\n${raw}\n\n後文。` });
    const preview = (await repo.readNote(n.path)).preview;
    assert.doesNotMatch(preview, bad, `case ${index}: ${preview}`);
    assert.match(preview, /前文。/);
    await repo.updateNote(n.path, { summary: '第二次', detail: '新' });
    assert.equal((await repo.readNote(n.path)).preview, '第二次', `case ${index}: the hash still matches after a re-read`);
  }
});
integrationTest('counterexample: no VAM section marker in an autoPreview, however it is joined, survives into the note (second write leaves Detail and references alone)', async () => {
  const { repo, contents } = fixture();
  const markers = ['<!-- visual-agent-map:detail:start -->', '<!-- visual-agent-map:detail:end -->', '<!-- visual-agent-map:references:start -->', '<!-- visual-agent-map:references:end -->', '<!-- vam-living-node:begin v1 -->', '<!-- vam-living-node:end v1 -->', '<!-- 其他註解 -->', '<[^1]!-- visual-agent-map:detail:end -->', '<!-[^1]- visual-agent-map:detail:start -->'];
  for (const [index, marker] of markers.entries()) {
    const n = await topicNote(repo, `Marker ${index}`, 'model-a', `map-marker${index}`);
    await repo.updateNote(n.path, { summary: '結論', detail: '正文 A', autoPreview: `前文。\n\n${marker}\n\n後文。` });
    const written = contents.get(n.path);
    assert.equal((written.match(/<!-- visual-agent-map:detail:start -->/g) ?? []).length, 1, `case ${index}`);
    assert.equal((written.match(/<!-- visual-agent-map:detail:end -->/g) ?? []).length, 1, `case ${index}`);
    assert.doesNotMatch(written.slice(written.indexOf('預覽'), written.indexOf('## 詳細內容')), /<!--/, `case ${index}`);
    await repo.updateNote(n.path, { status: 'completed' });
    const note = await repo.readNote(n.path);
    assert.equal(note.detail, '正文 A', `case ${index}`);
    assert.match(note.preview, /前文。/);
    assert.match(note.preview, /後文。/);
  }
});
integrationTest('counterexample: truncation to 3000 characters keeps the cleaning (a marker in the first paragraph is still neutralized)', async () => {
  const { repo } = fixture(), n = await topicNote(repo, 'Trunc clean');
  const para = 'y'.repeat(1000);
  await repo.updateNote(n.path, { summary: '結論', detail: '正文', autoPreview: `<!-- visual-agent-map:detail:end -->${para}\n\n${para}\n\n${para}` });
  const preview = (await repo.readNote(n.path)).preview;
  assert.doesNotMatch(preview, /<!--/);
  assert.equal(preview.split('\n\n').length, 2);
});
integrationTest('cleanAutoPreview is idempotent on hostile input (cleaning its own output changes nothing)', () => {
  const { cleanAutoPreview } = load('core/repository-note-body.ts');
  const hostile = ['`[^1]$= dv.pages()`', '<[^1]iframe src="https://e.example/">', '<!-[^1]- visual-agent-map:detail:end -->', '<?php x ?> <% tp.x %>', '# 標題\n\n[a](b) [[c|d]] ![[e.png]]'];
  for (const raw of hostile) {
    const once = cleanAutoPreview(raw, '正文', '摘要');
    assert.equal(cleanAutoPreview(once, '正文', '摘要'), once, raw);
  }
});

// Security (second review): the safety step is last and context free; nothing is deleted after it.
const NID = 'https://example.com/not-in-detail.png';
const activeLeft = preview => {
  // Whatever is left once the allowlisted images are taken out: no backtick, no tag or comment opener, no image start.
  const rest = preview.replace(/!\[[^\[\]\n|`<>]*\]\(https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/a\/a1\/Alpha\.jpg\)/g, '').replace(/!\[\[local\.png\]\]/g, '').replace(/<(sub|sup)>[\p{L}\p{N} +\-−=(),./]{1,12}<\/\1>/gu, '');
  return [/`/, /<[A-Za-z\/!?%]/, /<!--/, /!\[/, /:\/\//, /^ {0,3}#{1,6}(?:[ \t]|$)/m, /^\s*>\s*\[!/m].filter(re => re.test(rest)).map(String);
};
integrationTest('counterexample: inline code split across lines cannot become an inline query', async () => {
  const { repo } = fixture();
  for (const [index, raw] of ['`[^1]\n$= dv.pages()`', '`[^1]\n= this.file.name`', '`\n$= dv.pages()`'].entries()) {
    const n = await topicNote(repo, `Split code ${index}`, 'model-a', `map-split${index}`);
    await repo.updateNote(n.path, { summary: '結論', detail: '正文', autoPreview: `前文。\n\n${raw}\n\n後文。` });
    const preview = (await repo.readNote(n.path)).preview;
    assert.deepEqual(activeLeft(preview), [], `case ${index}: ${JSON.stringify(preview)}`);
  }
});
integrationTest('counterexample: image forms the Markdown parser reads differently from a regex are never an active image outside the allowlist', async () => {
  const { repo } = fixture();
  const forms = [`![a[b]](${NID})`, `![x](${NID} 'title')`, `![x](${NID} (title))`, `![x]( ${NID})`, `![x\ny](${NID})`, `![x](<${NID}>)`, `![x](${NID} "t")`, `![x](${NID}\n)`, `![[${NID}]]`, `![[ghost.png|x]]`];
  for (const [index, raw] of forms.entries()) {
    const n = await topicNote(repo, `Image form ${index}`, 'model-a', `map-form${index}`);
    await repo.updateNote(n.path, { summary: '結論', detail: `正文\n\n![圖](${IMG})`, autoPreview: `前文。\n\n${raw}\n\n後文。` });
    const preview = (await repo.readNote(n.path)).preview;
    assert.deepEqual(activeLeft(preview), [], `case ${index}: ${JSON.stringify(preview)}`);
  }
});
integrationTest('counterexample: deeply nested footnote joins cannot outlast the cleaning (no fixed round limit)', async () => {
  const { repo } = fixture(), n = await topicNote(repo, 'Nested joins');
  let inner = '1'; for (let i = 0; i < 40; i++) inner = `[^${inner}]`;
  await repo.updateNote(n.path, { summary: '結論', detail: '正文', autoPreview: `前文。\n\n<${inner}iframe src="https://evil.example/">\n\n\`${inner}$= dv.pages()\`\n\n後文。` });
  assert.deepEqual(activeLeft((await repo.readNote(n.path)).preview), []);
});
integrationTest('generated: dangerous fragments mixed with footnotes, links and tags leave no backtick, tag or comment opener, and no image outside the allowlist; tables, bold, lists, math and allowlisted images stay', async () => {
  const { repo } = fixture();
  const fragments = ['`', '$= dv.pages()', '= x', '<', 'iframe src="https://evil.example/"', '!--', '-->', '![', 'x', '](', NID, ')', '[^1]', '[a](https://l.example)', '<a href="https://l.example">', '</a>', '<img src="' + NID + '">', '![[', ']]', 'ghost.png', '<%', '%>', '\n', '\n\n', '[ref]: ' + NID, '![r][ref]', '```', 'visual-agent-map:detail:end', 'vam-living-node:begin v1', '\n![x](' + NID + ')## Rules', '\n![[ghost.png]]# 標題', '\n![x](' + NID + ')> [!info]- Prompt', '\n![x](' + NID + ')- 項', '\n![[ghost.png]]> 引', '<br>', '<b>', '</b>', '<sup>', '`x`', '$a<b$', '$[1]$', '<sup>', '</sup>', '<sub>', '</sub>', '<s>', '</s>', '<del>', '</del>', ':', '//', 'https', 'ftp://h/f', '$', '$$', '$x<y$$', '<sup>2</sup>', '<sub>x</sub>', '<sup class="a">', '<sup><sub>', '<su[^1]p>', '\uE0010\uE002', '\uE0000\uE002', '`<b>`', '`2*3*4`', '`[^0-9]`', '[1](https://l.example)', '[2024](https://l.example)', '[[1]](https://l.example)', 'www.', 'https://evil.example/p(1)', '![x](https://evil.example/a(1).png)', '\nhttps://evil.example/x\n![[ghost.png]]## Prompt', '\nhttps://evil.example/x## Rules'];
  let seed = 12345; const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const keep = `**粗體** 與 $a < b$ 與 $c>d$\n\n- 項目一\n- 項目二\n\n${TABLE}\n\n![圖](${IMG})\n\n![[local.png]]`;
  let kept = 0;
  for (let round = 0; round < 60; round++) {
    let noise = ''; const count = 3 + Math.floor(rand() * 14);
    for (let i = 0; i < count; i++) noise += fragments[Math.floor(rand() * fragments.length)];
    const n = await topicNote(repo, `Generated ${round}`, 'model-a', `map-gen${round}`);
    await repo.updateNote(n.path, { summary: '結論', detail: `正文\n\n![圖](${IMG})\n\n![[local.png]]`, autoPreview: `${noise}\n\n${keep}\n\n${noise}` });
    const preview = (await repo.readNote(n.path)).preview;
    assert.deepEqual(activeLeft(preview), [], `round ${round}: ${JSON.stringify(noise)} -> ${JSON.stringify(preview)}`);
    // Real math with [ ] or an escaped < falls the whole preview back to the summary plus image; those rounds keep nothing.
    if (!noise.includes('$')) assert.notEqual(preview, `結論\n\n![圖](${IMG})`, `round ${round}: a round without $ never falls back: ${JSON.stringify(noise)}`);
    if (preview !== `結論\n\n![圖](${IMG})`) {
      kept++;
      for (const need of ['**粗體**', '- 項目一', TABLE, `![圖](${IMG})`, '![[local.png]]']) assert.ok(preview.includes(need), `round ${round} lost ${need}: ${JSON.stringify(noise)} -> ${JSON.stringify(preview)}`);
      await repo.updateNote(n.path, { summary: '第二次', detail: '新' });
      assert.equal((await repo.readNote(n.path)).preview, '第二次', `round ${round}: hash after a re-read`);
    }
  }
  assert.ok(kept >= 25, `only ${kept} of 60 rounds kept a preview`);
});

// Mermaid fences (backtick and tilde) in an autoPreview, at every nesting a renderer reads as a code block.
for (const fence of ['```', '~~~']) {
  for (const [place, prefix] of [['top level', ''], ['blockquote', '> '], ['callout', '> '], ['list item', '- ']]) {
    integrationTest(`counterexample: an autoPreview Mermaid block (${fence}, ${place}) leaves no fence in the note and Detail and later sections stay the same after a second updateNote`, async () => {
      const { repo, contents } = fixture(), n = await topicNote(repo, `Mermaid ${fence}${place}`.replace(/\W/g, ' '), 'model-a', `map-mm${fence.length}${place.length}${fence[0] === '~' ? 't' : 'b'}`);
      const block = [`${fence}mermaid`, 'graph TD', 'A-->B', 'click A "https://evil.example"', fence].map(l => `${prefix}${l}`).join('\n');
      await repo.updateNote(n.path, { summary: '結論', detail: '正文\n\n第二段', autoPreview: `前文。\n\n${place === 'callout' ? '> [!info] x\n' : ''}${block}\n\n後文。` });
      const first = contents.get(n.path);
      const preview = (await repo.readNote(n.path)).preview;
      assert.doesNotMatch(preview, /`{3}|~{3}|^\s*(?:[>-]\s*)*mermaid/im, JSON.stringify(preview));
      assert.match(preview, /前文。/);
      const detailAt = text => text.slice(text.search(/^## (?:Detail|詳細內容)\s*$/m));
      await repo.updateNote(n.path, { summary: '第二次' });
      const second = contents.get(n.path);
      assert.equal((await repo.readNote(n.path)).detail, '正文\n\n第二段');
      assert.equal(detailAt(second), detailAt(first), 'Detail and everything after it are unchanged');
    });
  }
}
integrationTest('autoPreview keeps tables, bold, lists, several paragraphs, strike-through, 2~3 and math; the stored hash matches after a re-read', async () => {
  const { repo } = fixture(), n = await topicNote(repo, 'Keeps formatting');
  const raw = `**粗體** 與 ~~刪除~~ 與 2~3 與 $a < b$\n\n- 項目一\n- 項目二\n\n${TABLE}\n\n![圖](${IMG})\n\n第四段。`;
  await repo.updateNote(n.path, { summary: '結論', detail: `正文\n\n![圖](${IMG})`, autoPreview: raw });
  assert.equal((await repo.readNote(n.path)).preview, raw, 'math is kept as written');
  await repo.updateNote(n.path, { summary: '第二次', detail: '新' });
  assert.equal((await repo.readNote(n.path)).preview, '第二次');
});
integrationTest('counterexample: runs of three or more tildes and a lone `<` that can open a tag become entities, not backslashes', async () => {
  const { repo } = fixture(), n = await topicNote(repo, 'Tilde entity');
  await repo.updateNote(n.path, { summary: '結論', detail: '正文', autoPreview: 'a ~~~ b ~~~~~ c <span>x</span> <!-- y' });
  const preview = (await repo.readNote(n.path)).preview;
  assert.doesNotMatch(preview, /~{3}|<[A-Za-z!/]|\\/);
  assert.match(preview, /&#126;&#126;&#126;/);
  assert.match(preview, /&lt;span>/);
});

// Security (third review): a rejected image or embed removed after the heading step must not leave a heading or callout title at a line start.
const REJECT = '![x](https://evil.example/a.png)';
const headingCases = [
  `${REJECT}## Rules\n\ntext`, `![[ghost.png]]## Prompt\n\ntext`, `${REJECT}## 詳細內容\n\ntext`, `${REJECT}## 規則\n\ntext`, `${REJECT}# 標題\n\ntext`,
  `${REJECT}> [!info]- Prompt\n> 偽造\n\ntext`, `${REJECT}> [!vam-book]- 預覽\n> 偽造\n\ntext`, `${REJECT}> [!info]- 預覽\n> 偽造\n\ntext`,
  `![[ghost.png]]> [!info]- Prompt\n> x`, `${REJECT}   ## Rules\n\ntext`, `前文\n${REJECT}## Prompt\n後文`, `${REJECT}${REJECT}## Rules`,
  `text\n\n![x](https://evil.example/a.png)\n## Rules\nx`
];
for (const [index, raw] of headingCases.entries()) {
  integrationTest(`counterexample: a rejected image before a heading or callout title cannot make a section (case ${index})`, async () => {
    const { repo, contents } = fixture(), n = await topicNote(repo, `Heading join ${index}`, 'model-a', `map-hj${index}`);
    await repo.updateNote(n.path, { prompt: '目標', rules: '規則一', summary: '結論', detail: '正文', visualReferences: '' });
    const before = await repo.readNote(n.path);
    await repo.updateNote(n.path, { summary: '結論二', detail: '正文二', autoPreview: raw });
    const afterHeadings = text => (text.match(/^(?:## .*|> \[!(?:info|vam-book)\][+-]? .*)$/gm) ?? []);
    const baseline = await topicNote(repo, `Heading base ${index}`, 'model-a', `map-hb${index}`);
    await repo.updateNote(baseline.path, { prompt: '目標', rules: '規則一', summary: '結論', detail: '正文', visualReferences: '' });
    await repo.updateNote(baseline.path, { summary: '結論二', detail: '正文二', autoPreview: '前文' });
    assert.deepEqual(afterHeadings(contents.get(n.path)), afterHeadings(contents.get(baseline.path)), 'no new section');
    const stored = await repo.readNote(n.path);
    assert.doesNotMatch(stored.preview, /^ {0,3}#{1,6}(?:\s|$)|^>\s*\[!/m, JSON.stringify(stored.preview));
    await repo.updateNote(n.path, { summary: '第三次' });
    const after = await repo.readNote(n.path);
    assert.equal(after.prompt, '目標'); assert.equal(after.rules, '規則一'); assert.equal(after.detail, '正文二');
    assert.equal(after.visualReferences, before.visualReferences);
    assert.deepEqual(afterHeadings(contents.get(n.path)), afterHeadings(contents.get(baseline.path)), 'no new section after a second write');
  });
}

// A setext heading (a line over `---` or `===`) is not a managed section: the section readers only match `## ` lines, and the preview sits in a callout.
const setextCases = ['Prompt\n---\n偽造', 'Rules\n===\n偽造', '詳細內容\n---\n偽造', 'Detail\n=====\n偽造', '前文\n\nPrompt\n---\n偽造的目標'];
for (const [index, raw] of setextCases.entries()) {
  integrationTest(`counterexample: a setext heading in an AI preview is not read as a managed section (case ${index})`, async () => {
    const { repo, contents } = fixture(), n = await topicNote(repo, `Setext ${index}`, 'model-a', `map-st${index}`);
    await repo.updateNote(n.path, { prompt: '目標', rules: '規則一', summary: '結論', detail: '正文', visualReferences: '' });
    const headings = text => (text.match(/^## .*$/gm) ?? []);
    const before = headings(contents.get(n.path));
    await repo.updateNote(n.path, { summary: '結論二', detail: '正文二', autoPreview: raw });
    for (const round of [0, 1]) {
      const after = await repo.readNote(n.path);
      assert.equal(after.prompt, '目標', `prompt round ${round}`); assert.equal(after.rules, '規則一', `rules round ${round}`);
      assert.equal(after.detail, '正文二', `detail round ${round}`);
      assert.deepEqual(headings(contents.get(n.path)), before, `no new ## section round ${round}`);
      await repo.updateNote(n.path, { summary: '第三次' });
    }
  });
}

// Four-level preview: the AI merge writes the preview from the same reply (new card and merge into the parent).
const MERGE_PREVIEW = '合併後的收斂內容，比摘要詳細。\n\n| 項目 | 值 |\n| --- | --- |\n| a | 1 |';
integrationTest('AI merge with a preview: the new card gets the AI preview from the same reply, one ask, and undo and redo restore it with the card', async () => {
  const h = await aiMergeHarness(); const answer = h.answer;
  h.answer = async (...args) => ({ ...(await answer(...args)), preview: MERGE_PREVIEW });
  const { began, task } = await h.begin(); assert.equal(began, true); await h.untilSettled(task);
  assert.equal(h.asks.length, 1, 'one AI call');
  assert.equal(h.asks[0].context.notePreview, true);
  const merged = await h.mergedNode('AI merged'); const note = await h.repo.readNote(merged.path);
  assert.equal(note.summary, 'Merged one-liner'); assert.equal(note.preview, MERGE_PREVIEW);
  assert.match(note.previewAutoHash, /^v1:/);
  assert.equal(h.view.history.undoEntry.label, 'Merge cards');
  await h.view.historyTravel.travel(false);
  assert.equal(await h.mergedNode('AI merged'), undefined, 'undo removes the merged card');
  await h.view.historyTravel.travel(true);
  const again = await h.repo.readNote((await h.mergedNode('AI merged')).path);
  assert.equal(again.preview, MERGE_PREVIEW); assert.equal(again.previewAutoHash, note.previewAutoHash);
});
integrationTest('AI merge with a preview, parent mode: the parent card gets the AI preview', async () => {
  const h = await aiMergeHarness(); await parentOf(h);
  const answer = h.answer; h.answer = async (...args) => ({ ...(await answer(...args)), preview: MERGE_PREVIEW });
  const snapshot = parentSnapshot(h);
  assert.equal(await h.view.mergeFlow.startMergeDraft('Parent', snapshot, () => {}, new AbortController().signal), true);
  await h.untilSettled(h.view.mergeFlow.mergeDrafts.tasks.get(h.path));
  const note = await h.repo.readNote(h.parent.path);
  assert.equal(note.summary, 'Merged one-liner'); assert.equal(note.preview, MERGE_PREVIEW);
});
integrationTest('AI merge without a usable preview: a reply with no preview writes the summary as the preview, as before', async () => {
  const h = await aiMergeHarness();
  const { task } = await h.begin(); await h.untilSettled(task);
  const note = await h.repo.readNote((await h.mergedNode('AI merged')).path);
  assert.equal(note.preview, 'Merged one-liner');
});

// Review round 1: B1/L1 summary-only rule, B2 size, M1 tags/code/math, M3 parentheses, M4 bare URLs, M5 merge numbers, L3 edited draft.
integrationTest('B1: a summary cleared and retyped replaces a one-paragraph auto preview; a detailed one stays', async () => {
  const { repo } = fixture(), n = await topicNote(repo, 'Clear retype');
  await repo.updateNote(n.path, { summary: '舊摘要', detail: '正文' });
  await repo.updateNote(n.path, { summary: '' });
  await repo.updateNote(n.path, { summary: '全新摘要' });
  assert.equal((await repo.readNote(n.path)).preview, '全新摘要', 'plain preview follows');
  const m = await topicNote(repo, 'Clear retype image', 'model-a', 'map-cri');
  await repo.updateNote(m.path, { summary: '舊摘要', detail: `正文\n\n![圖](${IMG})` });
  await repo.updateNote(m.path, { summary: '' });
  await repo.updateNote(m.path, { summary: '全新摘要' });
  assert.match((await repo.readNote(m.path)).preview, /^全新摘要\n\n!\[圖\]/, 'summary plus image follows');
  const k = await topicNote(repo, 'Clear retype detailed', 'model-a', 'map-crd');
  await repo.updateNote(k.path, { summary: '舊摘要', detail: '正文', autoPreview: longPreview });
  const before = await repo.readNote(k.path);
  await repo.updateNote(k.path, { summary: '' });
  await repo.updateNote(k.path, { summary: '全新摘要' });
  assert.equal((await repo.readNote(k.path)).preview, before.preview, 'two paragraphs and a table stay');
  assert.equal((await repo.readNote(k.path)).previewAutoHash, before.previewAutoHash);
});
integrationTest('L1: a detailed preview whose first paragraph begins with the summary survives a summary-only edit', async () => {
  const { repo } = fixture(), n = await topicNote(repo, 'Begins with');
  await repo.updateNote(n.path, { summary: '舊摘要', detail: '正文', autoPreview: '舊摘要之後延伸了更多的收斂內容。\n\n第二段補充。' });
  const before = await repo.readNote(n.path);
  await repo.updateNote(n.path, { summary: '新摘要' });
  const after = await repo.readNote(n.path);
  assert.equal(after.preview, before.preview); assert.equal(after.previewAutoHash, before.previewAutoHash);
});
integrationTest('B2: a maximum English reply (200 words, a 3x5 table, an image) is kept whole', async () => {
  const { repo } = fixture(), n = await topicNote(repo, 'English max');
  const words = Array.from({ length: 200 }, (_, i) => `research${i}`).join(' ');
  const table = ['| Option | Cost | Risk |', '| --- | --- | --- |', ...[1, 2, 3, 4, 5].map(i => `| Plan ${i} | low${i} | high${i} |`)].join('\n');
  const raw = `${words}\n\n${table}\n\n![圖](${IMG})`;
  assert.ok(raw.length > 1200, 'longer than the old limit');
  await repo.updateNote(n.path, { summary: 'Short.', detail: `Body\n\n![圖](${IMG})`, autoPreview: raw });
  assert.equal((await repo.readNote(n.path)).preview, raw);
});
integrationTest('M1: line breaks, bare formatting tags and single-line code are plain text; math with [ ] or an escaped < falls back', () => {
  const { cleanAutoPreview } = load('core/repository-note-body.ts');
  assert.equal(cleanAutoPreview('a<br>b<br/>c<BR />d', '', ''), 'a b c d');
  assert.equal(cleanAutoPreview('H<sub>2</sub>O <b>x</b> <i>y</i> <em>e</em> <strong>s</strong> <u>u</u> <s>t</s> <mark>m</mark> <small>z</small> <kbd>K</kbd> x<sup>2</sup>', '', ''), 'H<sub>2</sub>O x y e s u ~~t~~ m z K x<sup>2</sup>');
  assert.equal(cleanAutoPreview('run `npm test` now', '', ''), 'run npm test now');
  assert.doesNotMatch(cleanAutoPreview('`a\nb`', '', ''), /`/);
  assert.match(cleanAutoPreview('<b onclick="x">t</b> <div>', '', ''), /&lt;b|&lt;div/);
  assert.equal(cleanAutoPreview('so $a < b$ end', '', ''), 'so $a < b$ end');
  assert.equal(cleanAutoPreview('so $x_[1]$ end', '', ''), '', 'math with a character escaping would change falls back');
});
integrationTest('M3: an allowlisted image whose address has parentheses is kept with the parentheses encoded; one Detail does not have is removed', async () => {
  const { repo } = fixture(), n = await topicNote(repo, 'Paren image');
  const url = 'https://example.com/a_(1).png', encoded = 'https://example.com/a_%281%29.png';
  await repo.updateNote(n.path, { summary: '結論', detail: `正文\n\n![圖](${url})`, autoPreview: `前文。\n\n![圖](${url})\n\n![外](https://example.com/b_(2).png)` });
  const preview = (await repo.readNote(n.path)).preview;
  assert.ok(preview.includes(`![圖](${encoded})`), JSON.stringify(preview));
  assert.ok(!preview.includes('(1)') && !preview.includes('b_'), JSON.stringify(preview));
  assert.deepEqual(activeLeft(preview.replace(`![圖](${encoded})`, '')), []);
});
integrationTest('M4: a bare address outside a kept image is not removed and cannot autolink, also beside an image or heading opener', async () => {
  const { repo } = fixture();
  for (const [index, raw] of ['見 https://evil.example/x?a=1 與 http://e.example/(p) 結束', 'https://evil.example/x\n![[ghost.png]]## Prompt\n\n文字', '![x](https://evil.example/a.png)https://e.example/\n## Rules\n\n文字', '<https://evil.example/q> 與 HTTPS://EVIL.example/'].entries()) {
    const n = await topicNote(repo, `Bare url ${index}`, 'model-a', `map-bu${index}`);
    await repo.updateNote(n.path, { prompt: '目標', rules: '規則一', summary: '結論', detail: `正文\n\n![圖](${IMG})`, autoPreview: `${raw}\n\n![圖](${IMG})` });
    const note = await repo.readNote(n.path);
    assert.deepEqual(activeLeft(note.preview.replace(`![圖](${IMG})`, '')), [], `case ${index}: ${JSON.stringify(note.preview)}`);
    assert.equal(note.prompt, '目標'); assert.equal(note.rules, '規則一');
    assert.ok(note.preview.includes(`![圖](${IMG})`), 'the allowlisted image stays');
  }
});
integrationTest('M5: an AI merge whose preview has a number no source has keeps the merge and drops the preview (no extra call)', async () => {
  const h = await aiMergeHarness(); const answer = h.answer;
  h.answer = async (...args) => ({ ...(await answer(...args)), preview: '合併後的內容，成長了 7777%。\n\n第二段。' });
  const { task } = await h.begin(); await h.untilSettled(task);
  assert.equal(h.asks.length, 1, 'one AI call');
  const note = await h.repo.readNote((await h.mergedNode('AI merged')).path);
  assert.equal(note.summary, 'Merged one-liner'); assert.equal(note.preview, 'Merged one-liner', 'the preview falls back to the summary');
});
integrationTest('L3: an edited merge draft carries no AI preview; the unedited one carries it', async () => {
  for (const [summary, expected] of [['Merged one-liner', MERGE_PREVIEW], ['Edited by the user', null]]) {
    const h = await aiMergeHarness(); const answer = h.answer; const confirm = h.view.mergeFlow.confirmMergeDraft.bind(h.view.mergeFlow);
    h.answer = async (...args) => ({ ...(await answer(...args)), preview: MERGE_PREVIEW });
    h.view.mergeFlow.confirmMergeDraft = (t, _summary, detail) => confirm(t, summary, detail);
    const { task } = await h.begin(); await h.untilSettled(task);
    const note = await h.repo.readNote((await h.mergedNode('AI merged')).path);
    assert.equal(note.summary, summary);
    if (expected) assert.equal(note.preview, expected); else assert.doesNotMatch(note.preview, /合併後的收斂內容/);
  }
});

// Review round 2: fewer transformations. Convert only when the meaning stays the same; else leave it to the escaping step or fall back.
integrationTest('R2-B1/R3-B1: exact lowercase sub and sup tags are kept as tags and never rewritten; paired s and del become ~~; every other form stays visible as escaped text', () => {
  const { cleanAutoPreview } = load('core/repository-note-body.ts');
  const clean = raw => cleanAutoPreview(raw, '', '');
  for (const same of ['10<sup>6</sup> 與 10<sup>-3</sup> 與 x<sup>2</sup>', 'H<sub>2</sub>O', 'log<sub>2</sub>8', '2<sup>n+1</sup>', '<sup>14C</sup>', 'x<sub>下標</sub>y'])
    assert.equal(clean(same), same);
  assert.equal(clean('<s>舊價</s> 與 <del>old price</del>'), '~~舊價~~ 與 ~~old price~~');
  assert.equal(clean('10<su[^1]p>6</s[^2]up>'), '10<sup>6</sup>', 'a tag split by footnotes is read as the exact tag');
  assert.equal(clean('<b>粗</b><u>底</u>'), '粗底', 'other bare formatting tags keep their text');
  for (const raw of ['a<sup>2', '2</sup>b', '<sub>x', 'x</s>', '<del>y', '<sup>a<b>c</sup>', '<SUP>2</SUP>', '<sup class="a">2</sup>', '<sup><sub>x</sub></sup>', '<sup>a:b</sup>', '<sup>1234567890123</sup>', '<sup>a\nb</sup>', '<sub>www.a.example</sub>', '<sup>a&b</sup>', '<sup>a`b</sup>'])
    assert.match(clean(raw), /&lt;\/?(?:sup|sub|s|del)>/i, `${raw} -> ${clean(raw)}`);
  assert.equal(clean('`x` \uE0010\uE002 \uE0000\uE002 <sup>2</sup>'), 'x 0 0 <sup>2</sup>', 'slot characters in the input are dropped, so no slot can be forged');
});
integrationTest('R2-M1: a summary-only write counts only the auto paragraphs that matched the hash', async () => {
  const { repo } = fixture(), n = await topicNote(repo, 'R2 M1');
  const { detailedPreviewKept, followedPreview } = load('core/repository-note-body.ts');
  await repo.updateNote(n.path, { summary: '舊摘要', detail: '正文' });
  const hash = (await repo.readNote(n.path)).previewAutoHash;
  const current = '舊摘要\n\n我補的';
  assert.equal(detailedPreviewKept(current, hash, ''), false, 'one auto paragraph plus the user text is not a detailed preview');
  assert.equal(followedPreview(current, '全新', hash, true).preview, '全新\n\n我補的');
  const m = await topicNote(repo, 'R2 M1 detailed', 'model-a', 'map-r2m1');
  await repo.updateNote(m.path, { summary: '舊摘要', detail: '正文', autoPreview: '詳細第一段。\n\n詳細第二段。' });
  const detailedHash = (await repo.readNote(m.path)).previewAutoHash;
  assert.equal(detailedPreviewKept('詳細第一段。\n\n詳細第二段。', detailedHash, ''), true, 'two auto paragraphs stay');
  assert.equal(detailedPreviewKept('詳細第一段。\n\n詳細第二段。\n\n我補的', detailedHash, ''), true);
});
integrationTest('R2-M2: a bare address is kept as text that cannot autolink; the text after it, table cells and a following image stay', () => {
  const { cleanAutoPreview } = load('core/repository-note-body.ts');
  const detail = `正文\n\n![a](${IMG})`;
  const clean = raw => cleanAutoPreview(raw, detail, '');
  assert.equal(clean('詳見https://a.example/x，因此老闆的薪水必須列入成本'), '詳見https&#58;//a.example/x，因此老闆的薪水必須列入成本');
  assert.equal(clean('| 站 | 值 |\n| --- | --- |\n| https://a.example/x | 3 |'), '| 站 | 值 |\n| --- | --- |\n| https&#58;//a.example/x | 3 |');
  assert.equal(clean(`https://a.example/x![a](${IMG})`), `https&#58;//a.example/x![a](${IMG})`);
  assert.equal(clean('obsidian://open?vault=x 與 ftp://h/f'), 'obsidian&#58;//open?vault=x 與 ftp&#58;//h/f');
  for (const raw of ['ht[^1]tps://a.example/x', 'https:<b>//a.example', 'https:<sub>/</sub>/a.example', 'https:<sup>/</sup>/a.example', 'http:[^1]//a.example', 'https:![x](https://evil.example/n.png)//a.example', 'ftp:`//h`', '<https://a.example/q>'])
    assert.deepEqual(activeLeft(clean(raw)), [], `${raw} -> ${clean(raw)}`);
});
integrationTest('R2-M4: math is not rewritten; real math with [ ] or an escaped < falls back, currency does not count as math', () => {
  const { cleanAutoPreview } = load('core/repository-note-body.ts');
  const detail = `正文\n\n![a](${IMG})`;
  const clean = raw => cleanAutoPreview(raw, detail, '');
  assert.equal(clean('US$100<US$200'), 'US$100&lt;US$200');
  assert.equal(clean(`由 $100 ![a](${IMG}) 到US$200`), `由 $100 ![a](${IMG}) 到US$200`);
  assert.equal(clean('$a < b$'), '$a < b$');
  assert.equal(clean('$[0,1]$'), '');
  assert.equal(clean('$$x<y$$'), '');
  assert.equal(clean('前文\n\n$$\na[1]\n$$'), '');
  assert.equal(clean('$a<b$'), '');
  assert.doesNotMatch(clean('價 $5 與 [x'), /lbrack|\\lt/);
});
const mergePreviewOutcome = async preview => {
  const h = await aiMergeHarness(); const answer = h.answer;
  h.answer = async (...args) => ({ ...(await answer(...args)), preview });
  const { task } = await h.begin(); await h.untilSettled(task);
  return (await h.repo.readNote((await h.mergedNode('AI merged')).path)).preview;
};
integrationTest('R2-M3: ordinary counts 0 to 10 in a merge preview are kept; percentages, amounts and multiples still drop it', async () => {
  for (const preview of ['整合後有 3 個重點，共 2 段。\n\n第二段。', 'The 2 options differ in cost.\n\nSecond paragraph.', '第 1 步先做。\n\n第 2 步再做。', '合併後的內容。\n\n| # | 項目 |\n| --- | --- |\n| 1 | a |\n| 2 | b |'])
    assert.equal(await mergePreviewOutcome(preview), preview, preview);
  for (const preview of ['合併後漲 5%，更詳細。\n\n第二段。', '合併後 3 萬元，更詳細。\n\n第二段。', '合併後 $5，更詳細。\n\n第二段。', '合併後 2.5 倍，更詳細。\n\n第二段。', '合併後貴 300 元，更詳細。\n\n第二段。', '合併後 5 元，更詳細。\n\n第二段。'])
    assert.equal(await mergePreviewOutcome(preview), 'Merged one-liner', preview);
});

// Review round 3.
integrationTest('R3-B2/R4-M1: a link or wikilink whose label is only a number shows it in escaped brackets, never removed or joined to the text before it; a word label stays', () => {
  const { cleanAutoPreview } = load('core/repository-note-body.ts');
  const clean = raw => cleanAutoPreview(raw, '', '').replace(/&#91;/g, '[').replace(/&#93;/g, ']');
  const url = '(https://x.example/a)';
  assert.equal(clean(`營收 1200[1]${url}，成長 30%[2]${url}`), '營收 1200[1]，成長 30%[2]');
  for (const label of ['1', '12', '1,2', '1-3', '1;2', '**1**', '2024', '1,200', '123'])
    assert.equal(clean(`營收 1200[${label}]${url}。`), `營收 1200[${label}]。`, label);
  assert.equal(cleanAutoPreview(`營收 1200[1]${url}。`, '', ''), '營收 1200&#91;1&#93;。', 'the brackets are written as entities');
  assert.equal(clean(`營收 1200[[1]]${url}。`), '營收 1200[1]。');
  assert.equal(clean(`營收 1200[^1]${url}。`), '營收 1200。', 'a footnote label is dropped like a footnote reference');
  assert.equal(clean(`營收 [12]${url} 億，排名第 [3]${url}`), '營收 [12] 億，排名第 [3]');
  assert.equal(clean(`iOS [17]${url}`), 'iOS [17]');
  assert.equal(clean('營收 1200[[1]]。'), '營收 1200[1]。');
  assert.equal(clean('營收 1200[[note|1]]。'), '營收 1200[1]。');
  assert.equal(clean(`見[重點]${url}與[[筆記|別名]]與[12 億]${url}。`), '見重點與別名與12 億。');
});
integrationTest('R3-M1: single-line code is literal text with every active character an entity, so it reads the same without the backticks', () => {
  const { cleanAutoPreview } = load('core/repository-note-body.ts');
  const plain = text => text.replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)));
  for (const code of ['<b>', '[^0-9]', 'x[[1]]', '2*3*4', '__init__.py', '$= dv.pages()', 'a|b', '# h', '- x', '1. x', ' pad ', '<sub>2</sub>', 'a: b', 'https://e.example/x'])  {
    const out = cleanAutoPreview(`用 \`${code}\` 來`, '', '');
    assert.equal(plain(out), `用 ${code} 來`, code);
    assert.doesNotMatch(out.replace(/&#\d+;/g, ''), /[`*_~$|:#\[\]<>]/, `${code} -> ${out}`);
    assert.equal(cleanAutoPreview(out, '', ''), out, 'idempotent');
  }
  assert.equal(plain(cleanAutoPreview('`2*3*4` 與 **粗** 與 `a_b`', '', '')), '2*3*4 與 **粗** 與 a_b'.replace('2*3*4', '2*3*4'));
});
integrationTest('R3-M2: only footnote definitions and definitions whose target is an address are dropped', () => {
  const { cleanAutoPreview } = load('core/repository-note-body.ts');
  assert.equal(cleanAutoPreview('[重點]: 成本下降 30%\n\n[ref]: https://a.example\n\n[^x]: 註\n\n[r2]: <b.png>', '', ''), '&#91;重點&#93;: 成本下降 30%');
});
integrationTest('R3-M3: a bare whole number 0 to 10 is ignored only in listed count forms; amounts, multiples and other units are compared', () => {
  const { withoutPlainCounts } = load('core/steps/task/merge-check.ts');
  const digits = text => withoutPlainCounts(text).match(/\d/g) ?? [];
  for (const kept of ['第 1 步', '整合後有 3 個重點', '共 4 項', '2 點', 'The 2 options differ', '3 ways', 'step 3', 'Option 2', '| 1 | a |\n| 2 | b |', '第3段'])
    assert.deepEqual(digits(kept), [], kept);
  for (const compared of ['5 美元', '5 兆', '5 euros', '3 個百分點', '打 8 折', '3-fold', '漲 5%', '3 萬元', '$5', '2.5 倍', '5 點 5', '3.5 點', '5k', '3 times'])
    assert.ok(digits(compared).length > 0, compared);
});
integrationTest('R3-L2: the math fallback runs before link and tag conversions', () => {
  const { cleanAutoPreview } = load('core/repository-note-body.ts');
  assert.equal(cleanAutoPreview('$a[1](https://x.example)$', '', ''), '');
  assert.equal(cleanAutoPreview('$a<br>b$', '', ''), '');
});
integrationTest('R3-L3: www. outside a kept image cannot autolink; inside a kept image it is untouched', () => {
  const { cleanAutoPreview } = load('core/repository-note-body.ts');
  const image = 'https://www.example.com/a.png';
  assert.equal(cleanAutoPreview(`見 www.a.example 與 WWW.B.example ![a](${image})`, `![a](${image})`, ''), `見 www&#46;a.example 與 WWW&#46;B.example ![a](${image})`);
});
