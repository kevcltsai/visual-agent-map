// A note of a topic tied to an annotated image lists the picture's file in Reference Links (a link, never an embed);
// the line follows the map's picture path, and a topic with no picture gets none.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./support.cjs');

const refs = text => {
  const block = /## (?:Reference Links|關聯連結)\n\n([\s\S]*?)\n<!-- visual-agent-map:references:end -->/.exec(text);
  return block ? block[1].split('\n').map(line => line.replace(/^- /, '')) : [];
};

async function setup(language) {
  const data = fixture(language);
  const mapPath = await data.repo.createMap('Pic');
  const map = await data.repo.readMap(mapPath);
  const a = await data.repo.createNote('Rib', 'model-a', map, mapPath, 'workspace');
  const b = await data.repo.createNote('Other', 'model-a', map, mapPath, 'workspace');
  map.nodes.push(a, b);
  map.canvasItems = [{ kind: 'annotated-image', id: 'g1', path: 'Pics/cuts.png', x: 0, y: 0, w: 10, h: 10, note: 'cuts',
    anchors: [{ id: 'a1', at: { kind: 'image-2d', x: 0.4, y: 0.2 }, note: 'back' }],
    relations: [{ kind: 'related', from: 'a1', to: a.id }] }];
  await data.repo.saveMap(mapPath, map);
  await data.repo.rebuildDerivedData();
  return { ...data, mapPath, a, b };
}

test('note image link: related topic lists the picture file, an unrelated one does not (zh-TW and English)', async () => {
  for (const [language, label] of [['zh-TW', '原圖：'], ['en', 'Image: ']]) {
    const h = await setup(language);
    assert.ok(refs(h.contents.get(h.a.path)).includes(`${label}[[Pics/cuts.png]]`), refs(h.contents.get(h.a.path)).join('\n'));
    assert.ok(!refs(h.contents.get(h.b.path)).some(l => l.startsWith(label)));
    assert.ok(!h.contents.get(h.a.path).includes('![['), 'never an embed');
  }
});

test('note image link: follows the picture path after the map moves it, and hand-written text is untouched', async () => {
  const h = await setup('zh-TW');
  const own = h.contents.get(h.a.path).replace('\n<!-- visual-agent-map:references:end -->', '\n<!-- visual-agent-map:references:end -->\n\nMY OWN LINE');
  h.contents.set(h.a.path, own);
  const map = await h.repo.readMap(h.mapPath);
  map.canvasItems[0].path = 'Moved/cuts2.png';
  await h.repo.saveMap(h.mapPath, map);
  await h.repo.rebuildDerivedData();
  const text = h.contents.get(h.a.path);
  assert.ok(refs(text).includes('原圖：[[Moved/cuts2.png]]'), refs(text).join('\n'));
  assert.ok(!text.includes('Pics/cuts.png'));
  assert.ok(text.includes('MY OWN LINE'));
});
