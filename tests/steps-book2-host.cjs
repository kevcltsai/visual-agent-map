// Picture-book engine v2, B4 C3: the plugin-side BookHost (experiences/visual-map/book-run.ts) driven with plain fakes (no Obsidian, no network, no AI).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { load } = require('./support-replay.cjs');
const host = load('experiences/visual-map/book-run.ts', { obsidian: S.obsidian }, { window: { setTimeout, clearTimeout } });
const types = S.load('core/book/types.ts');
const sx = S.load('core/book/structure.ts');
const img = S.load('core/book/images.ts');

const node = (id, parentId, path) => ({ id, path, parentId, x: 0, y: 0, collapsed: false });
const mkMap = () => ({ id: 'm', title: 'm', version: 1, viewport: { x: 0, y: 0, zoom: 1 }, nodes: [node('R', null, 'T/R.md'), node('c1', 'R', 'T/c1.md'), node('c2', 'R', 'T/c2.md'), node('c3', 'R', 'T/c3.md')], other: 'kept' });
const titles = { 'T/R.md': '書', 'T/c1.md': '一', 'T/c2.md': '二', 'T/c3.md': '三' };

/** Builds a host over fakes; `s` exposes what the fakes saw. */
function make(over = {}) {
  const s = { map: mkMap(), runs: [], calls: [], writes: [], files: new Map(), created: [], binaries: [], open: new Map(), rerenders: [], work: [], backups: [], requests: [], logs: [], changed: 0, locked: new Set(), ...over.state };
  const repo = {
    readMap: async () => s.map,
    updateMap: async (path, change) => { const copy = JSON.parse(JSON.stringify(s.map)); change(copy); s.map = copy; return copy; },
    readNote: async path => ({ title: titles[path] ?? path, summary: `S:${path}`, bookSettings: path === 'T/R.md' ? { language: 'zh' } : undefined, bookRoleBy: path === 'T/c2.md' ? 'owner' : undefined, ...(s.locked.has(path) ? { aiLocked: true } : {}) }),
    writePipelineFields: async (path, patch) => s.writes.push(['fields', path, patch]),
    updateNoteRawGuarded: async (path, transform, options) => {
      s.writes.push(['guarded', path, options]);
      const current = s.files.get(path);
      if (current === undefined) throw new Error('missing');
      if (options.expectedContent !== undefined && current !== options.expectedContent) return 'discarded';
      s.files.set(path, transform(current));
      return 'written';
    }
  };
  const deps = {
    mapPath: 'T/Map.md', repo,
    aiCalls: {
      capabilitiesFor: model => ({ imageInput: { maxEdgePx: 100, maxBytes: 1000, model } }),
      run: async (prepared, options, finish) => { s.calls.push({ prepared, options }); if (over.run) return over.run(prepared, options, finish); return finish('{"ok":1}'); }
    },
    models: () => ({ plan: 'mp', write: 'mw', images: 'mi', proof: 'mq', reasoning: 'high' }),
    language: () => 'zh-TW',
    fitImage: async (url, limits, signal) => { s.fitted = { url, limits, aborted: signal.aborted }; return `${url}#fit`; },
    structure: async (mapPath, work) => {
      s.work.push(work);
      const moved = p => (work.archive.find(a => a.path === p) ? p.replace('T/', 'T/Archive/') : work.restore.find(r => r.path === p) ? p.replace('Archive/', '') : p);
      const made = new Map(work.create.map((c, i) => [c.ref, { id: `n${i + 1}`, path: `T/${c.title}.md` }]));
      const doc = JSON.parse(JSON.stringify(s.map));
      work.edit(doc, { created: ref => made.get(ref), pathOf: moved });
      s.map = doc;
      for (const c of made.values()) titles[c.path] = c.path.slice(2, -3);
      return over.structureResult ?? { ok: true };
    },
    files: {
      read: async path => s.files.get(path) ?? null,
      openText: path => s.open.get(path),
      create: async (path, text) => { s.files.set(path, text); s.created.push(path); },
      modify: async (path, text) => { s.files.set(path, text); },
      exists: async path => s.files.has(path),
      createBinary: async (path, data) => { s.files.set(path, data); s.binaries.push(path); },
      ensureFolder: async () => undefined,
      rerender: path => s.rerenders.push(path)
    },
    backupNote: async (path, content) => { s.backups.push([path, content]); return { ok: over.backupOk ?? true }; },
    request: async req => { s.requests.push(req); return { status: 200, text: 'T', headers: {}, arrayBuffer: new ArrayBuffer(3) }; },
    version: '9.9', repoUrl: 'https://example.test/repo',
    changed: () => { s.changed++; }, log: line => s.logs.push(line)
  };
  return { s, h: host.createBookHost(deps) };
}
// Values from the sandboxed module come from another realm: compare them as plain JSON.
const eq = (a, b, message) => assert.deepEqual(a === undefined ? a : JSON.parse(JSON.stringify(a)), b, message);
const ctl = () => new AbortController();
const call = (over = {}) => ({ role: 'write', prompt: 'P', timeoutMs: 5000, signal: ctl().signal, ...over });

// ── ai ──
test('ai: each role uses its own model; the prompt goes through unchanged; text only, last message, no web by default', async () => {
  const { s, h } = make({ run: async (prepared, options, finish) => finish('final') });
  for (const [role, model] of [['plan', 'mp'], ['write', 'mw'], ['images', 'mi'], ['proof', 'mq']]) {
    const r = await h.ai.call(call({ role }));
    eq({ ...r }, { ok: true, text: 'final' });
    const { prepared, options } = s.calls.at(-1);
    assert.equal(options.model, model);
    assert.equal(prepared.prompt, 'P');
    assert.equal(options.noContentLog, true);
    assert.equal(options.localCodex, true);
    assert.equal(options.usage.mapPath, 'T/Map.md');
    assert.equal(options.effort, 'high');
    assert.equal(options.task.textOnly, true);
    assert.equal(options.task.searchBudget, 0);
    assert.equal(options.task.resolveLast, true);
    assert.equal(options.task.timeoutMs, 5000);
    assert.equal(options.task.webSearchOnly, undefined);
  }
});

test('ai: web asks for web search only; a picture is shrunk for the model and attached', async () => {
  const { s, h } = make();
  await h.ai.call(call({ role: 'images', web: true, imageDataUrl: 'data:image/png;base64,AA' }));
  const { options } = s.calls[0];
  assert.equal(options.task.webSearchOnly, true);
  assert.equal(options.task.optionalWebSearch, true, 'a reply without a search is still accepted (live: the plan step never searched and always failed)');
  assert.ok(options.task.searchBudget > 0);
  assert.equal(options.localCodex, false);
  assert.equal(options.task.imageDataUrl, 'data:image/png;base64,AA#fit');
  assert.equal(s.fitted.limits.model, 'mi', 'the limits are those of the images-role model');
  const none = make();
  await none.h.ai.call(call());
  assert.equal('imageDataUrl' in none.s.calls[0].options.task, false);
});

test('ai: a fact-sheet call (requireWeb) demands a search; no search is asked once more (bounded), the second reply is taken and the defect is logged with the chapter', async () => {
  const notDone = () => Object.assign(new Error('no search'), { name: 'SearchNotPerformedError' });
  const first = make();
  await first.h.ai.call(call({ role: 'plan', web: true, requireWeb: true, label: 'c1' }));
  assert.equal(first.s.calls[0].options.task.optionalWebSearch, false, 'the fact sheet requires retrieval');
  assert.equal(first.s.logs.length, 0);
  let n = 0;
  const lazy = make({ run: async (p, o, f) => { if (++n === 1) throw notDone(); return f('sheet'); } });
  eq({ ...(await lazy.h.ai.call(call({ role: 'plan', web: true, requireWeb: true, label: 'c7' }))) }, { ok: true, text: 'sheet' });
  assert.equal(lazy.s.calls.length, 2, 'one retry, no more');
  assert.equal(lazy.s.calls[1].options.task.optionalWebSearch, true, 'the retry reply is accepted even without a search');
  assert.match(lazy.s.calls[1].prepared.prompt, /WebSearch/);
  assert.ok(lazy.s.logs.includes('book-research-no-search chapter=c7'));
  const never = make({ run: async () => { throw notDone(); } });
  eq({ ...(await never.h.ai.call(call({ role: 'plan', web: true, requireWeb: true, label: 'c2' }))) }, { ok: false, code: 'provider' });
  assert.equal(never.s.calls.length, 2, 'still one retry only, then a provider failure');
});

test('ai: a provider failure names its real error in the log', async () => {
  const { s, h } = make({ run: async () => { throw new Error('boom detail'); } });
  eq({ ...(await h.ai.call(call({ role: 'plan', web: true }))) }, { ok: false, code: 'provider' });
  assert.ok(s.logs.some(line => /^book-ai-failed role=plan .*boom detail/.test(line)));
});

test('ai: failures are codes: cancelled, timeout, provider, empty', async () => {
  const stop = ctl();
  const cancelled = make({ run: async (p, o) => new Promise((_, reject) => o.signal.addEventListener('abort', () => reject(new Error('x')))) });
  const pending = cancelled.h.ai.call(call({ signal: stop.signal }));
  await new Promise(r => setImmediate(r));
  stop.abort();
  eq({ ...(await pending) }, { ok: false, code: 'cancelled' });
  eq({ ...(await make({ run: async () => { throw new Error('boom'); } }).h.ai.call(call())) }, { ok: false, code: 'provider' });
  eq({ ...(await make({ run: async (p, o, f) => f('  \n') }).h.ai.call(call())) }, { ok: false, code: 'empty' });
  const slow = make({ run: async (p, o) => new Promise((_, reject) => o.signal.addEventListener('abort', () => reject(new Error('x')))) });
  eq({ ...(await slow.h.ai.call(call({ timeoutMs: 20 }))) }, { ok: false, code: 'timeout' });
  const early = ctl(); early.abort();
  eq({ ...(await make().h.ai.call(call({ signal: early.signal }))) }, { ok: false, code: 'cancelled' }, 'already stopped: not a provider failure');
});

// ── vault ──
test('vault.read: an open editor wins over the file; a missing file is null', async () => {
  const { s, h } = make();
  s.files.set('T/c1.md', 'disk');
  assert.equal(await h.vault.read('T/c1.md'), 'disk');
  s.open.set('T/c1.md', 'editor');
  assert.equal(await h.vault.read('T/c1.md'), 'editor');
  assert.equal(await h.vault.read('T/none.md'), null);
});

test('vault.writeIf (chapter): writes only when the text still equals expected; every write carries rejectAiCard', async () => {
  const { s, h } = make();
  s.files.set('T/c1.md', 'v1');
  assert.equal(await h.vault.writeIf('T/c1.md', 'v0', 'v2'), false, 'changed since the read');
  assert.equal(s.files.get('T/c1.md'), 'v1');
  assert.equal(await h.vault.writeIf('T/c1.md', 'v1', 'v2'), true);
  assert.equal(s.files.get('T/c1.md'), 'v2');
  eq(s.rerenders, ['T/c1.md'], 'reading views redraw after a write only');
  assert.ok(s.writes.every(w => w[0] !== 'guarded' || w[2].rejectAiCard === true));
  assert.equal(s.writes.filter(w => w[0] === 'guarded').length, 2);
  assert.equal(await h.vault.writeIf('T/c1.md', null, 'x'), false, 'a chapter must exist');
  assert.equal(await h.vault.writeIf('T/gone.md', 'a', 'b'), false, 'a vanished file or a refused note throws inside: false, not a throw');
});

test('vault.writeIf (sidecar): null creates once; a second create or a stale expected writes nothing', async () => {
  const { s, h } = make();
  const path = `T/${types.SIDECAR_NAME}`;
  assert.equal(await h.vault.writeIf(path, null, 'a'), true);
  assert.equal(await h.vault.writeIf(path, null, 'b'), false);
  assert.equal(await h.vault.writeIf(path, 'zzz', 'b'), false);
  assert.equal(await h.vault.writeIf(path, 'a', 'b'), true);
  assert.equal(s.files.get(path), 'b');
  eq(s.created, [path]);
  assert.equal(s.writes.length, 0, 'the sidecar is not a note: no guarded note write');
});

test('vault.writeIf (sidecar): two writes at once from the same text -> one wins, both parts are never lost silently (second reports false)', async () => {
  const { s, h } = make();
  const path = `T/${types.SIDECAR_NAME}`;
  s.files.set(path, 'base');
  const [a, b] = await Promise.all([h.vault.writeIf(path, 'base', 'A'), h.vault.writeIf(path, 'base', 'B')]);
  assert.equal(a, true);
  assert.equal(b, false, 'the engine re-reads and merges on false (its own retry), so neither part is lost');
  assert.equal(s.files.get(path), 'A');
});

test('vault.backup: wraps the note backup service', async () => {
  const ok = make();
  assert.equal(await ok.h.vault.backup('T/c1.md', 'text'), true);
  eq(ok.s.backups, [['T/c1.md', 'text']]);
  assert.equal(await make({ backupOk: false }).h.vault.backup('T/c1.md', 'x'), false);
});

// ── Commons / cover download ──
test('fetch: only the Commons API address; names the plugin', async () => {
  const { s, h } = make();
  await assert.rejects(h.fetch('https://example.com/x'), /refused/);
  const r = await h.fetch(`${img.COMMONS_API}?action=query`);
  assert.equal(r.status, 200);
  assert.match(s.requests[0].headers['Api-User-Agent'], /9\.9$/);
});

test('download: GET keeps the body, HEAD has none; the User-Agent names the plugin and its page', async () => {
  const { s, h } = make();
  const get = await h.download('https://upload.wikimedia.org/a.jpg', { headers: { Accept: 'image/*' } });
  assert.equal(get.bytes.byteLength, 3);
  const head = await h.download('https://upload.wikimedia.org/a.jpg', { headers: {}, method: 'HEAD' });
  assert.equal(head.bytes.byteLength, 0);
  assert.equal(s.requests[0].headers.Accept, 'image/*');
  assert.match(s.requests[0].headers['User-Agent'], /9\.9 \(https:\/\/example\.test\/repo\)/);
});

// ── Map.md ──
test('readMap: a legacy note\'s hand-set role (pipeline-role present and different from book-role) is an owner role; an equal one and a v1 chapter without it are not', async () => {
  const { s, h } = make();
  s.files.set('T/c1.md', '---\nbook-role: gallery\npipeline-role: body\n---\n# 一\n');
  s.files.set('T/c3.md', '---\nbook-role: body\npipeline-role: body\n---\n# 三\n');
  eq((await h.readMap()).ownerRoles, ['c1', 'c2']);
});

// A chapter note written by the v1 engine (no book-role-by, no pipeline-role, v1 proof leftovers) reads without throwing and is not an owner role.
test('readMap: a real v1 chapter note (fixture) reads as a chapter with no owner role and no error', async () => {
  const { s, h } = make();
  s.files.set('T/c3.md', require('node:fs').readFileSync(require('node:path').join(__dirname, 'fixtures', 'book-sleep-cycle-after-rerun1.md'), 'utf8'));
  const view = await h.readMap();
  eq(view.cards.map(c => c.id), ['c1', 'c2', 'c3']);
  eq(view.ownerRoles, ['c2']);
});

test('readMap: root, cards, paths, owner roles, settings, language, sidecar next to the root note, cover key', async () => {
  const { s, h } = make();
  s.files.set('T/R.md', `---\nbook-cover: ${JSON.stringify(JSON.stringify({ file: 'T/x.png', key: 'k1' }))}\n---\n# 書\n`);
  const view = await h.readMap();
  assert.equal(view.rootId, 'R');
  assert.equal(view.title, '書');
  eq(view.cards.map(c => [c.id, c.title, c.parent]), [['c1', '一', 'R'], ['c2', '二', 'R'], ['c3', '三', 'R']]);
  assert.equal(view.paths.c2, 'T/c2.md');
  eq(view.ownerRoles, ['c2']);
  eq({ ...view.settings }, { language: 'zh' });
  assert.equal(view.language, 'zh-TW');
  assert.equal(view.sidecarPath, `T/${types.SIDECAR_NAME}`);
  assert.equal(view.coverKey, 'k1');
});

test('loadRun / saveRun: undefined removes only bookPipeline; other keys stay as they were', async () => {
  const { s, h } = make();
  assert.equal(await h.loadRun(), undefined);
  await h.saveRun({ v: 2, runId: 'r' });
  eq(JSON.parse(JSON.stringify(await h.loadRun())), { v: 2, runId: 'r' });
  assert.equal(s.map.other, 'kept');
  await h.saveRun(undefined);
  assert.equal('bookPipeline' in s.map, false);
  assert.equal(s.map.other, 'kept');
  assert.equal(s.map.nodes.length, 4);
});

test('setFields passes the patch to the note writer', async () => {
  const { s, h } = make();
  await h.setFields('T/c1.md', { bookRole: 'body', bookRoleBy: 'ai' });
  eq(s.writes, [['fields', 'T/c1.md', { bookRole: 'body', bookRoleBy: 'ai' }]]);
});

// ── structure ──
const op = (kind, id, rest) => ({ id, reason: 'r', kind, ...rest });

test('applyStructure: add creates a note and places it; remove parks the note in Archive and reports where', async () => {
  const { s, h } = make();
  const res = await h.applyStructure([op('add', 'o1', { title: '補章', summary: 'sum', parent: 'R', after: 'c1', ref: 'new1' }), op('remove', 'o2', { card: 'c3' })]);
  eq(s.work[0].create, [{ ref: 'new1', title: '補章', summary: 'sum' }]);
  eq(s.work[0].archive, [{ id: 'c3', path: 'T/c3.md' }]);
  eq(res.chapters.map(c => c.id), ['c1', 'n1', 'c2']);
  assert.equal(res.chapters[1].title, '補章');
  eq({ ...res.edit.archived }, { c3: 'T/Archive/c3.md' });
  eq(res.edit.applied.map(a => a.id), ['o1', 'o2']);
  assert.equal(res.edit.applied[0].op.ref, 'n1', 'the editor\'s own name is replaced by the real card id');
  eq(res.edit.before.nodes.map(n => n.id), ['R', 'c1', 'c2', 'c3']);
  eq(s.map.nodes.map(n => n.id).sort(), ['R', 'c1', 'c2', 'n1']);
  assert.equal(s.map.other, 'kept');
});

test('applyStructure: a turned-down op (locked / unknown / over the cap) changes nothing and the map is not written', async () => {
  const { s, h } = make({ state: { locked: new Set(['T/c2.md']) } });
  const res = await h.applyStructure([op('remove', 'o1', { card: 'c2' }), op('remove', 'o2', { card: 'nope' })]);
  eq(res.edit.rejected.map(r => [r.id, r.code]), [['o1', 'locked'], ['o2', 'unknown_card']]);
  assert.equal(s.work.length, 0);
  eq(res.chapters.map(c => c.id), ['c1', 'c2', 'c3']);
});

test('applyStructure: a failed transaction throws (nothing applied), it never reports success', async () => {
  const { h } = make({ structureResult: { ok: false, code: 'conflict' } });
  await assert.rejects(h.applyStructure([op('rename', 'o1', { card: 'c1', title: '新' })]), /structure_failed:conflict/);
});

test('applyStructure: rename and merge are one transaction; merge records the merged summary for undo', async () => {
  const { s, h } = make();
  const res = await h.applyStructure([op('rename', 'o1', { card: 'c1', title: '新一' }), op('merge', 'o2', { card: 'c3', into: 'c2' })]);
  eq(s.work[0].rename, [{ id: 'c1', path: 'T/c1.md', title: '新一' }]);
  eq(s.work[0].archive.map(a => a.id), ['c3']);
  assert.equal(res.edit.applied[1].before.summary, 'S:T/c3.md');
  eq(res.chapters.map(c => [c.id, c.title]), [['c1', '新一'], ['c2', '二']]);
});

test('undoStructure: the parked note goes back where it was, a card the editor added goes to Archive', async () => {
  const { s, h } = make();
  const done = await h.applyStructure([op('add', 'o1', { title: '補章', summary: 's', parent: 'R', after: 'c1', ref: 'new1' }), op('remove', 'o2', { card: 'c2' })]);
  const applied = done.edit.applied;
  const ops = sx.inverseOps(applied, new Set(['o1', 'o2']));
  s.work.length = 0;
  const back = await h.undoStructure(ops, done.edit.archived);
  eq(s.work[0].restore, [{ id: 'c2', path: 'T/Archive/c2.md' }]);
  eq(s.work[0].archive, [{ id: 'n1', path: 'T/補章.md' }]);
  eq(back.chapters.map(c => c.id), ['c1', 'c2', 'c3']);
  assert.equal(back.chapters[1].path, 'T/c2.md', 'restored to Notes, not Archive');
  eq(s.map.nodes.map(n => n.id).sort(), ['R', 'c1', 'c2', 'c3']);
});

test('undoStructure: a rename and a move are put back; an op whose parked note is unknown is skipped, not guessed', async () => {
  const { s, h } = make();
  const done = await h.applyStructure([op('rename', 'o1', { card: 'c1', title: '新一' }), op('move', 'o2', { card: 'c3', parent: 'R', after: undefined })]);
  const back = await h.undoStructure(sx.inverseOps(done.edit.applied, new Set(['o1', 'o2'])), {});
  eq(back.chapters.map(c => [c.id, c.title]), [['c1', '一'], ['c2', '二'], ['c3', '三']]);
  const lone = await h.undoStructure([{ kind: 'restore', opId: 'x', card: 'ghost', title: 'g', parent: 'R' }], {});
  assert.equal(s.work.at(-1).restore.length, 0);
  eq(lone.chapters.map(c => c.id), ['c1', 'c2', 'c3']);
});

// ── covers ──
const dl = (n = 3) => ({ ok: true, bytes: new Uint8Array(n).fill(7), mime: 'image/png', ext: 'png', url: 'https://upload.wikimedia.org/x.png' });

test('saveCover: a new file in the folder; the same picture again reuses the file and never overwrites', async () => {
  const { s, h } = make();
  const first = await h.saveCover('T/封面圖', '第一章', 'https://commons.wikimedia.org/wiki/File:A.png', dl());
  assert.equal(first.ok, true);
  assert.match(first.file, /^T\/封面圖\/第一章-[0-9a-f]{8}\.png$/);
  assert.equal(s.binaries.length, 1);
  s.files.set(first.file, 'OWNER');
  const again = await h.saveCover('T/封面圖', '第一章', 'https://commons.wikimedia.org/wiki/File:A.png', dl(5));
  eq({ ...again }, { ok: true, file: first.file });
  assert.equal(s.files.get(first.file), 'OWNER');
  assert.equal(s.binaries.length, 1);
});

test('saveCover: an unusable folder or an extension that is not allowed saves nothing', async () => {
  const { s, h } = make();
  eq({ ...(await h.saveCover('T/../x', 't', 'u', dl())) }, { ok: false });
  eq({ ...(await h.saveCover('T/c', 't', 'u', { ...dl(), ext: 'exe' })) }, { ok: false });
  assert.equal(s.binaries.length, 0);
});

test('setCover: writes book-cover (and the card cover once); a topic-cover the owner set stays; text is not touched', async () => {
  const { s, h } = make();
  s.files.set('T/c1.md', '---\ntitle: 一\n---\n# 一\n\n內文\n');
  s.files.set('T/c2.md', '---\ntitle: 二\ntopic-cover: "[[mine.png]]"\n---\n# 二\n');
  await h.setCover('T/c1.md', { file: 'T/封面圖/a.png', key: 'k', caption: 'c', missing: false, off: false });
  const one = s.files.get('T/c1.md');
  eq(img.readCoverRecord(one) && { file: img.readCoverRecord(one).file, key: img.readCoverRecord(one).key }, { file: 'T/封面圖/a.png', key: 'k' });
  assert.match(one, /topic-cover: "\[\[T\/封面圖\/a\.png\]\]"/);
  assert.ok(one.endsWith('# 一\n\n內文\n'));
  await h.setCover('T/c2.md', { file: 'T/封面圖/b.png', key: 'k2', missing: false, off: false });
  assert.match(s.files.get('T/c2.md'), /topic-cover: "\[\[mine\.png\]\]"/);
  await h.setCover('T/c1.md', { missing: true, off: false });
  assert.equal(img.readCoverRecord(s.files.get('T/c1.md')).missing, true);
  assert.ok(s.writes.filter(w => w[0] === 'guarded').every(w => w[2].rejectAiCard === true));
});

// ── misc ──
test('changed / log / now / newId reach the plugin', () => {
  const { s, h } = make();
  h.changed();
  h.log('line');
  assert.equal(s.changed, 1);
  eq(s.logs, ['line']);
  assert.match(h.now(), /^\d{4}-\d\d-\d\dT/);
  assert.notEqual(h.newId(), h.newId());
});

test('BookRuns: one run per map path; disposeAll disposes them all', async () => {
  const made = [];
  const runs = new host.BookRuns((mapPath, changed) => { const m = make(); made.push([mapPath, m.s]); return m.h; });
  const a = runs.get('A/Map.md');
  assert.equal(runs.get('A/Map.md'), a);
  assert.notEqual(runs.get('B/Map.md'), a);
  eq(made.map(m => m[0]), ['A/Map.md', 'B/Map.md']);
  assert.equal(runs.has('B/Map.md'), true);
  runs.disposeAll();
  assert.equal(runs.has('A/Map.md'), false);
});
