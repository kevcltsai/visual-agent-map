// Obsidian closed while a map's folder was being renamed: at the next start the cards open again.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load, obsidian, DEFAULT_SETTINGS } = require('./support.cjs');
const { Repository } = load('repository.ts', { obsidian });
const { relinkAtStartup } = load('experiences/visual-map/merged-card-relink.ts', { obsidian });
/** What runs when Obsidian starts. */
const start = repo => relinkAtStartup(repo, line => assert.fail(line), { backupBookNote: async () => {} });

async function setup() {
  const { app, contents } = fixture('zh-TW');
  const repo = new Repository(app, { ...DEFAULT_SETTINGS, language: 'zh-TW' });
  const path = await repo.createMap('圖'), doc = await repo.readMap(path);
  for (let i = 0; i < 3; i++) doc.nodes.push(await repo.createNote(`卡 ${i}`, 'm', doc, path, 'workspace'));
  await repo.saveMap(path, doc);
  await repo.rebuildDerivedData();
  return { app, contents, repo, path, root: path.slice(0, path.lastIndexOf('/')) };
}

test('a folder renamed without its map being told: every card opens again and no user word is lost', async () => {
  const s = await setup(), next = s.root.replace(/圖$/, '新名');
  const note = (await s.repo.readMap(s.path)).nodes[1].path;
  s.contents.set(note, `${s.contents.get(note)}\n使用者寫的一句。\n`);
  await s.app.vault.rename(s.app.vault.getAbstractFileByPath(s.root), next);
  await start(s.repo);
  const map = await s.repo.readMap(`${next}/Map.md`);
  for (const node of map.nodes) {
    assert.ok(node.path.startsWith(`${next}/Notes/`) && s.contents.has(node.path), node.path);
    assert.ok(!s.contents.get(node.path).includes(`${s.root}/`), `${node.path} still names the old folder`);
  }
  assert.match(s.contents.get(map.nodes[1].path), /使用者寫的一句。/);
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
