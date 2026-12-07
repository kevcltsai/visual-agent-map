// Whole-book settings in the "Create research map" dialog (06): six optional fields, written to the root topic only when filled,
// always as single quoted lines; the first pipeline start fills missing roles (first level intro, the rest body) and keeps existing ones.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support.cjs');
const { until, plain } = S;
const { BookPipelineRuns } = S.load('experiences/visual-map/book-pipeline-run.ts');
const { BOOK_SETTING_FIELDS, readBookSourceCheck, bookSourceCheckFrontmatter, readBookTokenLimit, bookTokenLimitFrontmatter, clampBookTokenLimit, BOOK_TOKEN_LIMIT_MIN, BOOK_TOKEN_LIMIT_MAX, BOOK_FINISH_CALLS, BOOK_NEW_CHAPTER_CALLS } = S.load('core/book-pipeline/model.ts');
const { bookBaseCalls, bookEstimatedCalls, bookEstimatedTokens, bookAutoTokenLimit, bookCallCap, bookChapterCalls } = S.load('core/book-pipeline/estimate.ts');
const { cleanBookSettingsInput, BOOK_SETTING_INPUT_MAX } = S.load('core/book-pipeline/settings.ts');

test('cleanBookSettingsInput drops empty, non-string and over-long input', () => {
  assert.deepEqual(plain(cleanBookSettingsInput(undefined)), {});
  assert.deepEqual(plain(cleanBookSettingsInput({ reader: '   ', goal: 5, angle: null })), {});
  assert.equal(cleanBookSettingsInput({ goal: 'g'.repeat(300) }).goal.length, 200);
  assert.deepEqual(cleanBookSettingsInput({ style: '😀'.repeat(250) }).style, '😀'.repeat(200));
});

test('cleanBookSettingsInput removes control characters (NUL, escape, tab)', () => {
  assert.deepEqual(plain(cleanBookSettingsInput({ reader: 'a\u0000b\u001bc\u007fd\te' })), { reader: 'a b c d e' });
  assert.deepEqual(plain(cleanBookSettingsInput({ goal: '\u0000\u0001' })), {});
});

test('the global plan does not overwrite a role the owner already set', async () => {
  const data = S.fixture('zh-TW');
  const { repo, contents } = data;
  const mapPath = await repo.createMap('Book');
  const doc = await repo.readMap(mapPath);
  const nodes = [];
  for (const title of ['Root', 'A', 'B', 'A1']) nodes.push(await repo.createNote(title, 'm', doc, mapPath, 'workspace', { summary: `s ${title}` }));
  nodes.forEach((n, i) => { n.x = i * 300; n.y = 0; if (i === 1 || i === 2) n.parentId = nodes[0].id; if (i === 3) n.parentId = nodes[1].id; });
  await repo.updateMap(mapPath, d => { d.nodes.push(...nodes); });
  await repo.writePipelineFields(nodes[2].path, { bookRole: 'gallery' });
  let queue = Promise.resolve(), ids = 0;
  const ports = {
    mutate: work => { const next = queue.then(work); queue = next.catch(() => undefined); return next; },
    readMap: p => repo.readMap(p), updateMap: (p, c) => repo.updateMap(p, c),
    readCard: async p => { const n = await repo.readNote(p); return { path: p, title: n.title, summary: n.summary, prompt: n.prompt, detail: n.detail, raw: contents.get(p), settings: n.bookSettings ?? {}, fields: { ...(n.pipelineStage ? { pipelineStage: n.pipelineStage } : {}), ...(n.bookRole ? { bookRole: n.bookRole } : {}) } }; },
    writePipelineFields: (p, patch) => repo.writePipelineFields(p, patch),
    updateNoteGuarded: (p, patch, o) => repo.updateNoteGuarded(p, patch, o),
    updateNoteRawGuarded: (p, t, o) => repo.updateNoteRawGuarded(p, t, o),
    // the whole-book plan proposes a role for every card; a card the owner already gave a role keeps it
    runPlan: async (step, request, run) => {
      await run.admission.reserve();
      if (step.id === 'book-pipeline.global-plan') return { thread: 't', cards: nodes.map(n => ({ id: n.id, role: 'closing' })), materials: [], decisions: {} };
      return { covers: 'c', entry: 'e', handoff: 'h', previous: 'p', next: 'n', checklist: [{ id: 'C1', type: 'structure', text: 'x' }] };
    },
    runProofread: async () => { throw new Error('unused'); }, author: async () => { throw new Error('unused'); },
    probeImage: async () => ({ ok: true }), backupNote: async p => ({ ok: true, path: `${p}.bak` }),
    blocked: () => false, config: () => ({ planModel: 'm1', authorModel: 'm2', imageModel: 'm4', proofModel: 'm3', reasoning: 'low', language: 'zh-TW' }),
    now: () => '2026-11-17T00:00:00.000Z', newId: () => `run-${++ids}`, log: () => {}
  };
  const runs = new BookPipelineRuns(ports);
  await runs.start(mapPath);
  for (let i = 0; i < 40; i++) await new Promise(r => setImmediate(r));
  const roles = await Promise.all(nodes.map(async n => (await repo.readNote(n.path)).bookRole));
  // the plan may replace the defaults this start filled, but never the owner's value (B)
  assert.deepEqual(roles, ['closing', 'closing', 'gallery', 'closing']);
});

test('role defaults before the plan: root and first level intro, deeper body, existing value kept (plan returns the defaults)', async () => {
  const data = S.fixture('zh-TW');
  const { repo, contents } = data;
  const mapPath = await repo.createMap('Book2');
  const doc = await repo.readMap(mapPath);
  const nodes = [];
  for (const title of ['Root', 'A', 'B', 'A1']) nodes.push(await repo.createNote(title, 'm', doc, mapPath, 'workspace', { summary: `s ${title}` }));
  nodes.forEach((n, i) => { n.x = i * 300; n.y = 0; if (i === 1 || i === 2) n.parentId = nodes[0].id; if (i === 3) n.parentId = nodes[1].id; });
  await repo.updateMap(mapPath, d => { d.nodes.push(...nodes); });
  await repo.writePipelineFields(nodes[2].path, { bookRole: 'closing' });
  let queue = Promise.resolve(), ids = 0, planned;
  const ports = {
    mutate: work => { const next = queue.then(work); queue = next.catch(() => undefined); return next; },
    readMap: p => repo.readMap(p), updateMap: (p, c) => repo.updateMap(p, c),
    readCard: async p => { const n = await repo.readNote(p); return { path: p, title: n.title, summary: n.summary, prompt: n.prompt, detail: n.detail, raw: contents.get(p), settings: {}, fields: { ...(n.pipelineStage ? { pipelineStage: n.pipelineStage } : {}), ...(n.bookRole ? { bookRole: n.bookRole } : {}) } }; },
    writePipelineFields: (p, patch) => repo.writePipelineFields(p, patch),
    updateNoteGuarded: (p, patch, o) => repo.updateNoteGuarded(p, patch, o),
    updateNoteRawGuarded: (p, t, o) => repo.updateNoteRawGuarded(p, t, o),
    runPlan: async (step, request, run) => { await run.admission.reserve(); throw new Error('plan fails'); },
    runProofread: async () => { throw new Error('unused'); }, author: async () => { throw new Error('unused'); },
    probeImage: async () => ({ ok: true }), backupNote: async p => ({ ok: true, path: `${p}.bak` }),
    blocked: () => false, config: () => ({ planModel: 'm1', authorModel: 'm2', imageModel: 'm4', proofModel: 'm3', reasoning: 'low', language: 'zh-TW' }),
    now: () => '2026-11-17T00:00:00.000Z', newId: () => `run-${++ids}`, log: () => {}
  };
  const runs = new BookPipelineRuns(ports);
  await runs.start(mapPath);
  for (let i = 0; i < 40; i++) await new Promise(r => setImmediate(r));
  const roles = await Promise.all(nodes.map(async n => (await repo.readNote(n.path)).bookRole));
  assert.deepEqual(roles, ['intro', 'intro', 'closing', 'body']);
  await runs.stop?.(mapPath);
});

test('i18n: all three languages carry the picture-book field labels and empty-field hint', () => {
  const keys = [...BOOK_SETTING_FIELDS.map(field => `ui.book_setting_${field}`), 'ui.book_setting_empty'];
  const { translate } = S.load('i18n.ts');
  for (const lang of ['zh-TW', 'zh-CN', 'en']) {
    const text = fs.readFileSync(path.join(S.root, `i18n/${lang}.ts`), 'utf8');
    for (const key of keys) {
      assert.ok(text.includes(`"${key}":`), `${lang} ${key}`);
      assert.notEqual(translate(lang, key), key, `${lang} ${key} resolves`);
      assert.ok(translate(lang, key).trim(), `${lang} ${key} is nonempty`);
    }
    assert.ok(!text.includes('"coffee.book_'), `${lang}: retired namespace`);
  }
  assert.equal(BOOK_SETTING_FIELDS.length, 6);
});

test('book-source-check: only "open" reads as open; summary writes no key; the root note round-trips it without touching the six settings', async () => {
  assert.equal(readBookSourceCheck({}), 'summary'); assert.equal(readBookSourceCheck({ 'book-source-check': 'summary' }), 'summary');
  assert.equal(readBookSourceCheck({ 'book-source-check': 'OPEN' }), 'summary'); assert.equal(readBookSourceCheck({ 'book-source-check': 'open' }), 'open');
  assert.deepEqual(plain(bookSourceCheckFrontmatter('open')), { 'book-source-check': 'open' });
  assert.deepEqual(plain(bookSourceCheckFrontmatter('summary')), { 'book-source-check': null });
  const { repo, contents } = S.fixture('zh-TW');
  const mapPath = await repo.createMap('Book');
  const doc = await repo.readMap(mapPath);
  const root = await repo.createNote('Root', 'm', doc, mapPath, 'workspace', { summary: 's' });
  const rootPath = root.path;
  await repo.writeBookSettings(rootPath, { reader: 'kids' });
  assert.equal((await repo.readNote(rootPath)).bookSourceCheck, undefined);
  await repo.writeBookSourceCheck(rootPath, 'open');
  assert.match(contents.get(rootPath), /^book-source-check: "?open"?$/m);
  const note = await repo.readNote(rootPath);
  assert.equal(note.bookSourceCheck, 'open'); assert.deepEqual(plain(note.bookSettings), { reader: 'kids' });
  assert.equal(/settingsVersion|settings-version/.test(contents.get(rootPath)), false);
  await repo.writeBookSourceCheck(rootPath, 'summary');
  assert.equal(/book-source-check/.test(contents.get(rootPath)), false, 'summary removes the key');
  assert.equal((await repo.readNote(rootPath)).bookSourceCheck, undefined);
  assert.deepEqual(plain((await repo.readNote(rootPath)).bookSettings), { reader: 'kids' });
});

test('book-token-limit: reads a number or numeric string held to 1M..500M; anything else is automatic; automatic writes no key', () => {
  assert.equal(BOOK_TOKEN_LIMIT_MIN, 1_000_000); assert.equal(BOOK_TOKEN_LIMIT_MAX, 500_000_000);
  assert.equal(readBookTokenLimit({}), undefined);
  assert.equal(readBookTokenLimit({ 'book-token-limit': 30_000_000 }), 30_000_000);
  assert.equal(readBookTokenLimit({ 'book-token-limit': '30000000' }), 30_000_000);
  assert.equal(readBookTokenLimit({ 'book-token-limit': 10 }), 1_000_000, 'below the minimum');
  assert.equal(readBookTokenLimit({ 'book-token-limit': 9_999_999_999 }), 500_000_000, 'above the maximum');
  assert.equal(readBookTokenLimit({ 'book-token-limit': 1_000_000 }), 1_000_000); assert.equal(readBookTokenLimit({ 'book-token-limit': 500_000_000 }), 500_000_000);
  for (const bad of ['auto', '', 'abc', null, true, NaN, '12x', [], {}]) assert.equal(readBookTokenLimit({ 'book-token-limit': bad }), undefined, String(bad));
  assert.equal(clampBookTokenLimit(999_999.4), 1_000_000); assert.equal(clampBookTokenLimit(5_000_000.6), 5_000_001);
  assert.deepEqual(plain(bookTokenLimitFrontmatter(30_000_000)), { 'book-token-limit': 30_000_000 });
  assert.deepEqual(plain(bookTokenLimitFrontmatter(undefined)), { 'book-token-limit': null });
  assert.deepEqual(plain(bookTokenLimitFrontmatter(1)), { 'book-token-limit': 1_000_000 });
});

test('estimate: the no-failure calls are bookBaseCalls (the whole-book layer includes one chapter read-through per possible chapter page); the estimate adds a fifth for failed-step retries; tokens = calls x 35,000; the automatic token limit is max(10M, the estimate); the internal call cap is max(300, 1.5 x the estimate)', () => {
  assert.equal(bookBaseCalls(10), 191); assert.equal(bookBaseCalls(15), 284); assert.equal(bookBaseCalls(1), 19); assert.equal(bookBaseCalls(2), 42);
  assert.equal(bookEstimatedCalls(10), 230, 'retries included: ceil(191 x 1.2)'); assert.equal(bookEstimatedCalls(15), 341); assert.equal(bookEstimatedCalls(1), 23); assert.equal(bookEstimatedCalls(2), 51);
  for (const n of [1, 2, 10, 15, 20]) assert.ok(bookEstimatedCalls(n) > bookBaseCalls(n), `${n} cards: the retries are in the estimate`);
  assert.equal(bookEstimatedTokens(20), 452 * 35_000);
  assert.equal(bookAutoTokenLimit(2), 10_000_000, 'a small book: the floor'); assert.equal(bookAutoTokenLimit(10), 10_000_000, '230 x 35k = 8.05M: still the floor');
  assert.equal(bookAutoTokenLimit(15), 341 * 35_000); assert.equal(bookAutoTokenLimit(20), 452 * 35_000);
  assert.equal(bookAutoTokenLimit(20), bookEstimatedTokens(20), 'the one number the start card shows is the limit');
  assert.equal(bookCallCap(2), 300); assert.equal(bookCallCap(10), 345); assert.equal(bookCallCap(20), Math.ceil(1.5 * 452));
  assert.equal(BOOK_FINISH_CALLS, bookChapterCalls().proof + bookChapterCalls().aiProof, 'the scheduler keeps a started chapter its proofs');
  const per = bookChapterCalls(); assert.equal(BOOK_NEW_CHAPTER_CALLS, per.write + per.images + per.look + per.diagram + per.proof + per.aiProof, 'a new chapter after its plan');
});

test('book-token-limit: the root note round-trips it without touching the six settings or the source check; automatic removes the key', async () => {
  const { repo, contents } = S.fixture('zh-TW');
  const mapPath = await repo.createMap('Book');
  const doc = await repo.readMap(mapPath);
  const root = await repo.createNote('Root', 'm', doc, mapPath, 'workspace', { summary: 's' });
  const rootPath = root.path;
  await repo.writeBookSettings(rootPath, { reader: 'kids' });
  assert.equal((await repo.readNote(rootPath)).bookTokenLimit, undefined, 'no key = automatic');
  await repo.writeBookTokenLimit(rootPath, 30_000_000);
  assert.match(contents.get(rootPath), /^book-token-limit: 30000000$/m);
  const note = await repo.readNote(rootPath);
  assert.equal(note.bookTokenLimit, 30_000_000); assert.deepEqual(plain(note.bookSettings), { reader: 'kids' });
  await repo.writeBookTokenLimit(rootPath, 9_999_999_999);
  assert.match(contents.get(rootPath), /^book-token-limit: 500000000$/m, 'written held to the range');
  await repo.writeBookTokenLimit(rootPath, undefined);
  assert.equal(/book-token-limit/.test(contents.get(rootPath)), false, 'automatic removes the key');
  assert.equal((await repo.readNote(rootPath)).bookTokenLimit, undefined);
  assert.deepEqual(plain((await repo.readNote(rootPath)).bookSettings), { reader: 'kids' });
});
