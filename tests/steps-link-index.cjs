// Finding the notes that link to a moved card: an untouched note is answered from Obsidian's link index, any other from its text.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian, fixture } = require('./support.cjs');
const { LinkIndex } = load('core/link-index.ts', { obsidian });

const START = 1000;
const linksOf = (index, file) => index.known(file)?.links.split('\n').slice(1) ?? null;
const note = (path, mtime = 1, size = 5) => ({ path, stat: { mtime, size } });
const entries = cache => Object.fromEntries(Object.keys(cache).map(path => [path, { mtime: 1, size: 5 }]));
const indexOf = (cache, fileCache = entries(cache)) => new LinkIndex({ metadataCache: { fileCache, getFileCache: file => cache[file.path] ?? null } }, START);

test('the index answers only for a note nobody touched, after the first indexing', () => {
  const index = indexOf({ 'a.md': { links: [{ link: 'X#h' }], embeds: [{ link: 'Y' }] } });
  assert.equal(linksOf(index, note('a.md')), null, 'not before Obsidian has indexed the vault');
  index.indexed();
  assert.equal(linksOf(index, note('a.md')).join(), 'X#h,Y');
  assert.equal(linksOf(index, note('a.md', START)), null, 'written since the start');
  assert.equal(linksOf(index, note('unknown.md')), null, 'not indexed');
  index.touch('a.md');
  assert.equal(linksOf(index, note('a.md')), null, 'an event for it, with an old file time (Sync)');
  index.indexed();
  assert.equal(linksOf(index, note('a.md')), null, 'and it stays so');
});

test('an entry Obsidian could not refresh is not trusted', () => {
  const cache = { 'a.md': { links: [] } };
  const read = (file, fileCache) => { const index = indexOf(cache, fileCache); index.indexed(); return linksOf(index, file); };
  assert.equal(read(note('a.md', 2), entries(cache)), null, 'the file was changed while Obsidian was closed');
  assert.equal(read(note('a.md', 1, 6), entries(cache)), null, 'another size');
  assert.equal(read(note('a.md'), undefined).length, 0, 'the entry of the file as it is');
  assert.equal(read(note('a.md'), {}), null, 'no entry');
});

test('the index waits while notes are being indexed, and stops asking where Obsidian gives no count', () => {
  let waiting = [];
  const window = { setTimeout: run => waiting.push(run), clearTimeout() {} };
  const { LinkIndex, watchLinkIndex } = load('core/link-index.ts', { obsidian }, window);
  const fire = () => { const due = waiting; waiting = []; for (const run of due) run(); };
  const watch = metadataCache => {
    waiting = [];
    const on = () => ({}), index = new LinkIndex({ metadataCache });
    watchLinkIndex({ app: { vault: { on }, metadataCache: Object.assign(metadataCache, { on }) }, registerEvent() {}, register() {} }, index);
    return index;
  };
  const counted = { inProgressTaskCount: 3 }, busy = watch(counted);
  fire();
  assert.equal(busy.ready, false, 'notes still wait to be indexed');
  counted.inProgressTaskCount = 0;
  fire();
  assert.equal(busy.ready, true);
  const unknown = watch({});
  fire();
  assert.equal(unknown.ready, false);
  assert.equal(waiting.length, 0, 'no further check');
});

test('a touched note stays touched under its new name', () => {
  const index = indexOf({ 'b.md': { links: [] } });
  index.indexed();
  index.touch('a.md');
  index.renamed('a.md', 'b.md');
  assert.equal(linksOf(index, note('b.md')), null);
});

test('the user\'s own properties are looked at, the generated references are not', () => {
  const index = indexOf({ 'a.md': { frontmatter: { 'agent-map-references': ['Map: [[Gen]]'], related: ['see [[Mine]]'], up: '[[Top]]', n: 3, none: null } } });
  index.indexed();
  assert.equal(linksOf(index, note('a.md')).join(), '["see [[Mine]]"],[[Top]]');
});

const { Repository } = load('repository.ts', { obsidian });
/** The same vault moved with and without the index must end with the same files; returns how many notes were read whole. */
async function moved(useIndex, seed) {
  let state = seed;
  const random = n => (state = (state * 1103515245 + 12345) % 2147483648) % n;
  const { app, contents, files } = fixture('en', { linkIndex: true });
  const repo = new Repository(app, { ...load('repository.ts', { obsidian }).DEFAULT_SETTINGS, ...support.DEFAULT_SETTINGS, language: 'en' });
  const path = await repo.createMap('M'), map = await repo.readMap(path);
  for (let i = 0; i < 8; i++) map.nodes.push(await repo.createNote(`Card ${i}`, 'model-a', map, path, 'workspace'));
  await repo.saveMap(path, map);
  await repo.rebuildDerivedData();
  const paths = map.nodes.map(node => node.path), stem = value => value.replace(/\.md$/, '');
  for (const from of paths) {
    const to = paths[random(8)];
    const form = [`[[${stem(to)}|x]]`, `[[${stem(to)}#h]]`, `![[${to}]]`, `[[${stem(to).split('/').pop()}]]`, `\`[[${stem(to)}]]\``, 'no link'][random(6)];
    contents.set(from, `${contents.get(from)}\n${form}\n`);
  }
  if (useIndex) {
    const cached = app.metadataCache.getFileCache.bind(app.metadataCache);
    const frozen = new Map(contents);
    app.metadataCache.getFileCache = file => {
      const cache = cached(file), text = frozen.get(file.path);
      if (!cache || text === undefined) return cache;
      const links = [...text.replace(/^---[\s\S]*?\n---\n/, '').replace(/`[^`]*`/g, '').matchAll(/\[\[([^\]|]+)/g)].map(match => ({ link: match[1] }));
      return { ...cache, links };
    };
    for (const file of files.values()) if (file.path.endsWith('.md')) file.stat = { ...file.stat, mtime: 1 };
    repo.linkIndex.indexed();
    const process = app.vault.process;
    app.vault.process = async (file, change) => { repo.linkIndex.touch(file.path); return process(file, change); };
  }
  let reads = 0;
  const cachedRead = app.vault.cachedRead.bind(app.vault);
  app.vault.cachedRead = file => { reads++; return cachedRead(file); };
  const places = [];
  for (let i = 0; i < 4; i++) {
    const at = random(8);
    if (places[at]) continue;
    places[at] = await repo.moveUnique(paths[at], repo.topicFolder(path, i % 2 ? 'Archive' : 'Unassigned'));
  }
  return { reads, state: JSON.stringify([...contents].sort().filter(([name]) => /Card/.test(name)).map(([name, text]) => [name, text.replace(/(created|updated|node-id|topic-id|agent-map-id): .*/g, '$1')])) };
}
const support = require('./support.cjs');

test('moves give the same notes with the index as with every note\'s text, and read fewer notes', async () => {
  let fewer = 0;
  for (let seed = 1; seed <= 25; seed++) {
    const text = await moved(false, seed), index = await moved(true, seed);
    assert.equal(index.state, text.state, `seed ${seed}`);
    if (index.reads < text.reads) fewer++;
  }
  assert.ok(fewer > 20, `fewer reads in ${fewer} of 25`);
});

test('a note that had to be read is read once, until it changes', async () => {
  let text = 'see [[One]]', reads = 0;
  const file = { path: 'a.md', stat: { mtime: START + 1, size: 5 } };
  const index = new LinkIndex({
    metadataCache: { fileCache: {}, getFileCache: () => ({ frontmatter: { 'agent-map-node': true } }) },
    vault: { getMarkdownFiles: () => [file], cachedRead: async () => { reads++; return `---\nagent-map-node: true\n---\n${text}`; } }
  }, START);
  index.indexed();
  const links = async () => (await index.vamNotes())[0].known.links;
  assert.match(await links(), /One/); await links(); await links();
  assert.equal(reads, 1, 'a step that asks once for every card reads each note once');
  text = 'see [[Two]]'; index.touch('a.md');
  assert.match(await links(), /Two/, 'an event for it');
  text = 'see [[Three]]'; file.stat = { mtime: START + 2, size: 5 };
  assert.match(await links(), /Three/, 'another time, before any event');
  text = 'see [[Fourth]]'; file.stat = { mtime: START + 2, size: 9 };
  assert.match(await links(), /Fourth/, 'another size');
  const before = reads;
  index.renamed('a.md', 'b.md'); file.path = 'b.md';
  assert.match(await links(), /Fourth/);
  assert.equal(reads, before, 'a move does not change the text');
});

test('a note that changes while it is read is read again', async () => {
  let index, reads = 0;
  const file = { path: 'a.md', stat: { mtime: START + 1, size: 5 } };
  index = new LinkIndex({
    metadataCache: { fileCache: {}, getFileCache: () => ({ frontmatter: { 'agent-map-node': true } }) },
    vault: { getMarkdownFiles: () => [file], cachedRead: async () => { if (++reads === 1) { index.touch('a.md'); return '[[Old]]'; } return '[[New]]'; } }
  }, START);
  index.indexed();
  await index.vamNotes();
  assert.match((await index.vamNotes())[0].known.links, /New/);
});

test('notes nothing is known of are read a few at a time, and come back in the order of the vault', async () => {
  const files = Array.from({ length: 30 }, (_, i) => note(`${i}.md`));
  let running = 0, most = 0;
  const vault = { getMarkdownFiles: () => files, cachedRead: async file => {
    most = Math.max(most, ++running);
    await new Promise(resolve => setTimeout(resolve, (30 - parseInt(file.path)) % 5));
    running--;
    if (file.path === '7.md') throw new Error('gone');
    return `---\nagent-map-node: ${parseInt(file.path) % 2 === 1}\n---\n[[X${file.path}]]`;
  } };
  const index = new LinkIndex({ vault, metadataCache: { fileCache: {}, getFileCache: () => null } }, START);
  index.indexed();
  const failures = [];
  const notes = await index.vamNotes(error => failures.push(error.message));
  assert.deepEqual([...notes].map(item => item.file.path), files.map(file => file.path).filter((_, i) => i % 2 === 1 && i !== 7));
  assert.deepEqual(failures, ['gone']);
  assert.ok(most > 1 && most <= 8, `${most} at a time`);
  await assert.rejects(index.vamNotes(), /gone/);
});
