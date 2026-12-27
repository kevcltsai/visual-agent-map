// Sharing a map that holds two trees: the first step lists every tree, and the file carries only the chosen tree's cards, in the
// right format for its kind (illustrated book, figures book, atlas). A kind nothing names stops the share instead of using a default.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');

const machine = S.load('core/book-pipeline/machine.ts', { obsidian: S.obsidian });
const trees = S.load('core/share-trees.ts', { obsidian: S.obsidian });
class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
const shareBook = S.load('experiences/sharing/share-book.ts', { obsidian: S.obsidian });
const exporterModule = S.load('experiences/sharing/share-exporter.ts', {
  obsidian: { ...S.obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } }
});

const card = (id, parentId, extra = {}) => ({ id, path: `Notes/${id}.md`, parentId, x: 0, y: 0, collapsed: false, ...extra });
const note = (title, extra = {}) => ({ title, summary: `about ${title}`, status: 'idea', model: '', ...extra });
const titles = { k: 'Coffee research', k1: 'Beans', k2: 'Roasting', b: 'Coffee book', b1: 'Chapter one', b2: 'Chapter two' };
const NOTES = new Map(Object.entries(titles).map(([id, title]) => [id, note(title, id.startsWith('b') ? { bookRole: id === 'b' ? 'cover' : 'chapter' } : {})]));
const nodes = () => [card('k', null), card('k1', 'k'), card('k2', 'k'), card('b', null, { treeKind: 'book' }), card('b1', 'b'), card('b2', 'b')];
const run = kind => ({ ...S.plain(machine.newBookPipeline({ runId: 'r', order: ['b1', 'b2'], now: 'n', budgetLimit: 300, tokenLimit: 10_000_000 })), ...(kind ? { kind } : {}) });
const source = (over = {}) => ({
  map: { id: 'm', title: 'Map', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: nodes(), ...over },
  notes: NOTES,
  mapPath: 'Folder/Map.md'
});
const titleOf = id => titles[id] ?? '';
const share = (src, layout) =>
  new exporterModule.ShareExporter({ vault: { adapter: new FileSystemAdapter(), getName: () => 'V' } }, src, { vamVersion: '1', language: 'en' }).assemble({
    includeDetail: true,
    includeImages: false,
    layout
  });
const ids = result => result.payload.nodes.map(n => n.id).sort();

test('a map with one tree has no first step; two or more list every tree with its type and title', () => {
  assert.deepEqual(S.plain(trees.shareTrees([card('k', null), card('k1', 'k')], titleOf)), []);
  assert.deepEqual(
    S.plain(trees.shareTrees(nodes(), titleOf).map(t => [t.rootId, t.type, t.title])),
    [['k', 'knowledge', 'Coffee research'], ['b', 'book', 'Coffee book']]
  );
  assert.equal(trees.shareTrees([...nodes(), card('q', null, { treeKind: 'analysis' })], titleOf)[2].type, 'question');
});

for (const [name, kind, stored] of [['illustrated book', 'illustrated', undefined], ['figures book', 'figures', 'figures'], ['atlas', 'atlas', 'atlas']]) {
  test(`${name}: sharing the book tree carries only its cards, in the book format, and sharing the research tree carries only research`, () => {
    const full = source({ bookPipeline: run(stored) });
    assert.equal(trees.bookTreeKind(full.map, trees.treeCardIds(full.map.nodes, 'b')), kind);
    assert.equal(trees.bookTreeKind(full.map, trees.treeCardIds(full.map.nodes, 'b'), stored ? { bookKind: stored } : {}), kind);
    const book = trees.restrictSourceToTree(full, 'b');
    assert.deepEqual(S.plain(book.map.nodes.map(n => n.id)), ['b', 'b1', 'b2']);
    assert.deepEqual(ids(share(book, 'map')), ['b', 'b1', 'b2']);
    const ebook = share(book, 'ebook');
    assert.deepEqual(ids(ebook), ['b', 'b1', 'b2']);
    assert.equal(shareBook.bookKindOfRun(book.map), stored);
    assert.equal(shareBook.isIllustratedBook(book), true);
    const research = trees.restrictSourceToTree(full, 'k');
    assert.deepEqual(ids(share(research, 'map')), ['k', 'k1', 'k2']);
    assert.equal(shareBook.isIllustratedBook(research), false, 'the research file is an ordinary mind map, not a book');
    assert.equal('bookPipeline' in research.map, false);
  });
}

test('two book trees: each is shared with its own book, whichever one is open', () => {
  const books = S.load('core/book-pipeline/books.ts');
  const more = { nodes: [...nodes(), card('c', null, { treeKind: 'book' }), card('c1', 'c')], bookPipeline: run('atlas') };
  const full = source(more);
  books.openBook(full.map, 'c');
  full.map.bookPipeline = { ...S.plain(machine.newBookPipeline({ runId: 'r2', order: ['c1'], now: 'n', budgetLimit: 300, tokenLimit: 10_000_000 })), kind: 'figures' };
  const first = trees.restrictSourceToTree(full, 'b'), second = trees.restrictSourceToTree(full, 'c');
  assert.equal(shareBook.bookKindOfRun(first.map), 'atlas', 'the one put aside');
  assert.equal(shareBook.bookKindOfRun(second.map), 'figures');
  for (const one of [first, second]) assert.equal('bookPipelines' in one.map || 'activeBookId' in one.map, false, 'the other book does not travel');
});

test('the whole map keeps every card, and the original source is never changed', () => {
  const full = source({ bookPipeline: run() });
  const before = JSON.stringify([...full.notes], (k, v) => v) + JSON.stringify(full.map);
  trees.restrictSourceToTree(full, 'b');
  assert.equal(JSON.stringify([...full.notes], (k, v) => v) + JSON.stringify(full.map), before);
  assert.equal(share(full, 'map').payload.nodes.length, 6);
});

test('of several trees, one of them a book, the whole map is shared as a mind map; picking the book gives the book', () => {
  const pick = S.load('experiences/sharing/share-tree-pick.ts', { obsidian: S.obsidian });
  const full = source({ bookPipeline: run() });
  const choices = pick.treeChoices(full);
  const whole = pick.sourceForChoice(full, choices.at(-1));
  assert.equal(shareBook.sharedAsBook(whole), false);
  assert.equal(shareBook.shareTitleOf(whole), 'Map', "the map's own name, not the book's");
  for (const layout of [undefined, 'ebook', 'map']) {
    const file = share(whole, layout);
    assert.equal(file.payload.nodes.length, 6, `${layout}: every card`);
    assert.equal(file.payload.book, undefined, `${layout}: it opens on the map`);
    assert.equal(file.payload.title, 'Map');
  }
  const book = pick.sourceForChoice(full, choices.find(choice => choice.tree?.type === 'book'));
  assert.equal(shareBook.sharedAsBook(book), true);
  assert.equal(shareBook.shareTitleOf(book), 'Coffee book');
  // A map that is only a book has no first step and stays a book.
  const only = trees.restrictSourceToTree(full, 'b');
  assert.deepEqual(S.plain(pick.treeChoices(only)), []);
  assert.equal(shareBook.sharedAsBook(only), true);
  assert.equal('everyTree' in full, false, 'the source given in is not changed');
});

test('links and canvas items that reach the other tree are left out; those inside stay', () => {
  const full = source({
    topicRelations: [{ kind: 'derives_from', from: 'b1', to: 'k1' }, { kind: 'related', from: 'b1', to: 'b2' }],
    canvasItems: [{ id: 't1', kind: 'text', text: 'x', parentId: 'b1', x: 0, y: 0 }, { id: 't2', kind: 'text', text: 'y', parentId: 'k1', x: 0, y: 0 }]
  });
  const book = trees.restrictSourceToTree(full, 'b');
  assert.deepEqual(S.plain(book.map.topicRelations.map(r => [r.from, r.to])), [['b1', 'b2']]);
  assert.deepEqual(S.plain(book.map.canvasItems.map(i => i.id)), ['t1']);
});

test('the kind comes from the root card: figures or atlas as written, no key is illustrated, an unreadable key is unknown', () => {
  const full = source();
  const ids = trees.treeCardIds(full.map.nodes, 'b');
  assert.equal(trees.bookTreeKind(full.map, ids, {}), 'illustrated');
  assert.equal(trees.bookTreeKind(full.map, ids, { bookKind: 'atlas' }), 'atlas');
  assert.equal(trees.bookTreeKind(full.map, ids, { bookKind: 'figures' }), 'figures');
  assert.equal(trees.bookTreeKind(full.map, ids, { bookKindUnreadable: true }), 'unknown');
});

test('without the root note, the run counts only when it works on this tree; otherwise the kind is unknown', () => {
  const full = source();
  const ids = trees.treeCardIds(full.map.nodes, 'b');
  assert.equal(trees.bookTreeKind(full.map, ids), 'unknown');
  assert.equal(trees.bookTreeKind({ bookPipeline: { garbage: true } }, ids), 'unknown');
  assert.equal(trees.bookTreeKind({ bookPipeline: run('figures') }, ids), 'figures');
  assert.equal(trees.bookTreeKind({ bookPipeline: run('figures') }, trees.treeCardIds(full.map.nodes, 'k')), 'unknown', 'a run of the other tree says nothing about this one');
});

test('a card of another tree embedded in the shared tree is still a card: only its detail, never its raw note', async () => {
  // The book's chapter lives outside the map's folder, as cards may: a raw read would carry its Prompt and frontmatter.
  const notes = new Map(NOTES);
  notes.set('b1', note('Chapter one', { bookRole: 'chapter', detail: 'CARD-DETAIL' }));
  const files = { 'Notes/b1.md': { path: 'Notes/b1.md', extension: 'md', basename: 'b1', text: '---\nprompt: SECRET-PROMPT\n---\nRAW-NOTE-BODY' } };
  const reads = [];
  const app = {
    vault: { adapter: new FileSystemAdapter(), getName: () => 'V', cachedRead: async file => { reads.push(file.path); return file.text; } },
    metadataCache: { getFirstLinkpathDest: ref => files[`Notes/${ref}.md`] ?? null }
  };
  const knowledge = trees.restrictSourceToTree({ ...source(), notes }, 'k');
  const exporter = new exporterModule.ShareExporter(app, knowledge, { vamVersion: '1', language: 'en' });
  const embeds = await exporter.readEmbeds('![[b1]]', 'Notes/k1.md', 'k1', 0);
  assert.equal(embeds.get('b1'), 'CARD-DETAIL');
  assert.deepEqual(reads, [], "the other tree's card is never read from the vault");
});

test('the leak scan of one shared tree still blocks the note paths and model names of every other tree', () => {
  const notes = new Map(NOTES);
  notes.set('b1', note('Chapter one', { bookRole: 'chapter', model: 'secret-model-x' }));
  const knowledge = trees.restrictSourceToTree({ ...source(), notes }, 'k');
  const values = new exporterModule.ShareExporter({ vault: { adapter: new FileSystemAdapter(), getName: () => 'V' } }, knowledge, { vamVersion: '1', language: 'en' })
    .forbiddenStrings()
    .map(item => item.value);
  for (const value of ['Notes/b1.md', 'Notes/b2.md', 'secret-model-x', 'Notes/k1.md']) assert.ok(values.includes(value), value);
  const leaking = { ...knowledge, notes: new Map([...knowledge.notes, ['k1', note('Beans', { summary: 'see Notes/b1.md' })]]) };
  const result = share(leaking, 'map');
  assert.ok(result.leakCategories.includes('note-path'), "a path of the other tree in the shared text blocks the file");
  assert.equal(result.html, undefined);
});
