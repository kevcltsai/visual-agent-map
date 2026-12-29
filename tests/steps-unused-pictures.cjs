// Pictures that nothing uses are listed; only what the user ticks goes to the trash.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load, obsidian, withFigures } = require('./support.cjs');
const dom = require('./support-dom.cjs');

async function vault() {
  const f = fixture('zh-TW');
  const { repo, app } = f;
  const mapPath = await repo.createMap('旅行');
  const root = mapPath.slice(0, -'/Map.md'.length);
  await repo.folder(`${root}/Attachments`);
  const picture = async (name, size, folder = `${root}/Attachments`) => {
    const file = await app.vault.createBinary(`${folder}/${name}`, '');
    file.stat.size = size;
    return file.path;
  };
  app.vault.getFiles = () => {
    const all = [], walk = folder => folder.children.forEach(item => (item.children ? walk(item) : all.push(item)));
    ['Agent Workspace', 'Mine'].map(name => app.vault.getAbstractFileByPath(name)).filter(Boolean).forEach(walk);
    return all;
  };
  await repo.folder('Mine');
  return { ...f, mapPath, root, picture };
}
const names = files => [...files].map(file => file.name);

test('a picture is listed only when nothing names it: a note, a canvas, a chat record or a map all count', async () => {
  const { repo, app, root, mapPath, picture } = await vault();
  const { unusedPictures } = load('experiences/visual-map/unused-pictures.ts', { obsidian });
  await picture('old.png', 10); await picture('older.webp', 90);
  for (const name of ['embed.png', 'my pic.png', '台南 圖.png', 'canvas.jpg', 'chat.png', 'on map.png', 'Case.PNG', 'a&b.png']) await picture(name, 5);
  await picture('mine.png', 5, 'Mine');
  await app.vault.create('Mine/a.md', '![[embed.png|300]] ![x](../Attachments/my%20pic.png) ![](%E5%8F%B0%E5%8D%97%20%E5%9C%96.png) ![[case.png]] <img src="a&amp;b.png">');
  await app.vault.create('Mine/b.canvas', `{"file":"${root}/Attachments/canvas.jpg"}`);
  await app.vault.create('Mine/c.jsonl', '{"image":"chat.png"}');
  await repo.updateMap(mapPath, map => { map.canvasItems = [{ id: 'i', kind: 'image', path: `${root}/Attachments/on map.png`, x: 0, y: 0, width: 10, height: 10 }]; });
  assert.deepEqual(names(await unusedPictures(repo)), ['older.webp', 'old.png'], 'largest first; a picture elsewhere is not touched');
});

test('a map file whose name the user changed, or that does not read, still keeps its pictures', async () => {
  const { repo, app, root, mapPath, picture, contents } = await vault();
  const { unusedPictures } = load('experiences/visual-map/unused-pictures.ts', { obsidian });
  await picture('kept.png', 5); await picture('gone.png', 5);
  contents.set(mapPath, `---\nvisual-agent-map: true\nnodes: 7\npicture: "${root}/Attachments/kept.png"\n---\n`);
  await app.vault.rename(app.vault.getAbstractFileByPath(mapPath), `${root}/我的.md`);
  assert.deepEqual(names(await unusedPictures(repo)), ['gone.png']);
});

test('a file that cannot be read stops the list: what it uses is unknown', async () => {
  const { repo, app, picture } = await vault();
  const { unusedPictures } = load('experiences/visual-map/unused-pictures.ts', { obsidian });
  await picture('x.png', 5); await app.vault.create('Mine/a.md', 'x');
  const read = app.vault.cachedRead;
  app.vault.cachedRead = async file => { if (file.path === 'Mine/a.md') throw new Error('locked'); return read(file); };
  await assert.rejects(unusedPictures(repo), /locked/);
});

test('the dark picture of a figure is never listed: it is in use while its picture is, and goes to the trash with it', async () => {
  const { repo, app, picture } = await vault();
  const { unusedPictures } = await withFigures(() => load('experiences/visual-map/unused-pictures.ts', { obsidian }));
  for (const name of ['used.png', 'used.dark.png', 'used.figure.js', 'old.png', 'old.dark.png', 'old.figure.js', 'cat.png', 'cat.dark.png', 'alone.dark.png', 'night.png', 'night.dark.png', 'night.figure.js']) await picture(name, 5);
  await app.vault.create('Mine/a.md', '![[used.png]] ![[cat.png]] ![[night.dark.png]]');
  assert.deepEqual(names(await unusedPictures(repo)).sort(), ['alone.dark.png', 'cat.dark.png', 'old.png']);
  // Off, as in this version: each is a picture of its own.
  assert.deepEqual(names(await load('experiences/visual-map/unused-pictures.ts', { obsidian }).unusedPictures(repo)).sort(), ['alone.dark.png', 'cat.dark.png', 'night.png', 'old.dark.png', 'old.png', 'used.dark.png']);
});

test('pictures nobody uses can be found: nothing is ticked at first; only the ticked pictures go to the trash, and one used meanwhile stays', async () => {
  const { repo, app, trashed, root, picture } = await vault();
  for (const name of ['a.png', 'b.png', 'c.png']) await picture(name, 2048);
  app.vault.getResourcePath = file => `app://${file.path}`;
  // As the real trash does: the file is gone from the vault afterwards.
  const trashFile = app.fileManager.trashFile;
  app.fileManager.trashFile = async file => { await trashFile(file); if (app.vault.getAbstractFileByPath(file.path)) await app.vault.delete(file); };
  const said = [], opened = [];
  const Modal = class extends dom.makeModal() { open() { opened.push(this); super.open(); } };
  const { MAINTENANCE } = load('ui/maintenance.ts', { obsidian: { ...obsidian, Modal, Notice: dom.makeNotice(said) } });
  const entry = MAINTENANCE.find(item => item.name === 'ui.command_unused_pictures');
  assert.ok(entry, 'the maintenance window offers it');
  let work;
  entry.run({ app, repo, mutate: run => (work = run()) });
  for (let i = 0; i < 100 && !opened.length; i++) await dom.tick();
  const modal = opened.at(-1);
  const boxes = dom.findAll(modal.contentEl, el => el.attrs.type === 'checkbox');
  const go = dom.findAll(modal.modalEl, el => el.tag === 'button').at(-1);
  assert.equal(boxes.length, 3);
  assert.ok(boxes.every(box => !box.checked)); assert.ok(go.disabled);
  assert.deepEqual([...trashed], [], 'opening the list removes nothing');
  for (const box of boxes.slice(0, 2)) { box.checked = true; box.change(); }
  assert.ok(!go.disabled); assert.match(go.text, /2/);
  await app.vault.create('Mine/now.md', '![[b.png]]');
  go.click(); await work;
  assert.deepEqual([...trashed], [`${root}/Attachments/a.png`]);
  assert.match(said.at(-1), /moved to trash: 1\. .*now: 1\./);
});
