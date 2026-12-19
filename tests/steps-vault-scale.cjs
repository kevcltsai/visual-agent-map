// The work of an everyday action must not grow with the vault: each runs in a vault of 3 maps and one of 12, and opens the
// same number of VAM notes in both. An action that starts to go through every map's notes fails here.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian } = require('./support.cjs');
const { default: Plugin } = load('main.ts', { obsidian: { ...obsidian, Notice: class { setMessage() {} hide() {} } } });

async function vault(maps) {
  const { app, repo, contents, files } = fixture('en', { linkIndex: true });
  repo.settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'cur-model' };
  app.workspace = { getLeavesOfType: () => [], requestSaveLayout() {} };
  const all = [];
  for (let i = 0; i < maps; i++) {
    const path = await repo.createMap(`Map ${i}`), map = await repo.readMap(path);
    for (const name of ['One', 'Two', 'Three', 'Four']) {
      const node = await repo.createNote(`${name} of ${i}`, 'model-a', map, path, 'workspace');
      node.parentId = map.nodes[0]?.id ?? null;
      map.nodes.push(node);
    }
    await repo.saveMap(path, map);
    all.push({ path, map, root: repo.topicRoot(path) });
  }
  await repo.rebuildDerivedData('all');
  // The state after a start of Obsidian: every note was indexed and none was touched since.
  for (const file of files.values()) if (file.path.endsWith('.md')) file.stat = { ...file.stat, mtime: 1 };
  repo.linkIndex.indexed();
  const plugin = new Plugin();
  Object.assign(plugin, { app, repo, settings: repo.settings, registerEvent: () => {}, logs: { appendLog() {} }, saveData: async () => {} });
  plugin.views = () => [];
  let opened = [];
  for (const method of ['read', 'cachedRead', 'process']) {
    const original = app.vault[method].bind(app.vault);
    app.vault[method] = (file, ...rest) => {
      if (file.path.includes('/Notes/')) opened.push(file.path);
      if (method === 'process') repo.linkIndex.touch(file.path);
      return original(file, ...rest);
    };
  }
  return { app, repo, contents, files, plugin, first: all[0], count: async work => { opened = []; await work(); return opened; } };
}

const actions = {
  'a card is moved to another folder': async h => {
    const from = h.first.map.nodes[1].path;
    await h.repo.moveUnique(from, `${h.first.root}/Unassigned`);
  },
  'a topic is renamed': h => h.repo.renameTopic(h.first.path, 'Renamed'),
  'a card is renamed outside VAM': async h => {
    const from = h.first.map.nodes[1].path, to = from.replace('Two', 'Deux'), file = h.files.get(from);
    await h.app.vault.rename(file, to);
    await h.plugin.applyRenames([{ pair: [from, to], file, external: true }]);
  },
  'a map is duplicated': h => h.repo.duplicateMap(h.first.path, 'Copy'),
  'a map changes': async h => {
    await h.repo.updateMap(h.first.path, map => { map.nodes[2].parentId = map.nodes[1].id; });
    await h.plugin.rebuildDerivedData({ roots: [h.first.root] });
  },
  'a map file is deleted outside VAM': async h => {
    h.files.delete(h.first.path);
    h.contents.delete(h.first.path);
    const paths = await h.repo.notesLinkedToMaps([h.first.path]);
    await h.plugin.rebuildDerivedData({ roots: [], paths });
  }
};

for (const [name, action] of Object.entries(actions))
  test(`${name}: the notes opened do not grow with the vault`, async () => {
    const small = await vault(3), large = await vault(12);
    const few = await small.count(() => action(small)), many = await large.count(() => action(large));
    assert.ok(few.length > 0 && few.length < 60, `${few.length} notes opened`);
    assert.equal(many.length, few.length, [...new Set(many)].slice(0, 12).join('\n'));
  });
