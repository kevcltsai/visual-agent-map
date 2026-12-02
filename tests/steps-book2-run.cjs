// Book engine v2, B4a: the run scheduler (core/book/book-run.ts). A fake model (AiPort) and a fake vault (VaultPort) drive whole books and the
// races around them: phases and timing, figures beside the editor, late research, parallel sidecar writes, stop and resume, locked chapters,
// write conflicts, attempt limits and old v1 data.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { BookRun } = S.load('core/book/book-run.ts');
const cf = S.load('core/book/chapter-file.ts');
const types = S.load('core/book/types.ts');

const plain = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const tick = () => new Promise(resolve => setImmediate(resolve));
const gate = () => { let release; const open = new Promise(resolve => (release = resolve)); return { open, release }; };
const FILLER = '這是一段說明文字。'.repeat(20);
const body = (id, tag) => `${id}的獨特句子${tag}。${FILLER}`;
const raw = (title, detail = '\n') => `---\ntitle: ${title}\n---\n# ${title}\n\n<!-- visual-agent-map:detail:start -->${detail}<!-- visual-agent-map:detail:end -->\n`;
const detailOf = text => cf.detailBlockOf(text);
const ids = n => Array.from({ length: n }, (_, i) => `c${i + 1}`);
const MARKER = '<!-- vam-fig:{"subject":"coffee grinder burr","kind":"photo"} -->';

const bibleJson = list => JSON.stringify({
  bible: {
    title: '咖啡', reader: '一般讀者', goal: '懂咖啡', architecture: 'narrative', through: '從豆到杯', threads: [],
    voice: { sample: '', rules: [] }, style: { years: '西元', numerals: '阿拉伯' }, terms: [],
    chapters: list.map(id => ({ id, title: `章${id}`, role: 'body', thesis: `論點${id}`, covers: [], overview: false, examples: [] }))
  },
  ops: []
});
const sheetJson = (id, n = 1) => JSON.stringify({ facts: [{ claim: `事實${id}`, source: 's', sure: true }], details: '細節', figures: [], summary: `S-${id}-${n}` });
const NONE = JSON.stringify({ replacements: [], open: [] });

/** The model: one handler per step (`over[kind](req, chapterId, nth)` returns text, a result object, or a promise of either). */
function fakeAi(list, over = {}) {
  const calls = [];
  const kindOf = req => req.role === 'images' ? 'fit' : /^You gather facts/.test(req.prompt) ? 'research' : /^You are the author of one chapter/.test(req.prompt) ? 'draft'
    : /^You are the author revising/.test(req.prompt) ? 'revise' : /^You are the chief editor reading/.test(req.prompt) ? 'edit' : /^You are an independent proofreader/.test(req.prompt) ? 'proof'
      : /^You are the chief editor designing/.test(req.prompt) ? 'plan' : /^You are the chief editor talking/.test(req.prompt) ? 'chat' : /^You apply a reader/.test(req.prompt) ? 'notes' : 'other';
  const chapterOf = (kind, prompt) => kind === 'revise' ? /Your chapter id: (\S+)/.exec(prompt)?.[1] : kind === 'proof' ? /chapterId is always (\S+?)\./.exec(prompt)?.[1]
    : kind === 'research' || kind === 'draft' ? /^\{"id":"([^"]+)"/m.exec(prompt)?.[1] : undefined;
  const defaults = {
    plan: () => bibleJson(list),
    research: (_r, id, n) => sheetJson(id, n),
    draft: (_r, id) => body(id, 'A'),
    revise: (_r, id) => body(id, 'B'),
    edit: () => JSON.stringify({ replacements: [{ chapterId: 'c1', quote: 'c1的獨特句子B。', replacement: 'c1的潤飾句子。', kind: 'voice', note: '順一下' }], open: [] }),
    proof: () => NONE,
    fit: () => JSON.stringify({ fits: true, caption: '一台研磨機。' }),
    notes: () => JSON.stringify({ replacements: [] }),
    chat: () => JSON.stringify({ reply: '好', edits: [] })
  };
  const count = {};
  return {
    calls, count,
    of: kind => calls.filter(c => c.kind === kind),
    async call(req) {
      const kind = kindOf(req);
      const id = chapterOf(kind, req.prompt);
      const key = `${kind}:${id ?? ''}`;
      count[key] = (count[key] ?? 0) + 1;
      calls.push({ kind, id, prompt: req.prompt, role: req.role, n: count[key] });
      const out = await (over[kind] ?? defaults[kind])(req, id, count[key]);
      return typeof out === 'string' ? { ok: true, text: out } : out;
    }
  };
}

function setup({ n = 3, over = {}, files = {}, loadRun, language = 'zh-TW' } = {}) {
  const list = ids(n);
  const store = new Map();
  for (const id of list) store.set(`B/${id}.md`, files[id] ?? raw(`章${id}`));
  const vault = {
    files: store, backups: [], fail: {}, onWrite: undefined,
    async read(p) { await tick(); return store.has(p) ? store.get(p) : null; },
    async writeIf(p, expected, next) {
      await tick();
      if (vault.fail[p] > 0) { vault.fail[p]--; return false; }
      if ((store.has(p) ? store.get(p) : null) !== expected) return false;
      store.set(p, next);
      vault.onWrite?.(p, next);
      return true;
    },
    async backup(p, text) { vault.backups.push([p, text]); return true; }
  };
  const ai = fakeAi(list, over);
  const stored = { value: loadRun };
  const saves = [];
  const fields = [];
  const logs = [];
  let seq = 0;
  const host = {
    ai, vault,
    fetch: async () => ({ status: 200, text: JSON.stringify({ query: { pages: [{ title: 'File:Coffee grinder 1.jpg', index: 1, imageinfo: [{ url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Coffee_grinder_1.jpg', thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Coffee_grinder_1.jpg/1280px-Coffee_grinder_1.jpg', mime: 'image/jpeg', thumbmime: 'image/jpeg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Coffee_grinder_1.jpg', extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, ImageDescription: { value: 'A burr grinder' }, Categories: { value: 'Coffee' } } }] }] } }) }),
    download: async () => ({ status: 200, headers: { 'Content-Type': 'image/jpeg' }, bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).buffer }),
    async readMap() {
      return {
        rootId: 'root', title: '咖啡', summary: '咖啡的故事', language, sidecarPath: 'B/book-data.json', settings: { length: '200' }, ownerRoles: [],
        cards: list.map(id => ({ id, title: `章${id}`, summary: `摘要${id}`, parent: 'root' })), paths: Object.fromEntries(list.map(id => [id, `B/${id}.md`]))
      };
    },
    async loadRun() { return stored.value; },
    async saveRun(next) { stored.value = next; saves.push(next); },
    async applyStructure() { return { edit: { applied: [], rejected: [], before: { rootId: 'root', nodes: [] } }, chapters: list.map(id => ({ id, title: `章${id}`, path: `B/${id}.md` })) }; },
    async setFields(path, patch) { fields.push([path, patch]); },
    now: () => '2026-12-02T00:00:00Z',
    newId: () => `run${++seq}`,
    log: line => logs.push(line),
    images: { spacingMs: 0 }
  };
  const run = new BookRun(host);
  return { run, host, vault, ai, stored, saves, fields, logs, list };
}
const chapterText = (vault, id) => detailOf(vault.files.get(`B/${id}.md`));
const sidecar = vault => JSON.parse(vault.files.get('B/book-data.json'));
const toGate = async t => { await t.run.load(); assert.deepEqual(plain(await t.run.start()), { ok: true }); await t.run.whenIdle(); return t.run.state(); };
const toDone = async t => { await toGate(t); await t.run.approve(); await t.run.whenIdle(); return t.run.state(); };

test('whole book: plan, gate, research, parallel drafts, revise with every draft in view, one editor pass, per-chapter proof, done; timing keys recorded', async () => {
  const t = setup();
  const g = await toGate(t);
  assert.equal(g.data.phase, 'gate');
  assert.equal(g.data.status, 'running');
  assert.deepEqual(g.data.order, ['c1', 'c2', 'c3']);
  assert.ok(g.bible && g.data.bibleRev === 1);
  assert.equal(t.ai.of('draft').length, 0, 'nothing is written before the owner starts');
  assert.equal(t.ai.of('research').length, 3, 'research already ran while the gate waited');
  const u = setup();
  const v = await toDone(u);
  assert.equal(v.data.phase, 'done');
  assert.equal(v.data.status, 'stopped');
  assert.deepEqual(Object.values(v.data.chapters).map(c => c.state), ['proofed', 'proofed', 'proofed']);
  assert.deepEqual([u.ai.of('draft').length, u.ai.of('revise').length, u.ai.of('edit').length, u.ai.of('proof').length], [3, 3, 1, 3]);
  const order = u.ai.calls.map(c => c.kind);
  assert.ok(order.lastIndexOf('research') < order.indexOf('draft'), 'every fact sheet is in before the first draft');
  assert.ok(order.lastIndexOf('draft') < order.indexOf('revise') && order.lastIndexOf('revise') < order.indexOf('edit') && order.indexOf('edit') < order.indexOf('proof'));
  for (const c of u.ai.of('revise')) for (const id of u.list) assert.ok(c.prompt.includes(`${id}的獨特句子A`), `revise ${c.id} sees the draft of ${id}`);
  assert.ok(chapterText(u.vault, 'c2').includes('c2的獨特句子B'), 'the revised text is the final text');
  assert.ok(chapterText(u.vault, 'c1').includes('c1的潤飾句子'), 'the editor replacement is applied');
  assert.equal(cf.bodyStateRaw(u.vault.files.get('B/c1.md')), 'clean', 'the fingerprint follows the program writes');
  assert.ok(cf.readBodyRecord(chapterText(u.vault, 'c1')).proof.notes.some(n => n.note === '順一下'), 'the AI proof box has the applied note');
  for (const key of ['plan_ms', 'research_ready', 'draft_ms', 'revise_ms', 'editor_ms', 'proof_ms', 'book_total_ms', 'editor_applied', 'editor_rejected', 'proof_applied', 'proof_rejected'])
    assert.equal(typeof v.timing[key], 'number', key);
  assert.ok(Object.keys(v.timing).every(k => types.TIMING_KEYS.includes(k)));
  assert.equal(v.timing.editor_applied, 1);
  assert.equal(v.data.budget.used, u.ai.calls.length, 'one budget call per model request');
  assert.ok(u.logs.some(l => /^book-timing book_total_ms=\d+$/.test(l)));
  assert.ok(u.fields.some(([p, patch]) => p === 'B/c2.md' && patch.pipelineStage === 'checked'), 'the stage field follows');
  assert.ok(sidecar(u.vault).facts.c3 && sidecar(u.vault).bible.factSummaries.c3 === 'S-c3-1');
  assert.equal(u.stored.value.phase, 'done', 'Map.md ends with the finished run');
});

test('the editor reads the book while a figure is being placed in a chapter; the replacement still applies and the figure stays', async () => {
  const placed = gate();
  let t;
  t = setup({
    n: 2,
    over: {
      draft: (_r, id) => id === 'c1' ? `${body('c1', 'A')}\n\n${MARKER}\n` : body(id, 'A'),
      revise: (_r, id) => id === 'c1' ? `${body('c1', 'B')}\n\n${MARKER}\n` : body(id, 'B'),
      edit: async () => {
        await placed.open; // the figure is in the file before the editor answers
        return JSON.stringify({ replacements: [{ chapterId: 'c1', quote: 'c1的獨特句子B。', replacement: 'c1的潤飾句子。', kind: 'voice', note: '順' }], open: [] });
      }
    }
  });
  const hook = (p, text) => { if (p === 'B/c1.md' && /vam-figure/.test(text)) placed.release(); };
  await t.run.load();
  t.vault.onWrite = hook;
  await t.run.start();
  await t.run.approve();
  await t.run.whenIdle();
  const text = chapterText(t.vault, 'c1');
  assert.match(text, /vam-figure/, 'the figure is placed');
  assert.ok(text.includes('c1的潤飾句子'), 'the editor replacement landed on the text that already had the figure');
  assert.ok(!/vam-fig:/.test(text), 'no marker is left behind');
  assert.equal(cf.readBodyRecord(text).figures.length, 1);
  assert.equal(t.run.state().data.phase, 'done');
  assert.equal(t.run.state().timing.editor_applied, 1);
  assert.equal(cf.bodyStateRaw(t.vault.files.get('B/c1.md')), 'clean', 'a program-placed figure does not make the chapter look hand-edited');
});

test('research that arrives after the plan changed is dropped; the chapter is researched again under the new plan', async () => {
  const late = gate();
  const t = setup({
    over: {
      research: async (_r, id, n) => { if (id === 'c2' && n === 1) await late.open; return sheetJson(id, n); },
      chat: () => JSON.stringify({ reply: '好', edits: [{ kind: 'chapter', chapterId: 'c2', thesis: '新論點' }] })
    }
  });
  await t.run.load();
  await t.run.start();
  const r = await t.run.chat('改第二章', []);
  assert.equal(r.ok, true);
  late.release();
  await t.run.whenIdle();
  assert.equal(t.ai.count['research:c2'], 2, 'the held result and the new one');
  const side = sidecar(t.vault);
  assert.equal(side.bible.chapters.find(c => c.id === 'c2').thesis, '新論點');
  assert.equal(side.facts.c2.summary, 'S-c2-2', 'the fact sheet is the one made for the new plan');
  assert.equal(side.bible.factSummaries.c2, 'S-c2-2');
  assert.equal(side.facts.c1.summary, 'S-c1-1', 'other chapters are not researched again');
  assert.equal(t.ai.count['research:c1'], 1);
  assert.equal(side.bibleRev, 2);
});

test('ten research results written at once: all ten are in the sidecar, and a lost write race is retried', async () => {
  const all = gate();
  let inflight = 0;
  let peak = 0;
  const t = setup({
    n: 10,
    over: { research: async (_r, id, n) => { peak = Math.max(peak, ++inflight); await all.open; inflight--; return sheetJson(id, n); } }
  });
  await t.run.load();
  await t.run.start();
  while (inflight < 10) await tick();
  t.vault.fail['B/book-data.json'] = 2; // two lost races on the way
  all.release();
  await t.run.whenIdle();
  assert.equal(peak, 10);
  const side = sidecar(t.vault);
  assert.deepEqual(Object.keys(side.facts).sort(), ids(10).sort());
  assert.deepEqual(Object.keys(side.bible.factSummaries).sort(), ids(10).sort());
  assert.equal(t.run.state().data.status, 'running', 'the retries are enough, nothing paused');
});

test('stop in the middle of the drafts: late results are not written; resume writes the book', async () => {
  const hold = gate();
  const t = setup({ over: { draft: async (_r, id, n) => { if (n === 1) await hold.open; return body(id, 'A'); } } });
  await t.run.load();
  await t.run.start();
  const approving = t.run.approve();
  while (t.ai.of('draft').length < 3) await tick();
  const stopping = t.run.stop();
  hold.release(); // the answers arrive after the stop
  await stopping;
  await approving;
  await t.run.whenIdle();
  let v = t.run.state();
  assert.equal(v.data.status, 'stopped');
  assert.equal(v.data.stopEpoch, 1);
  for (const id of t.list) assert.equal(chapterText(t.vault, id).trim(), '', `late draft of ${id} is dropped`);
  assert.deepEqual(Object.values(v.data.chapters).map(c => c.state), ['researched', 'researched', 'researched']);
  assert.deepEqual(plain(await t.run.resume()), { ok: true });
  await t.run.whenIdle();
  v = t.run.state();
  assert.equal(v.data.phase, 'done');
  assert.equal(t.ai.of('draft').length, 6);
  assert.ok(chapterText(t.vault, 'c3').includes('c3的獨特句子B'));
  assert.equal(v.data.stopEpoch, 1);
});

test('a hand-edited chapter stays locked: drafts, editor and proof leave it alone, and its text goes to the others read-only', async () => {
  const mine = `${cf.stampDetail('\n程式寫的原文\n')}`;
  const edited = mine.replace('程式寫的原文', '我自己改過的內容');
  const file = raw('章c2', edited);
  const t = setup({
    files: { c2: file },
    over: { edit: () => JSON.stringify({ replacements: [{ chapterId: 'c1', quote: 'c1的獨特句子B。', replacement: 'c1的潤飾句子。', kind: 'voice', note: '順一下' }, { chapterId: 'c2', quote: '我自己改過的內容', replacement: '被改掉', kind: 'voice', note: 'x' }], open: [] }) }
  });
  const v = await toDone(t);
  assert.equal(t.vault.files.get('B/c2.md'), file, 'byte for byte the owner\'s file');
  assert.equal(v.data.chapters.c2.state, 'hand-edited');
  assert.equal(t.ai.count['draft:c2'], undefined);
  assert.equal(t.ai.count['proof:c2'], undefined, 'no proof pass on a locked chapter');
  assert.ok(t.ai.of('revise').every(c => c.prompt.includes('我自己改過的內容')), 'the others read it');
  assert.ok(t.ai.of('edit')[0].prompt.includes('(read-only)'));
  assert.ok(v.open.some(i => i.chapterId === 'c2' && i.problem === 'locked_chapter'), 'the refused replacement is an open issue');
  assert.ok(chapterText(t.vault, 'c1').includes('c1的潤飾句子'));
  assert.equal(v.data.phase, 'done');
});

test('the owner edits a chapter while its revise call is out: the revised text is not written over it', async () => {
  const t = setup({
    over: {
      revise: (_r, id) => {
        if (id === 'c1') t.vault.files.set('B/c1.md', raw('章c1', t.vault.files.get('B/c1.md').replace('c1的獨特句子A', 'c1的自己加的字A')) );
        return body(id, 'B');
      }
    }
  });
  const v = await toDone(t);
  assert.ok(chapterText(t.vault, 'c1').includes('c1的自己加的字A'));
  assert.ok(!chapterText(t.vault, 'c1').includes('c1的獨特句子B'));
  assert.equal(v.data.chapters.c1.state, 'hand-edited');
  assert.equal(t.ai.count['proof:c1'], undefined);
  assert.equal(v.data.phase, 'done');
});

test('a write that loses a race with the file is read again and retried; the model is not asked twice', async () => {
  const t = setup();
  await toGate(t);
  t.vault.fail['B/c1.md'] = 2;
  await t.run.approve();
  await t.run.whenIdle();
  assert.equal(t.run.state().data.phase, 'done');
  assert.equal(t.ai.count['draft:c1'], 1);
  assert.equal(t.ai.count['revise:c1'], 1);
  assert.ok(chapterText(t.vault, 'c1').includes('c1的潤飾句子'));
});

test('a sidecar that can never be written pauses the run with a neutral failure code', async () => {
  const t = setup();
  t.vault.fail['B/book-data.json'] = 99;
  await t.run.load();
  await t.run.start();
  await t.run.whenIdle();
  const d = t.run.state().data;
  assert.deepEqual([d.status, d.pauseReason, d.failureCode], ['stopped', 'failed', 'sidecar_conflict']);
});

test('attempt limits: a chapter whose research keeps failing gives up after three tries and needs review; the book still finishes', async () => {
  const t = setup({ over: { research: (_r, id, n) => id === 'c3' ? 'not json' : sheetJson(id, n) } });
  const v = await toDone(t);
  assert.equal(t.ai.count['research:c3'], 3);
  assert.equal(v.data.chapters.c3.state, 'needs-review');
  assert.ok(t.fields.some(([p, patch]) => p === 'B/c3.md' && patch.pipelineStage === 'needs-review' && patch.pipelineIssue === 'research_bad_json'));
  assert.equal(t.ai.count['draft:c3'], undefined);
  assert.equal(v.data.phase, 'done');
});

test('attempt limits: the editor failing three times pauses the run; retry gives it fresh attempts and finishes', async () => {
  let bad = true;
  const t = setup({ over: { edit: () => bad ? { ok: false, code: 'timeout' } : NONE } });
  await toGate(t);
  await t.run.approve();
  await t.run.whenIdle();
  let d = t.run.state().data;
  assert.deepEqual([d.status, d.pauseReason, d.failureCode, d.phase], ['stopped', 'failed', 'editor_timeout', 'editing']);
  assert.equal(t.ai.count['edit:'], 3);
  bad = false;
  assert.deepEqual(plain(await t.run.retry()), { ok: true });
  await t.run.whenIdle();
  d = t.run.state().data;
  assert.equal(d.phase, 'done');
  assert.equal(t.ai.of('draft').length, 3, 'nothing is written again');
});

test('a stub draft is tried again, and a chapter that only gives stubs needs review', async () => {
  const t = setup({ over: { draft: (_r, id) => id === 'c2' ? '太短' : body(id, 'A') } });
  const v = await toDone(t);
  assert.equal(t.ai.count['draft:c2'], 3);
  assert.equal(v.data.chapters.c2.state, 'needs-review');
  assert.equal(chapterText(t.vault, 'c2').trim(), '');
  assert.equal(v.data.phase, 'done');
});

test('budget: the call that does not fit pauses the run (budget); resume with more calls continues', async () => {
  const t = setup();
  await toGate(t);
  await t.run.stop();
  t.stored.value = { ...t.stored.value, budget: { used: 0, limit: 6 } };
  const again = new BookRun(t.host);
  await again.load();
  assert.deepEqual(plain(await again.approve()), { ok: true });
  await again.whenIdle();
  let d = again.state().data;
  assert.deepEqual([d.status, d.pauseReason, d.budget.used, d.budget.limit], ['stopped', 'budget', 6, 6]);
  assert.deepEqual(plain(await again.resume({ addBudget: 100 })), { ok: true });
  await again.whenIdle();
  d = again.state().data;
  assert.deepEqual([d.phase, d.budget.limit], ['done', 106]);
});

test('reopening: a run that was running comes back stopped, and continues from there', async () => {
  const t = setup();
  await toGate(t);
  assert.equal(t.stored.value.status, 'running');
  const again = new BookRun(t.host);
  const view = await again.load();
  assert.deepEqual([view.kind, view.data.status, view.data.phase], ['usable', 'stopped', 'gate']);
  assert.deepEqual(plain(await again.approve()), { ok: true });
  await again.whenIdle();
  assert.equal(again.state().data.phase, 'done');
});

test('old v1 data: an unfinished v1 book is legacy (no start; abandon removes only that key); a finished v1 reads as no book', async () => {
  const t = setup({ loadRun: { v: 1, phase: 'writing', chapters: {} } });
  assert.equal((await t.run.load()).kind, 'legacy');
  assert.deepEqual(plain(await t.run.start()), { ok: false, code: 'legacy' });
  assert.equal(t.ai.calls.length, 0);
  assert.deepEqual(plain(await t.run.abandon()), { ok: true });
  assert.equal(t.stored.value, undefined, 'the key is gone');
  assert.equal(t.run.state().kind, 'absent');
  assert.deepEqual(plain(await t.run.start()), { ok: true });
  await t.run.whenIdle();
  assert.equal(t.run.state().data.phase, 'gate');
  const done = setup({ loadRun: { v: 1, phase: 'done' } });
  assert.equal((await done.run.load()).kind, 'absent');
  assert.deepEqual(plain(await done.run.start()), { ok: true });
  const junk = setup({ loadRun: { v: 3 } });
  assert.equal((await junk.run.load()).kind, 'unusable');
  assert.deepEqual(plain(await junk.run.start()), { ok: false, code: 'unusable' });
  assert.deepEqual(junk.stored.value, { v: 3 }, 'an unknown shape is kept as it was');
});

test('reader notes: refused while the book is running; on a finished book applied to one chapter and undone', async () => {
  const t = setup({ over: { notes: () => JSON.stringify({ replacements: [{ quote: `==c2的獨特句子B。==%%備註#1：改%%${FILLER}`, replacement: `c2的新句子。${FILLER}`, note: '依備註' }] }) } });
  await toGate(t);
  const going = t.run.approve();
  await tick();
  assert.deepEqual(plain(await t.run.applyNotes('c2', '改一下')), { ok: false, code: 'busy' }, 'the book is running');
  await going;
  await t.run.whenIdle();
  const noted = `==c2的獨特句子B。==%%備註#1：改%%${FILLER}`;
  t.vault.files.set('B/c2.md', t.vault.files.get('B/c2.md').replace(`c2的獨特句子B。${FILLER}`, noted));
  const r = await t.run.applyNotes('c2', '改一下');
  assert.deepEqual([r.ok, r.applied, r.skipped], [true, 1, 0]);
  assert.ok(chapterText(t.vault, 'c2').includes('c2的新句子'));
  assert.equal(cf.bodyStateRaw(t.vault.files.get('B/c2.md')), 'clean');
  assert.ok(sidecar(t.vault).notesUndo.c2);
  const u = await t.run.undoNotes('c2');
  assert.deepEqual([u.ok, u.restored], [true, 1]);
  assert.ok(chapterText(t.vault, 'c2').includes('c2的獨特句子B'));
  assert.equal(sidecar(t.vault).notesUndo.c2, undefined);
});

const PROOF = { pass: 1, notes: [{ quote: '甲', replacement: '乙', note: '校對', at: '2026-12-02T00:00:00Z' }] };
const proofOf = detail => cf.readBodyRecord(detail).proof;

test('proof notes: a kept chapter whose body is the program version stays kept (its kept mark moves to the new text)', () => {
  const base = cf.keepDetail(cf.stampDetail(`\n${body('c1', 'A')}\n`));
  assert.equal(cf.isKept(base), true);
  const out = cf.programStampProof(base, base.replace('c1的獨特句子A', 'c1的獨特句子B'), PROOF);
  assert.equal(cf.isKept(out), true, 'still kept');
  assert.equal(cf.bodyState(out), 'clean');
  assert.equal(proofOf(out).notes[0].note, '校對');
  assert.ok(out.includes('c1的獨特句子B'));
});

test('proof notes: a v1 body record on a hand-edited chapter is rewritten as v2 with the proof note; the chapter stays edited', () => {
  const text = `\n${body('c1', 'A')}\n`;
  const v1 = t => `${t}\n> [!vam-book]-\n> <!-- book-body:v1 {"fp":"${cf.integrityFp(text, 1)}"} -->\n`;
  const base = v1(text).replace('c1的獨特句子A', 'c1的我改的A');
  assert.equal(cf.readBodyRecord(base).v, 1);
  assert.equal(cf.bodyState(base), 'edited');
  const out = cf.programStampProof(base, base.replace('c1的我改的A', 'c1的程式再改A'), PROOF);
  const rec = cf.readBodyRecord(out);
  assert.equal(rec.v, 2);
  assert.equal(rec.proof.notes[0].note, '校對');
  assert.equal(cf.bodyState(out), 'edited', 'a hand-edited chapter is never made clean by a proof note');
  assert.equal(cf.isKept(out), false);
});
