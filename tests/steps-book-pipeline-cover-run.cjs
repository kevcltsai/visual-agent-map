// Cover image B3: download, save and write back of a card's cover (plan 2026-11-21-book-cover-image): the real downloadCover and saveCover run behind fake network and vault ports;
// the book-cover record, the Sources credit and topic-cover land in the one guarded write (the note's text has no cover block); owner-held, old-book, failed, stopped, parallel and old-block migration cases. (rig copied from steps-book-pipeline-images.cjs)
// allow-list of BookPipelineRuns, with fake ports over the real repository fixture. The provider, probe and step runner are fakes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { load: loadReplay } = require('./support-replay.cjs');
const { BookPipelineRuns, BookPipelineRunError } = S.load('experiences/visual-map/book-pipeline-run.ts');
const C = S.load('core/book-pipeline/commons-search.ts');
const { imageKey } = S.load('core/book-pipeline/image-dedupe.ts');
const { BudgetExhaustedError } = S.load('core/admission.ts');
const { readBookPipeline } = S.load('core/book-pipeline/model.ts');
const { cardRevision } = S.load('core/book-pipeline/machine.ts');
const { proofKey, evaluateProof } = S.load('core/book-pipeline/proof.ts');
const { findStoredProof, withoutResearchNotes } = S.load('core/book-pipeline/note-sections.ts');
const { parseChecklist } = S.load('core/book-pipeline/plan-text.ts');
const { stampDetail, bodyStateRaw, bodyState, readBodyRecord, integrityFp } = S.load('core/book-pipeline/body-integrity.ts');

const tick = () => new Promise(resolve => setImmediate(resolve));
const defer = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const settle = async () => { for (let i = 0; i < 30; i++) await tick(); };
const TITLES = ['SecretRootTitle', 'SecretTitleA', 'SecretTitleB'];
const bodyOf = title => `SecretBody ${title}`;
const stageOf = raw => /^pipeline-stage: "?([a-z-]+)"?$/m.exec(raw)?.[1];

/** A map of one root and two child cards (reading order: root, A, B), the fake ports and call counters. `over` replaces ports/script. */
const confirmDone = async (runs, mapPath) => { await runs.confirmGate1(mapPath); while (runs.isRunning(mapPath)) await new Promise(resolve => setImmediate(resolve)); };
async function rig(over = {}) {
  const data = S.fixture('zh-TW');
  const { repo, contents } = data;
  const mapPath = await repo.createMap('Book');
  const doc = await repo.readMap(mapPath);
  const nodes = [];
  for (const title of over.titles ?? TITLES) nodes.push(await repo.createNote(title, 'model-a', doc, mapPath, 'workspace', { summary: `summary of ${title}` }));
  nodes.forEach((node, i) => { node.x = i * 300; node.y = 0; if (i) node.parentId = nodes[0].id; });
  await repo.updateMap(mapPath, d => { d.nodes.push(...nodes); });
  const stat = { logs: [], plan: [], author: [], proof: [], probes: [], backups: [], writes: 0 };
  let queue = Promise.resolve();
  let ids = 0;
  const script = { global: () => ({ thread: 'one thread', cards: nodes.map((n, i) => ({ id: n.id, role: i ? 'body' : 'intro' })), materials: [{ name: 'm', use: 'u' }], decisions: { reader: 'kids' } }),
    card: request => ({ covers: `covers ${(request.chapters.findIndex(c => c.title === request.card.title) + 1)}`, entry: 'entry', handoff: 'handoff', previous: 'p', next: 'n', checklist: [{ id: 'C1', type: 'structure', text: 'has a beginning' }, { id: 'C2', type: 'structure', text: 'has an end' }] }),
    author: async input => { await input.admission.reserve(); const note = await repo.readNote(input.path); const r = await repo.updateNoteGuarded(input.path, { detail: bodyOf(note.title) }, { authorize: input.authorize, finalize: input.finalize }); return r === 'written' ? { outcome: 'written' } : { outcome: 'discarded' }; },
    proof: async request => ({ items: request.checklist.map(c => ({ id: c.id, type: c.type, status: 'met', note: 'fine', sources: [] })), aggregate: 'checked' }),
    probe: async () => ({ ok: true }), ...over.script };
  const ports = {
    mutate: work => { const next = queue.then(work); queue = next.catch(() => undefined); return next; },
    readMap: path => repo.readMap(path),
    // These tests pin the older run without a trial (every card planned before gate 1): the run's `trial` is dropped.
    updateMap: (path, change) => repo.updateMap(path, d => { change(d); if (d.bookPipeline) delete d.bookPipeline.trial; }),
    readCard: async path => {
      const note = await repo.readNote(path);
      return { path, title: note.title, summary: note.summary, prompt: note.prompt, detail: note.detail, raw: contents.get(path), settings: note.bookSettings ?? {}, fields: { ...(note.pipelineStage ? { pipelineStage: note.pipelineStage } : {}), ...(note.bookRole ? { bookRole: note.bookRole } : {}), ...(note.pipelineRole ? { pipelineRole: note.pipelineRole } : {}), ...(note.pipelineIssue ? { pipelineIssue: note.pipelineIssue } : {}) } };
    },
    writePipelineFields: (path, patch) => { stat.writes++; return repo.writePipelineFields(path, patch); },
    updateNoteGuarded: (path, patch, options) => repo.updateNoteGuarded(path, patch, options),
    updateNoteRawGuarded: (path, transform, options) => repo.updateNoteRawGuarded(path, transform, options),
    runPlan: async (step, request, run) => {
      if (step.id === 'book-pipeline.global-plan') { stat.plan.push('global'); await run.admission.reserve(); return script.global(request, stat.plan.filter(x => x === 'global').length); }
      stat.plan.push(request.card.id); await run.admission.reserve(); return script.card(request, stat.plan.filter(x => x === request.card.id).length);
    },
    runProofread: async (request, run) => { stat.proof.push(request); await run.admission.reserve(); return script.proof(request, stat.proof.length); },
    author: input => { stat.author.push(input.nodeId); return script.author(input, stat.author.filter(x => x === input.nodeId).length); },
    probeImage: async (url, signal) => { stat.probes.push(url); return script.probe(url, signal, stat.probes.length); },
    backupNote: async path => { stat.backups.push(path); return { ok: true, path: `${path}.bak` }; },
    blocked: () => false,
    config: () => ({ planModel: 'm1', authorModel: 'm2', imageModel: 'm4', proofModel: 'm3', reasoning: 'low', language: 'zh-TW' }),
    now: () => '2026-11-17T00:00:00.000Z',
    newId: () => `run-${++ids}`,
    log: line => stat.logs.push(line),
    ...over.ports
  };
  const runs = new BookPipelineRuns(ports);
  const state = async () => readBookPipeline(await repo.readMap(mapPath)).data;
  const note = async i => repo.readNote(nodes[i].path);
  const raw = i => contents.get(nodes[i].path);
  return { ...data, runs, ports, stat, script, mapPath, nodes, state, note, raw, contents, mapRaw: () => contents.get(mapPath) };
}
/** Lowers the saved call limit (the pipeline has no port for it; the file is the owner's control). */
const setLimit = (r, limit) => r.repo.updateMap(r.mapPath, d => { d.bookPipeline.budget.limit = limit; });

const BODY = '正文開頭《蒙娜麗莎》結尾。';
const writeAuthor = (r, text) => async input => { await input.admission.reserve(); const n = await r.repo.readNote(input.path); const out = await r.repo.updateNoteGuarded(input.path, { detail: typeof text === 'function' ? text(n.title, input) : text }, { authorize: input.authorize, finalize: input.finalize }); return out === 'written' ? { outcome: 'written' } : { outcome: 'discarded' }; };
const cand = (n, over = {}) => ({ title: `Work ${n}`, caption: `Caption ${n}`, url: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/W${n}.jpg/1280px-W${n}.jpg`, source: `https://commons.wikimedia.org/wiki/File:W${n}.jpg`, ...over });
/** The finder's answer: `{ 1: [cand...], 2: [...] }` by slot index. */
const found = bySlotObj => { const bySlot = new Map(Object.entries(bySlotObj).map(([k, v]) => [Number(k), v])); return { bySlot, found: [...bySlot.values()].reduce((n, v) => n + v.length, 0), offTopic: 0 }; };
/** The stage of a chapter whose placed pictures the fixture text names nothing of: every picture off its text is a reason to look (Primary decision after the v5 run). */
const MISMATCH_STAGE = 'needs-review';
const slotsOf = n => Array.from({ length: n }, (_, i) => ({ index: i + 1, kind: 'diagram', explains: `explains ${i + 1} perspective`, anchor: `after paragraph ${i + 1}` }));
const mk = (n, text = `explains ${n} perspective`) => `〔圖位 ${n}：${text}〕`;
/** Two paragraphs, each followed by its marker line, then a Sources section. */
const twoMarkers = title => `正文一。${title}\n\n${mk(1)}\n\n正文二。\n\n${mk(2)}\n\n正文三。\n\n### 來源\n- https://example.com/a\n`;
/** A rig whose card plan arranges `slots` pictures (null: an old Prompt without an image plan) and whose author writes `text`; `finder` is the fake picture search (request, run, callNumber) -> found(). */
async function picRig({ finder, probe, text = twoMarkers, titles, proof, slots = 2, ports, checklist, cover } = {}) {
  const calls = [];
  const holder = {};
  const r = await rig({
    titles: titles ?? ['SecretRootTitle', 'FillerChapter'],
    script: { card: request => ({ covers: `covers ${(request.chapters.findIndex(c => c.title === request.card.title) + 1)}`, entry: 'entry', handoff: 'handoff', previous: 'p', next: 'n', checklist: checklist ?? [{ id: 'C1', type: 'structure', text: 'has a beginning' }, { id: 'C2', type: 'structure', text: 'has an end' }], ...(slots === null ? {} : { images: Array.isArray(slots) ? slots : slotsOf(slots) }), ...(cover ? { cover } : {}) }),
      author: (input, n) => writeAuthor(holder.r, text)(input), ...(probe ? { probe } : {}), ...(proof ? { proof } : {}) },
    // A Commons queue without the production 1 s spacing (the queue's own tests check the spacing and the 429 waits).
    ports: { commonsQueue: new C.CommonsQueue(0, async () => {}), findImages: async (request, run) => { if (!titles && /FillerChapter/.test(request.chapter)) { await run.admission.reserve(); return found({}); } calls.push(request); await run.admission.reserve(); return finder(request, run, calls.length); }, ...ports }
  });
  holder.r = r;
  r.calls = calls;
  return r;
}
const plain = value => JSON.parse(JSON.stringify(value));
const run = async r => { await r.runs.start(r.mapPath); await confirmDone(r.runs, r.mapPath); };
const recordOf = detail => JSON.parse(/<!-- book-slots:v1 (\{.*\}) -->/.exec(detail)[1]);
const figures = detail => detail.match(/!\[[^\]]*\]\([^)\s]+\)/g) ?? [];

const cardCover = S.load('experiences/visual-map/card-cover.ts', { obsidian: { parseYaml: () => ({}), stringifyYaml: () => '' } });
const dl = S.load('core/book-pipeline/cover-download.ts');
const coverLib = S.load('core/book-pipeline/cover.ts');
const blockLib = S.load('core/book-pipeline/cover-block.ts');
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const coverAsk = { explains: 'the dome of the cathedral', search: ['Florence Cathedral dome', 'Brunelleschi'] };
const coverCand = (n, over = {}) => cand(n, { url: `https://upload.wikimedia.org/wikipedia/commons/thumb/c/cd/Cover${n}.jpg/1280px-Cover${n}.jpg`, source: `https://commons.wikimedia.org/wiki/File:Cover${n}.jpg`, title: 'Florence Cathedral dome', caption: `The dome of the cathedral ${n}`, ...over });
const zhCaption = n => `大教堂圓頂的照片 ${n}`;
/** The real downloadCover and saveCover behind a fake network and a fake vault: `net` records every request, `files` the saved files. */
function coverPorts({ respond, ports } = {}) {
  const net = []; const files = new Map();
  const answerPng = () => ({ status: 200, headers: { 'content-type': 'image/png' }, bytes: PNG.buffer.slice(0) });
  return {
    net, files,
    ports: {
      fetchCoverImage: (url, signal) => dl.downloadCover(url, async (address, init) => { net.push({ url: address, headers: init.headers }); return respond ? respond(address, net.length) : answerPng(); }, { signal, userAgent: 'VisualAgentMap-Obsidian-plugin/0.0.0 (https://example.org/repo)' }),
      saveCover: (folder, title, url, download, signal) => dl.saveCover({ exists: async path => files.has(path), createBinary: async (path, data) => { files.set(path, data); } }, folder, title, url, download, signal),
      setCoverLink: (content, link) => cardCover.withCover(content, link),
      ...ports
    }
  };
}
const coverRig = async ({ cover = coverAsk, finder, titles, net: netOptions, ports: extraPorts, ...rest } = {}) => {
  const net = coverPorts(netOptions);
  const r = await picRig({ titles, cover, slots: 1, text: title => `正文。${title}\n\n${mk(1)}\n`, finder: finder ?? ((request) => found({ 1: [cand(1)], ...(coverSlotOf(request) ? { 0: [coverCand(1, { caption: zhCaption(1) })] } : {}) })), ports: { ...net.ports, ...extraPorts }, ...rest });
  r.net = net.net; r.files = net.files;
  return r;
};
const coverSlotOf = request => request.slots.find(slot => slot.index === 0);
const topicCover = raw => /^topic-cover: "?(.*?)"?$/m.exec(raw)?.[1];
const FOLDER_RE = /封面圖\/SecretRootTitle-[0-9a-z]+\.png/;

// The proofread's one must-fix item is a planned point left out (P1): facts are the independent AI proofread's. These cards name no
// planned points, so the script adds the item itself: it is the trigger of the automatic redo these tests are about.
const missingPoint = (request, unmet) => {
  const list = [...request.checklist.filter(c => c.id !== 'P1'), { id: 'P1', type: 'structure', text: 'planned headings' }];
  return evaluateProof(list.map(c => ({ id: c.id, status: c.id === 'P1' && unmet ? 'unmet' : 'met', note: c.id === 'P1' && unmet ? 'judged' : 'ok' })), list);
};
const recordOf2 = raw => blockLib.readCoverRecord(raw);
const recLine = raw => /^book-cover: .*$/m.exec(raw)?.[0];
const noBlock = raw => !blockLib.readCoverBlock(raw) && !/^<!-- book-cover:(?:v1|end)/m.test(raw);
const creditLines = detail => detail.split('\n').filter(line => /（封面）/.test(line));
const withoutCredit = detail => detail.split('\n').filter(line => !/（封面）/.test(line)).join('\n');
const OWN_LINK = 'topic-cover: "[[mine.png]]"';
/** The note as an older run left it: the cover block (intact, or with `edit` applied to its source line) under the title and no record. */
const toLegacy = (raw, n, edit) => {
  const rec = blockLib.readCoverRecord(raw);
  let text = blockLib.composeCoverBlock('chapter', 'zh', { file: rec.file, url: coverCand(n).url, caption: zhCaption(1), sourceUrl: coverCand(n).source });
  if (edit) text = text.replace('來源：', '我自己加的一行\n來源：');
  return blockLib.putCoverBlock(raw.replace(/^book-cover: .*\n/m, ''), text);
};
const coverBlockOf = raw => { const b = blockLib.readCoverBlock(raw); return b ? raw.slice(b.from, b.to) : undefined; };
/** Each card is offered its own cover picture (the second chapter Cover2, the others Cover1), so no card loses its cover to another. */
const perCard = request => found({ 1: [cand(/SecondChapter/.test(request.chapter) ? 2 : 1)], ...(coverSlotOf(request) ? { 0: [coverCand(/SecondChapter/.test(request.chapter) ? 2 : 1, { caption: zhCaption(1) })] } : {}) });
const coverFiles = r => [...r.files.keys()];
const html = () => ({ status: 200, headers: { 'content-type': 'text/html' }, bytes: Buffer.from('<html>').buffer.slice(0) });

test('cover run: a found cover is downloaded (thumbnail only, policy headers only), saved in the book\'s cover folder and written in the one write: book-cover record, topic-cover, Sources credit (nothing in the text), log counts only', async () => {
  const r = await coverRig();
  await run(r);
  const raw = r.raw(0);
  assert.ok(noBlock(raw), 'the note\'s text has no cover block');
  assert.ok(!/book-cover:(?:v1|end)/.test(raw) && !/!\[\[[^\]]*封面圖/.test(raw) && !/大教堂圓頂的照片/.test(raw.slice(raw.indexOf('\n---\n', 3))), 'no marker, picture or caption in the text');
  assert.match(raw, /^# SecretRootTitle\n\n(?!<!--)/m);
  assert.match(topicCover(raw), /^\[\[Agent Workspace\/Mind Maps\/Book\/Notes\/封面圖\/SecretRootTitle-[0-9a-f]+\.png\]\]$/);
  const rec = recordOf2(raw);
  assert.match(rec.file, /^Agent Workspace\/Mind Maps\/Book\/Notes\/封面圖\/SecretRootTitle-[0-9a-f]+\.png$/);
  assert.equal(rec.caption, zhCaption(1)); assert.equal(rec.off, false); assert.equal(rec.block, undefined);
  assert.match(recLine(raw), /^book-cover: ["']\{\\?"file\\?":/, 'one JSON string in the frontmatter');
  assert.equal(blockLib.coverOwnership(raw), 'program', 'record and topic-cover agree');
  const credit = creditLines((await r.note(0)).detail);
  assert.equal(credit.length, 1, 'one credit line in the Sources list');
  assert.match(credit[0], /^- 圖「.+」（封面）：commons\.wikimedia\.org（\[連結\]\(https:\/\/commons\.wikimedia\.org\/wiki\/File:Cover1\.jpg\)/);
  assert.deepEqual(coverFiles(r).length, 1); assert.match(coverFiles(r)[0], /\/封面圖\/SecretRootTitle-[0-9a-f]+\.png$/);
  assert.deepEqual(plain(r.net.map(call => call.url)), ['https://upload.wikimedia.org/wikipedia/commons/thumb/c/cd/Cover1.jpg/1280px-Cover1.jpg'].concat(r.net.length > 1 ? plain(r.net.slice(1).map(call => call.url)) : []).slice(0, r.net.length));
  assert.ok(r.net.every(call => /^https:\/\/upload\.wikimedia\.org\//.test(call.url)), 'only upload.wikimedia.org is asked');
  assert.deepEqual(Object.keys(r.net[0].headers).sort(), ['Api-User-Agent', 'User-Agent']);
  assert.match(r.net[0].headers['User-Agent'], /^VisualAgentMap-Obsidian-plugin\/0\.0\.0 \(https:\/\/example\.org\/repo\)$/);
  const log = r.stat.logs.join('\n');
  assert.match(log, /book-pipeline cover_placed run=\S+ card=\S+ step=write attempt=\d+ result=ok ms=0$/m);
  assert.ok(!/Cover1|wikimedia|封面圖|SecretRootTitle/.test(r.stat.logs.filter(line => line.includes('cover_')).join('\n')), 'the cover log lines carry no address, title or file name');
  // The picture's key is on the note, so another card reads it (one picture once per book).
  assert.equal(blockLib.coverSourceKey(raw), imageKey(coverCand(1).url));
  assert.equal(raw.split('\nbook-cover: ').length - 1, 1);
});

test('cover run: nothing found is recorded at each level (book, chapter, section) as {"missing":1} only: no sentence in the text, no credit, no topic-cover, nothing borrowed from the level above', async () => {
  const r = await coverRig({ titles: ['SecretRootTitle', 'ChapterA', 'SectionB'], finder: request => found({ 1: [cand(request.slots.length)], ...(/SecretRootTitle/.test(request.chapter) ? { 0: [coverCand(1, { caption: zhCaption(1) })] } : {}) }) });
  await r.repo.updateMap(r.mapPath, d => { d.nodes[2].parentId = d.nodes[1].id; });
  await run(r);
  assert.ok(recordOf2(r.raw(0)).file, 'the book has its cover');
  for (const i of [1, 2]) { assert.deepEqual(plain(recordOf2(r.raw(i))), { missing: true, off: false }); assert.equal(r.raw(i).split('\nbook-cover: ').length - 1, 1); assert.ok(noBlock(r.raw(i)) && !/沒找到合適的封面圖/.test(r.raw(i)), 'no sentence in the text'); assert.equal(creditLines((await r.note(i)).detail).length, 0); assert.equal(topicCover(r.raw(i)), undefined); assert.ok(!/封面圖\//.test(r.raw(i)), 'no file of the level above'); assert.equal(blockLib.coverOwnership(r.raw(i)), 'program'); }
  assert.equal(coverFiles(r).length, 1);
  assert.ok(r.stat.logs.some(line => /cover_missing/.test(line)));
});

test('cover run: the book root with no body slots searches for its cover alone and gets it (the +1 search); a root with slots adds no call', async () => {
  const none = await coverRig({ slots: 0, titles: ['SecretRootTitle', 'SecondChapter'], finder: request => found(coverSlotOf(request) ? { 0: [coverCand(request.slots.length === 1 ? 1 : 2, { caption: zhCaption(1) })] } : {}) });
  await run(none);
  assert.equal(none.calls.length, 2, 'one cover-only search for each card (no body slot anywhere)');
  assert.ok(none.calls.every(call => call.slots.length === 1 && call.slots[0].index === 0));
  assert.ok(recordOf2(none.raw(0)) && recordOf2(none.raw(1)), 'each card has its cover record (both asked for the same picture: one has it, one is recorded as not found)');
});

test('cover run: a failed download (error status, html, six megabytes, bytes that are not the header\'s type, a thrown request) is "not found" with no file written and no topic-cover; the claim is given back so a rerun gets it', async () => {
  const six = new Uint8Array(6 * 1024 * 1024); six.set(PNG);
  const bad = [() => ({ status: 404, headers: {}, bytes: new ArrayBuffer(0) }), html, () => ({ status: 200, headers: { 'content-type': 'image/png' }, bytes: six.buffer }), () => ({ status: 200, headers: { 'content-type': 'image/png' }, bytes: Uint8Array.from([0xff, 0xd8, 0xff, 1]).buffer }), () => { throw new Error('offline'); }];
  for (const respond of bad) {
    let working = false;
    const r = await coverRig({ titles: ['SecretRootTitle', 'SecondChapter'], net: { respond: (url, n) => working ? { status: 200, headers: { 'content-type': 'image/png' }, bytes: PNG.buffer.slice(0) } : respond(url, n) }, finder: request => found({ 1: [cand(/SecondChapter/.test(request.chapter) ? 2 : 1)], ...(coverSlotOf(request) && /SecondChapter/.test(request.chapter) ? { 0: [coverCand(1, { caption: zhCaption(1) })] } : {}) }) });
    await run(r);
    assert.equal(r.files.size, 0, 'nothing written to the vault');
    assert.equal(recordOf2(r.raw(1)).missing, true); assert.ok(noBlock(r.raw(1)) && !/沒找到合適的封面圖/.test(r.raw(1)));
    assert.equal(topicCover(r.raw(1)), undefined);
    assert.ok(r.stat.logs.some(line => /cover_download_failed/.test(line)));
    // The network is back: the same card again. A claim left behind by the failure would keep it from the same picture.
    working = true;
    await r.runs.rerunCard(r.mapPath, r.nodes[1].id);
    while (r.runs.isRunning(r.mapPath)) await tick();
    await settle();
    assert.equal(r.files.size, 1, 'the picture is saved on the second try');
    assert.ok(topicCover(r.raw(1)));
  }
});

test('cover run: a cover the owner holds is left byte for byte: topic-cover none, a topic-cover of their own with no record, a topic-cover moved to another file, an old block they edited', async () => {
  for (const seed of ['topic-cover: none', 'topic-cover: "[[mine.png]]"']) {
    const r = await coverRig();
    await r.repo.updateNoteRawGuarded(r.nodes[0].path, raw => raw.replace(/^---\n/, `---\n${seed}\n`), {});
    await run(r);
    const raw = r.raw(0);
    assert.equal(r.net.length, 0, `${seed}: no request`);
    assert.ok(!/book-cover/.test(raw), `${seed}: no block`);
    assert.equal(/^topic-cover: .*$/m.exec(raw)[0], seed, `${seed}: the line is as it was`);
    assert.equal(r.files.size, 0);
  }
  // A cover placed by a first run, then pointed at another picture by the owner: the chapter written again leaves it and the record as they are.
  const r = await coverRig({ titles: ['SecretRootTitle', 'SecondChapter'], finder: perCard });
  await run(r);
  const placed = recLine(r.raw(1));
  assert.ok(placed);
  await r.repo.updateNoteRawGuarded(r.nodes[1].path, raw => raw.replace(/^topic-cover: .*$/m, OWN_LINK), {});
  const before = r.net.length;
  await r.runs.rerunCard(r.mapPath, r.nodes[1].id);
  while (r.runs.isRunning(r.mapPath)) await tick();
  await settle();
  assert.equal(topicCover(r.raw(1)), '[[mine.png]]', 'their cover line is untouched');
  assert.equal(recLine(r.raw(1)), placed, 'the record is untouched');
  assert.equal(blockLib.coverOwnership(r.raw(1)), 'owner');
  assert.equal(r.net.length, before, 'no new download');
  assert.ok(r.stat.logs.some(line => /cover_owner_kept/.test(line)), 'the kept cover is counted');
  // An old block the owner edited (no record): the chapter written again leaves it as it is, nothing is searched or downloaded for it.
  const old = await coverRig({ titles: ['SecretRootTitle', 'SecondChapter'], finder: perCard });
  await run(old);
  await old.repo.updateNoteRawGuarded(old.nodes[1].path, raw => toLegacy(raw, 2, true), {});
  const edited = coverBlockOf(old.raw(1));
  assert.match(edited, /我自己加的一行/);
  const oldBefore = old.net.length;
  await old.runs.rerunCard(old.mapPath, old.nodes[1].id);
  while (old.runs.isRunning(old.mapPath)) await tick();
  await settle();
  assert.equal(coverBlockOf(old.raw(1)), edited, 'the edited block is untouched');
  assert.equal(recLine(old.raw(1)), undefined, 'no record written next to it');
  assert.equal(old.net.length, oldBefore, 'no new download');
});

test('cover run: an older book (no cover line in the Prompt) gets no cover search, no block, no "not found" line, and no new request', async () => {
  const r = await coverRig({ cover: null });
  await run(r);
  for (const i of [0, 1]) { assert.ok(!/book-cover|topic-cover/.test(r.raw(i))); assert.ok(!/沒找到合適的封面圖/.test(r.raw(i))); }
  assert.equal(r.net.length, 0); assert.ok(r.calls.every(call => !coverSlotOf(call)));
});

test('cover run: the same chosen picture again is idempotent: the record, the credit and the file are the same after the card is written again', async () => {
  const r = await coverRig({ titles: ['SecretRootTitle', 'SecondChapter'], finder: perCard });
  await run(r);
  const first = recLine(r.raw(1)); const link = topicCover(r.raw(1)); const filesBefore = r.files.size; const credit = creditLines((await r.note(1)).detail);
  assert.ok(first); assert.equal(credit.length, 1);
  await r.runs.rerunCard(r.mapPath, r.nodes[1].id);
  while (r.runs.isRunning(r.mapPath)) await tick();
  await settle();
  assert.equal(recLine(r.raw(1)), first); assert.equal(topicCover(r.raw(1)), link); assert.deepEqual(creditLines((await r.note(1)).detail), credit, 'the credit is not doubled');
  assert.equal(r.files.size, filesBefore, 'the rerun reused its file (nothing new saved)');
});

test('cover run: three cards ask for the same picture at once: exactly one gets it, one request is made for it, the others say not found', async () => {
  const r = await coverRig({ titles: ['SecretRootTitle', 'ChapterA', 'ChapterB'], finder: request => found({ 1: [cand(1 + request.chapter.length % 3 * 0 + (request.chapter.includes('ChapterA') ? 2 : request.chapter.includes('ChapterB') ? 3 : 1))], 0: [coverCand(1, { caption: zhCaption(1) })] }) });
  await run(r);
  const owners = [0, 1, 2].filter(i => topicCover(r.raw(i)));
  assert.equal(owners.length, 1, 'one card has the picture');
  assert.equal(r.net.length, 1);
  assert.equal([0, 1, 2].filter(i => recordOf2(r.raw(i))?.missing).length, 2);
  const keys = [0, 1, 2].map(i => blockLib.coverSourceKey(r.raw(i))).filter(Boolean);
  assert.deepEqual(keys, [imageKey(coverCand(1).url)]);
});

test('cover run: the caption: a file name alone, or another script than the book\'s, is left out of the record; a placed cover that names none of what was asked is recorded with off', async () => {
  const run1 = async caption => { const r = await coverRig({ finder: request => found({ 1: [cand(1)], ...(coverSlotOf(request) ? { 0: [coverCand(1, { caption, title: 'Florence Cathedral dome' })] } : {}) }) }); await run(r); return recordOf2(r.raw(0)); };
  assert.equal((await run1('Cover1.jpg')).caption, undefined, 'no caption in the record');
  assert.equal((await run1('File:Cover1.jpg')).caption, undefined);
  assert.equal((await run1('The dome of Florence cathedral seen from the south')).caption, undefined, 'an English caption in a Chinese book');
  assert.equal((await run1(zhCaption(1))).caption, zhCaption(1), 'a Chinese caption stays');
  assert.equal((await run1(zhCaption(1))).off, false);
  const r = await coverRig({ finder: request => found({ 1: [cand(1)], ...(coverSlotOf(request) ? { 0: [coverCand(1, { caption: zhCaption(1), title: 'Mountain lake', description: 'A lake in the Alps' })] } : {}) }) });
  await run(r);
  assert.equal(recordOf2(r.raw(0)).off, true);
  assert.ok(noBlock(r.raw(0)) && !/這張圖可能對不上/.test(r.raw(0)), 'said in the record and on the check list, not in the text');
});

test('cover run: a candidate whose source page is not a Commons file page cannot be placed: not found, no topic-cover', async () => {
  const r = await coverRig({ finder: request => found({ 1: [cand(1)], ...(coverSlotOf(request) ? { 0: [coverCand(1, { source: 'https://example.org/page', caption: zhCaption(1) })] } : {}) }) });
  await run(r);
  assert.equal(topicCover(r.raw(0)), undefined);
  assert.equal(recordOf2(r.raw(0)).missing, true);
});

test('cover run: a stop during the download: the late bytes are dropped, no file, no block, no topic-cover', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const r = await coverRig({ net: { respond: async () => { await gate; return { status: 200, headers: { 'content-type': 'image/png' }, bytes: PNG.buffer.slice(0) }; } } });
  await r.runs.start(r.mapPath);
  await r.runs.confirmGate1(r.mapPath);
  for (let i = 0; i < 400 && !r.net.length; i++) await tick();
  assert.ok(r.net.length, 'the download started');
  await r.runs.stop(r.mapPath);
  release();
  while (r.runs.isRunning(r.mapPath)) await tick();
  await settle();
  assert.equal(r.files.size, 0, 'nothing saved after the stop');
  assert.ok(!/book-cover/.test(r.raw(0)) && topicCover(r.raw(0)) === undefined);
});

test('cover run: the body slots, the proof stage and the picture count are the same with and without a cover', async () => {
  const finder = request => found({ 1: [cand(1)], 2: [cand(2)], ...(coverSlotOf(request) ? { 0: [coverCand(7, { caption: zhCaption(7) })] } : {}) });
  const bodyOnly = async cover => { const r = await coverRig({ cover, slots: 2, text: twoMarkers, finder }); await run(r); const note = await r.note(0); return { detail: note.detail, stage: stageOf(r.raw(0)), record: recordOf(note.detail), issue: /^pipeline-issue: .*$/m.exec(r.raw(0))?.[0], calls: r.calls.length }; };
  const without = await bodyOnly(null); const withCover = await bodyOnly(coverAsk);
  const noProofIds = text => text.replace(/^> <!-- book-proof:v1 .*$/gm, '').replace(/^> <!-- book-body:v1 .*$/gm, ''); // the body fingerprint follows the text, which has the credit line
  assert.equal(noProofIds(withoutCredit(withCover.detail)), noProofIds(without.detail), 'the body text, captions and sources are byte for byte the same (the cover\'s one credit line apart)');
  assert.deepEqual(plain(withCover.record), plain(without.record)); assert.equal(withCover.stage, without.stage); assert.equal(withCover.issue, without.issue);
  assert.equal(withCover.calls, without.calls);
});

test('cover run: a cover that may not fit keeps the card checked with an advisory cover:off notice, a record flag in book-cover, and one cover item on the closing page; a fitting cover does neither', async () => {
  const pages = [];
  const offFinder = request => found(coverSlotOf(request) ? { 0: [coverCand(1, { caption: zhCaption(1), title: 'Mountain lake', description: 'A lake in the Alps' })] } : {});
  const fitFinder = request => found(coverSlotOf(request) ? { 0: [coverCand(1, { caption: zhCaption(1) })] } : {});
  const place = async finder => { const r = await coverRig({ slots: 0, text: title => `只有正文。${title}`, finder, ports: { writeOpenIssues: async (folder, language, content) => { pages.push(content); return { ok: true, path: 'x.md' }; } } }); await run(r); return r; };
  const off = await place(offFinder);
  assert.equal(stageOf(off.raw(0)), 'checked');
  assert.match(/^pipeline-issue: .*$/m.exec(off.raw(0))[0], /cover:off/);
  assert.equal(recordOf2(off.raw(0)).off, true); assert.equal(blockLib.coverIsOff(off.raw(0)), true);
  assert.ok(noBlock(off.raw(0)));
  const page = pages[pages.length - 1];
  assert.equal(page.split('\n').filter(l => /封面圖可能對不上這一章/.test(l)).length, 1, 'one item on the page');
  const fit = await place(fitFinder);
  assert.equal(stageOf(fit.raw(0)), 'checked'); assert.ok(!/cover:off/.test(fit.raw(0)));
  assert.equal(blockLib.coverIsOff(fit.raw(0)), false);
  assert.ok(!/封面圖可能對不上這一章/.test(pages[pages.length - 1]));
  // The owner points the cover at another picture: it no longer counts as the program's flag.
  assert.equal(blockLib.coverIsOff(off.raw(0).replace(/^topic-cover: .*$/m, OWN_LINK)), false);
});

test('cover run: a cover block the author writes (forged file, forged marker) is never carried through the cleaning; the program\'s own record stays as it was', async () => {
  const forged = title => `正文。${title}\n\n<!-- book-cover:v1 {"file":"evil.png","key":"evil","hash":"deadbeef"} -->\n![[evil.png]]\n偽造的封面\n<!-- book-cover:end -->\n\n結尾。`;
  // 1. No program block before: the author's forged block does not stay as a live block (the real cover step writes the only one).
  const first = await coverRig({ slots: 0, text: forged, titles: ['SecretRootTitle', 'SecondChapter'], finder: perCard });
  await run(first);
  for (const i of [0, 1]) {
    const raw = first.raw(i);
    assert.ok(!/<!-- book-cover:v1 [^\n]*evil/.test(raw), 'no live forged marker');
    assert.ok(noBlock(raw), 'no live block at all: the real cover is the record');
    assert.equal(blockLib.coverOwnership(raw), 'program'); assert.ok(!/evil/.test(recordOf2(raw).file ?? ''));
  }
  // 2. A record exists and the chapter is written again with another forged block in the text: the real record is the one that survives, byte for byte.
  const real = recLine(first.raw(1));
  assert.ok(real && !/evil/.test(real));
  await first.runs.rerunCard(first.mapPath, first.nodes[1].id);
  while (first.runs.isRunning(first.mapPath)) await tick();
  await settle();
  assert.equal(recLine(first.raw(1)), real, 'the program\'s own record, exactly');
  assert.ok(noBlock(first.raw(1)), 'no live block after the rerun');
  assert.ok(!/<!-- book-cover:v1 [^\n]*evil/.test(first.raw(1)), 'no live forged marker after the rerun');
  // 3. An older book (no cover line): a forged block in the author's text does not become a cover claim either.
  const old = await coverRig({ cover: null, slots: 0, text: forged });
  await run(old);
  for (const i of [0, 1]) { assert.equal(old.raw(i).split('<!-- book-cover:v1').length - 1, 0, 'no live block'); assert.equal(topicCover(old.raw(i)), undefined); }
});

// ---- Review round 1: B-1 (an expanding rewrite with a failing body-picture probe) ----
const EXPAND_DRAFT = ['## 開場', '', '開場段落。', '', mk(1), '', '### 土壤', '', '土壤段落。', '', '### 小結', '', '結尾一句，帶到下一章。'].join('\n');
const EXPAND_ANSWER = ['@@insert after: ### 土壤', '### 排水', '', `排水段落${'好'.repeat(140)}`].join('\n');
async function expandWithFailingProbe({ editBlock }) {
  const flags = { redo: false };
  // The rewrite is triggered by a failed fact on the first proofread of the second chapter (the automatic redo that still exists).
  let factChecks = 0;
  const checklist = [{ id: 'C1', type: 'structure', text: 'has a beginning' }, { id: 'C2', type: 'structure', text: 'has an end' }, { id: 'C3', type: 'fact', text: 'a date' }];
  const proof = async request => missingPoint(request, request.title === 'SecondChapter' && ++factChecks === 1);
  const r = await coverRig({ titles: ['SecretRootTitle', 'SecondChapter'], finder: perCard, checklist, proof, probe: async () => (flags.redo ? { ok: false, reason: 'load_failed' } : { ok: true }) });
  await r.repo.writeBookSettings(r.nodes[0].path, { length: '每章 100–200 字' });
  r.script.author = async input => {
    await input.admission.reserve();
    const redo = input.requirements !== undefined;
    if (redo && input.nodeId === r.nodes[1].id) {
      flags.redo = true;
      if (editBlock) await r.repo.updateNoteRawGuarded(r.nodes[1].path, raw => toLegacy(raw, 2, true), {}); // an older note whose block the owner edited
    }
    const out = await r.repo.updateNoteGuarded(input.path, { detail: redo ? EXPAND_ANSWER : EXPAND_DRAFT }, { authorize: input.authorize, finalize: input.finalize });
    return out === 'written' ? { outcome: 'written' } : { outcome: 'discarded' };
  };
  await run(r);
  return r;
}
test('cover run (review B-1): a card with a cover goes through the expanding rewrite while a body picture\'s probe fails: the record, the credit and topic-cover stay as they were, and the failed picture is replaced', async () => {
  const r = await expandWithFailingProbe({ editBlock: false });
  const raw = r.raw(1);
  assert.match(raw, /無圖|沒有圖|no picture|探測|load_failed/i, 'the probe replacement ran');
  assert.ok(!/!\[Work 2\]/.test((await r.note(1)).detail), 'the failed picture is gone');
  assert.ok(noBlock(raw), 'nothing of the cover in the text');
  assert.equal(blockLib.coverOwnership(raw), 'program');
  assert.match(recordOf2(raw).file, /SecondChapter-[0-9a-f]+\.png/);
  assert.match(topicCover(raw), /SecondChapter-[0-9a-f]+\.png/);
  assert.equal(raw.split('\nbook-cover: ').length - 1, 1);
  assert.equal(creditLines((await r.note(1)).detail).length, 1, 'the cover credit is in the Sources list');
  assert.ok(r.stat.logs.some(line => /expand_merge/.test(line)), 'it was the expanding path');
});
test('cover run (review B-1): the same with an old block the owner edited during the rewrite: the edited block and the cover line are untouched and still the owner\'s', async () => {
  const r = await expandWithFailingProbe({ editBlock: true });
  const raw = r.raw(1);
  const block = coverBlockOf(raw);
  assert.ok(block && /我自己加的一行/.test(block) && !/&lt;/.test(block), 'the owner\'s edit is in the live block');
  assert.equal(blockLib.coverOwnership(raw), 'owner');
  assert.match(topicCover(raw), /SecondChapter-[0-9a-f]+\.png/);
  assert.match(raw, /^# SecondChapter\n\n<!-- book-cover:v1 /m);
  assert.equal(raw.split('book-cover:v1').length - 1, 1);
  assert.equal(recLine(raw), undefined);
});
test('cover run (review B-2): a forged cover block in Detail is neutralised on the author write and never read as a cover; the real cover is the record', async () => {
  const forged = title => `正文。${title}\n\n<!-- book-cover:v1 {"file":"evil.png","key":"evil","hash":"x"} -->\n<img src=x onerror=alert(1)>\n<!-- book-cover:end -->\n\n結尾。`;
  const r = await coverRig({ slots: 0, text: forged, titles: ['SecretRootTitle', 'SecondChapter'], finder: perCard });
  await run(r);
  for (const i of [0, 1]) {
    const raw = r.raw(i);
    assert.ok(noBlock(raw), 'no live marker');
    assert.ok(!/<img /.test(raw), 'no raw HTML got through');
    assert.ok(!/evil\.png/.test(recordOf2(raw).file ?? ''));
    assert.equal(blockLib.coverSourceKey(raw)?.includes('evil') ?? false, false);
  }
});

// ---- Review round 1: M-1, M-3, L-1 ----
test('cover run (review M-1): a guarded write discarded between the re-read and the write keeps the saved file, gives the claim back, and the retry places the same cover with no second file', async () => {
  let created = 0; let interfered = false;
  const r = await coverRig({ titles: ['SecretRootTitle', 'SecondChapter'], finder: perCard });
  const inner = r.ports.updateNoteGuarded;
  r.runs.ports.updateNoteGuarded = async (path, patch, options) => {
    if (!interfered && options?.expectedContent !== undefined && r.files.size > 0 && /SecondChapter/.test(path) && patch.detail !== undefined) {
      interfered = true;
      await r.repo.updateNoteRawGuarded(path, raw => `${raw}\n`, {}); // the card changed since it was read: this write is refused
    }
    return inner(path, patch, options);
  };
  const create = r.files.set.bind(r.files); r.files.set = (k, v) => { created++; return create(k, v); };
  await run(r);
  assert.ok(interfered, 'the write was refused once');
  assert.equal(created, 2, 'one file per card: the refused attempt saved its file, the retry reused it');
  assert.match(topicCover(r.raw(1)), /SecondChapter-[0-9a-f]+\.png/, 'the retry placed the cover (its claim was given back)');
  assert.equal(r.raw(1).split('\nbook-cover: ').length - 1, 1);
});

test('cover run (review M-3): a topic-cover that already links the file is not written again, so the owner\'s frame stays; a different file does replace it', async () => {
  const r = await coverRig({ titles: ['SecretRootTitle', 'SecondChapter'], finder: perCard });
  await run(r);
  await r.repo.updateNoteRawGuarded(r.nodes[1].path, raw => raw.replace(/^topic-cover: .*$/m, m => `${m}\ntopic-cover-frame: "0.1 0.1 0.5 0.5"`), {});
  const before = r.raw(1);
  assert.match(before, /topic-cover-frame: "?0\.1 0\.1 0\.5 0\.5"?/);
  await r.runs.rerunCard(r.mapPath, r.nodes[1].id);
  while (r.runs.isRunning(r.mapPath)) await tick();
  await settle();
  assert.match(r.raw(1), /topic-cover-frame: "?0\.1 0\.1 0\.5 0\.5"?/, 'the frame the owner set for this very picture is kept');
  assert.equal(topicCover(r.raw(1)), topicCover(before));
});

test('cover run (review L-1): when the finalize finds the cover held by the owner, nothing is written for the cover, it is counted as kept and its claim is given back', async () => {
  const r = await coverRig();
  const inner = r.ports.updateNoteGuarded;
  r.runs.ports.updateNoteGuarded = (path, patch, options) => options?.finalize && patch.detail !== undefined && /SecretRootTitle|Root/.test(path)
    ? inner(path, patch, { ...options, finalize: content => options.finalize(content.replace(/^---\n/, '---\ntopic-cover: none\n')) })
    : inner(path, patch, options);
  const claimsAtKept = [];
  const log = r.runs.ports.log;
  r.runs.ports.log = line => { if (/cover_owner_kept/.test(line)) claimsAtKept.push([...r.runs.drives.get(r.mapPath).pictures.claims.images]); log(line); };
  await run(r);
  assert.ok(!/book-cover/.test(r.raw(0)), 'no block written');
  assert.match(r.raw(0), /^topic-cover: none$/m);
  assert.ok(r.stat.logs.some(line => /cover_owner_kept/.test(line)));
  assert.equal(claimsAtKept.length, 1);
  assert.ok(!claimsAtKept[0].some(key => /Cover1/.test(key)), 'the cover picture\'s claim is given back');
});

// ---- 2026-11-22-book-cover-placement: the map opens and the program's own intact old block moves into the key and the Sources list ----
const placedBook = async () => { const r = await coverRig({ titles: ['SecretRootTitle', 'SecondChapter'], finder: perCard }); await run(r); return r; };
const setRaw = (r, i, change) => r.repo.updateNoteRawGuarded(r.nodes[i].path, change, {});
const missingLegacy = raw => blockLib.putCoverBlock(raw.replace(/^book-cover: .*\n/m, ''), blockLib.composeCoverBlock('chapter', 'zh'));

test('cover migration: an intact old block is taken out of the text, recorded in book-cover and credited in the Sources list; topic-cover is kept, or added when it was missing; a second open changes nothing', async () => {
  const r = await placedBook();
  const detailBefore = withoutCredit((await r.note(1)).detail);
  await setRaw(r, 1, raw => toLegacy(raw, 2));
  await setRaw(r, 0, raw => toLegacy(raw, 1).replace(/^topic-cover: .*\n/m, ''));
  assert.ok(blockLib.readCoverBlock(r.raw(1)) && blockLib.readCoverBlock(r.raw(0)));
  const files = r.files.size; const net = r.net.length;
  await r.runs.migrateCovers(r.mapPath);
  for (const i of [0, 1]) {
    const raw = r.raw(i);
    assert.ok(noBlock(raw), `card ${i}: no block`);
    assert.match(recordOf2(raw).file, /封面圖\/.*\.png$/); assert.equal(recordOf2(raw).block, undefined);
    assert.equal(blockLib.coverOwnership(raw), 'program');
    assert.match(topicCover(raw), /封面圖\/.*\.png\]\]$/, `card ${i}: topic-cover is there`);
    assert.equal(creditLines((await r.note(i)).detail).length, 1, `card ${i}: one credit line`);
  }
  assert.match(creditLines((await r.note(1)).detail)[0], /^- 圖「.+」（封面）：commons\.wikimedia\.org（\[連結\]\(https:\/\/commons\.wikimedia\.org\/wiki\/File:Cover2\.jpg\)）$/);
  assert.equal(withoutCredit((await r.note(1)).detail), detailBefore, 'the rest of the text is as it was');
  assert.equal(r.files.size, files); assert.equal(r.net.length, net, 'nothing downloaded');
  const after = [r.raw(0), r.raw(1)];
  await r.runs.migrateCovers(r.mapPath);
  assert.deepEqual([r.raw(0), r.raw(1)], after, 'idempotent');
});

test('cover migration: once no card of the book holds an old block, the next opens read no card; a book with one left is read again', async () => {
  const r = await placedBook();
  let reads = 0; const read = r.runs.ports.readCard;
  r.runs.ports.readCard = path => { reads++; return read(path); };
  await setRaw(r, 1, raw => toLegacy(raw, 2, true)); // edited by the owner: it stays, and may become the program's own again
  await r.runs.migrateCovers(r.mapPath); await r.runs.migrateCovers(r.mapPath);
  assert.equal(reads, 4);
  await setRaw(r, 1, raw => blockLib.stripCoverBlock(raw));
  await r.runs.migrateCovers(r.mapPath);
  reads = 0;
  await r.runs.migrateCovers(r.mapPath);
  assert.equal(reads, 0);
});

test('cover migration: an old not-found block becomes {"missing":1} with no credit and no topic-cover', async () => {
  const r = await placedBook();
  await setRaw(r, 1, raw => missingLegacy(raw).replace(/^topic-cover: .*\n/m, ''));
  await r.repo.updateNoteGuarded(r.nodes[1].path, { detail: withoutCredit((await r.note(1)).detail) }, { authorize: () => true });
  const detail = (await r.note(1)).detail;
  await r.runs.migrateCovers(r.mapPath);
  assert.deepEqual(plain(recordOf2(r.raw(1))), { missing: true, off: false });
  assert.ok(noBlock(r.raw(1)) && !/沒找到合適的封面圖/.test(r.raw(1)));
  assert.equal((await r.note(1)).detail, detail, 'no credit is added for a cover that was not found');
});

test('cover migration: a block the owner edited, an old block whose topic-cover is another file, and a note already recorded are left byte for byte', async () => {
  const r = await placedBook();
  await setRaw(r, 1, raw => toLegacy(raw, 2, true));
  const edited = r.raw(1);
  const other = await coverRig({ titles: ['SecretRootTitle', 'SecondChapter'], finder: perCard });
  await run(other);
  await setRaw(other, 1, raw => toLegacy(raw, 2).replace(/^topic-cover: .*$/m, OWN_LINK));
  const repointed = other.raw(1); const recorded = other.raw(0);
  await r.runs.migrateCovers(r.mapPath);
  await other.runs.migrateCovers(other.mapPath);
  assert.equal(r.raw(1), edited, 'edited');
  assert.equal(other.raw(1), repointed, 'topic-cover is the owner\'s');
  assert.equal(other.raw(0), recorded, 'already recorded');
});

test('cover migration: nothing moves while the book\'s run is going (a live run, an apply-notes job, a blocked map)', async () => {
  const r = await placedBook();
  await setRaw(r, 1, raw => toLegacy(raw, 2));
  const legacy = r.raw(1);
  r.runs.drives.set(r.mapPath, {});
  await r.runs.migrateCovers(r.mapPath);
  r.runs.drives.delete(r.mapPath);
  assert.equal(r.raw(1), legacy, 'a live run');
  r.runs.notesJobs.set(r.mapPath, new AbortController());
  await r.runs.migrateCovers(r.mapPath);
  r.runs.notesJobs.delete(r.mapPath);
  assert.equal(r.raw(1), legacy, 'an apply-notes job');
  r.runs.ports.blocked = () => true;
  await r.runs.migrateCovers(r.mapPath);
  r.runs.ports.blocked = () => false;
  assert.equal(r.raw(1), legacy, 'blocked');
  await r.runs.migrateCovers(r.mapPath);
  assert.ok(noBlock(r.raw(1)), 'after the run it moves');
});

test('cover migration: a card that changed between the read and the write is not written (the guarded write is refused) and moves at the next open; a map without a book is ignored', async () => {
  const r = await placedBook();
  await setRaw(r, 1, raw => toLegacy(raw, 2));
  const inner = r.runs.ports.updateNoteRawGuarded; let once = true;
  r.runs.ports.updateNoteRawGuarded = async (path, patch, options) => { if (once && /SecondChapter/.test(path)) { once = false; await setRaw(r, 1, raw => `${raw}\nowner wrote this\n`); } return inner(path, patch, options); };
  await r.runs.migrateCovers(r.mapPath);
  assert.ok(blockLib.readCoverBlock(r.raw(1)), 'refused: still the old block');
  assert.match(r.raw(1), /owner wrote this/);
  r.runs.ports.updateNoteRawGuarded = inner;
  await r.runs.migrateCovers(r.mapPath);
  assert.ok(noBlock(r.raw(1)) && /owner wrote this/.test(r.raw(1)), 'moved at the next open, the owner\'s text kept');
  const plainMap = await rig();
  await plainMap.runs.migrateCovers(plainMap.mapPath);
});

test('cover (raw migration): the move changes only the block, the book-cover line and one credit line; the owner\'s own section, extra frontmatter (comment, odd quoting) and the updated stamp stay byte for byte', async () => {
  const r = await placedBook();
  await setRaw(r, 1, raw => toLegacy(raw, 2).replace(/^- .*（封面）.*\n/m, ''));
  await setRaw(r, 1, raw => raw.replace(/^---\n/, '---\n# my own comment\nmy-key:   \'odd  quoting\'  \nanother: [1,   2]\n').replace(/\n## 目前摘要/, '\n## My own section\n\nmine\n\n## 目前摘要'));
  const before = r.raw(1);
  const block = blockLib.trustedCoverBlock(before);
  assert.ok(block);
  await r.runs.migrateCovers(r.mapPath);
  const after = r.raw(1);
  const recordLine = recLine(after);
  assert.ok(recordLine);
  const credit = creditLines(after);
  assert.equal(credit.length, 1);
  for (const kept of ['# my own comment\nmy-key:   \'odd  quoting\'  \nanother: [1,   2]\n', '## My own section\n\nmine\n\n', /^updated: .*$/m.exec(before)[0]]) assert.ok(after.includes(kept), kept);
  assert.equal(after.replace(`${recordLine}\n`, '').replace(`${credit[0]}\n`, '').replace(/^(# SecondChapter\n\n)/m, `$1${block}\n\n`), before, 'putting the block back and taking the record and credit lines out gives the note as it was');
});

test('cover: a rerun that replaces the cover replaces its credit line too: exactly one cover credit, for the new picture', async () => {
  let pick = 1;
  const r = await coverRig({ titles: ['SecretRootTitle', 'SecondChapter'], finder: request => found({ 1: [cand(/SecondChapter/.test(request.chapter) ? 2 : 1)], ...(coverSlotOf(request) ? { 0: [coverCand(/SecondChapter/.test(request.chapter) ? 10 + pick : 1, { caption: zhCaption(1) })] } : {}) }) });
  await run(r);
  assert.match(creditLines((await r.note(1)).detail).join('\n'), /File:Cover11\.jpg/);
  pick = 2;
  await r.runs.rerunCard(r.mapPath, r.nodes[1].id);
  while (r.runs.isRunning(r.mapPath)) await tick();
  await settle();
  const credits = creditLines((await r.note(1)).detail);
  assert.equal(credits.length, 1);
  assert.match(credits[0], /File:Cover12\.jpg/);
  assert.match(recordOf2(r.raw(1)).source, /File:Cover12\.jpg/);
});

test('cover: a record next to an old block the owner edited: a cover write leaves that block byte for byte', async () => {
  const r = await placedBook();
  await setRaw(r, 1, raw => blockLib.putCoverBlock(raw, blockLib.composeCoverBlock('chapter', 'zh', { file: 'x.png', url: coverCand(2).url, caption: zhCaption(1), sourceUrl: coverCand(2).source }).replace('來源：', '我貼的\n來源：')));
  const pasted = coverBlockOf(r.raw(1));
  assert.ok(pasted);
  await r.runs.rerunCard(r.mapPath, r.nodes[1].id);
  while (r.runs.isRunning(r.mapPath)) await tick();
  await settle();
  assert.equal(coverBlockOf(r.raw(1)), pasted);
  assert.ok(recordOf2(r.raw(1)).file);
});
