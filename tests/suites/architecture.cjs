const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test, root, load } = require('../support.cjs');
const { repoFiles } = require('../support-repo-scan.cjs');
test('product architecture keeps shell, core, and experiences separated', () => {
  const shell = fs.readFileSync(path.join(root, 'main.ts'), 'utf8');
  assert.doesNotMatch(shell, /class VisualAgentMapView/);
  assert.doesNotMatch(shell, /class AiTaskService/);

  // Existing shared feature imports predate this recursive guard. Pin the exact paths.
  const existing = new Map([
    ['core/steps/map-chat/step.ts', '../../../experiences/visual-map/canvas-items'],
    ['core/steps/outline-generate/step.ts', '../../../experiences/visual-map/outline-import']
  ]);
  const coreFiles = repoFiles(root, { from: 'core' }).filter(name => name.endsWith('.ts'));
  for (const name of coreFiles) {
    let source = fs.readFileSync(path.join(root, name), 'utf8');
    const exception = existing.get(name);
    if (exception) {
      assert.equal(source.split(exception).length, 2, `${name}: remove a retired exception or review a changed one`);
      source = source.replace(exception, '');
    }
    assert.doesNotMatch(source, /(?:\.\.\/)+experiences\//, `${name} must not import an experience`);
    assert.doesNotMatch(source, /from ["'][^"']*repository["']/, `${name} must not depend on repository settings that include experience state`);
  }

  for (const sharedAi of ['types.ts', 'task-policy.ts', 'visual-guidance.ts', 'model-resolution.ts', 'note-style-store.ts', 'note-style-label.ts', 'note-style-references.ts', 'markdown-intake.ts']) {
    const source = fs.readFileSync(path.join(root, 'ai', sharedAi), 'utf8');
    assert.doesNotMatch(source, /from ["'][^"']*repository["']/, `ai/${sharedAi} must stay experience-independent`);
    assert.doesNotMatch(source, /experiences\//, `ai/${sharedAi} must not import an experience`);
  }
});

test('shared error message preserves the raw message across realms and stringifies other thrown values', () => {
  const { errorMessage } = load('core/error-message.ts');
  assert.equal(errorMessage(new Error('failed')), 'failed');
  assert.equal(errorMessage({ message: 'cross-realm' }), 'cross-realm');
  assert.equal(errorMessage({ message: '' }), '');
  assert.equal(errorMessage('raw failure'), 'raw failure');
  assert.equal(errorMessage(42), '42');
  assert.equal(errorMessage(null), 'null');
  assert.equal(errorMessage(undefined), 'undefined');
  assert.equal(errorMessage({ message: 42 }), '[object Object]');
});

test('escapeRegExp treats every metacharacter as literal text', () => {
  const { escapeRegExp } = load('core/escape-regexp.ts');
  for (const input of ['a.b', 'a+b?', '[x](y){z}', '^x$|y', 'a\\\\b', '資料/檔案.md', '']) {
    const pattern = new RegExp('^' + escapeRegExp(input) + '$');
    assert.ok(pattern.test(input), input);
    assert.ok(!pattern.test(input + 'x'), input);
  }
});

test('shared record guard preserves the non-null, non-array object check', () => {
  const { isRecord } = load('core/is-record.ts');
  for (const value of [{}, { a: 1 }, Object.create(null), new Date()]) assert.equal(isRecord(value), true);
  for (const value of [null, undefined, [], [1], '', 'text', 0, 1, false, true, () => {}]) assert.equal(isRecord(value), false);
});

test('shared evidence tokens retain quantity and link comparison semantics', () => {
  const tokens = load('core/evidence-tokens.ts');
  assert.deepEqual([...tokens.numberTokens('A1 v2 C4 H2O quadrant-1 ７ 1,200.5')], ['7', '1200.5']);
  assert.deepEqual([...tokens.noteNumbers('2.0 [link](target42) https://example.org/99 [^8] <!-- 7 -->\n```mermaid\n99\n```')], ['2.0']);
  assert.equal(tokens.normalNumber('2.0'), '2');
  assert.equal(tokens.normalNumber('1234567890123456'), '1234567890123456');
  assert.deepEqual([...tokens.linksOf(['[[Folder/Note.md#heading|alias]] [file](Doc%20A.pdf) https://EXAMPLE.org/path/']).keys()], ['https://example.org/path', 'wiki:folder/note', 'link:doc a.pdf']);
});

test('evidence extraction has no dependency on chart insertion or task merge', () => {
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  assert.doesNotMatch(read('core/evidence-tokens.ts'), /^import\s/m);
  for (const name of ['core/steps/task/carry-sources.ts', 'core/steps/argument-map/shared.ts']) {
    assert.doesNotMatch(read(name), /from ["'][^"']*merge-check["']/);
  }
  for (const name of ['core/steps/task/merge-check.ts', 'core/steps/argument-map/shared.ts', 'core/book-pipeline/figure-spec.ts', 'core/steps/book-pipeline/draw-diagrams.ts']) {
    assert.doesNotMatch(read(name), /from ["'][^"']*chart\/insert["']/);
  }
});

test('map card-note rewrites go through the repository vault, so the write-recovery copy covers them', () => {
  for (const name of ['experiences/visual-map/view.ts']) {
    const source = fs.readFileSync(path.join(root, name), 'utf8');
    assert.doesNotMatch(source, /this\.app\.vault\.(?:process|modify)\(/, `${name}: use this.plugin.repo.app.vault`);
  }
  assert.match(fs.readFileSync(path.join(root, 'main.ts'), 'utf8'), /applyMathRepair\(this\.repo\.app\.vault,/);
});

test('map document mutation helpers preserve concurrent edits and isolate AIM compatibility fields', () => {
  const { applyStagedDelta, applyCardSize, withoutAimFields } = load('experiences/visual-map/map-document-mutations.ts');
  const makeMap = nodes => ({
    version: 1,
    id: 'map',
    title: 'Map',
    nodes,
    viewport: { x: 0, y: 0, zoom: 1 }
  });

  const base = makeMap([{ id: 'a', title: 'Before', x: 0, y: 0 }]);
  const target = makeMap([
    { id: 'a', title: 'Before', x: 50, y: 0 },
    { id: 'other', title: 'Unrelated', x: 1, y: 2 }
  ]);
  const final = makeMap([
    { id: 'a', title: 'After', x: 10, y: 0 },
    { id: 'new', title: 'New child', parentId: 'a', x: 20, y: 20 }
  ]);

  applyStagedDelta(target, base, final);
  assert.equal(target.nodes[0].title, 'After');
  assert.equal(target.nodes[0].x, 50, 'a concurrent layout move must be preserved');
  assert.equal(target.nodes[1].title, 'Unrelated');
  assert.equal(target.nodes[2].id, 'new');

  const conflict = makeMap([{ id: 'a', title: 'Concurrent edit', x: 0, y: 0 }]);
  assert.throws(() => applyStagedDelta(conflict, base, final), /changed-target/);

  const sized = { id: 'sized', width: 420, height: 260 };
  applyCardSize(sized, { width: undefined, height: undefined });
  assert.equal(Object.hasOwn(sized, 'width'), false);
  assert.equal(Object.hasOwn(sized, 'height'), false);

  const legacy = {
    id: 'legacy',
    title: 'Legacy',
    aimKind: 'claim',
    aimQuestion: 'Question',
    aimConvergesFromNodeIds: ['a'],
    aimDismissedQuestionRequestIds: ['request']
  };
  const clean = withoutAimFields(legacy);
  assert.equal(clean.title, 'Legacy');
  for (const key of ['aimKind', 'aimQuestion', 'aimConvergesFromNodeIds', 'aimDismissedQuestionRequestIds']) {
    assert.equal(Object.hasOwn(clean, key), false);
    assert.equal(Object.hasOwn(legacy, key), true, 'the source card must not be mutated');
  }
});

test('map push hints tolerate an unpainted view and return no phantom measurements', () => {
  const { pushHintsFor } = load('experiences/visual-map/map-push-hints.ts');
  const hints = pushHintsFor(
    { nodes: [], viewport: { x: 0, y: 0, zoom: 2 }, canvasItems: [] },
    undefined,
    undefined
  );
  assert.equal(hints.boxOf('not-rendered'), undefined);
  assert.equal(hints.decorations.length, 0);
});

test('canvas text context is a pure projection of topic relationships', () => {
  const { userTextContextFor, canvasTextContext, canvasSummaryContext } = load('experiences/visual-map/map-context.ts');
  const nodes = [
    { id: 'root', parentId: null },
    { id: 'child', parentId: 'root', afterTextId: 'first' }
  ];
  const items = [
    { id: 'first', kind: 'text', parentId: 'root', text: 'First\nline', x: 0, y: 0 },
    { id: 'second', kind: 'text', parentId: 'child', text: 'Second', x: 0, y: 0, links: ['root'] },
    { id: 'orphan', kind: 'text', parentId: 'missing', text: 'Free', x: 0, y: 0 }
  ];
  assert.equal(userTextContextFor(items, nodes, 'child'), '- First\n  line\n- Second');
  assert.deepEqual(JSON.parse(JSON.stringify(canvasTextContext(items, nodes))), [
    { id: 'first', parentId: 'root', text: 'First\nline', followedBy: ['child'] },
    { id: 'second', parentId: 'child', text: 'Second', links: ['root'] },
    { id: 'orphan', parentId: null, text: 'Free' }
  ]);
  assert.equal(canvasSummaryContext(items, nodes), undefined);
});

test('map graph ancestor traversal handles missing parents and cycles', () => {
  const { ancestorChain } = load('experiences/visual-map/map-context.ts');
  const root = { id: 'root', parentId: null };
  const middle = { id: 'middle', parentId: 'root' };
  const leaf = { id: 'leaf', parentId: 'middle' };
  const nodes = [leaf, middle, root];
  assert.deepEqual(Array.from(ancestorChain(nodes, leaf), node => node.id), ['root', 'middle']);
  assert.deepEqual(Array.from(ancestorChain(nodes, root)), []);
  assert.deepEqual(Array.from(ancestorChain([leaf, middle], leaf), node => node.id), ['middle']);
  root.parentId = 'leaf';
  assert.deepEqual(Array.from(ancestorChain(nodes, leaf), node => node.id), ['root', 'middle']);
});

test('visible presentation order uses the drawn card and text membership', () => {
  const { visiblePresentationOrder } = load('experiences/visual-map/presentation-order.ts');
  const map = {
    layout: { direction: 'right' },
    nodes: [
      { id: 'root', parentId: null, x: 0, y: 0 },
      { id: 'a', parentId: 'root', x: 100, y: 10 },
      { id: 'b', parentId: 'root', x: 100, y: 20 }
    ],
    canvasItems: []
  };
  assert.deepEqual(Array.from(visiblePresentationOrder(map, new Set(['root', 'b']), new Set())), ['root', 'b']);
  assert.deepEqual(Array.from(visiblePresentationOrder(map, new Set(['root', 'a', 'b']), new Set())), ['root', 'a', 'b']);
  assert.deepEqual(Array.from(visiblePresentationOrder(map, new Set(), new Set())), []);
});

test('visual map composition root delegates extracted document and layout helpers', () => {
  const source = fs.readFileSync(path.join(root, 'experiences/visual-map/view.ts'), 'utf8');
  assert.match(source, /from ["']\.\/map-document-mutations["']/);
  assert.match(source, /from ["']\.\/map-push-hints["']/);
  for (const name of ['applyStagedDelta', 'applyCardSize', 'withoutAimFields', 'pushHintsFor']) {
    assert.doesNotMatch(source, new RegExp('function\\s+' + name + '\\s*\\('), name + ' must stay in its focused module');
  }
});

test('map push hints measure cover overflow and summary padding in canvas units', () => {
  const { pushHintsFor } = load('experiences/visual-map/map-push-hints.ts');
  const rect = (left, top, right, bottom) => ({
    left, top, right, bottom,
    width: right - left,
    height: bottom - top
  });
  const cover = { getBoundingClientRect: () => rect(90, 95, 210, 220) };
  const card = {
    isConnected: true,
    getBoundingClientRect: () => rect(100, 100, 200, 200),
    querySelectorAll: () => [cover]
  };
  const bracketPart = { getBoundingClientRect: () => rect(80, 90, 220, 230) };
  const bracket = { isConnected: true, children: [bracketPart] };
  const hints = pushHintsFor(
    {
      nodes: [{ id: 'a' }],
      viewport: { x: 0, y: 0, zoom: 2 },
      canvasItems: [{ kind: 'summary', id: 's', members: ['a'] }]
    },
    new Map([['a', card]]),
    new Map([['s', bracket]])
  );
  assert.deepEqual(JSON.parse(JSON.stringify(hints.boxOf('a'))), { dx: -5, dy: -2.5, w: 60, h: 62.5 });
  assert.deepEqual(JSON.parse(JSON.stringify(hints.decorations)), [{
    members: ['a'],
    pad: { l: 10, t: 5, r: 10, b: 15 }
  }]);
});

test('map push hints exclude detached summary members from collision padding', () => {
  const { pushHintsFor } = load('experiences/visual-map/map-push-hints.ts');
  const rect = (left, top, right, bottom) => ({
    left, top, right, bottom, width: right - left, height: bottom - top
  });
  const connected = { isConnected: true, getBoundingClientRect: () => rect(100, 100, 200, 200) };
  const detached = {
    isConnected: false,
    getBoundingClientRect: () => {
      throw new Error('detached cards must not be measured');
    }
  };
  const bracket = {
    isConnected: true,
    children: [{ getBoundingClientRect: () => rect(90, 90, 210, 210) }]
  };
  const hints = pushHintsFor(
    {
      nodes: [{ id: 'a' }, { id: 'b' }],
      viewport: { x: 0, y: 0, zoom: 2 },
      canvasItems: [{ kind: 'summary', id: 's', members: ['a', 'b'] }]
    },
    new Map([['a', connected], ['b', detached]]),
    new Map([['s', bracket]])
  );
  assert.deepEqual(JSON.parse(JSON.stringify(hints.decorations)), [{
    members: ['a', 'b'],
    pad: { l: 5, t: 5, r: 5, b: 5 }
  }]);
});

test('map push hints measure each rendered card at most once per layout pass', () => {
  const { pushHintsFor } = load('experiences/visual-map/map-push-hints.ts');
  let measurements = 0;
  const card = {
    isConnected: true,
    getBoundingClientRect: () => {
      measurements++;
      return { left: 10, top: 20, right: 110, bottom: 80, width: 100, height: 60 };
    },
    querySelectorAll: () => []
  };
  const hints = pushHintsFor(
    { nodes: [{ id: 'a' }], viewport: { x: 0, y: 0, zoom: 2 }, canvasItems: [] },
    new Map([['a', card]]),
    undefined
  );
  const first = hints.boxOf('a');
  assert.deepEqual(JSON.parse(JSON.stringify(first)), { dx: 0, dy: 0, w: 50, h: 30 });
  assert.equal(hints.boxOf('a'), first);
  assert.equal(measurements, 1, 'repeated layout queries must not trigger extra DOM reads');
  assert.equal(hints.boxOf('missing'), undefined);
});

test('visual map search result cache remains owned by its focused module', () => {
  const source = fs.readFileSync(path.join(root, 'experiences/visual-map/view.ts'), 'utf8');
  assert.match(source, /from ["']\.\/map-search-result-cache["']/);
  assert.doesNotMatch(source, /class MapSearchResultCache\b/);
});

test('map search result cache reuses results and invalidates on query or map changes', () => {
  const { MapSearchResultCache } = load('experiences/visual-map/map-search-result-cache.ts');
  const cache = new MapSearchResultCache();
  const notes = new Map();
  const map = { nodes: [], layout: { direction: 'right' } };

  const first = cache.get(map, notes, 'needle');
  assert.equal(cache.get(map, notes, 'needle'), first);
  assert.notEqual(cache.get(map, notes, 'different'), first);

  const changedMap = {
    ...map,
    nodes: [{ id: 'a', parentId: null, x: 0, y: 0 }]
  };
  assert.notEqual(cache.get(changedMap, notes, 'needle'), first);

  // The map can keep its structure while the repository replaces a loaded note.
  // In that case the cache must not reuse a result computed from the old note.
  const originalNote = { title: 'Original', summary: '', detail: '' };
  const loaded = new Map([['a', originalNote]]);
  const withNote = cache.get(changedMap, loaded, 'needle');
  assert.equal(cache.get(changedMap, loaded, 'needle'), withNote);
  loaded.set('a', { ...originalNote, title: 'Updated' });
  const afterReplacement = cache.get(changedMap, loaded, 'needle');
  assert.notEqual(afterReplacement, withNote);
  assert.equal(cache.get(changedMap, loaded, 'needle'), afterReplacement);

  // A missing note and a subsequently loaded note are different snapshots.
  loaded.delete('a');
  const missing = cache.get(changedMap, loaded, 'needle');
  assert.notEqual(missing, afterReplacement);
  loaded.set('a', originalNote);
  assert.notEqual(cache.get(changedMap, loaded, 'needle'), missing);

  // Updates replace the Note snapshot. A cached result must not read its title again.
  let reads = 0;
  const replacement = {
    get title() { reads++; return 'needle'; },
    summary: '',
    detail: ''
  };
  loaded.set('a', replacement);
  const matched = cache.get(changedMap, loaded, 'needle');
  assert.deepEqual(Array.from(matched.matches), ['a']);
  assert.equal(reads, 1);
  assert.equal(cache.get(changedMap, loaded, 'needle'), matched);
  assert.equal(reads, 1);
});

test('search cache invalidates on AIM visibility but not unrelated layout decorations', () => {
  const { MapSearchResultCache } = load('experiences/visual-map/map-search-result-cache.ts');
  const cache = new MapSearchResultCache();
  const map = {
    nodes: [
      { id: 's', parentId: null, x: 0, y: 0 },
      { id: 'c', parentId: null, x: 0, y: 100 }
    ],
    layout: { direction: 'right' },
    aim: { branches: [{ results: [{ kind: 'synthesis', nodeId: 's', runId: 'run' }] }] }
  };
  const notes = new Map([['s', { title: 'needle', summary: '', detail: '' }]]);
  const first = cache.get(map, notes, 'needle');
  assert.deepEqual(Array.from(first.matches), ['s']);
  map.nodes[0].width = 500;
  assert.equal(cache.get(map, notes, 'needle'), first, 'card size does not affect search order');
  map.aim.branches[0].results.push({ kind: 'conclusion', nodeId: 'c', runId: 'run' });
  const after = cache.get(map, notes, 'needle');
  assert.notEqual(after, first);
  assert.deepEqual(Array.from(after.matches), []);
});

test('book pipeline body cleanup owns standalone note-body normalization and validation', () => {
  const cleanup = load('experiences/visual-map/book-pipeline-body-cleanup.ts');
  const url = 'https://example.com/figure.png';
  const body = `![figure](${url})`;

  assert.deepEqual(Array.from(cleanup.bodyImageUrls(body)), [url]);
  assert.equal(cleanup.unsafeBody(body, new Set([url])), false);
  assert.equal(cleanup.unsafeBody(body, new Set()), true);
  assert.equal(cleanup.replaceBodyImages(body, new Map([[url, 'No picture']])), 'No picture');

  const source = fs.readFileSync(path.join(root, 'experiences/visual-map/book-pipeline-run.ts'), 'utf8');
  assert.match(source, /from ["']\.\/book-pipeline-body-cleanup["']/);
  const cleanupSource = fs.readFileSync(path.join(root, 'experiences/visual-map/book-pipeline-body-cleanup.ts'), 'utf8');
  assert.doesNotMatch(cleanupSource, /from [\"'][^\"']*book-pipeline-run[\"']/);
});

test('map chat action presentation resolves new references before reading the view and formats results independently', () => {
  const { chatActionLabel, chatRefTitles, chatLine } = load('experiences/visual-map/map-chat-action-presentation.ts');
  const { t } = load('i18n.ts');
  const refs = chatRefTitles([{ kind: 'add_child', ref: 'r', title: 'New card' }]);
  let reads = 0;
  const ports = {
    nodeCount: 9,
    titleOf: id => { reads++; return id === 'existing' ? 'Existing card' : undefined; },
    anchorNoteOf: () => undefined,
    modelOf: id => id === 'existing' ? 'one' : undefined,
    currentModelId: () => 'default',
    modelLabel: model => model,
    relationName: kind => kind
  };
  const [ref] = refs.keys();
  assert.equal(chatActionLabel(ports, { kind: 'delete_topic', nodeId: ref }, refs), t('ui.map_chat_do_delete_0', 'New card'));
  assert.equal(reads, 0);
  assert.equal(chatActionLabel(ports, { kind: 'delete_topic', nodeId: 'existing' }), t('ui.map_chat_do_delete_0', 'Existing card'));
  assert.equal(reads, 1);
  assert.equal(chatActionLabel(ports, { kind: 'select_topics', all: true, nodeIds: [] }), t('ui.map_chat_do_select_0', 9));
  assert.equal(chatLine('label', { status: 'done', label: 'actual' }).text, t('ui.map_chat_line_done_0', 'actual'));
  assert.equal(chatLine('label', { status: 'failed', reason: 'reason' }).text, t('ui.map_chat_line_failed_0_1', 'label', 'reason'));
});
