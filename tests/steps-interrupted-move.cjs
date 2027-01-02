// Obsidian closed while a map's folder was being renamed: at the next start the cards open again.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load, obsidian, DEFAULT_SETTINGS } = require('./support.cjs');
const { Repository } = load('repository.ts', { obsidian });
const { relinkAtStartup } = load('experiences/visual-map/merged-card-relink.ts', { obsidian });
/** What runs when Obsidian starts. */
const { withCardBlock } = load('core/card-data.ts', { obsidian });
const start = repo => relinkAtStartup(repo, line => assert.fail(line), { backupBookNote: async () => {} });

async function setup(kept = false) {
  const { app, contents } = fixture('zh-TW');
  const repo = new Repository(app, { ...DEFAULT_SETTINGS, language: 'zh-TW' });
  const path = await repo.createMap('圖'), doc = await repo.readMap(path);
  for (let i = 0; i < 3; i++) doc.nodes.push(await repo.createNote(`卡 ${i}`, 'm', doc, path, 'workspace'));
  await repo.saveMap(path, doc);
  await repo.rebuildDerivedData();
  if (kept) {
    contents.set(path, withCardBlock(contents.get(path)));
    repo.cards.start();
    await repo.updateNote(doc.nodes[1].path, { summary: '存在圖裡的摘要', status: 'completed' });
    assert.doesNotMatch(contents.get(doc.nodes[1].path), /^status:/m);
  }
  return { app, contents, repo, path, root: path.slice(0, path.lastIndexOf('/')) };
}

test('a folder renamed without its map being told: every card opens again and no user word is lost', async () => {
  const s = await setup(), next = s.root.replace(/圖$/, '新名');
  const note = (await s.repo.readMap(s.path)).nodes[1].path;
  const other = (await s.repo.readMap(s.path)).nodes[2].path.replace(/\.md$/, '');
  s.contents.set(note, `${s.contents.get(note)}\n使用者寫的一句，看 [[${other}]]。\n`);
  await s.app.vault.rename(s.app.vault.getAbstractFileByPath(s.root), next);
  await start(s.repo);
  const map = await s.repo.readMap(`${next}/Map.md`);
  for (const node of map.nodes) {
    assert.ok(node.path.startsWith(`${next}/Notes/`) && s.contents.has(node.path), node.path);
    assert.ok(!s.contents.get(node.path).includes(`${s.root}/`), `${node.path} still names the old folder`);
  }
  assert.match(s.contents.get(map.nodes[1].path), /使用者寫的一句，看 \[\[/);
});

test('a map whose notes are where it says, or whose old folder is still there, is left as it is', async () => {
  const s = await setup(), before = new Map(s.contents);
  await start(s.repo);
  assert.deepEqual(new Map(s.contents), before);
  const map = await s.repo.readMap(s.path);
  s.contents.delete(map.nodes[0].path);
  await start(s.repo);
  assert.equal((await s.repo.readMap(s.path)).nodes[0].path, map.nodes[0].path);
});

test('the same for a map that keeps the card data: nothing of a card is lost', async () => {
  const s = await setup(true), next = s.root.replace(/圖$/, '新名');
  const [, { path: note }, { path: third }] = (await s.repo.readMap(s.path)).nodes;
  s.contents.set(note, `${s.contents.get(note)}\n看 [[${third.replace(/\.md$/, '')}]]。\n`);
  const was = await s.repo.readNote(note);
  await s.app.vault.rename(s.app.vault.getAbstractFileByPath(s.root), next);
  // The next start knows nothing of the move.
  s.repo = new Repository(s.app, { ...DEFAULT_SETTINGS, language: 'zh-TW' });
  s.repo.cards.start();
  await start(s.repo);
  const map = await s.repo.readMap(`${next}/Map.md`);
  for (const node of map.nodes) assert.ok(s.contents.has(node.path), node.path);
  const now = await s.repo.readNote(map.nodes[1].path);
  assert.deepEqual([now.summary, now.status], [was.summary, was.status]);
  assert.ok(s.contents.get(map.nodes[1].path).includes(`[[${next}/Notes/`), 'a link the user wrote follows');
  assert.ok(!s.contents.get(map.nodes[1].path).includes(`${s.root}/`));
});

test('links from elsewhere and to the map follow too, and a repair cut off is finished by the next start', async () => {
  const s = await setup(), next = s.root.replace(/圖$/, '新名');
  const note = (await s.repo.readMap(s.path)).nodes[0].path.replace(/\.md$/, '');
  await s.app.vault.create('自己的筆記.md', `看 [[${note}]] 和 [[${s.root}/Map|那張圖]]。\n\n\`\`\`\n[[${note}]]\n\`\`\`\n`);
  await s.app.vault.rename(s.app.vault.getAbstractFileByPath(s.root), next);
  const update = s.repo.updateMap.bind(s.repo);
  s.repo.updateMap = async () => { throw new Error('closed again'); };
  await relinkAtStartup(s.repo, () => {}, { backupBookNote: async () => {} });
  s.repo.updateMap = update;
  await start(s.repo);
  const own = s.contents.get('自己的筆記.md');
  assert.ok(own.includes(`[[${note.replace(s.root, next)}]] 和 [[${next}/Map|那張圖]]`), own);
  assert.ok(own.includes(`\`\`\`\n[[${note}]]\n\`\`\``), 'code stays as written');
});

test('a property link, both forms of a Markdown link and a canvas card follow too', async () => {
  const s = await setup(), next = s.root.replace(/圖$/, '新名');
  const note = (await s.repo.readMap(s.path)).nodes[0].path, stem = note.replace(/\.md$/, '');
  const encoded = note.replace(/ /g, '%20');
  await s.app.vault.create('屬性.md', `---\nrelated: "[[${stem}]]"\n---\n字\n`);
  await s.app.vault.create('百分比.md', `看 [x](${encoded}#段)。\n`);
  await s.app.vault.create('角括號.md', `看 [x](<${note}>)。\n`);
  await s.app.vault.create('白板.canvas', JSON.stringify({ nodes: [{ id: 'a', type: 'file', file: note }], edges: [] }));
  await s.app.vault.rename(s.app.vault.getAbstractFileByPath(s.root), next);
  await start(s.repo);
  const moved = note.replace(s.root, next);
  assert.equal(s.contents.get('屬性.md'), `---\nrelated: "[[${moved.replace(/\.md$/, '')}]]"\n---\n字\n`);
  assert.equal(s.contents.get('百分比.md'), `看 [x](${moved.replace(/ /g, '%20')}#段)。\n`);
  assert.equal(s.contents.get('角括號.md'), `看 [x](<${moved}>)。\n`);
  assert.equal(JSON.parse(s.contents.get('白板.canvas')).nodes[0].file, moved);
});

for (const copy of ['甲複製', 'zz 複製']) test(`a folder copied by hand beside a renamed one: nothing is guessed and nothing is written (${copy})`, async () => {
  const s = await setup(), next = s.root.replace(/圖$/, '新名'), twin = s.root.replace(/圖$/, copy);
  const stem = (await s.repo.readMap(s.path)).nodes[0].path.replace(/\.md$/, '');
  await s.app.vault.create('自己的筆記.md', `看 [[${stem}]]。\n`);
  await s.app.vault.createFolder(twin);
  await s.app.vault.createFolder(`${twin}/Notes`);
  for (const [path, text] of [...s.contents]) if (path.startsWith(`${s.root}/`)) await s.app.vault.create(twin + path.slice(s.root.length), text);
  await s.app.vault.rename(s.app.vault.getAbstractFileByPath(s.root), next);
  const before = new Map(s.contents), said = [];
  await relinkAtStartup(s.repo, line => said.push(String(line)), { backupBookNote: async () => {} });
  assert.deepEqual([...s.contents], [...before]);
  assert.ok(said.length > 0, 'the log says why');
});

test('a quote in the new name leaves a property as written and still repairs the words', async () => {
  const s = await setup(), next = s.root.replace(/圖$/, "it's");
  const note = (await s.repo.readMap(s.path)).nodes[0].path.replace(/\.md$/, '');
  await s.app.vault.create('屬性.md', `---\nrelated: '[[${note}]]'\n---\n看 [[${note}]]\n`);
  await s.app.vault.rename(s.app.vault.getAbstractFileByPath(s.root), next);
  await start(s.repo);
  assert.equal(s.contents.get('屬性.md'), `---\nrelated: '[[${note}]]'\n---\n看 [[${note.replace(s.root, next)}]]\n`);
});
