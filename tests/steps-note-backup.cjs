// The earlier versions of notes: a byte copy in a folder Obsidian does not show, found again by its card; and the one move of those that
// versions up to 0.40.0 put among the user's notes. On a real folder, so that a rename is a rename.
const { after, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const S = require('./support.cjs');

class TFile { constructor(at) { this.path = at; this.name = at.split('/').pop(); this.extension = this.name.split('.').pop(); } }
class TFolder { constructor(at) { this.path = at; this.name = at.split('/').pop(); this.children = []; } }
class FileSystemAdapter {
  constructor(root) { this.root = root; this.fail = () => {}; }
  getFullPath(at) { return path.join(this.root, at); }
  async exists(at) { return fs.existsSync(this.getFullPath(at)); }
  async mkdir(at) { fs.mkdirSync(this.getFullPath(at), { recursive: true }); }
  async list(at) {
    const all = fs.readdirSync(this.getFullPath(at), { withFileTypes: true });
    const named = kind => all.filter(kind).map(item => `${at}/${item.name}`);
    return { files: named(item => item.isFile()), folders: named(item => item.isDirectory()) };
  }
  async read(at) { this.fail('read', at); return fs.readFileSync(this.getFullPath(at), 'utf8'); }
  async readBinary(at) { this.fail('readBinary', at); const b = fs.readFileSync(this.getFullPath(at)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); }
  async write(at, text) { this.fail('write', at); fs.writeFileSync(this.getFullPath(at), text); }
  async remove(at) { fs.unlinkSync(this.getFullPath(at)); }
  async rmdir(at, recursive) { assert.equal(recursive, false, 'never a folder with something in it'); fs.rmdirSync(this.getFullPath(at)); }
}
const obsidian = { TFile, TFolder, FileSystemAdapter };
const { NoteBackups } = S.load('experiences/visual-map/note-backup.ts', { obsidian });
const { moveOldBackups, whenLinksRead } = S.load('experiences/visual-map/note-backup-move.ts', { obsidian });
const F = S.load('core/note-backup-files.ts', { obsidian });
global.window ??= { setTimeout };

const card = (node, body = 'text', topic = 't1') => `---\nagent-map-node: true\ntopic-id: ${topic}\nnode-id: ${node}\n---\n${body}`;
/** Values made in another realm compare by their text. */
const plain = value => JSON.parse(JSON.stringify(value));
const OLD = 'Styles/Backups/Notes';

/** A vault on disk: the files Obsidian lists are read again at each question, as its file watcher would do. */
function vaultWith(files, { links = {}, open = [] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-backup-'));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (at, text) => { fs.mkdirSync(path.dirname(path.join(root, at)), { recursive: true }); fs.writeFileSync(path.join(root, at), text); };
  for (const [at, text] of Object.entries(files)) put(at, text);
  const adapter = new FileSystemAdapter(root);
  const walk = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).filter(item => !item.name.startsWith('.')).map(item => {
    const at = dir ? `${dir}/${item.name}` : item.name;
    return item.isDirectory() ? Object.assign(new TFolder(at), { children: walk(at) }) : new TFile(at);
  });
  const flat = list => list.flatMap(item => (item instanceof TFolder ? [item, ...flat(item.children)] : [item]));
  const vault = {
    adapter, configDir: '.obsidian',
    getFiles: () => flat(walk('')).filter(item => item instanceof TFile),
    getMarkdownFiles: () => vault.getFiles().filter(file => file.extension === 'md'),
    getAbstractFileByPath: at => flat(walk('')).find(item => item.path === at) ?? null
  };
  const properties = file => {
    const text = fs.readFileSync(path.join(root, file.path), 'utf8');
    const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1];
    return front ? Object.fromEntries(front.split('\n').map(line => line.split(': ')).map(([k, v]) => [k, v?.startsWith('[') ? JSON.parse(v) : v])) : undefined;
  };
  const app = {
    vault,
    metadataCache: { getFileCache: file => ({ frontmatter: properties(file) }), resolvedLinks: links },
    workspace: { iterateAllLeaves: each => open.forEach(file => each({ getViewState: () => ({ state: { file } }) })) }
  };
  const backups = new NoteBackups({ app, noteStyles: { folder: () => 'Styles' } });
  const move = (stopped = () => false) => moveOldBackups(app, backups, 'Styles', stopped);
  const all = (dir = '') => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(item => (item.isDirectory() ? all(path.join(dir, item.name)) : [path.join(dir, item.name)])).sort();
  const text = at => fs.readFileSync(path.join(root, at), 'utf8');
  return { root, app, vault, adapter, backups, move, all, text, put };
}

test('a backup is an exact copy in a folder whose name starts with a dot, one folder per card', async () => {
  const { backups, vault, text } = vaultWith({ 'M/Notes/Ch1.md': card('c1') });
  const saved = await backups.save('M/Notes/Ch1.md', card('c1', 'body ==a==%%note%%\r\n'));
  assert.equal(saved.ok, true);
  assert.match(saved.path, /^\.visual-agent-map\/note-backups\/t1 c1\/Ch1 \d{4}-\d\d-\d\d \d{6}\.md$/);
  assert.equal(text(saved.path), card('c1', 'body ==a==%%note%%\r\n'));
  assert.deepEqual(vault.getFiles().map(file => file.path), ['M/Notes/Ch1.md'], 'Obsidian lists none of it');
  const map = await backups.save('M/Map.md', '---\nagent-map: true\n---\n');
  assert.match(map.path, /^\.visual-agent-map\/note-backups\/other\/Map /);
});

test('a failing disk answers { ok: false } and never throws; cards saved at the same moment are all saved', async () => {
  const { backups, adapter, text } = vaultWith({});
  adapter.fail = what => { if (what === 'write') throw new Error('disk'); };
  assert.equal((await backups.save('M/a.md', card('a'))).ok, false);
  adapter.fail = () => {};
  const saved = await Promise.all([1, 2, 3, 4].map(n => backups.save('M/same.md', card('c1', `body ${n}`))));
  assert.equal(new Set(saved.map(item => item.path)).size, 4);
  assert.deepEqual(saved.map(item => text(item.path)), [1, 2, 3, 4].map(n => card('c1', `body ${n}`)));
});

test('a card\'s versions are found by the card they say they are, in the new place and the old one, the newest first', async () => {
  const kept = '.visual-agent-map/note-backups/t1 c7';
  const { backups } = vaultWith({
    'M/Notes/new name.md': card('c7'), 'M/Notes/none.md': card('c8'), 'M/plain.md': 'x',
    [`${kept}/old name 2026-02-01 100000.md`]: card('c7', '2'),
    [`${kept}/old name 2026-02-01 100000 (2).md`]: card('c7', '2b'),
    [`${OLD}/older 2026-01-01 100000.md`]: card('c7', '1'),
    [`${OLD}/other map 2026-05-01 100000.md`]: card('c7', 'x', 't2'),
    [`${OLD}/x 2026-05-01 100000.md`]: 'no card'
  });
  await backups.load();
  assert.deepEqual(plain((await backups.of('M/Notes/new name.md')).map(item => item.path)), [
    `${kept}/old name 2026-02-01 100000 (2).md`, `${kept}/old name 2026-02-01 100000.md`, `${OLD}/older 2026-01-01 100000.md`
  ]);
  assert.deepEqual(['M/Notes/new name.md', 'M/Notes/none.md', 'M/plain.md', 'gone.md'].map(at => backups.has(at)), [true, false, false, false]);
  assert.equal((await backups.all()).length, 5);
  assert.equal((await backups.beside(`${OLD}/x 2026-05-01 100000.md`)).map(item => item.title).join(), 'x');
  assert.equal((await backups.beside(`${OLD}/older 2026-01-01 100000.md`)).length, 3);
});

test('the move takes every backup out of sight byte for byte, and a place kept from before still leads to it', async () => {
  const files = { 'M/Notes/a.md': card('a') };
  for (let i = 0; i < 60; i++) files[`${OLD}/note ${i} 2026-01-${String(1 + (i % 28)).padStart(2, '0')} 1000${String(i).padStart(2, '0')}.md`] = i % 5 ? card(`c${i % 7}`, `body ${i} é\r\n`) : `plain ${i}`;
  const { backups, move, vault, all, text } = vaultWith(files);
  assert.deepEqual(plain(await move()), { moved: 60, kept: 0, failed: 0 });
  assert.deepEqual(vault.getFiles().map(file => file.path), ['M/Notes/a.md']);
  assert.equal(vault.getAbstractFileByPath('Styles/Backups'), null, 'the empty folders go');
  for (const [at, body] of Object.entries(files)) if (at.startsWith(OLD)) assert.equal(text(await backups.find(at)), body);
  assert.equal(all().length, 61);
  assert.deepEqual(plain(await move()), { moved: 0, kept: 0, failed: 0 });
});

test('every folder spelling is moved; the user\'s own files, folders and other backup folders stay', async () => {
  const mine = {
    [`${OLD}/my own note.md`]: 'mine', [`${OLD}/sub/deep 2026-01-01 100000.md`]: 'mine', [`${OLD}/photo 2026-01-01 100000.png`]: 'mine',
    'Styles/Backups/My style 2026-01-01 100000.md': 'a part', 'M/備份/筆記/x 2026-01-01 100000.md': 'mine', [`${OLD}/bad 2026-13-41 100000.md`]: 'mine'
  };
  const { move, all } = vaultWith({ ...mine, [`${OLD}/a 2026-01-01 100000.md`]: 'x', 'Styles/備份/筆記/b 2026-01-01 100000.md': 'y' });
  assert.equal((await move()).moved, 2);
  assert.deepEqual(all().filter(at => !at.startsWith('.')), Object.keys(mine).sort());
});

test('a backup the user links to, bookmarked, put in a canvas, named as a source or has open stays where it is', async () => {
  const at = name => `${OLD}/${name} 2026-01-01 100000.md`;
  const names = ['linked', 'marked', 'canvas', 'source', 'open', 'free', 'free2'];
  const { move, vault } = vaultWith({
    ...Object.fromEntries(names.map(name => [at(name), name])),
    'mine.md': `---\nsource-notes: ["${at('source')}"]\n---\n[[linked]]`,
    'board.canvas': JSON.stringify({ nodes: [{ file: at('canvas') }] }),
    '.obsidian/bookmarks.json': JSON.stringify({ items: [{ path: at('marked') }] })
  }, { links: { 'mine.md': { [at('linked')]: 1 }, [at('free')]: { [at('free2')]: 1 } }, open: [at('open')] });
  assert.deepEqual(plain(await move()), { moved: 2, kept: 5, failed: 0 });
  assert.deepEqual(vault.getFiles().map(file => file.path).filter(p => p.startsWith(OLD)).sort(), names.slice(0, 5).map(at).sort());
});

test('stopped halfway, every file is at one place or the other, and the next start goes on', async () => {
  const files = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`${OLD}/n${i} 2026-01-01 100000.md`, card(`c${i}`, `b${i}`)]));
  const { move, all, backups } = vaultWith(files);
  let asked = 0;
  assert.equal((await move(() => ++asked > 1)).moved, 100);
  assert.equal(all().length, 250);
  assert.equal((await backups.all()).length, 250, 'all are found meanwhile');
  assert.equal((await move()).moved, 150);
  assert.equal(all().length, 250);
});

test('a file that cannot be moved stays and is tried again; one changed meanwhile goes back; a taken name is never written over', async () => {
  const at = name => `${OLD}/${name} 2026-01-01 100000.md`;
  const { move, adapter, all, text, root } = vaultWith({
    [at('ok')]: 'ok', [at('bad')]: 'bad', [at('typed')]: 'before',
    [at('twin')]: 'visible', ['.visual-agent-map/note-backups/other/twin 2026-01-01 100000.md']: 'hidden'
  });
  adapter.fail = (what, file) => {
    if (what !== 'readBinary') return;
    if (file === at('bad')) throw new Error('EACCES');
    if (file.startsWith('.visual') && file.includes('typed')) fs.writeFileSync(path.join(root, file), 'typed since');
  };
  const first = await move();
  assert.deepEqual([first.moved, first.failed, first.why], [2, 2, 'EACCES']);
  assert.equal(text(at('bad')), 'bad');
  assert.equal(text(at('typed')), 'typed since');
  assert.equal(text('.visual-agent-map/note-backups/other/twin 2026-01-01 100000.md'), 'hidden');
  assert.equal(text('.visual-agent-map/note-backups/other/twin 2026-01-01 100000 (2).md'), 'visible');
  adapter.fail = () => {};
  assert.equal((await move()).moved, 2);
  assert.equal(all().length, 5);
});

test('the move waits until Obsidian has read the links of every note', () => {
  const links = { 'a.md': {} };
  let heard = null;
  const app = { vault: { getMarkdownFiles: () => [new TFile('a.md'), new TFile('b.md')] }, metadataCache: { resolvedLinks: links, on: (_, run) => (heard = run), offref: () => (heard = null) } };
  let ran = 0;
  whenLinksRead(app, () => {}, () => ran++);
  heard();
  assert.equal(ran, 0);
  links['b.md'] = {};
  heard();
  assert.equal(ran, 1);
  assert.equal(heard, null);
});

test('a version\'s name gives its note and time back; a name VAM did not make gives nothing', () => {
  assert.equal(F.versionAt('x/A 2025-01-01 000000 2026-02-03 040506 (2).md').title, 'A 2025-01-01 000000');
  assert.equal(F.versionAt('x/2026-02-03 040506.md'), null);
  assert.equal(F.versionAt('x/A 2026-02-30 040506.md'), null);
  assert.match(F.backupFolderOf('---\ntopic-id: "../../x"\nnode-id: a/b\n---\n'), /^\.visual-agent-map\/note-backups\/\w+ \w+$/);
});

test('with Obsidian Sync connected the move asks first; without it, or not connected, it does not', async () => {
  const { obsidianSyncs } = S.load('experiences/visual-map/note-backup-ask.ts', { obsidian });
  const app = sync => ({ internalPlugins: { getEnabledPluginById: id => (id === 'sync' ? sync : null) } });
  const go = () => false;
  assert.equal(await obsidianSyncs({}, go), false);
  assert.equal(await obsidianSyncs(app(null), go), false, 'Sync is turned off');
  assert.equal(await obsidianSyncs(app({ initialized: true, getRemoteVaultId: () => null }), go), false);
  assert.equal(await obsidianSyncs(app({ initialized: true, getRemoteVaultId: () => 'v' }), go), true);
  assert.equal(await obsidianSyncs(app({ initialized: true }), go), true, 'it cannot be told: ask');
  const late = { initialized: false, getRemoteVaultId: () => late.vault ?? null };
  setTimeout(() => Object.assign(late, { initialized: true, vault: 'v' }), 50);
  assert.equal(await obsidianSyncs(app(late), go), true, 'Sync says which vault it has a moment after the start');
});

test('the question about the move: nothing moves before the answer, and "leave them there" is kept', async () => {
  const { startNoteUpkeep } = S.load('experiences/visual-map/note-upkeep.ts', { obsidian: { ...S.obsidian, ...obsidian } });
  const { app, backups, all } = vaultWith({ [`${OLD}/A 2026-01-02 030405.md`]: card('a') });
  const old = () => all().filter(at => at.startsWith('Styles')).length;
  let buttons = [], asked = 0;
  class Notice { constructor(content) { asked++; buttons = content.buttons ?? []; } hide() {} }
  const createFragment = fill => {
    const made = { buttons: [] };
    fill({ createSpan: () => ({}), createEl: (_, { text }) => ({ addEventListener: (_, press) => made.buttons.push({ text, press }) }) });
    return made;
  };
  const { askToMoveBackups } = S.load('experiences/visual-map/note-backup-ask.ts', { obsidian: { ...S.obsidian, ...obsidian, Notice } }, { createFragment });
  const plugin = { app, settings: {}, saveSettings: async () => {}, register: () => {} };
  let moved = 0;
  askToMoveBackups(plugin, () => moved++);
  assert.equal(asked, 1);
  assert.equal(buttons.length, 2);
  buttons[1].press();
  assert.deepEqual([plugin.settings.oldVersionsStay, moved], [true, 0]);
  buttons[0].press();
  assert.equal(moved, 1);
  // From the start: chosen "leave them there", nothing is asked and nothing moves.
  let done;
  const ended = new Promise(resolve => (done = resolve));
  app.internalPlugins = { getEnabledPluginById: () => ({ initialized: true, getRemoteVaultId: () => 'v' }) };
  app.metadataCache.resolvedLinks = { [`${OLD}/A 2026-01-02 030405.md`]: {} };
  app.workspace.onLayoutReady = run => run();
  startNoteUpkeep({
    app, noteBackups: backups, logs: { appendLog: (_, text) => done(text) }, ready: Promise.resolve(), noteStyles: { folder: () => 'Styles' }, register: () => {}, registerView: () => {},
    settings: { oldVersionsStay: true, get noteTagsRepaired() { done('through'); return true; } }
  });
  assert.equal(await ended, 'through');
  assert.equal(old(), 1);
});
