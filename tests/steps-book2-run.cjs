// Book engine v2, B4a: the run scheduler (core/book/book-run.ts). A fake model (AiPort) and a fake vault (VaultPort) drive whole books and the
// races around them: phases and timing, figures beside the editor, late research, parallel sidecar writes, stop and resume, locked chapters,
// write conflicts, attempt limits and old v1 data.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { BookRun } = S.load('core/book/book-run.ts');
const cf = S.load('core/book/chapter-file.ts');
const types = S.load('core/book/types.ts');
const img = S.load('core/book/images.ts');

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
      : /^You are the chief editor designing/.test(req.prompt) ? 'plan' : /^You apply a reader/.test(req.prompt) ? 'notes'
        : /^You are a fact checker\. List/.test(req.prompt) ? 'canonFacts' : /^You are a fact checker\. Below/.test(req.prompt) ? 'canonCheck' : 'other';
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
    canonFacts: () => JSON.stringify({ facts: [] }),
    canonCheck: () => JSON.stringify({ mismatches: [] }),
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
  const map = { list: [...list] };
  const changes = { n: 0 };
  const fields = [];
  const logs = [];
  let seq = 0;
  const host = {
    ai, vault,
    fetch: async () => ({ status: 200, text: JSON.stringify({ query: { pages: [{ title: 'File:Coffee grinder 1.jpg', index: 1, imageinfo: [{ url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Coffee_grinder_1.jpg', thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Coffee_grinder_1.jpg/1280px-Coffee_grinder_1.jpg', mime: 'image/jpeg', thumbmime: 'image/jpeg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Coffee_grinder_1.jpg', extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, ImageDescription: { value: 'A burr grinder 論點' }, Categories: { value: 'Coffee' } } }] }] } }) }),
    download: async () => ({ status: 200, headers: { 'Content-Type': 'image/jpeg' }, bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).buffer }),
    async readMap() {
      return {
        rootId: 'root', title: '咖啡', summary: '咖啡的故事', language, sidecarPath: 'B/book-data.json', settings: { length: '200' }, ownerRoles: [],
        cards: map.list.map(id => ({ id, title: `章${id}`, summary: `摘要${id}`, parent: 'root' })), paths: Object.fromEntries(map.list.map(id => [id, `B/${id}.md`]))
      };
    },
    async loadRun() { return stored.value; },
    async saveRun(next) { stored.value = next; saves.push(next); },
    async applyStructure() { return { edit: { applied: [], rejected: [], before: { rootId: 'root', nodes: [] } }, chapters: map.list.map(id => ({ id, title: `章${id}`, path: `B/${id}.md` })) }; },
    async undoStructure(ops, archived) { host.undone.push([ops, archived]); return host.undoResult(); },
    undone: [], undoResult: () => ({ edit: { applied: [], rejected: [], before: { rootId: 'root', nodes: [] } }, chapters: map.list.map(id => ({ id, title: `章${id}`, path: `B/${id}.md` })) }),
    changed: () => { changes.n++; },
    async setFields(path, patch) { fields.push([path, patch]); },
    covers: { saved: [], records: [], saveResult: undefined },
    async saveCover(folder, title, url, download) { host.covers.saved.push([folder, title, url, download.ext]); return host.covers.saveResult ?? { ok: true, file: `${folder}/${title}.${download.ext}` }; },
    async setCover(path, record) { host.covers.records.push([path, record]); store.set(path, store.get(path).replace(/^---\n/, `---\nbook-cover: ${img.coverFrontmatterValue(record)}\n`)); },
    now: () => '2026-12-02T00:00:00Z',
    newId: () => `run${++seq}`,
    log: line => logs.push(line),
    images: { spacingMs: 0 }
  };
  const run = new BookRun(host);
  return { run, host, vault, ai, stored, saves, fields, logs, list, map, changes };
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
  assert.deepEqual([u.ai.of('draft').length, u.ai.of('revise').length, u.ai.of('canonFacts').length, u.ai.of('canonCheck').length, u.ai.of('edit').length, u.ai.of('proof').length], [3, 3, 3, 1, 1, 3]);
  const order = u.ai.calls.map(c => c.kind);
  assert.ok(order.lastIndexOf('revise') < order.indexOf('canonFacts') && order.lastIndexOf('canonFacts') < order.indexOf('canonCheck') && order.indexOf('canonCheck') < order.indexOf('edit'), 'the canon check runs between the revisions and the editor');
  assert.ok(order.lastIndexOf('research') < order.indexOf('draft'), 'every fact sheet is in before the first draft');
  assert.ok(order.lastIndexOf('draft') < order.indexOf('revise') && order.lastIndexOf('revise') < order.indexOf('edit') && order.indexOf('edit') < order.indexOf('proof'));
  for (const c of u.ai.of('revise')) for (const id of u.list) assert.ok(c.prompt.includes(`${id}的獨特句子A`), `revise ${c.id} sees the draft of ${id}`);
  assert.ok(chapterText(u.vault, 'c2').includes('c2的獨特句子B'), 'the revised text is the final text');
  assert.ok(chapterText(u.vault, 'c1').includes('c1的潤飾句子'), 'the editor replacement is applied');
  assert.equal(cf.bodyStateRaw(u.vault.files.get('B/c1.md')), 'clean', 'the fingerprint follows the program writes');
  assert.ok(cf.readBodyRecord(chapterText(u.vault, 'c1')).proof.notes.some(n => n.note === '順一下'), 'the AI proof box has the applied note');
  for (const key of ['plan_ms', 'research_ready', 'draft_ms', 'revise_ms', 'canon_ms', 'canon_mismatches', 'editor_ms', 'proof_ms', 'book_total_ms', 'editor_applied', 'editor_rejected', 'proof_applied', 'proof_rejected'])
    assert.equal(typeof v.timing[key], 'number', key);
  assert.ok(Object.keys(v.timing).every(k => types.TIMING_KEYS.includes(k)));
  assert.equal(v.timing.editor_applied, 1);
  assert.equal(v.data.budget.used, u.ai.calls.length, 'one budget call per model request');
  assert.ok(u.logs.some(l => /^book-timing book_total_ms=\d+$/.test(l)));
  assert.ok(u.fields.some(([p, patch]) => p === 'B/c2.md' && patch.pipelineStage === 'checked'), 'the stage field follows');
  assert.ok(sidecar(u.vault).facts.c3 && sidecar(u.vault).bible.factSummaries.c3 === 'S-c3-1');
  assert.equal(u.stored.value.phase, 'done', 'Map.md ends with the finished run');
});

test('canon check: each chapter\'s facts, one comparison, the mismatches go to the editor; a failed check leaves the editor running with an empty list', async () => {
  const mismatch = { chapterId: 'c2', quote: 'c2的獨特句子B。', problem: '年齡應為29歲' };
  const t = setup({ over: {
    canonFacts: (_r, _id, n) => JSON.stringify({ facts: [{ fact: `事實${n}`, quote: '句子' }] }),
    canonCheck: () => JSON.stringify({ mismatches: [mismatch, { chapterId: 'nope', quote: 'x', problem: 'y' }] })
  } });
  await toDone(t);
  const edit = t.ai.of('edit')[0].prompt;
  assert.ok(edit.includes(JSON.stringify([mismatch])), 'the known chapter\'s mismatch reaches the editor; an unknown chapter id is dropped');
  assert.match(t.ai.of('canonCheck')[0].prompt, /事實1/);
  assert.deepEqual([...new Set([...t.ai.of('canonFacts'), ...t.ai.of('canonCheck')].map(c => c.role))], ['write'], 'the canon check runs on the write model');
  assert.equal(t.run.state().timing?.canon_mismatches ?? t.run.timing?.canon_mismatches, 1);

  const f = setup({ over: { canonCheck: () => ({ ok: false, code: 'provider' }) } });
  await toDone(f);
  assert.ok(f.ai.of('edit')[0].prompt.includes('right:\n[]'), 'the editor still runs, with no list');
  assert.ok(f.logs.some(l => /book-canon-failed code=provider/.test(l)));
  assert.equal(f.run.state().data.phase, 'done');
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
      research: async (_r, id, n) => { if (id === 'c2' && n === 1) await late.open; return sheetJson(id, n); }
    }
  });
  await t.run.load();
  await t.run.start();
  const r = await t.run.editPlan([{ kind: 'chapter', chapterId: 'c2', thesis: '新論點' }]);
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

test('plan retry: the next attempt is told why the last plan was refused (a missing card; a term conflict); a timeout in between keeps the reason', async () => {
  const lacking = () => { const p = JSON.parse(bibleJson(ids(3))); p.bible.chapters.pop(); return JSON.stringify(p); };
  const clash = () => { const p = JSON.parse(bibleJson(ids(3))); p.bible.terms = [{ canonical: '豆', variants: ['杯'] }, { canonical: '杯', variants: [] }]; return JSON.stringify(p); };
  for (const [bad, why] of [[lacking, /card \\"c3\\" is neither a chapter/], [clash, /variant \\"杯\\" is another term's canonical/]]) {
    const t = setup({ over: { plan: (_r, _id, n) => n === 1 ? bad() : n === 2 ? { ok: false, code: 'timeout' } : bibleJson(ids(3)) } });
    const v = await toGate(t);
    assert.equal(v.data.phase, 'gate');
    const prompts = t.ai.of('plan').map(c => c.prompt);
    assert.equal(prompts.length, 3);
    assert.doesNotMatch(prompts[0], /previous reply was rejected/);
    assert.match(prompts[1], why);
    assert.match(prompts[2], why);
  }
});

test('plan: a term listing its own spelling as a variant reaches the gate on the first call', async () => {
  const own = () => { const p = JSON.parse(bibleJson(ids(3))); p.bible.terms = [{ canonical: 'sunflower', variants: ['sun flower', 'Sunflower'] }]; return JSON.stringify(p); };
  const t = setup({ over: { plan: own } });
  const v = await toGate(t);
  assert.equal(v.data.phase, 'gate');
  assert.equal(t.ai.of('plan').length, 1);
});

test('start: a map with only a root topic and no chapter cards is refused with "empty"; no model call, nothing saved', async () => {
  const t = setup({ n: 0 });
  await t.run.load();
  assert.deepEqual(plain(await t.run.start()), { ok: false, code: 'empty' });
  await t.run.whenIdle();
  assert.equal(t.ai.calls.length, 0);
  assert.equal(t.saves.length, 0);
  assert.equal(t.run.state().kind, 'absent');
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

test('no chapter note has a body section (Detail markers gone): no draft is asked for, the book stops failed with no_body instead of finishing, and a rerun names no_body', async () => {
  const bare = title => `---\ntitle: ${title}\n---\n# ${title}\n\nonly text, no section\n`;
  const t = setup({ files: { c1: bare('章c1'), c2: bare('章c2'), c3: bare('章c3') } });
  const v = await toDone(t);
  assert.equal(v.data.phase, 'drafting');
  assert.equal(v.data.status, 'stopped');
  assert.equal(v.data.pauseReason, 'failed');
  assert.equal(v.data.failureCode, 'no_body');
  assert.equal(t.ai.of('draft').length, 0, 'no call is spent on a chapter that cannot be written');
  for (const id of t.list) assert.ok(t.fields.some(([p, patch]) => p === `B/${id}.md` && patch.pipelineIssue === 'write_no_body'), id);
  assert.deepEqual(plain(await t.run.rerunChapter('c1')), { ok: false, code: 'no_body' });
});

test('every draft call fails (AI down): the book stops failed with nothing_written instead of finishing (reviewer B5 fixes)', async () => {
  const t = setup({ over: { draft: () => ({ ok: false, code: 'timeout' }) } });
  const v = await toDone(t);
  assert.equal(v.data.status, 'stopped');
  assert.equal(v.data.pauseReason, 'failed');
  assert.equal(v.data.failureCode, 'nothing_written');
});

test('one chapter note without a body section: the others are written and the book finishes with that chapter needing review', async () => {
  const t = setup({ files: { c2: '---\ntitle: 章c2\n---\n# 章c2\n' } });
  const v = await toDone(t);
  assert.equal(v.data.phase, 'done');
  assert.equal(v.data.chapters.c2.state, 'needs-review');
  assert.ok(t.fields.some(([p, patch]) => p === 'B/c2.md' && patch.pipelineIssue === 'write_no_body'));
  assert.match(chapterText(t.vault, 'c1'), /c1的/);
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

test('budget limit: a new book starts at the setting (default 300, clamped 50-2000); a stored book keeps its own limit', async () => {
  const limitOf = async budgetLimit => {
    const t = setup();
    if (budgetLimit) t.host.budgetLimit = budgetLimit;
    const v = await toGate(t);
    return v.data.budget.limit;
  };
  assert.equal(types.DEFAULT_BUDGET_LIMIT, 300);
  assert.equal(await limitOf(undefined), 300);
  assert.equal(await limitOf(() => 80), 80);
  assert.equal(await limitOf(() => 5), 50);
  assert.equal(await limitOf(() => 99999), 2000);
  assert.equal(await limitOf(() => NaN), 300);
  const t = setup();
  await toGate(t);
  await t.run.stop();
  t.host.budgetLimit = () => 700;
  const again = new BookRun(t.host);
  await again.load();
  assert.equal(again.state().data.budget.limit, 300);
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

test('reloading twice at once at the plan gate keeps it waiting; two loads at once of a reopened book still read stopped', async () => {
  const t = setup();
  await toGate(t);
  const views = await Promise.all([t.run.load(), t.run.load()]);
  await t.run.whenIdle();
  for (const view of [...views, t.run.state()]) assert.deepEqual([view.data.phase, view.data.status], ['gate', 'running']);
  assert.equal(t.stored.value.status, 'running');
  assert.deepEqual(t.logs.filter(l => l.startsWith('book-stopped-on-load')), []);
  const again = new BookRun(t.host);
  for (const view of await Promise.all([again.load(), again.load()])) assert.deepEqual([view.data.phase, view.data.status], ['gate', 'stopped']);
  await again.whenIdle();
  assert.equal(t.stored.value.status, 'stopped');
});

test('a reload that fails does not block the next one', async () => {
  const t = setup();
  await toGate(t);
  const readMap = t.host.readMap;
  t.host.readMap = async () => { t.host.readMap = readMap; throw new Error('gone'); };
  const [first, second] = await Promise.allSettled([t.run.load(), t.run.load()]);
  assert.deepEqual([first.status, second.status], ['rejected', 'fulfilled']);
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

// ── B4 C1: owner actions and UI state ──
const placedFetch = names => async () => ({ status: 200, text: JSON.stringify({ query: { pages: names.map((n, i) => ({ title: `File:${n}.jpg`, index: i + 1, imageinfo: [{ url: `https://upload.wikimedia.org/wikipedia/commons/a/ab/${n}.jpg`, thumburl: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/${n}.jpg/1280px-${n}.jpg`, mime: 'image/jpeg', thumbmime: 'image/jpeg', descriptionurl: `https://commons.wikimedia.org/wiki/File:${n}.jpg`, extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, ImageDescription: { value: 'A burr grinder 論點' }, Categories: { value: 'Coffee' } } }] })) } }) });
const withFigure = { draft: (_r, id) => id === 'c1' ? `${body('c1', 'A')}\n\n${MARKER}\n` : body(id, 'A'), revise: (_r, id) => id === 'c1' ? `${body('c1', 'B')}\n\n${MARKER}\n` : body(id, 'B') };

test('UI state: changed fires on commits and work changes, working names the chapter and step, busy follows the drive and side operations', async () => {
  const hold = gate();
  const t = setup({ n: 2, over: { draft: async (_r, id) => { if (id === 'c1') await hold.open; return body(id, 'A'); } } });
  await toGate(t);
  const before = t.changes.n;
  assert.ok(before > 0, 'planning and research reported');
  assert.equal(t.run.state().busy, false);
  const going = t.run.approve();
  while (!t.ai.of('draft').some(c => c.id === 'c1')) await tick();
  const v = t.run.state();
  assert.equal(v.busy, true);
  assert.equal(v.working.c1.step, 'write');
  assert.ok(!v.working.c1.rerun);
  assert.ok(t.changes.n > before, 'the host was told');
  hold.release();
  await going;
  await t.run.whenIdle();
  assert.deepEqual(plain(t.run.state().working), {});
  assert.equal(t.run.state().busy, false);
  const n = t.changes.n;
  const r = t.run.rerunChapter('c2');
  while (!t.run.state().working.c2) await tick();
  assert.equal(t.run.state().working.c2.rerun, true, 'a rerun is marked');
  assert.equal(t.run.state().busy, true);
  await r;
  assert.ok(t.changes.n > n);
});

test('dispose: a result that arrives after the view is gone is not written, saved or reported', async () => {
  const hold = gate();
  const t = setup({ over: { draft: async (_r, id) => { await hold.open; return body(id, 'A'); } } });
  await toGate(t);
  const going = t.run.approve();
  while (t.ai.of('draft').length < 3) await tick();
  await tick();
  t.run.dispose();
  const [saves, changes, fields] = [t.saves.length, t.changes.n, t.fields.length];
  const files = new Map(t.vault.files);
  hold.release();
  await going;
  await t.run.whenIdle();
  assert.equal(chapterText(t.vault, 'c2').trim(), '', 'the late draft is not written');
  assert.equal(t.saves.length, saves);
  assert.equal(t.changes.n, changes);
  assert.equal(t.fields.length, fields);
  assert.deepEqual(plain([...t.vault.files]), plain([...files]), 'no file changed after dispose');
  assert.equal(t.ai.of('revise').length, 0, 'nothing new is asked');
  t.run.dispose();
});

test('map changed: load and resume pause with map; keepMap takes the map as it is and the run continues', async () => {
  const hold = gate();
  const t = setup({ over: { draft: async (_r, id, n) => { if (n === 1) await hold.open; return body(id, 'A'); } } });
  await toGate(t);
  const going = t.run.approve();
  while (t.ai.of('draft').length < 3) await tick();
  const stopping = t.run.stop();
  hold.release();
  await stopping;
  await going;
  await going;
  await t.run.whenIdle();
  t.map.list = ['c1', 'c2'];
  assert.deepEqual(plain(await t.run.resume()), { ok: false, code: 'map' });
  let v = t.run.state();
  assert.equal(v.data.status, 'stopped');
  assert.equal(v.data.pauseReason, 'map');
  assert.deepEqual(plain(v.data.changed), { added: [], missing: ['c3'] });
  const again = new BookRun(t.host);
  const lv = await again.load();
  assert.equal(lv.data.pauseReason, 'map', 'a reopened run sees the same difference');
  assert.deepEqual(plain(await t.run.resume()), { ok: false, code: 'map' }, 'resume alone does not go on');
  assert.deepEqual(plain(await t.run.keepMap()), { ok: true });
  await t.run.whenIdle();
  v = t.run.state();
  assert.equal(v.data.phase, 'done');
  assert.equal(v.data.pauseReason, undefined);
  assert.equal(v.data.chapters.c3.state, 'removed');
  assert.deepEqual(plain(v.data.accepted), ['c1', 'c2']);
  assert.deepEqual(plain(v.bible.chapters.map(c => c.id)), ['c1', 'c2']);
  assert.deepEqual(plain(await t.run.keepMap()), { ok: false, code: 'wrong_phase' }, 'nothing to keep when the map did not change');
});

test('map changed at the gate: approve is refused (map); a chapter added on the map is researched and written after keepMap', async () => {
  const t = setup({ n: 2 });
  await toGate(t);
  t.map.list = ['c1', 'c2', 'c3'];
  t.vault.files.set('B/c3.md', raw('章c3'));
  assert.deepEqual(plain(await t.run.approve()), { ok: false, code: 'map' });
  assert.deepEqual(plain(t.run.state().data.changed), { added: ['c3'], missing: [] });
  assert.deepEqual(plain(await t.run.keepMap()), { ok: true });
  assert.equal(t.run.state().data.phase, 'gate');
  await t.run.whenIdle();
  assert.deepEqual(plain(await t.run.approve()), { ok: true });
  await t.run.whenIdle();
  const v = t.run.state();
  assert.equal(v.data.phase, 'done');
  assert.ok(chapterText(t.vault, 'c3').includes('c3的獨特句子B'), 'the new chapter is researched and written');
  assert.deepEqual(v.data.order, ['c1', 'c2', 'c3']);
});

test('editAgain: only on a finished book; the editor reads the book again and only the chapters whose text changed are proofread again', async () => {
  const t = setup({ over: { edit: (_r, _i, n) => JSON.stringify({ replacements: n === 1 ? [] : [{ chapterId: 'c2', quote: 'c2的獨特句子B。', replacement: 'c2的再修句子。', kind: 'voice', note: '再順' }], open: [] }) } });
  assert.deepEqual(plain(await t.run.editAgain()), { ok: false, code: 'wrong_phase' });
  await toDone(t);
  assert.equal(t.ai.of('proof').length, 3);
  const mid = t.run.editAgain();
  assert.deepEqual(plain(await t.run.editAgain()), { ok: false, code: 'wrong_phase' }, 'it is going already');
  assert.deepEqual(plain(await mid), { ok: true });
  await t.run.whenIdle();
  const v = t.run.state();
  assert.equal(v.data.phase, 'done');
  assert.equal(t.ai.of('edit').length, 2);
  assert.deepEqual(t.ai.of('proof').slice(3).map(c => c.id), ['c2'], 'c1 and c3 did not change');
  assert.ok(chapterText(t.vault, 'c2').includes('c2的再修句子'));
});

test('editAgain: a book whose texts did not change is edited again but nothing is proofread again', async () => {
  const t = setup({ over: { edit: () => NONE } });
  await toDone(t);
  await t.run.editAgain();
  await t.run.whenIdle();
  assert.equal(t.ai.of('edit').length, 2);
  assert.equal(t.ai.of('proof').length, 3);
});

test('editAgain: open issues of chapters that are not proofread again stay; the editor\'s old issues and the issues of re-proofed chapters are replaced', async () => {
  const issue = (chapterId, problem) => ({ chapterId, quote: `${chapterId}的獨特句子B。`, problem });
  const t = setup({
    n: 2,
    over: {
      edit: (_r, _i, n) => JSON.stringify(n === 1
        ? { replacements: [], open: [issue('c2', 'editor-old')] }
        : { replacements: [{ chapterId: 'c2', quote: 'c2的獨特句子B。', replacement: 'c2的再修句子。', kind: 'voice', note: '再順' }], open: [issue('c1', 'editor-new')] }),
      proof: (_r, id, n) => JSON.stringify({ replacements: [], open: [issue(id, `proof-${id}-${n}`)] })
    }
  });
  await toDone(t);
  const problems = () => sidecar(t.vault).open.map(i => i.problem).sort();
  assert.deepEqual(problems(), ['editor-old', 'proof-c1-1', 'proof-c2-1']);
  await t.run.editAgain();
  await t.run.whenIdle();
  assert.deepEqual(t.ai.of('proof').slice(2).map(c => c.id), ['c2'], 'only c2 changed');
  assert.deepEqual(problems(), ['editor-new', 'proof-c1-1', 'proof-c2-2'], 'c1 keeps its proof issue; c2 and the editor are replaced');
  assert.deepEqual(plain(t.run.state().open).map(i => i.problem).sort(), problems());
  assert.deepEqual(plain(t.run.state().data.editor.open).map(i => i.problem).sort(), problems(), 'the Map.md copy follows');
});

test('keepMap: a chapter added on the map after drafting goes back to drafting for the new chapter only and the editor reads the book again', async () => {
  const hold = gate();
  const t = setup({ n: 2, over: { edit: async (_r, _i, n) => { if (n === 1) await hold.open; return NONE; } } });
  await toGate(t);
  const going = t.run.approve();
  while (!t.ai.of('edit').length) await tick();
  const stopping = t.run.stop();
  hold.release();
  await stopping;
  await going;
  t.map.list = ['c1', 'c2', 'c3'];
  t.vault.files.set('B/c3.md', raw('章c3'));
  assert.deepEqual(plain(await t.run.resume()), { ok: false, code: 'map' });
  assert.deepEqual(plain(await t.run.keepMap()), { ok: true });
  await t.run.whenIdle();
  const v = t.run.state();
  assert.equal(v.data.phase, 'done');
  assert.deepEqual(t.ai.of('draft').map(c => c.id).sort(), ['c1', 'c2', 'c3'], 'c1 and c2 are not written again');
  assert.equal(t.ai.of('edit').length, 2, 'the editor ran again over three chapters');
  assert.ok(t.ai.of('edit')[1].prompt.includes('c3的獨特句子'), 'and saw the new chapter');
  assert.deepEqual(plain(v.data.accepted), ['c1', 'c2', 'c3']);
});

const THREE = ['Coffee_grinder_1', 'Coffee_grinder_2', 'Coffee_grinder_3'];
test('chapter covers: every chapter gets its own cover (not the book\'s pictures, not each other\'s), saved in the cover folder and recorded on the chapter note', async () => {
  const t = setup({ n: 2, over: withFigure });
  t.host.fetch = placedFetch(THREE);
  await toDone(t);
  const { saved, records } = t.host.covers;
  assert.deepEqual(saved.map(s => s[0]), ['B/封面圖', 'B/封面圖']);
  assert.deepEqual(records.map(r => r[0]).sort(), ['B/c1.md', 'B/c2.md']);
  assert.ok(records.every(([, r]) => r.missing === false && r.file.startsWith('B/封面圖/') && r.key && r.source.startsWith('https://commons.wikimedia.org/')));
  const fig = cf.readBodyRecord(chapterText(t.vault, 'c1')).figures[0];
  const hashes = [...records.map(([, r]) => img.figureHash(r.key)), fig.hash];
  assert.equal(new Set(hashes).size, 3, 'three different pictures');
  assert.ok(saved.every(s => s[1].startsWith('章c')), 'the file is named after the chapter');
});

test('chapter covers: a picture nobody has is recorded as missing; a chapter that already records a cover is left alone and its cover is not reused', async () => {
  const none = setup({ n: 2 });
  none.host.fetch = async () => ({ status: 200, text: JSON.stringify({ query: { pages: [] } }) });
  await toDone(none);
  assert.deepEqual(plain(none.host.covers.records.map(r => r[1])), [{ missing: true, off: false }, { missing: true, off: false }]);
  assert.equal(none.host.covers.saved.length, 0);
  const t = setup({ n: 2, files: { c1: raw('章c1').replace('title: 章c1', `title: 章c1\nbook-cover: ${img.coverFrontmatterValue({ file: 'B/封面圖/x.jpg', key: 'coffee_grinder_1.jpg', missing: false, off: false })}`) } });
  t.host.fetch = placedFetch(['Coffee_grinder_1', 'Coffee_grinder_2']);
  await toDone(t);
  assert.deepEqual(t.host.covers.records.map(r => r[0]), ['B/c2.md']);
  assert.equal(t.host.covers.records[0][1].key, 'coffee_grinder_2.jpg');
  const again = t.host.covers.records.length;
  await t.run.editAgain();
  await t.run.whenIdle();
  assert.equal(t.host.covers.records.length, again, 'a chapter note that records a cover is not searched again');
});

test('chapter covers: a failed save or download writes no record; a stop while saving writes none either', async () => {
  const bad = setup({ n: 1 });
  bad.host.covers.saveResult = { ok: false };
  await toDone(bad);
  assert.equal(bad.host.covers.saved.length > 0, true);
  assert.equal(bad.host.covers.records.length, 0, 'the save failed');
  let looks = 0;
  const dl = setup({ n: 1 });
  const ok = dl.host.download;
  dl.host.download = async (url, ...rest) => { return ++looks === 1 ? ok(url, ...rest) : { status: 404, headers: {}, bytes: new ArrayBuffer(0) }; };
  await toDone(dl);
  assert.equal(dl.host.covers.saved.length, 0, 'the cover download failed after the look');
  assert.ok(dl.host.covers.records.every(r => r[1].missing), 'no cover file is recorded (a later look that cannot see its picture reads as not found)');
  const hold = gate();
  const t = setup({ n: 1 });
  const save = t.host.saveCover;
  let reached = false;
  t.host.saveCover = async (...a) => { reached = true; await hold.open; return save(...a); };
  await toGate(t);
  const going = t.run.approve();
  while (!reached) await tick();
  const stopping = t.run.stop();
  hold.release();
  await stopping;
  await going;
  assert.equal(t.host.covers.records.length, 0, 'stopped: no record');
});

test('refindFigure: another picture replaces the placed one (block, record, sources) and restoreFigure puts the old one back; busy and legacy figures are refused', async () => {
  const t = setup({ n: 2, over: withFigure });
  await toDone(t);
  const first = cf.readBodyRecord(chapterText(t.vault, 'c1')).figures[0];
  t.host.fetch = placedFetch(['Coffee_grinder_1', 'Coffee_grinder_2']);
  const r = await t.run.refindFigure('c1', first.hash);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.previous.hash, first.hash);
  let text = chapterText(t.vault, 'c1');
  const now = cf.readBodyRecord(text).figures;
  assert.equal(now.length, 1);
  assert.notEqual(now[0].hash, first.hash);
  assert.ok(text.includes('Coffee_grinder_2') && !text.includes('Coffee_grinder_1.jpg'), 'the new picture is in the text');
  assert.equal((text.match(/vam-figure/g) ?? []).length, 1);
  assert.equal(cf.bodyStateRaw(t.vault.files.get('B/c1.md')), 'clean', 'the chapter still looks program-written');
  assert.equal((text.match(/Coffee_grinder_\d/g) ?? []).length >= 1, true);
  assert.deepEqual(plain(await t.run.refindFigure('c1', 'nope')), { ok: false, code: 'no_figure' });
  const back = await t.run.restoreFigure('c1', r.previous, now[0].hash);
  assert.deepEqual(plain(back), { ok: true });
  text = chapterText(t.vault, 'c1');
  assert.equal(cf.readBodyRecord(text).figures[0].hash, first.hash);
  assert.ok(text.includes('Coffee_grinder_1.jpg') && !text.includes('Coffee_grinder_2'));
  assert.equal(cf.bodyStateRaw(t.vault.files.get('B/c1.md')), 'clean');
  assert.deepEqual(plain(await t.run.restoreFigure('c1', r.previous, 'zzz')), { ok: false, code: 'no_figure' });
  // a book that is running refuses
  const going = t.run.editAgain();
  assert.deepEqual(plain(await t.run.refindFigure('c1', now[0].hash)), { ok: false, code: 'busy' });
  await going;
});

test('refindFigure: a picture of an old book (no v2 record) is refused as legacy_figure and the chapter is untouched', async () => {
  const t = setup({ n: 1 });
  await toDone(t);
  const legacy = `${body('c1', 'B')}\n\n![x](https://upload.wikimedia.org/a.jpg)\n*old*\n<!-- vam-figure:{"id":"f1","hash":"abcd"} -->\n\n<!-- book-body:v1 {"fp":"0123456789abcdef"} -->\n`;
  t.vault.files.set('B/c1.md', raw('章c1', legacy));
  const before = t.vault.files.get('B/c1.md');
  assert.deepEqual(plain(await t.run.refindFigure('c1', 'abcd')), { ok: false, code: 'legacy_figure' });
  assert.deepEqual(plain(await t.run.restoreFigure('c1', { id: 'f1', hash: 'abcd', url: 'https://x', page: 'https://x', licence: 'l', caption: 'c', subject: 's', kind: 'photo' }, 'abcd')), { ok: false, code: 'legacy_figure' });
  assert.equal(t.vault.files.get('B/c1.md'), before);
});

test('keepChapter: a hand-edited chapter becomes kept (state, fingerprint) and later program writes leave it alone', async () => {
  const t = setup({ n: 2 });
  await toDone(t);
  t.vault.files.set('B/c1.md', t.vault.files.get('B/c1.md').replace('c1的潤飾句子', '我自己改的句子'));
  assert.equal(cf.bodyStateRaw(t.vault.files.get('B/c1.md')), 'edited');
  assert.deepEqual(plain(await t.run.keepChapter('c1')), { ok: true });
  const raw1 = t.vault.files.get('B/c1.md');
  assert.equal(cf.isKeptRaw(raw1), true);
  const ch = t.run.state().data.chapters.c1;
  assert.equal(ch.state, 'kept');
  assert.equal(ch.fp, cf.integrityFp(detailOf(raw1)));
  assert.ok(raw1.includes('我自己改的句子'), 'the text itself is untouched');
  assert.deepEqual(plain(await t.run.keepChapter('nope')), { ok: false, code: 'no_chapter' });
  await t.run.editAgain();
  await t.run.whenIdle();
  assert.ok(chapterText(t.vault, 'c1').includes('我自己改的句子'));
});

const THREAD = { name: '伏筆', kind: 'setup', plantIn: 'c1', payoffIn: ['c2'] };
test('editPlan: chapter and book edits apply at the gate and the changed chapter is researched again; a thread to a missing chapter is skipped; only at the gate', async () => {
  const t = setup();
  assert.deepEqual(plain(await t.run.editPlan([])), { ok: false, code: 'wrong_phase' });
  await toGate(t);
  const researched = t.ai.of('research').length;
  const r = await t.run.editPlan([
    { kind: 'chapter', chapterId: 'c1', thesis: '新的論點' },
    { kind: 'book', threads: [{ ...THREAD, plantIn: 'c9' }] },
    { kind: 'book', through: '新的主線' }
  ]);
  assert.deepEqual([r.ok, r.applied, r.skipped], [true, 2, 1]);
  await t.run.whenIdle();
  const v = t.run.state();
  assert.equal(v.bible.chapters.find(c => c.id === 'c1').thesis, '新的論點');
  assert.equal(v.bible.through, '新的主線');
  assert.deepEqual(plain(v.bible.threads), [], 'the bad thread is not in the bible');
  assert.equal(v.data.bibleRev, 2);
  assert.equal(t.ai.of('research').length, researched + 1, 'only c1 is researched again');
  assert.equal(sidecar(t.vault).bible.chapters[0].thesis, '新的論點');
  assert.deepEqual(plain(await t.run.editPlan([{ kind: 'book', threads: [THREAD] }])), { ok: true, applied: 1, skipped: 0 });
  await t.run.approve();
  await t.run.whenIdle();
  assert.deepEqual(plain(await t.run.editPlan([])), { ok: false, code: 'wrong_phase' }, 'not after the writing started');
});

test('undoStructure: refused whole when a parked note cannot go back (place taken); then the removed chapter comes back, is researched again and the op is recorded as undone', async () => {
  const t = setup();
  t.host.applyStructure = async () => {
    t.map.list = ['c1', 'c2'];
    return {
      edit: { applied: [{ id: 'o1', op: { id: 'o1', reason: 'x', kind: 'remove', card: 'c3' }, before: { parent: 'root', after: 'c2', title: '章c3' } }], rejected: [], archived: { c3: 'B/Archive/c3.md' }, before: { rootId: 'root', nodes: [] } },
      chapters: ['c1', 'c2'].map(id => ({ id, title: `章${id}`, path: `B/${id}.md` }))
    };
  };
  t.vault.files.set('B/Archive/c3.md', raw('章c3'));
  t.vault.files.delete('B/c3.md');
  t.host.undoResult = () => {
    t.map.list = ['c1', 'c2', 'c3'];
    t.vault.files.set('B/c3.md', t.vault.files.get('B/Archive/c3.md'));
    t.vault.files.delete('B/Archive/c3.md');
    return { edit: { applied: [], rejected: [], before: { rootId: 'root', nodes: [] } }, chapters: ['c1', 'c2', 'c3'].map(id => ({ id, title: `章${id}`, path: `B/${id}.md` })) };
  };
  await toGate(t);
  assert.deepEqual(plain(t.run.state().data.order), ['c1', 'c2']);
  assert.deepEqual(plain(await t.run.undoStructure(['nope'])), { ok: false, code: 'nothing' });
  t.vault.files.set('B/c3.md', raw('別的筆記'));
  const blocked = await t.run.undoStructure('all');
  assert.deepEqual(plain(blocked), { ok: false, code: 'blocked', blocked: ['c3'] });
  assert.equal(t.host.undone.length, 0, 'nothing was moved');
  assert.deepEqual(plain(t.run.state().data.order), ['c1', 'c2']);
  t.vault.files.delete('B/c3.md');
  const researched = t.ai.of('research').length;
  assert.deepEqual(plain(await t.run.undoStructure(['o1'])), { ok: true });
  await t.run.whenIdle();
  const v = t.run.state();
  assert.equal(t.host.undone.length, 1);
  assert.deepEqual(plain(t.host.undone[0][0].map(o => [o.kind, o.card])), [['restore', 'c3']]);
  assert.deepEqual(plain(v.data.order), ['c1', 'c2', 'c3']);
  assert.deepEqual(plain(v.data.structureEdit.undone), ['o1']);
  assert.equal(v.data.structureEdit.archived.c3, undefined);
  assert.equal(t.ai.of('research').length, researched + 1, 'the restored chapter is researched');
  assert.deepEqual(plain(await t.run.undoStructure('all')), { ok: false, code: 'nothing' }, 'already undone');
  await t.run.approve();
  await t.run.whenIdle();
  assert.equal(t.run.state().data.phase, 'done');
});

test('G3: the proof pass on a vouched chapter keeps it clean and records the applied note for the AI proof box', async () => {
  const t = setup({ n: 2, over: { proof: (_r, id) => JSON.stringify({ replacements: id === 'c2' ? [{ chapterId: 'c2', quote: 'c2的獨特句子B。', replacement: 'c2的校過句子。', kind: 'fact', note: '字' }] : [], open: [] }) } });
  await toDone(t);
  assert.equal(cf.bodyStateRaw(t.vault.files.get('B/c2.md')), 'clean');
  assert.ok(cf.readBodyRecord(chapterText(t.vault, 'c2')).proof.notes.some(n => n.note === '字'));
});

test('a structure change the map turns down (host throws structure_failed) is an outcome: planning pauses, editPlan and undoStructure return the code', async () => {
  const fail = () => { throw new Error('structure_failed:conflict'); };
  const t = setup();
  const real = t.host.applyStructure;
  t.host.applyStructure = fail;
  await t.run.load();
  await t.run.start();
  await t.run.whenIdle();
  let v = t.run.state();
  assert.equal(v.data.status, 'stopped');
  assert.equal(v.data.pauseReason, 'failed');
  assert.equal(v.data.failureCode, 'structure_conflict');
  t.host.applyStructure = real;
  await t.run.retry();
  await t.run.whenIdle();
  assert.equal(t.run.state().data.phase, 'gate');
  t.host.applyStructure = fail;
  assert.deepEqual(plain(await t.run.editPlan([{ kind: 'structure', op: { id: 'o1', kind: 'rename', card: 'c1', title: '新' } }])), { ok: false, code: 'structure_conflict' });
  assert.equal(t.run.state().busy, false, 'the side operation is released');
  const t2 = setup();
  t2.host.applyStructure = async () => {
    t2.map.list = ['c1', 'c2'];
    return {
      edit: { applied: [{ id: 'o1', op: { id: 'o1', reason: 'x', kind: 'remove', card: 'c3' }, before: { parent: 'root', after: 'c2', title: '章c3' } }], rejected: [], archived: { c3: 'B/Archive/c3.md' }, before: { rootId: 'root', nodes: [] } },
      chapters: ['c1', 'c2'].map(id => ({ id, title: `章${id}`, path: `B/${id}.md` }))
    };
  };
  t2.vault.files.set('B/Archive/c3.md', raw('章c3'));
  t2.vault.files.delete('B/c3.md');
  t2.host.undoStructure = fail;
  await toGate(t2);
  assert.deepEqual(plain(await t2.run.undoStructure('all')), { ok: false, code: 'structure_conflict' });
  assert.equal(t2.run.state().busy, false);
});

test('approval never reads as an interrupted run: every change notice after the gate shows the run as running; a finished book commits status stopped, phase done', async () => {
  const t = setup({});
  await toGate(t);
  const seen = [];
  const before = t.host.changed;
  t.host.changed = () => { before(); const v = t.run.state(); if (v.data.phase !== 'gate') seen.push([v.data.phase, v.data.status, v.running]); };
  assert.deepEqual(plain(await t.run.approve()), { ok: true });
  await t.run.whenIdle();
  const writing = seen.filter(([phase]) => phase !== 'done');
  assert.ok(writing.length > 0);
  assert.deepEqual(writing.filter(([, status, running]) => status === 'running' && !running), [], 'status running while nothing drives would draw "stopped"');
  const last = t.run.state();
  assert.deepEqual([last.data.phase, last.data.status, last.running], ['done', 'stopped', false]);
});
