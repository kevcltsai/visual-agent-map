// A map file that is cut off, emptied or mixed up can be put back from the copy VAM keeps: also the cards that have no note.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { MapSpares } = load('core/map-spares.ts');
const { isWholeMap } = load('core/whole-map.ts', { obsidian: require('./support.cjs').obsidian });

const PATH = 'VAM/Topics/Tea/Map.md';
const look = (mtime, size = 1) => ({ mtime, size });
/** 60 cards, three levels; only every fifth has a note file, the others live in the map file alone. */
const mapOf = (change = {}) => ({
  version: 1, id: 'tea', title: '茶', viewport: { x: 0, y: 0, zoom: 1 },
  nodes: Array.from({ length: 60 }, (_, i) => ({
    id: `n${i}`, path: `VAM/Topics/Tea/Notes/卡 ${i}.md`, parentId: i === 0 ? null : `n${Math.floor((i - 1) / 4)}`, x: i, y: i,
    ...(i % 5 ? { title: `卡 ${i}`, summary: `第 ${i} 張的摘要，"引號" 和 \`\`\` 都有` } : {})
  })),
  ...change
});
const fileOf = map => `---\nvisual-agent-map: true\n---\n\n# ${map.title}\n\n說明\n\n\`\`\`agent-map\n${JSON.stringify(map, null, 2)}\n\`\`\`\n`;
function disk() {
  const files = new Map(), dirs = new Set(), fault = {};
  return {
    files, fault,
    exists: async p => files.has(p) || dirs.has(p),
    mkdir: async p => { dirs.add(p); },
    read: async p => { if (!files.has(p)) throw new Error('ENOENT'); return files.get(p); },
    write: async (p, text) => { if (fault.cut) { files.set(p, text.slice(0, fault.cut)); throw new Error('crash'); } files.set(p, text); },
    rename: async (a, b) => { if (files.has(b)) throw new Error('exists'); files.set(b, files.get(a)); files.delete(a); },
    remove: async p => { files.delete(p); },
    list: async () => ({ files: [...files.keys()] })
  };
}
const keeper = (adapter, now) => new MapSpares(adapter, 'plugin/map-spares', isWholeMap, now);
const newest = async (adapter, path = PATH) => { const again = keeper(adapter); await again.load(); return (await again.find(path))?.content ?? null; };

test('cut off at any place, emptied or mixed up: the file is not a whole map, and the copy gives back every byte', async () => {
  const text = fileOf(mapOf()), adapter = disk(), spares = keeper(adapter);
  await spares.save(PATH, text, look(1));
  const damaged = ['', '\0'.repeat(text.length), text.replace('visual-agent-map: true', 'visual-agent-map'), text.replace('"nodes": [', '<<<<<<< ours\n"nodes": ['), text.replace(/```agent-map[\s\S]*/, '')];
  for (let at = 0; at < text.lastIndexOf('\n```'); at += 7) damaged.push(text.slice(0, at));
  for (const bad of damaged) {
    assert.equal(isWholeMap(bad), false, `taken for whole: ${bad.slice(-40)}`);
    assert.equal(await spares.save(PATH, bad, look(2)), false);
  }
  const back = await newest(adapter);
  assert.equal(back, text);
  const { nodes } = JSON.parse(back.match(/```agent-map\s*\n([\s\S]*?)\n```\n$/)[1]);
  const bare = nodes.filter(node => node.title);
  assert.equal(bare.length, 48);
  assert.deepEqual(bare.map(({ id, title, summary, parentId }) => [id, title, summary, parentId]), mapOf().nodes.filter(node => node.title).map(({ id, title, summary, parentId }) => [id, title, summary, parentId]));
});

test('a crash while the copy itself is written leaves the copy before it', async () => {
  const first = fileOf(mapOf()), second = fileOf(mapOf({ title: '茶二' }));
  const whole = JSON.stringify({ version: 1, path: PATH, content: second }).length;
  for (const cut of [1, 200, Math.floor(whole / 2), whole - 1]) {
    const adapter = disk(), spares = keeper(adapter);
    await spares.save(PATH, first, look(1));
    adapter.fault.cut = cut;
    await assert.rejects(spares.save(PATH, second, look(2)));
    const again = keeper(adapter); await again.load();
    assert.equal(again.fresh(PATH, look(2)), false, 'a cut off copy does not count as one');
    assert.equal(adapter.files.size, 1);
    assert.equal(await newest(adapter), first);
    adapter.fault.cut = 0;
    assert.equal(await spares.save(PATH, second, look(2)), true, 'the next try keeps it');
    assert.equal(await newest(adapter), second);
  }
});

test('two copies a map, none for a pan or zoom, and a map that did not change needs none after a restart', async () => {
  let clock = 1000;
  const adapter = disk(), spares = keeper(adapter, () => clock);
  for (let i = 1; i <= 5; i++) await spares.save(PATH, fileOf(mapOf({ title: `茶 ${i}` })), look(i));
  assert.equal(adapter.files.size, 2);
  assert.equal(await newest(adapter), fileOf(mapOf({ title: '茶 5' })), 'the newest, also when the clock stands still');
  assert.equal(await spares.save(PATH, fileOf(mapOf({ title: '茶 5', viewport: { x: 90, y: -4, zoom: 0.5 } })), look(6)), false);
  const again = keeper(adapter); await again.load();
  assert.ok(again.has(PATH) && again.fresh(PATH, look(5)) && !again.fresh(PATH, look(7)));
  assert.equal(again.has('Other/Map.md'), false);
});

test('a renamed map keeps its copies; a map gone for a month loses them, one that is there never', async () => {
  let clock = 0;
  const adapter = disk(), spares = keeper(adapter, () => clock), text = fileOf(mapOf());
  await spares.save(PATH, text, look(1));
  await spares.save('B/Map.md', text, look(1));
  await spares.moved(PATH, 'VAM/Topics/綠茶/Map.md');
  assert.equal(await newest(adapter), null);
  assert.equal(await newest(adapter, 'VAM/Topics/綠茶/Map.md'), text);
  const day = 86_400_000, start = async (at, paths) => { clock = at * day; const again = keeper(adapter, () => clock); await again.load(); await again.forgetGone(paths); return again; };
  const both = ['B/Map.md', 'VAM/Topics/綠茶/Map.md'];
  await start(90, ['B/Map.md']);
  assert.equal(await newest(adapter, both[1]), text, 'not changed for long, and only missing at one start');
  await start(119, both); await start(121, ['B/Map.md']); await start(150, ['B/Map.md']);
  assert.equal(await newest(adapter, both[1]), text, 'it was back in between');
  const last = await start(152, ['B/Map.md']);
  assert.equal(await newest(adapter, 'B/Map.md'), text);
  assert.equal(await newest(adapter, both[1]), null);
  assert.equal(adapter.files.size, 1);
  assert.ok(await last.keepDamaged('x') && await last.keepDamaged('y'), 'two in the same moment');
  await start(181, both); assert.equal(adapter.files.size, 3);
  await start(183, both); assert.equal(adapter.files.size, 1);
});

test('the last copy with the data of the cards stays while newer ones have none, is found for the map, and goes along with a new name', async () => {
  const { withCardBlock } = load('core/card-data.ts', { obsidian: require('./support.cjs').obsidian });
  const { holdsCards } = load('core/whole-map.ts', { obsidian: require('./support.cjs').obsidian });
  const adapter = disk(); let time = 1000;
  const start = async () => { const spares = new MapSpares(adapter, 'plugin/map-spares', isWholeMap, () => time++, holdsCards); await spares.load(); return spares; };
  const titled = title => fileOf(mapOf({ title })), full = withCardBlock(titled('有資料')).replace('agent-map-cards 1\n', 'agent-map-cards 1\n{"id":"n1","props":{"status":" idea"}}\n');
  let spares = await start();
  assert.equal(await spares.findCards(PATH), null);
  await spares.save(PATH, full, look(1));
  for (let i = 2; i < 6; i++) { await spares.save(PATH, titled(`舊格式 ${i}`), look(i)); spares = await start(); }
  assert.equal((await spares.findCards(PATH)).content, full);
  assert.equal((await spares.find(PATH)).content, titled('舊格式 5'), 'a damaged map still gets its newest copy');
  assert.equal([...adapter.files.keys()].filter(name => name.endsWith('.json')).length, 3);
  await spares.moved(PATH, 'VAM/Topics/Coffee/Map.md'); spares = await start();
  assert.equal(await spares.findCards(PATH), null); assert.equal((await spares.findCards('VAM/Topics/Coffee/Map.md')).content, full);
});
