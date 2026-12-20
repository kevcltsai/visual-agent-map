// Sharing one tree of a map with several: the list of trees, the source cut down to the picked one, and the book's kind.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');

class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
const obsidian = { ...S.obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } };
const trees = S.load('experiences/sharing/share-trees.ts', { obsidian });
const exporter = S.load('experiences/sharing/share-exporter.ts', { obsidian });
const books = S.load('core/book-pipeline/books.ts', { obsidian });

const node = (id, parentId, extra = {}) => ({ id, path: `Folder/${id}.md`, parentId, x: 0, y: 0, collapsed: false, ...extra });
const note = (title, extra = {}) => ({ title, summary: `S ${title}`, status: 'idea', model: '', ...extra });
const run = (order, extra = {}) => ({ v: 1, runId: 'r', phase: 'done', status: 'stopped', order, globalPlanned: true, attempts: { global: 0 }, revisions: {}, revision: 0, budget: { used: 0, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x', ...extra });

/** A knowledge tree (k, k1, k2) and a book tree (b, b1, b2) on one map; `kind` is both the root card's and the run's kind. */
function twoTrees({ rootKind, runKind, record = 'usable', treeKind = 'book', roles = true } = {}) {
  const map = {
    version: 1, id: 'map-1', title: 'Map name', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [node('k', null), node('k1', 'k'), node('k2', 'k'), node('b', null, treeKind ? { treeKind } : {}), node('b1', 'b'), node('b2', 'b')],
    topicRelations: [{ kind: 'derives_from', from: 'b1', to: 'k1' }, { kind: 'related', from: 'k1', to: 'k2' }, { kind: 'related', from: 'b1', to: 'b2' }],
    canvasItems: [
      { id: 't1', kind: 'text', text: 'note on k', parentId: 'k', x: 1, y: 1 },
      { id: 't2', kind: 'text', text: 'note on b', parentId: 'b', x: 1, y: 1 },
      { id: 'free', kind: 'text', text: 'free text', x: 1, y: 1 },
      { id: 'fi', kind: 'image', path: 'Pics/free.png', x: 0, y: 0, w: 10, h: 10 }
    ]
  };
  if (record === 'usable') map.bookPipeline = run(['b1', 'b2'], runKind && runKind !== 'illustrated' ? { kind: runKind } : {});
  if (record === 'unreadable') map.bookPipeline = { v: 1, broken: true };
  const role = roles ? { bookRole: 'chapter' } : {};
  const notes = new Map([
    ['k', note('Microeconomics')], ['k1', note('Supply')], ['k2', note('Demand')],
    ['b', note('Qz Microeconomics book', { ...(roles ? { bookRole: 'book' } : {}), ...(rootKind && rootKind !== 'illustrated' ? { bookKind: rootKind } : {}) })],
    ['b1', note('Qzsupply chapter', role)], ['b2', note('Qzdemand chapter', role)]
  ]);
  return { map, notes, mapPath: 'Folder/Map.md' };
}

const assemble = (source, layout) =>
  new exporter.ShareExporter({ vault: { adapter: new FileSystemAdapter(), getName: () => 'V' } }, source, { vamVersion: '1', language: 'en' })
    .assemble({ includeDetail: true, includeImages: false, ...(layout ? { layout } : {}) });
const ebookJson = html => JSON.parse(/id="vam-ebook">([\s\S]*?)<\/script>/.exec(html)[1]);
const mapJson = html => JSON.parse(/id="vam-map"[^>]*>([\s\S]*?)<\/script>/.exec(html)[1]);
const pick = (source, rootId, kind) => trees.sourceForTree(source, trees.shareTrees(source).find(tree => tree.rootId === rootId), kind);

test('every root is a tree, named by its root title and typed: knowledge, question tree or book with its kind', () => {
  const source = twoTrees({ rootKind: 'atlas', runKind: 'atlas' });
  source.map.nodes.push(node('q', null, { treeKind: 'analysis' }));
  source.notes.set('q', note('Why prices rise'));
  assert.deepEqual(S.plain(trees.shareTrees(source).map(tree => [tree.rootId, tree.title, tree.type, tree.rootKind ?? null, tree.runKind ?? null])), [
    ['k', 'Microeconomics', 'knowledge', null, null],
    ['b', 'Qz Microeconomics book', 'book', 'atlas', 'atlas'],
    ['q', 'Why prices rise', 'analysis', null, null]
  ]);
});

for (const kind of ['illustrated', 'figures', 'atlas'])
  test(`knowledge + ${kind} book: each tree exports only its own cards, under its own title, the book in its kind`, () => {
    const source = twoTrees({ rootKind: kind, runKind: kind });
    // the knowledge tree: the mind-map file, no book, no card of the book
    const knowledge = pick(source, 'k');
    assert.equal(exporter.isIllustratedBook(knowledge), false);
    assert.equal(exporter.shareTitleOf(knowledge), 'Microeconomics');
    const kFile = assemble(knowledge, 'ebook');
    assert.deepEqual(S.plain(kFile.leakCategories), []);
    assert.match(kFile.html, /id="vam-map"/);
    assert.equal(kFile.html.includes('id="vam-ebook"'), false, 'a knowledge tree is never an ebook');
    const kPayload = mapJson(kFile.html);
    assert.deepEqual(kPayload.nodes.map(n => n.id).sort(), ['k', 'k1', 'k2']);
    assert.equal('book' in kPayload, false);
    for (const word of ['Qz', 'note on b', 'free text']) assert.equal(kFile.html.includes(word), false, word);
    assert.deepEqual(S.plain((kPayload.relations ?? []).map(r => [r.from, r.to])), [['k1', 'k2']]);
    // the book: the ebook carries its kind and only its chapters
    const book = pick(source, 'b');
    assert.equal(exporter.isIllustratedBook(book), true);
    assert.equal(exporter.shareTitleOf(book), 'Qz Microeconomics book');
    const bFile = assemble(book, 'ebook');
    assert.deepEqual(S.plain(bFile.leakCategories), []);
    const ebook = ebookJson(bFile.html);
    assert.deepEqual(ebook.nodes.map(n => n.id).sort(), ['b', 'b1', 'b2']);
    assert.equal(ebook.bookKind, kind === 'illustrated' ? undefined : kind);
    for (const word of ['Supply', 'Demand', 'note on k']) assert.equal(bFile.html.includes(`"${word}"`), false, word);
    // the book as a mind map: still only its cards
    const bMap = mapJson(assemble(book, 'map').html);
    assert.deepEqual(bMap.nodes.map(n => n.id).sort(), ['b', 'b1', 'b2']);
  });

test('the root card and the run disagree, or the run cannot be read: the tree is flagged, and the kind the owner picks is the one exported', () => {
  const conflict = twoTrees({ rootKind: 'atlas', runKind: 'figures' });
  const tree = trees.shareTrees(conflict).find(t => t.rootId === 'b');
  assert.equal(trees.bookKindConflict(tree), true);
  for (const kind of ['atlas', 'figures']) assert.equal(ebookJson(assemble(trees.sourceForTree(conflict, tree, kind), 'ebook').html).bookKind, kind);
  const unreadable = twoTrees({ rootKind: 'figures', record: 'unreadable' });
  const broken = trees.shareTrees(unreadable).find(t => t.rootId === 'b');
  assert.deepEqual([broken.type, broken.runKind], ['book', 'unreadable']);
  assert.equal(trees.bookKindConflict(broken), true);
  assert.equal(trees.shareTrees(unreadable).find(t => t.rootId === 'k').type, 'knowledge');
  const agree = trees.shareTrees(twoTrees({ rootKind: 'figures', runKind: 'figures' })).find(t => t.rootId === 'b');
  assert.equal(trees.bookKindConflict(agree), false);
});

test('a book tree with no run yet takes the root card kind; a given-up book (no record, roles left) is a knowledge tree', () => {
  const fresh = trees.shareTrees(twoTrees({ rootKind: 'atlas', record: 'none', roles: false })).find(t => t.rootId === 'b');
  assert.deepEqual([fresh.type, fresh.runKind, trees.bookKindConflict(fresh)], ['book', undefined, false]);
  assert.equal(ebookJson(assemble(trees.sourceForTree(twoTrees({ rootKind: 'atlas', record: 'none', roles: false }), fresh), 'ebook').html).bookKind, 'atlas');
  for (const treeKind of ['book', undefined]) {
    const source = twoTrees({ rootKind: 'atlas', record: 'none', treeKind });
    const given = trees.shareTrees(source).find(t => t.rootId === 'b');
    assert.equal(given.type, 'knowledge', String(treeKind));
    const file = assemble(trees.sourceForTree(source, given), 'ebook');
    assert.match(file.html, /id="vam-map"/);
    assert.equal(file.html.includes('id="vam-ebook"'), false);
  }
});

test('two books of different kinds on one map: each takes its own record and kind, never the other\'s cards', () => {
  const source = twoTrees({ rootKind: 'figures', runKind: 'figures' });
  source.map.nodes = source.map.nodes.map(n => (n.id === 'k' ? { ...n, treeKind: 'book' } : n));
  source.notes.set('k', note('Atlas of prices', { bookRole: 'book', bookKind: 'atlas' }));
  source.notes.set('k1', note('Plate supply', { bookRole: 'chapter' }));
  source.notes.set('k2', note('Plate demand', { bookRole: 'chapter' }));
  books.addBook(source.map, 'book-2');
  books.setBookRecord(source.map, 'book-2', run(['k1', 'k2'], { kind: 'atlas' }));
  const list = trees.shareTrees(source);
  assert.deepEqual(S.plain(list.map(t => [t.rootId, t.type, t.rootKind, t.runKind])), [['k', 'book', 'atlas', 'atlas'], ['b', 'book', 'figures', 'figures']]);
  for (const [root, kind, ids, foreign] of [['k', 'atlas', ['k', 'k1', 'k2'], 'Qzsupply chapter'], ['b', 'figures', ['b', 'b1', 'b2'], 'Plate supply']]) {
    const picked = pick(source, root);
    assert.deepEqual(picked.map.bookPipeline.order, ids.slice(1));
    const html = assemble(picked, 'ebook').html;
    const ebook = ebookJson(html);
    assert.equal(ebook.bookKind, kind);
    assert.deepEqual(ebook.nodes.map(n => n.id).sort(), ids);
    assert.equal(html.includes(foreign), false, foreign);
  }
});

test('the cut-down source keeps only the picked tree\'s notes, covers and canvas items, and no record of another book', () => {
  const source = { ...twoTrees({ rootKind: 'figures', runKind: 'figures' }), covers: new Map([['k1', 'Pics/k1.png'], ['b1', 'Pics/b1.png']]), ringHeights: new Map([['k2', 40], ['b2', 50]]) };
  const knowledge = pick(source, 'k');
  assert.deepEqual([...knowledge.notes.keys()], ['k', 'k1', 'k2']);
  assert.deepEqual([...knowledge.covers.keys()], ['k1']);
  assert.deepEqual([...knowledge.ringHeights.keys()], ['k2']);
  assert.deepEqual(knowledge.map.canvasItems.map(i => i.id), ['t1']);
  assert.equal('bookPipeline' in knowledge.map, false);
  assert.equal(knowledge.map.title, 'Microeconomics');
  assert.equal(source.map.nodes.length, 6, 'the snapshot itself is not changed');
});

test('a card of another tree embedded in the picked tree gives only what a card gives (its detail), never its raw note', async () => {
  const source = twoTrees({ rootKind: 'figures', runKind: 'figures' });
  // The book's chapter lives outside the map's folder, as cards may: a raw read would carry its Prompt and frontmatter.
  source.map.nodes = source.map.nodes.map(n => (n.id === 'b1' ? { ...n, path: 'Elsewhere/b1.md' } : n));
  source.notes.set('b1', note('Qzsupply chapter', { bookRole: 'chapter', detail: 'CARD-DETAIL' }));
  const files = { 'Elsewhere/b1.md': { path: 'Elsewhere/b1.md', extension: 'md', basename: 'b1', text: '---\nprompt: SECRET-PROMPT\n---\nRAW-NOTE-BODY' } };
  const reads = [];
  const app = {
    vault: { adapter: new FileSystemAdapter(), getName: () => 'V', cachedRead: async file => { reads.push(file.path); return file.text; } },
    metadataCache: { getFirstLinkpathDest: ref => files[`Elsewhere/${ref}.md`] ?? null }
  };
  const cut = new exporter.ShareExporter(app, pick(source, 'k'), { vamVersion: '1', language: 'en' });
  const embeds = await cut.readEmbeds('![[b1]]', 'Folder/k1.md', 'k1', 0);
  assert.equal(embeds.get('b1'), 'CARD-DETAIL');
  assert.deepEqual(reads, [], 'the other tree\'s card is never read from the vault');
});

test('the leak scan of a picked tree still blocks the note paths and model names of every other tree', () => {
  const source = twoTrees({ rootKind: 'figures', runKind: 'figures' });
  source.notes.set('b1', note('Qzsupply chapter', { bookRole: 'chapter', model: 'secret-model-x' }));
  const knowledge = pick(source, 'k');
  const values = new exporter.ShareExporter({ vault: { adapter: new FileSystemAdapter(), getName: () => 'V' } }, knowledge, { vamVersion: '1', language: 'en' })
    .forbiddenStrings().map(item => item.value);
  for (const value of ['Folder/b1.md', 'Folder/b2.md', 'secret-model-x', 'Folder/k1.md']) assert.ok(values.includes(value), value);
  knowledge.notes.set('k1', note('Supply', { summary: 'see Folder/b1.md' }));
  const file = assemble(knowledge, 'ebook');
  assert.ok(file.leakCategories.includes('note-path'), 'a path of the other tree in the shared text blocks the file');
  assert.equal(file.html, undefined);
});
