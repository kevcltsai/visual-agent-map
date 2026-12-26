// The earlier versions of notes: a byte copy in a folder Obsidian does not show, found again by its card, and deleted when Obsidian is closed;
// and those that piled up before: moved once out of the user's notes, deleted only when the user says so. On a real folder, so that a rename is a rename.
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
  async remove(at) { this.fail('remove', at); fs.unlinkSync(this.getFullPath(at)); }
  async rmdir() { throw new Error('EISDIR'); } // as Obsidian 1.16 answers for every folder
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
function vaultWith(files, { links = {}, lost = {}, open = [] } = {}) {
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
    metadataCache: { getFileCache: file => ({ frontmatter: properties(file) }), resolvedLinks: links, unresolvedLinks: lost },
    workspace: { iterateAllLeaves: each => open.forEach(file => each({ getViewState: () => ({ state: { file } }) })) }
  };
  const kept = {}; // what this computer keeps beside the vault
  Object.assign(app, { loadLocalStorage: key => kept[key] ?? null, saveLocalStorage: (key, value) => (kept[key] = value) });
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
  assert.match(saved.path, /^\.visual-agent-map\/note-versions\/[0-9a-f]{8}-\d+\/t1 c1\/Ch1 \d{4}-\d\d-\d\d \d{6}\.md$/);
  assert.equal(text(saved.path), card('c1', 'body ==a==%%note%%\r\n'));
  assert.deepEqual(vault.getFiles().map(file => file.path), ['M/Notes/Ch1.md'], 'Obsidian lists none of it');
  const map = await backups.save('M/Map.md', '---\nagent-map: true\n---\n');
  assert.match(map.path, /^\.visual-agent-map\/note-versions\/[0-9a-f]{8}-\d+\/other\/Map /);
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
  assert.match(F.cardFolderOf('---\ntopic-id: "../../x"\nnode-id: a/b\n---\n'), /^\w+ \w+$/);
});

test('whether Obsidian Sync is connected: when that cannot be told, yes', async () => {
  const { obsidianSyncs } = S.load('experiences/visual-map/note-backup-ask.ts', { obsidian });
  const app = sync => ({ internalPlugins: { getEnabledPluginById: id => (id === 'sync' ? sync : null) } });
  const go = () => false;
  assert.equal(await obsidianSyncs({}, go), false);
  assert.equal(await obsidianSyncs(app(null), go), false, 'Sync is turned off');
  assert.equal(await obsidianSyncs(app({ initialized: true, getRemoteVaultId: () => null }), go), false);
  assert.equal(await obsidianSyncs(app({ initialized: true, getRemoteVaultId: () => 'v' }), go), true);
  assert.equal(await obsidianSyncs(app({ initialized: true }), go), true, 'it cannot be told');
  const late = { initialized: false, getRemoteVaultId: () => late.vault ?? null };
  setTimeout(() => Object.assign(late, { initialized: true, vault: 'v' }), 50);
  assert.equal(await obsidianSyncs(app(late), go), true, 'Sync says which vault it has a moment after the start');
});

const { clearVersions, clearPiledUp, piledUp } = S.load('experiences/visual-map/note-version-clear.ts', { obsidian });
const HIDDEN = '.visual-agent-map/note-backups', TIMES = '.visual-agent-map/note-versions';
const go = () => false;

test('closing Obsidian deletes the versions of this time and nothing else', async () => {
  const mine = { 'M/Notes/Ch1.md': card('c1'), 'A 2026-01-02 030405.md': 'mine', [`${HIDDEN}/t1 c1/Ch1 2026-01-02 030405.md`]: card('c1'), [`${OLD}/Ch1 2026-01-02 030406.md`]: card('c1') };
  const { app, backups, all, put } = vaultWith(mine);
  await backups.save('M/Notes/Ch1.md', card('c1', 'one'));
  await backups.save('M/Map.md', 'a map');
  put(`${backups.now}/t1 c1/my own.md`, 'not a name VAM gives');
  put(`${TIMES}/ffffffff-5/t1 c1/Ch1 2026-01-02 030405.md`, card('c1')); // another computer has the vault open
  assert.deepEqual(plain(await clearVersions(app, backups, [backups.now], go)), { deleted: 2, failed: 0 });
  assert.deepEqual(all(), [...Object.keys(mine), `${backups.now}/t1 c1/my own.md`, `${TIMES}/ffffffff-5/t1 c1/Ch1 2026-01-02 030405.md`].sort());
});

test('a version the user linked to, bookmarked or put in a canvas is not deleted; the folders go only when they are empty', async () => {
  const at = name => `${TIMES}/aaaaaaaa-1/t1 c1/${name}.md`;
  const names = ['a', 'b', 'c', 'd', 'e'].map(name => `${name} 2026-01-02 030405`);
  const { app, backups, all, put } = vaultWith(Object.fromEntries(names.map(name => [at(name), card('c1')])), {
    lost: { 'n.md': { [names[0]]: 1, [at(names[1])]: 1 } } // Obsidian does not show the folder, so for it such a link leads nowhere
  });
  put('.obsidian/bookmarks.json', JSON.stringify({ items: [{ path: at(names[2]) }] }));
  put('x.canvas', JSON.stringify({ nodes: [{ file: at(names[3]) }] }));
  await clearVersions(app, backups, [`${TIMES}/aaaaaaaa-1`], go);
  assert.deepEqual(all('.visual-agent-map'), names.slice(0, 4).map(name => at(name)));
  app.metadataCache.unresolvedLinks = {}; put('.obsidian/bookmarks.json', '{}'); put('x.canvas', '{}');
  await clearVersions(app, backups, [`${TIMES}/aaaaaaaa-1`], go);
  assert.equal(fs.existsSync(path.join(app.vault.adapter.root, TIMES)), false, 'no empty folder is left');
});

test('what the last time left is known by this computer; a file that cannot be deleted stays for the next start', async () => {
  const { app, backups, adapter, all, put } = vaultWith({});
  const { path: saved } = await backups.save('M/a.md', card('a'));
  const [device, start] = backups.now.slice(TIMES.length + 1).split('-');
  const before = `${TIMES}/${device}-${start - 1000}`;
  for (const folder of [before, `${TIMES}/ffffffff-5`, `${TIMES}/${device}-mine`]) put(`${folder}/t1 a/a 2026-01-02 030405.md`, card('a'));
  assert.deepEqual(plain(await backups.leftOver()), [before]);
  assert.equal(new NoteBackups({ app, noteStyles: { folder: () => 'Styles' } }).now, backups.now, 'VAM turned off and on: the same time');
  adapter.fail = what => { if (what === 'remove') throw new Error('locked'); };
  assert.deepEqual(plain(await clearVersions(app, backups, [before], go)), { deleted: 0, failed: 1, why: 'locked' });
  adapter.fail = () => {};
  await clearVersions(app, backups, [before], go);
  assert.deepEqual([all().length, all().includes(saved)], [3, true]);
  // Not longer than the closing may take: stopped, nothing more is deleted.
  assert.equal((await clearVersions(app, backups, [backups.now], () => true)).deleted, 0);
});

test('what piled up goes from both places; stopped halfway the rest is still there, and a file VAM did not name stays', async () => {
  const files = { [`${OLD}/mine.md`]: 'x', [`${OLD}/linked 2026-01-02 030405.md`]: card('l'), 'n.md': 'x' };
  const many = Object.fromEntries(Array.from({ length: 250 }, (_, n) => [`${n % 2 ? OLD : `${HIDDEN}/t1 c${n}`}/v${n} 2026-01-02 030405.md`, card(`c${n}`)]));
  const { app, backups, all } = vaultWith({ ...files, ...many }, { links: { 'n.md': { [`${OLD}/linked 2026-01-02 030405.md`]: 1 } } });
  await backups.load();
  assert.equal((await piledUp(app, backups)).length, 250);
  let looks = 0;
  assert.equal((await clearPiledUp(app, backups, 'Styles', () => ++looks > 1)).deleted, 100);
  assert.equal((await clearPiledUp(app, backups, 'Styles', go)).deleted, 150);
  assert.deepEqual(all(), Object.keys(files).sort());
  assert.equal(backups.has('n.md'), false);
});

/** A start of VAM on this vault: `asked` holds the question as it stands, `quit` closes Obsidian. */
async function started(home, answer) {
  if (answer) home.backups.answer = answer;
  const asked = [], logs = [];
  let quit, through;
  class Notice { constructor(content) { asked.push(content); } hide() {} }
  const createFragment = fill => {
    const made = { buttons: [] };
    fill({ createSpan: ({ text }) => (made.text = text), createEl: (_, { text }) => ({ addEventListener: (_, press) => made.buttons.push({ text, press }) }) });
    return made;
  };
  const closed = [];
  const { startNoteUpkeep } = S.load('experiences/visual-map/note-upkeep.ts', { obsidian: { ...S.obsidian, ...obsidian, Notice } }, { createFragment });
  const ended = new Promise(resolve => (through = resolve));
  const { app, backups } = home;
  app.metadataCache.resolvedLinks = Object.fromEntries(app.vault.getMarkdownFiles().map(file => [file.path, {}]));
  Object.assign(app.workspace, {
    onLayoutReady: run => run(), on: (name, run) => { if (name === 'quit') quit = run; },
    getLeavesOfType: () => (home.tabs ?? []).map(version => ({ getViewState: () => ({ state: { version } }), detach: () => closed.push(version) }))
  });
  startNoteUpkeep({
    app, noteBackups: backups, logs: { appendLog: (_, text) => logs.push(text) }, ready: Promise.resolve(), noteStyles: { folder: () => 'Styles' },
    register: () => {}, registerEvent: () => {}, registerView: () => {}, saveSettings: async () => {}, settings: { get noteTagsRepaired() { through(); return true; } }
  });
  await ended;
  return { asked, logs, closed, quit: async () => { const waits = []; quit({ addPromise: one => waits.push(one) }); await Promise.all(waits); } };
}
const settled = async done => { for (let n = 0; n < 200 && !done(); n++) await new Promise(resolve => setTimeout(resolve, 5)); assert.ok(done()); };

test('from start to closing: what was left goes, what piled up waits for the answer, and closing takes the new ones', async () => {
  const home = vaultWith({ [`${OLD}/A 2026-01-02 030405.md`]: card('a'), [`${HIDDEN}/t1 b/B 2026-01-02 030405.md`]: card('b') });
  const { backups, all, put } = home;
  const left = `${backups.now.slice(0, -3)}/t1 a/Left 2026-01-02 030405.md`;
  put(left, card('a'));
  home.tabs = [left, `${HIDDEN}/t1 b/B 2026-01-02 030405.md`];
  const first = await started(home);
  assert.deepEqual(all(), [`${HIDDEN}/t1 a/A 2026-01-02 030405.md`, `${HIDDEN}/t1 b/B 2026-01-02 030405.md`], 'out of the notes, not deleted');
  assert.deepEqual(first.closed, [left], 'a tab with nothing to show any more');
  assert.equal(first.asked.length, 1);
  assert.match(first.asked[0].text, /\b2 earlier versions\b/);
  await backups.save('M/a.md', card('a', 'now'));
  await first.quit();
  assert.equal(all().length, 2, 'the version of this time is gone, the ones asked about are not');
  const second = await started(home);
  assert.equal(second.asked.length, 1, 'no answer: asked again');
  second.asked[0].buttons[0].press();
  await settled(() => !all().length);
  await settled(() => backups.answer === 'deleted');
  // Put back from a copy of the disk, or saved by an older VAM on another computer: nobody was asked about that one.
  put(`${HIDDEN}/t1 b/B 2026-01-02 030405.md`, card('b'));
  assert.equal((await started(home)).asked.length, 0);
  assert.equal(all().length, 1);
});

test('"keep them" is kept: nothing is asked or deleted again; "delete them" cut off halfway goes on by itself', async () => {
  const home = vaultWith({ [`${HIDDEN}/t1 b/B 2026-01-02 030405.md`]: card('b') });
  const first = await started(home);
  first.asked[0].buttons[1].press();
  assert.equal(home.backups.answer, 'keep');
  assert.equal((await started(home, 'keep')).asked.length, 0);
  assert.equal(home.all().length, 1);
  const last = await started(home, 'delete');
  assert.deepEqual([last.asked.length, home.all().length], [0, 0]);
});

test('with Obsidian Sync the ones among the notes stay in place until the answer, and stay there with "keep them"', async () => {
  const home = vaultWith({ [`${OLD}/A 2026-01-02 030405.md`]: card('a') });
  home.app.internalPlugins = { getEnabledPluginById: () => ({ initialized: true, getRemoteVaultId: () => 'v' }) };
  assert.equal((await started(home)).asked.length, 1);
  assert.equal((await started(home, 'keep')).asked.length, 0);
  assert.deepEqual(home.all(), [`${OLD}/A 2026-01-02 030405.md`]);
});
