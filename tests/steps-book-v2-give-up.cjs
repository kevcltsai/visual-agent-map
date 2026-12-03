// Owner 2026-12-04: picture books are back on the old engine. A book the retired v2 engine made (bookPipeline.v === 2, or its
// Notes/book-data.json sidecar) is never written by the old engine; "Give up" drops the v2 key and moves the sidecar to Archive/.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const support = require('./support.cjs');
const { loadSource } = require('./support-replay.cjs');

const M = loadSource(`
export { isV2Book, v2BookSidecarPath, readBookPipeline } from "./core/book-pipeline/model";
export { giveUpV2Book } from "./experiences/visual-map/book-v2";
`, { obsidian: support.obsidian });

test('v2 book: the key alone, the sidecar alone or both mark it; a v1 or plain map is not one', () => {
  assert.equal(M.v2BookSidecarPath('Agent Workspace/Topics/AI/Map.md'), 'Agent Workspace/Topics/AI/Notes/book-data.json');
  assert.equal(M.isV2Book({ bookPipeline: { v: 2 } }, false), true, 'key only');
  assert.equal(M.isV2Book({}, true), true, 'sidecar only');
  assert.equal(M.isV2Book({ bookPipeline: { v: 1 } }, false), false, 'v1 untouched');
  assert.equal(M.isV2Book({}, false), false, 'plain map');
  // readBookPipeline keeps its meaning: a v2 key still reads as unusable.
  assert.equal(M.readBookPipeline({ bookPipeline: { v: 2 } }).kind, 'unusable');
});

const NOTE = '---\nagent-map-node: true\nbook-reader: 大學生\nbook-goal: 理解\n---\n\n> [!vam-book] 計畫\n> 內容\n\n正文一段。\n';

async function setup({ key, sidecar }) {
  const { app, contents, repo } = support.fixture();
  const mapPath = await repo.createMap('AI與哲學');
  const folder = mapPath.split('/').slice(0, -1).join('/');
  await repo.folder(`${folder}/Notes`);
  await app.vault.create(`${folder}/Notes/第一章.md`, NOTE);
  if (key) await repo.updateMap(mapPath, map => { map.bookPipeline = key; });
  if (sidecar) await app.vault.create(`${folder}/Notes/book-data.json`, '{"bible":{}}');
  const ports = {
    readMap: p => repo.readMap(p),
    updateMap: (p, change) => repo.updateMap(p, change),
    exists: p => !!app.vault.getAbstractFileByPath(p),
    folder: p => repo.folder(p),
    rename: async (from, to) => app.vault.rename(app.vault.getAbstractFileByPath(from), to),
    now: () => new Date('2026-12-04T01:02:03.456Z')
  };
  return { app, contents, repo, mapPath, folder, ports };
}
const others = (contents, skip) => new Map([...contents].filter(([p]) => !skip.includes(p)));

test('give up a v2 book: the v2 key goes, the sidecar moves to Archive/ (not deleted), every note keeps its bytes', async () => {
  const { contents, repo, mapPath, folder, ports, app } = await setup({ key: { v: 2, phase: 'writing' }, sidecar: true });
  const sidecar = `${folder}/Notes/book-data.json`;
  const before = others(contents, [mapPath, sidecar]);
  await M.giveUpV2Book(ports, mapPath);
  assert.equal((await repo.readMap(mapPath)).bookPipeline, undefined);
  assert.ok(!app.vault.getAbstractFileByPath(sidecar));
  const archived = `${folder}/Archive/book-data-v2-20261204-010203.json`;
  assert.equal(contents.get(archived), '{"bible":{}}');
  assert.deepEqual(others(contents, [mapPath, archived]), before);
  assert.equal(contents.get(`${folder}/Notes/第一章.md`), NOTE);
});

test('give up a sidecar-only v2 book: Map.md is not rewritten; a second sidecar archived the same second gets its own name', async () => {
  const { contents, mapPath, folder, ports, app } = await setup({ sidecar: true });
  const map = contents.get(mapPath);
  await M.giveUpV2Book(ports, mapPath);
  assert.equal(contents.get(mapPath), map);
  await app.vault.create(`${folder}/Notes/book-data.json`, '{"again":1}');
  await M.giveUpV2Book(ports, mapPath);
  assert.equal(contents.get(`${folder}/Archive/book-data-v2-20261204-010203-2.json`), '{"again":1}');
  assert.equal(contents.get(`${folder}/Notes/第一章.md`), NOTE);
});

test('give up never touches a v1 book: its key and Map.md bytes stay', async () => {
  const { contents, mapPath, ports, repo } = await setup({ key: { v: 1, phase: 'writing' } });
  const map = contents.get(mapPath);
  await M.giveUpV2Book(ports, mapPath);
  assert.equal(contents.get(mapPath), map);
  assert.deepEqual(support.plain((await repo.readMap(mapPath)).bookPipeline), { v: 1, phase: 'writing' });
});
