// Picture-book engine v2, stored state: Map.md bookPipeline (absent / usable / legacy / unusable), frontmatter fields, budget, result
// fence, and the bible (checks, diff, edits, sidecar file).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');

const st = load('core/book/state.ts');
const bible = load('core/book/bible.ts');
const plain = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

const run = (extra = {}) => ({
  v: 2,
  runId: 'r1',
  phase: 'drafting',
  status: 'running',
  stopEpoch: 0,
  revision: 3,
  budget: { used: 2, limit: 300 },
  order: ['a', 'b'],
  chapters: {
    a: { title: 'A', path: 'a.md', rev: 1, state: 'planned', attempts: 0 },
    b: { title: 'B', path: 'b.md', rev: 1, state: 'planned', attempts: 0 }
  },
  bibleRev: 1,
  factsKey: 'k',
  startedAt: '2026-12-02T00:00:00Z',
  phaseStartedAt: '2026-12-02T00:00:00Z',
  ...extra
});

test('bookPipeline: absent, usable v2, v1 unfinished is legacy, v1 done is absent, v:3 and junk are unusable', () => {
  assert.equal(st.readBookRun({}).kind, 'absent');
  const usable = st.readBookRun({ bookPipeline: run() });
  assert.equal(usable.kind, 'usable');
  assert.equal(usable.data.runId, 'r1');
  assert.equal(st.readBookRun({ bookPipeline: { v: 1, phase: 'writing' } }).kind, 'legacy');
  assert.equal(st.readBookRun({ bookPipeline: { v: 1 } }).kind, 'legacy');
  assert.equal(st.readBookRun({ bookPipeline: { v: 1, phase: 'done' } }).kind, 'absent');
  assert.equal(st.readBookRun({ bookPipeline: run({ v: 3 }) }).kind, 'unusable');
  for (const junk of [null, 'x', 5, [], run({ v: undefined })])
    assert.equal(st.readBookRun({ bookPipeline: junk }).kind, 'unusable', JSON.stringify(junk));
});

test('bookPipeline v2: each malformed field makes the whole value unusable', () => {
  const bad = [
    { runId: '' },
    { phase: 'nope' },
    { status: 'paused' },
    { pauseReason: 'x' },
    { failureCode: 'has space' },
    { changed: { added: [1], missing: [] } },
    { stopEpoch: -1 },
    { revision: 1.5 },
    { budget: { used: 0, limit: 0 } },
    { order: ['a', 'a'] },
    { accepted: [''] },
    { chapters: { a: { title: 'A', path: 'a.md', rev: 1, state: 'weird', attempts: 0 } } },
    { chapters: { a: { title: 'A', path: 'a.md', rev: 1, state: 'planned', attempts: 0, autoRole: false } } },
    { factsKey: 1 },
    { gateTrace: [1] },
    { startedAt: 1 },
    { editor: { key: 'k', attempts: 0, open: [{ chapterId: 'a' }] } },
    { proof: { a: { key: 1, attempts: 0 } } },
    { structureEdit: { runId: 'r', applied: [], rejected: [] } }
  ];
  for (const patch of bad) assert.equal(st.readBookRun({ bookPipeline: run(patch) }).kind, 'unusable', JSON.stringify(patch));
  const good = run({
    pauseReason: 'failed',
    failureCode: 'provider',
    editor: { key: 'k', attempts: 1, open: [{ chapterId: 'a', quote: 'q', problem: 'p' }] },
    proof: { a: { key: 'k', attempts: 1 } },
    structureEdit: { runId: 'r', applied: [], rejected: [], before: { rootId: 'x', nodes: [] } }
  });
  assert.equal(st.readBookRun({ bookPipeline: good }).kind, 'usable');
});

test('a run that was running when the app closed reads as stopped; the card lock follows the phase', () => {
  assert.equal(st.stoppedOnLoad(run()).status, 'stopped');
  const stopped = run({ status: 'stopped' });
  assert.equal(st.stoppedOnLoad(stopped), stopped);
  assert.deepEqual(plain(st.bookCardLock(undefined)), { ai: false, structure: false });
  assert.deepEqual(plain(st.bookCardLock('done')), { ai: false, structure: false });
  assert.deepEqual(plain(st.bookCardLock('gate')), { ai: true, structure: false });
  assert.deepEqual(plain(st.bookCardLock('drafting')), { ai: true, structure: true });
  assert.deepEqual(plain(st.bookCardLock('drafting', true)), { ai: true, structure: true, stopped: true });
  assert.deepEqual(plain(st.bookCardLock('done', true)), { ai: false, structure: false });
});

test('order, map difference, budget and fence', () => {
  const data = run({ order: ['a', 'b', 'c'], accepted: ['a', 'b', 'c'] });
  data.chapters.c = { title: 'C', path: 'c.md', rev: 1, state: 'removed', attempts: 0 };
  assert.deepEqual(plain(st.effectiveOrder(data)), ['a', 'b']);
  assert.deepEqual(plain(st.mapDifference(data, ['a', 'x'])), { added: ['x'], missing: ['b'] });
  assert.deepEqual(plain(st.reserveBudget({ used: 299, limit: 300 })), { used: 300, limit: 300 });
  assert.equal(st.reserveBudget({ used: 300, limit: 300 }), null);
  assert.deepEqual(plain(st.refundBudget({ used: 1, limit: 300 }, 5)), { used: 0, limit: 300 });
  const fence = { runId: 'r1', stopEpoch: 0 };
  assert.equal(st.fenceHolds(data, fence), true);
  assert.equal(st.fenceHolds(undefined, fence), false);
  assert.equal(st.fenceHolds({ ...data, stopEpoch: 1 }, fence), false, 'an owner stop voids results in flight');
  assert.equal(st.fenceHolds({ ...data, runId: 'r2' }, fence), false);
  assert.equal(st.fenceHolds({ ...data, status: 'stopped' }, fence), false);
  assert.equal(st.fenceHolds(data, { ...fence, chapterId: 'a', rev: 1 }), true);
  assert.equal(st.fenceHolds(data, { ...fence, chapterId: 'a', rev: 2 }), false, 'a newer write voids it');
  assert.equal(st.fenceHolds(data, { ...fence, chapterId: 'c', rev: 1 }), false, 'a removed chapter');
  assert.equal(st.fenceHolds(data, { ...fence, chapterId: 'zz', rev: 1 }), false);
});

test('frontmatter fields: read, write, patch semantics', () => {
  const fm = { 'pipeline-stage': 'written', 'book-role': 'body', 'book-role-by': 'ai', 'pipeline-issue': '  a\n b  ' };
  assert.deepEqual(plain(st.readPipelineFields(fm)), {
    pipelineStage: 'written',
    bookRole: 'body',
    bookRoleBy: 'ai',
    pipelineIssue: 'a b'
  });
  assert.deepEqual(plain(st.readPipelineFields({ 'pipeline-stage': 'bogus', 'pipeline-role': 'x', 'pipeline-seam': 'y' })), {});
  assert.equal(st.plainPipelineLine('x'.repeat(500)).length, 200);
  assert.equal(st.plainPipelineLine('  '), undefined);
  assert.deepEqual(plain(st.pipelineFrontmatter({ pipelineStage: 'checked', bookRole: null, pipelineIssue: undefined })), {
    'pipeline-stage': 'checked',
    'book-role': null
  });
  assert.deepEqual(plain(st.pipelineFrontmatter({ pipelineStage: 'bogus' })), { 'pipeline-stage': null });
  assert.deepEqual(plain(st.readBookSettings({ 'book-reader': ' 新手 ', 'book-length': 3000, 'book-tone': '', 'book-structure': '故事弧' })), {
    reader: '新手',
    length: '3000',
    structure: '故事弧'
  });
  assert.deepEqual(plain(st.bookSettingsFrontmatter({ reader: ' a  b ', goal: null, tone: '  ', angle: undefined })), {
    'book-reader': 'a b',
    'book-goal': null,
    'book-tone': null
  });
});

const chapter = (id, extra = {}) => ({ id, title: id, role: 'body', thesis: 't', covers: [], overview: false, examples: [], ...extra });
const book = (extra = {}) => ({
  v: 1,
  title: 'T',
  reader: 'r',
  goal: 'g',
  architecture: 'narrative',
  through: 'x',
  threads: [],
  voice: { sample: 's', rules: [] },
  style: { years: 'ad', numerals: 'arabic' },
  terms: [],
  chapters: [chapter('a'), chapter('b')],
  factSummaries: {},
  ...extra
});
const codes = b => plain(bible.checkBible(b).map(p => p.code));

test('bible checks: one example in two chapters, a thread to a missing chapter, and the other rules', () => {
  assert.deepEqual(codes(book()), []);
  const shared = book({
    chapters: [chapter('a', { examples: [{ name: '蒙娜麗莎', angle: 'x' }] }), chapter('b', { examples: [{ name: ' 蒙娜 麗莎', angle: 'y' }] })]
  });
  assert.deepEqual(codes(shared), ['example_shared']);
  assert.deepEqual(codes(book({ threads: [{ name: 't', kind: 'setup', plantIn: 'a', payoffIn: ['zz'] }] })), ['thread_unknown_chapter']);
  assert.deepEqual(codes(book({ threads: [{ name: 't', kind: 'character', plantIn: 'nope', payoffIn: [] }] })), ['thread_unknown_chapter']);
  assert.deepEqual(codes(book({ chapters: [chapter('a'), chapter('a')] })), ['duplicate_chapter']);
  assert.deepEqual(codes(book({ chapters: [chapter('a', { thesis: 'x'.repeat(81) })] })), ['thesis_too_long']);
  assert.deepEqual(codes(book({ chapters: [chapter('a', { children: ['q'] })] })), ['children_unknown']);
  assert.deepEqual(codes(book({ through: 'x'.repeat(161) })), ['through_too_long']);
  assert.deepEqual(codes(book({ voice: { sample: 'x'.repeat(401), rules: [] } })), ['voice_too_long']);
  assert.deepEqual(codes(book({ factSummaries: { a: 'x'.repeat(301) } })), ['summary_too_long']);
  assert.deepEqual(codes(book({ terms: [{ canonical: ' ', variants: [] }] })), ['term_empty']);
  assert.deepEqual(codes(book({ terms: [{ canonical: 'A', variants: ['B'] }, { canonical: 'B', variants: [] }] })), ['term_conflict']);
});

test('bible diff: only a changed chapter entry is researched again; book-wide changes only tell the writers', () => {
  const before = book();
  const same = bible.diffBible(before, { ...before, through: '新的主線', factSummaries: { a: 's' } });
  assert.deepEqual(plain(same), { research: [], removed: [], bookChanged: true });
  const bridge = { ...before, chapters: [chapter('a', { bridge: '轉場' }), chapter('b')] };
  assert.deepEqual(plain(bible.diffBible(before, bridge)), { research: [], removed: [], bookChanged: false });
  const changed = { ...before, chapters: [chapter('a', { thesis: '改' }), chapter('c')] };
  assert.deepEqual(plain(bible.diffBible(before, changed)), { research: ['a', 'c'], removed: ['b'], bookChanged: false });
  assert.notEqual(bible.planKey(chapter('a')), bible.planKey(chapter('a', { covers: ['x'] })));
});

test('bible edits: chapter and book edits apply on a copy; structure edits leave the bible alone; term hits', () => {
  const b = book();
  const out = bible.applyBibleEdit(b, { kind: 'chapter', chapterId: 'a', thesis: '新', role: 'intro' });
  assert.equal(out.chapters[0].thesis, '新');
  assert.equal(out.chapters[0].role, 'intro');
  assert.equal(b.chapters[0].thesis, 't', 'the input is not changed');
  assert.equal(out.chapters[1], b.chapters[1]);
  assert.equal(bible.applyBibleEdit(b, { kind: 'book', goal: 'G', reader: undefined }).reader, 'r');
  assert.equal(bible.applyBibleEdit(b, { kind: 'book', goal: 'G' }).goal, 'G');
  assert.equal(bible.applyBibleEdit(b, { kind: 'structure', op: { id: 'o', reason: '', kind: 'remove', card: 'a' } }), b);
  assert.equal(bible.applyBibleEdit(b, { kind: 'chapter', chapterId: 'nope', thesis: 'x' }).chapters.length, 2);
  assert.deepEqual(plain(bible.termHits('用了ＡＩ助理', { terms: [{ canonical: 'AI', variants: ['AI', 'a.i.'] }] })), [['AI', 'AI']]);
  assert.equal(bible.bibleText(b), JSON.stringify(b));
});

test('sidecar: round trip; damaged, missing, other version and wrong shapes read as null', () => {
  const side = { v: 1, bibleRev: 2, bible: book(), facts: {} };
  assert.deepEqual(plain(bible.readSidecar(bible.sidecarText(side))), side);
  for (const text of [null, '', '{', '[]', JSON.stringify({ ...side, v: 2 }), JSON.stringify({ ...side, bibleRev: 'x' }), JSON.stringify({ ...side, facts: [] }),
    JSON.stringify({ ...side, bible: { ...side.bible, architecture: 'mindmap' } }),
    JSON.stringify({ ...side, bible: { ...side.bible, chapters: [{ id: 'a' }] } })])
    assert.equal(bible.readSidecar(text), null, String(text));
});

test('v1 shapes seen in real books (structure only): a finished one reads as absent, an unfinished one as legacy', () => {
  const finished = {
    v: 1,
    runId: 'r',
    phase: 'done',
    status: 'running',
    order: ['a'],
    globalPlanned: true,
    attempts: { global: 1, a: { plan: 1, write: 1, proof: 1 } },
    revisions: { a: 2 },
    autoRoles: ['a'],
    budget: { used: 29, limit: 300 },
    revision: 77,
    startedAt: '2026-11-17T00:00:00Z',
    phaseStartedAt: '2026-11-17T00:00:00Z'
  };
  const planning = { v: 1, runId: 'r', phase: 'planning', status: 'stopped', order: ['a', 'b'], accepted: ['a', 'b'] };
  assert.equal(st.readBookRun({ bookPipeline: finished }).kind, 'absent');
  assert.equal(st.readBookRun({ bookPipeline: planning }).kind, 'legacy');
  assert.equal(st.readBookRun({ bookPipeline: { ...planning, v: 3 } }).kind, 'unusable');
});

test('plan edits of architecture, through-line, threads and bridge: applied, no re-research, thread ids still checked', () => {
  const b = book();
  const threads = [{ name: '主角', kind: 'character', plantIn: 'a', payoffIn: ['b'] }];
  const book2 = bible.applyBibleEdit(b, { kind: 'book', architecture: 'investigation', through: '新主線', threads });
  assert.equal(book2.architecture, 'investigation');
  assert.equal(book2.through, '新主線');
  assert.deepEqual(plain(book2.threads), threads);
  assert.equal(b.architecture, 'narrative', 'the input is not changed');
  const bridged = bible.applyBibleEdit(book2, { kind: 'chapter', chapterId: 'a', bridge: '帶到下一章' });
  assert.equal(bridged.chapters[0].bridge, '帶到下一章');
  const diff = bible.diffBible(b, bridged);
  assert.deepEqual(plain(diff), { research: [], removed: [], bookChanged: true });
  assert.deepEqual(codes(bridged), []);
  const dangling = bible.applyBibleEdit(b, {
    kind: 'book',
    threads: [{ name: '伏筆', kind: 'setup', plantIn: 'a', payoffIn: ['gone'] }]
  });
  assert.deepEqual(codes(dangling), ['thread_unknown_chapter']);
});

// The root topic's book settings go to the note and come back, all seven fields (the book's architecture included).
test('writeBookSettings then readNote returns every setting field, including structure; null clears one', async () => {
  const S = require('./support.cjs');
  const { repo, app } = S.fixture('en');
  const MAP = 'Agent Workspace/Topics/map-a/Map.md';
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, S.core.serializeMap(mapDoc));
  const root = await repo.createNote('Book', 'gpt-6-luna', mapDoc, MAP, 'workspace');
  const all = { reader: 'r', goal: 'g', angle: 'a', tone: 't', length: 'l', style: 's', structure: 'chapters in time order' };
  await repo.writeBookSettings(root.path, all);
  assert.deepEqual({ ...(await repo.readNote(root.path)).bookSettings }, all);
  await repo.writeBookSettings(root.path, { structure: null });
  const { structure, ...rest } = all;
  assert.deepEqual({ ...(await repo.readNote(root.path)).bookSettings }, rest);
});

test('roleIsOwners: book-role-by decides once written; a stale legacy pipeline-role counts only when book-role-by is absent', () => {
  assert.equal(st.roleIsOwners({ 'book-role': 'intro', 'book-role-by': 'owner' }), true);
  assert.equal(st.roleIsOwners({ 'book-role': 'gallery', 'pipeline-role': 'body' }), true, 'legacy hand edit');
  assert.equal(st.roleIsOwners({ 'book-role': 'body', 'pipeline-role': 'body' }), false);
  assert.equal(st.roleIsOwners({ 'book-role': 'intro', 'book-role-by': 'ai', 'pipeline-role': 'body' }), false, 'v2 AI re-plan of a legacy note stays the AI\'s');
  assert.equal(st.roleIsOwners({ 'book-role': 'gallery', 'book-role-by': 'ai', 'pipeline-role': 'body' }), false, 'handing a legacy hand-set role to AI takes effect');
  assert.equal(st.roleIsOwners({ 'book-role': 'gallery', 'book-role-by': '', 'pipeline-role': 'body' }), true, 'empty book-role-by reads as absent');
  assert.equal(st.roleIsOwners({ 'book-role': 'gallery', 'book-role-by': null, 'pipeline-role': 'body' }), true, 'null book-role-by reads as absent');
  assert.equal(st.roleIsOwners({ 'book-role': 'body', 'book-role-by': null, 'pipeline-role': 'body' }), false);
});

test('roleIsOwners: a hand-typed book-role-by "Owner" (any case, spaces) or YAML true reads as owner', () => {
  for (const by of ['Owner', ' OWNER ', 'owner ', true]) assert.equal(st.roleIsOwners({ 'book-role': 'intro', 'book-role-by': by }), true, String(by));
  for (const by of ['AI', ' ai', false]) assert.equal(st.roleIsOwners({ 'book-role': 'intro', 'book-role-by': by }), false, String(by));
});
