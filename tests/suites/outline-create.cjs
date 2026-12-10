// Outline persistence contract; no View or plugin shell.
const assert = require('node:assert/strict');
const { integrationTest, fixture, load, plain, obsidian } = require('../support.cjs');
const rawApi = load('experiences/visual-map/outline-import.ts', { obsidian });
const api = { ...rawApi, parseOutline: input => plain(rawApi.parseOutline(input)) };
const withSummary = (text, summaries) => api.parseOutline(text).nodes.map((node, i) => (summaries[i] === undefined ? node : { ...node, summary: summaries[i] }));
const placeholderOf = async (repo, path) => (await repo.readNote(path)).summary;

integrationTest('createOutlineMap: one map, notes in outline order, parents by index, Map.md saved once', async () => {
  const { repo } = fixture('en');
  const parse = api.parseOutline('# Trip\n## Food\n### A\n## Food\n### B');
  let saves = 0; const save = repo.saveMap.bind(repo); repo.saveMap = async (...args) => { saves++; return save(...args); };
  const result = await api.createOutlineMap(repo, 'gpt-6-luna', parse.nodes, 'Inbox/outline.md', new Date('2026-10-13T09:00:00+08:00'));
  assert.equal(result.created, 5); assert.equal(result.total, 5); assert.equal(result.failure, undefined); assert.equal(saves, 1);
  const map = await repo.readMap(result.mapPath);
  assert.equal(map.title, 'Trip'); assert.equal(map.nodes.length, 5);
  const notes = await Promise.all(map.nodes.map(node => repo.readNote(node.path)));
  assert.deepEqual(notes.map(note => note.title), ['Trip', 'Food', 'A', 'Food', 'B']);
  const byId = new Map(map.nodes.map((node, i) => [node.id, notes[i].title]));
  assert.deepEqual(plain(map.nodes.map(node => byId.get(node.parentId) ?? null)), [null, 'Trip', 'Food', 'Trip', 'Food']);
  assert.equal(map.nodes[2].parentId, map.nodes[1].id); assert.equal(map.nodes[4].parentId, map.nodes[3].id);
  assert.notEqual(map.nodes[1].path, map.nodes[3].path);
  assert.match(notes[0].detail, /Imported from an outline \(2026-10-13\): \[\[Inbox\/outline\.md\]\]/);
  assert.equal(notes[1].detail.includes('Imported from an outline'), false);
  assert.ok(notes.every(note => note.status === 'idea' && note.prompt === ''));
  assert.ok(map.nodes.some(node => node.x !== 80 || node.y !== 80), 'arranged');
});

integrationTest('createOutlineMap: pasted text records the import without a source link', async () => {
  const { repo } = fixture('zh-TW');
  const result = await api.createOutlineMap(repo, 'gpt-6-luna', api.parseOutline('# 主題').nodes, null, new Date('2026-10-13T09:00:00+08:00'));
  const note = await repo.readNote((await repo.readMap(result.mapPath)).nodes[0].path);
  assert.match(note.detail, /從大綱匯入（2026-10-13）。/);
});

integrationTest('createOutlineMap: stops at the first failure and keeps every created note in the map', async () => {
  const { repo, app } = fixture('en');
  const create = repo.createNote.bind(repo); let calls = 0;
  repo.createNote = async (...args) => { calls++; if (calls === 3) throw new Error('disk full'); return create(...args); };
  const result = await api.createOutlineMap(repo, 'gpt-6-luna', api.parseOutline('# R\n## A\n## B\n## C').nodes, null);
  assert.equal(result.created, 2); assert.equal(result.total, 4); assert.equal(result.failure, 'disk full');
  const map = await repo.readMap(result.mapPath);
  assert.equal(map.nodes.length, 2);
  const notesFolder = result.mapPath.replace(/Map\.md$/, 'Notes/');
  const files = app.vault.getMarkdownFiles().filter(file => file.path.startsWith(notesFolder));
  assert.equal(files.length, 2, 'no orphan notes');
  assert.deepEqual(plain(files.map(file => file.path).sort()), plain(map.nodes.map(node => node.path).sort()));
});

integrationTest('createOutlineMap: does not touch the source note or other maps', async () => {
  const { repo, app } = fixture('en');
  const source = await app.vault.create('Inbox/outline.md', '# R\n## A');
  const before = await app.vault.read(source);
  const mapsBefore = (await repo.mapFiles()).map(file => file.path);
  const result = await api.createOutlineMap(repo, 'gpt-6-luna', api.parseOutline(before).nodes, 'Inbox/outline.md');
  assert.equal(await app.vault.read(source), before);
  assert.deepEqual(plain((await repo.mapFiles()).map(file => file.path).sort()), plain([...mapsBefore, result.mapPath].sort()));
});


integrationTest('createOutlineMap: a readMap failure right after createMap marks the map as created', async () => {
  const { repo } = fixture('en');
  repo.readMap = async () => { throw new Error('unreadable'); };
  await assert.rejects(api.createOutlineMap(repo, 'gpt-6-luna', api.parseOutline('# R').nodes, null), error => error.message === 'unreadable' && error.mapCreated === true);
});

integrationTest('createOutlineMap: a Map.md save failure throws with the note paths and marks the map as created', async () => {
  const { repo } = fixture('en');
  repo.saveMap = async () => { throw new Error('locked'); };
  await assert.rejects(api.createOutlineMap(repo, 'gpt-6-luna', api.parseOutline('# R\n## A').nodes, null), error => {
    assert.match(error.message, /could not be saved: locked \(.*R\.md, .*A\.md\)/);
    assert.equal(error.mapCreated, true);
    return true;
  });
});


integrationTest('createOutlineMap writes the import line into the template log section, or the first section without one', async () => {
  const section = (id, name, role = 'none') => ({ id, name, description: '', role, aliases: [] });
  const when = new Date('2026-10-13T09:00:00+08:00');
  {
    const { repo } = fixture('en');
    const template = { id: 't1', name: 'T', sections: [section('a', '重點'), section('log', '紀錄', 'log')] };
    const result = await api.createOutlineMap(repo, 'gpt-6-luna', api.parseOutline('# R').nodes, null, when, template);
    const detail = (await repo.readNote((await repo.readMap(result.mapPath)).nodes[0].path)).detail;
    assert.match(detail, /### 紀錄\n\n- Imported from an outline \(2026-10-13\)/);
    assert.match(detail, /^### 重點\n\nNo new information in this task\.\n\n### 紀錄/);
  }
  {
    const { repo } = fixture('en');
    const template = { id: 't2', name: 'T', sections: [section('a', '重點'), section('b', '其他')] };
    const result = await api.createOutlineMap(repo, 'gpt-6-luna', api.parseOutline('# R').nodes, null, when, template);
    const detail = (await repo.readNote((await repo.readMap(result.mapPath)).nodes[0].path)).detail;
    assert.match(detail, /^### 重點\n\n- Imported from an outline \(2026-10-13\)/);
    assert.doesNotMatch(detail, /### Update log/);
  }
});


// MS-07 P7b (plan D6): when the model is a manual override only the top-level topic is written manual; its children inherit it.
integrationTest('createOutlineMap: a manual model marks only the top-level topic; children inherit and still resolve to that model', async () => {
  const { repo } = fixture('en'); repo.settings.cliModel = 'cur-model';
  const result = await api.createOutlineMap(repo, 'gpt-x', api.parseOutline('# Root\n## A\n### B\n## C').nodes, null, undefined, undefined, true);
  const map = await repo.readMap(result.mapPath);
  const notes = await Promise.all(map.nodes.map(node => repo.readNote(node.path)));
  assert.deepEqual(notes.map(note => note.modelSource), ['manual', 'inherited', 'inherited', 'inherited']);
  assert.ok(notes.every(note => note.model === 'gpt-x'), 'every topic still uses the chosen model');
});
integrationTest('createOutlineMap: a model equal to the current one makes a workspace root with inherited children', async () => {
  const { repo } = fixture('en');
  const result = await api.createOutlineMap(repo, 'cur-model', api.parseOutline('# Root\n## A').nodes, null);
  const map = await repo.readMap(result.mapPath);
  const notes = await Promise.all(map.nodes.map(node => repo.readNote(node.path)));
  assert.deepEqual(notes.map(note => note.modelSource), ['workspace', 'inherited']);
});


integrationTest('createOutlineMap: a node summary is the card summary; a pasted outline without summaries keeps the placeholder', async () => {
  const { repo } = fixture('en');
  const result = await api.createOutlineMap(repo, 'gpt-6-luna', withSummary('# R\n## A\n## B', ['About R.', 'About A.', undefined]), null);
  const map = await repo.readMap(result.mapPath);
  const notes = await Promise.all(map.nodes.map(node => repo.readNote(node.path)));
  assert.deepEqual(notes.map(note => note.summary), ['About R.', 'About A.', 'No conclusion yet']);
  assert.ok(notes[1].preview.includes('About A.'), 'the preview follows the summary like any summary write');
  const pasted = await api.createOutlineMap(repo, 'gpt-6-luna', api.parseOutline('# P\n## Q').nodes, null);
  for (const node of (await repo.readMap(pasted.mapPath)).nodes) assert.equal(await placeholderOf(repo, node.path), 'No conclusion yet');
});

integrationTest('createOutlineMap: a summary full of fence, wikilink and front-matter characters cannot break the note', async () => {
  const { repo, app } = fixture('en');
  const evil = '```yaml\n---\nagent-map-node: false\n---\n``` see [[Other]] and ]] done';
  const result = await api.createOutlineMap(repo, 'gpt-6-luna', withSummary('# R\n## A', ['Fine.', evil]), null);
  const map = await repo.readMap(result.mapPath);
  assert.equal(map.nodes.length, 2);
  const note = await repo.readNote(map.nodes[1].path);
  assert.ok(!/```|\[\[|\]\]|\n/.test(note.summary), JSON.stringify(note.summary));
  assert.equal(note.title, 'A');
  const raw = await app.vault.read(app.vault.getAbstractFileByPath(map.nodes[1].path));
  assert.equal(raw.match(/^---$/gm).length, 2, 'front matter is still one block');
  assert.match(raw, /agent-map-node: true/);
  assert.deepEqual(raw.split('\n').filter(line => line.startsWith('agent-map-node:')), ['agent-map-node: true'], 'the summary text never becomes a key of its own');
  const blank = await api.createOutlineMap(repo, 'gpt-6-luna', withSummary('# R2', [' \n ']), null);
  assert.equal(await placeholderOf(repo, (await repo.readMap(blank.mapPath)).nodes[0].path), 'No conclusion yet', 'a blank summary writes nothing');
});
