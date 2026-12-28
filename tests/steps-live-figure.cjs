// A picture that can be tried out is three files: x.png in the note, x.dark.png and x.figure.js beside it. They must not come apart.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load, obsidian, withFigures } = require('./support.cjs');

const DIR = 'Agent Workspace/Mind Maps/光/Attachments';
/** A vault whose own renames and removals are told to VAM, as Obsidian tells them. */
async function vault() {
  const f = fixture('zh-TW'), { app, trashed } = f, handlers = {};
  await f.repo.createMap('光');
  await f.repo.folder(DIR);
  const add = async (name, text = name) => (await app.vault.createBinary(`${DIR}/${name}`, text)).path;
  for (const name of ['x.png', 'x.dark.png', 'x.figure.js']) await add(name);
  const has = name => !!app.vault.getAbstractFileByPath(name.includes('/') ? name : `${DIR}/${name}`);
  const tell = (name, ...of) => (handlers[name] ?? []).forEach(run => run(...of));
  const move = app.vault.rename;
  app.vault.on = (name, run) => { (handlers[name] ??= []).push(run); return {}; };
  app.vault.rename = async (file, to) => { const from = file.path; await move(file, to); tell('rename', app.vault.getAbstractFileByPath(to), from); };
  app.fileManager.trashFile = async file => { trashed.push(file.path); f.files.delete(file.path); f.contents.delete(file.path); tell('delete', file); };
  const errors = [];
  const { keepFigureFilesTogether } = load('experiences/live-figure/companions.ts', { obsidian: { ...obsidian, Notice: class { constructor(text) { errors.push(text); } } } }, { setTimeout: run => setTimeout(run, 5) });
  keepFigureFilesTogether({ app, registerEvent() {}, register() {} }, () => {});
  const settle = () => new Promise(done => setTimeout(done, 40));
  const file = name => app.vault.getAbstractFileByPath(`${DIR}/${name}`);
  return { ...f, add, has, settle, file, errors };
}

test('a figure renamed or moved takes its dark picture and its code along, also twice in a row', async () => {
  const { app, has, file, settle, errors } = await vault();
  await app.vault.rename(file('x.png'), `${DIR}/y.png`); await settle();
  assert.deepEqual(['y.png', 'y.dark.png', 'y.figure.js', 'x.dark.png', 'x.figure.js'].map(has), [true, true, true, false, false]);
  await app.vault.createFolder('Mine');
  await app.vault.rename(file('y.png'), `${DIR}/z.png`); await app.vault.rename(file('z.png'), 'Mine/z.png'); await settle();
  assert.deepEqual(['Mine/z.png', 'Mine/z.dark.png', 'Mine/z.figure.js', 'y.figure.js', 'z.figure.js'].map(has), [true, true, true, false, false]);
  assert.deepEqual(errors, []);
});

test('two figures that swap names keep their own code', async () => {
  const { app, add, file, settle, contents } = await vault();
  for (const name of ['b.png', 'b.dark.png', 'b.figure.js']) await add(name);
  await app.vault.rename(file('x.png'), `${DIR}/tmp.png`); await app.vault.rename(file('b.png'), `${DIR}/x.png`); await app.vault.rename(file('tmp.png'), `${DIR}/b.png`); await settle();
  assert.equal(contents.get(`${DIR}/x.figure.js`), 'b.figure.js'); assert.equal(contents.get(`${DIR}/b.figure.js`), 'x.figure.js');
});

test('code left behind under the new name does not run in the renamed figure', async () => {
  const { app, add, file, settle, contents, trashed } = await vault();
  await add('y.figure.js', 'of a picture long gone');
  await app.vault.rename(file('x.png'), `${DIR}/y.png`); await settle();
  assert.equal(contents.get(`${DIR}/y.figure.js`), 'x.figure.js');
  assert.deepEqual([...trashed], [`${DIR}/y.figure.js`]);
});

test('a picture of the user with such a name is never thrown away: the figure is an ordinary picture until it is called something else', async () => {
  const { app, add, has, file, settle, trashed } = await vault();
  await add('cat.dark.png');
  await app.vault.rename(file('x.png'), `${DIR}/cat.png`); await settle();
  assert.deepEqual([has('cat.dark.png'), has('cat.figure.js'), has('x.figure.js'), has('x.dark.png'), trashed], [true, false, true, true, []]);
  await app.vault.rename(file('cat.png'), `${DIR}/x.png`); await settle();
  assert.deepEqual([has('x.figure.js'), has('x.dark.png'), has('cat.dark.png')], [true, true, true]);
  await app.vault.rename(file('x.png'), `${DIR}/cat.png`); await settle();
  await app.vault.rename(file('cat.png'), `${DIR}/dog.png`); await settle();
  assert.deepEqual([has('dog.figure.js'), has('dog.dark.png'), has('x.figure.js'), has('cat.dark.png'), trashed], [true, true, false, true, []]);
});

test('a name that only changes its capitals keeps the code; one that cannot follow does not hold up the next', async () => {
  const { app, add, has, file, settle, errors, trashed } = await vault();
  await app.vault.rename(file('x.png'), `${DIR}/x.PNG`); await settle();
  assert.deepEqual([has('x.dark.png'), has('x.figure.js'), trashed], [true, true, []]);
  for (const name of ['y.png', 'y.figure.js']) await add(name);
  const move = app.vault.rename;
  app.vault.rename = async (one, to) => { if (one.path.endsWith('x.dark.png')) throw new Error('locked'); return move(one, to); };
  await app.vault.rename(file('x.PNG'), `${DIR}/a.png`); await app.vault.rename(file('y.png'), `${DIR}/b.png`); await settle();
  assert.deepEqual([has('b.figure.js'), errors.length], [true, 1]);
});

test('a figure that goes to the trash takes the other two along; one that is only replaced keeps them', async () => {
  const { app, has, add, file, settle, trashed } = await vault();
  await app.fileManager.trashFile(file('x.png')); await add('x.png', 'drawn anew'); await settle();
  assert.deepEqual([has('x.dark.png'), has('x.figure.js')], [true, true]);
  trashed.length = 0;
  await app.fileManager.trashFile(file('x.png')); await settle();
  assert.deepEqual([...trashed].sort(), ['x.dark.png', 'x.figure.js', 'x.png'].map(name => `${DIR}/${name}`));
});

test('ordinary files are left alone: a picture without code, and a note or a jpg of the same name', async () => {
  const { app, add, has, file, settle, trashed } = await vault();
  await add('cat.png'); await add('cat.dark.png'); await add('x.md'); await add('x.jpg');
  await app.vault.rename(file('cat.png'), `${DIR}/dog.png`); await app.vault.rename(file('x.md'), `${DIR}/note.md`); await app.fileManager.trashFile(file('x.jpg')); await settle();
  assert.deepEqual(['cat.dark.png', 'x.dark.png', 'x.figure.js'].map(has), [true, true, true]);
  assert.deepEqual([...trashed], [`${DIR}/x.jpg`]);
});

test('in this version nothing of it is switched on: no picture gets a button, no code is looked for and no file follows another', async () => {
  const register = () => {
    const asked = [], told = name => () => { asked.push(name); return {}; };
    const plugin = { app: { workspace: { on: told('theme') }, vault: { on: told('files') } }, registerEvent() {}, register() {}, registerMarkdownPostProcessor: told('note'), registerEditorExtension: told('editor') };
    load('experiences/live-figure/register.ts', { obsidian, '@codemirror/view': { ViewPlugin: { define: () => ({}) } } }, {}, { external: ['obsidian', '@codemirror/view', 'node:*'] }).registerLiveFigures(plugin);
    return [...new Set(asked)].sort();
  };
  assert.deepEqual(await withFigures(register), ['editor', 'files', 'note', 'theme'], 'switched on it is all there');
  assert.deepEqual(register(), []);
  const { app } = await vault(), beside = () => load('core/live-figure-files.ts', { obsidian }).figureBeside(app.vault, `${DIR}/x.png`);
  assert.equal(beside(), null);
  assert.equal((await withFigures(beside)).code.name, 'x.figure.js');
});
