'use strict';
// One driver per place where the program writes what an AI said: it gives the text to the product as the AI gave it and lets the product write it.
// The places are listed in scripts/ai-writes.json. No cleaning and no composing here: what stands in the notes afterwards is the product's work.

const clone = value => JSON.parse(JSON.stringify(value));

/** A map of a parent and two cards that an AI wrote. */
async function written() {
  const { keepHarness } = require('./support-research-plan.cjs');
  const h = await keepHarness({ detail: '' });
  h.kidReply = entry => `### Key insights\n\nAbout ${entry.title}.`;
  h.reply = '### Key insights\n\nAbout the root.';
  await h.run();
  return h;
}
const merged = { summary: 'Together', detail: '### Key insights\n\nBoth say the same.' };
/** The merge of two cards into the first, with one part as the AI gave it. */
async function mergeInto(part, title = 'Kid1') {
  const h = await written();
  const nodes = h.kids.slice(0, 2).map(kid => h.view.map.nodes.find(node => node.id === kid.id));
  await h.view.mergeFlow.mergeIntoParent(title, nodes, { task: { model: 'm', state: 'applying' }, ...merged, visualReferences: [], formatIssues: [], ...part }, structuredClone(h.view.map));
}
const loadHash = () => require('./support.cjs').load('core/detail-ai-hash.ts');
/** One action of a chat reply, on a map with a picture. */
async function chatDoes(action) {
  const { turnWorld, SLEEP, applyReply, topicBaseline } = require('./support-chat-turns.cjs');
  const h = await turnWorld(SLEEP);
  await h.write.mapChange(map => { map.canvasItems = [{ id: 'img1', kind: 'image', path: 'attachments/a.png', x: 0, y: 0, w: 200, h: 100 }]; }, false);
  const { contentHash } = require('./support.cjs').load('core/map-chat-context.ts'), seen = topicBaseline(h);
  seen[h.ids.a].promptHash = contentHash((await h.note('a')).prompt);
  const [line] = await applyReply(h, [action(h)], {}, undefined, seen);
  if (line.status !== 'done') throw new Error(JSON.stringify(line));
}
/** The runs over the cards of a map, without a view. `aiTasks` and the other parts: what one driver needs of them. */
function cardRuns({ support, repo, ...parts }) {
  const { TopicRuns } = support.load('experiences/visual-map/topic-run.ts', { obsidian: support.obsidian }, { setTimeout, clearTimeout });
  const running = new Set(), activeTasks = new Map();
  return new TopicRuns({
    running: () => running, activeTasks: () => activeTasks, aiTasks: () => ({}), clearOtherHistory() {}, refreshViews() {}, mutate: () => work => work(),
    progress: () => ({ get: () => undefined, begin() {}, newAttempt() {}, stage() {}, preview() {}, markSlow() {}, end() {} }), repository: () => repo,
    settings: () => ({ language: 'en', cliModel: 'm', researchModel: '', imageSearchModel: '' }), ...parts
  });
}
async function aCard(parts = {}) {
  const support = require('./support.cjs'), { repo, app } = support.fixture('en'), { path } = await support.topicNote(repo, 'Cost');
  await repo.updateNote(path, { summary: 'The cost.', detail: '### Key insights\n\nRent is high.', aiDetail: 'rewrite' });
  return { support, repo, app, path, runs: cardRuns({ support, repo, ...parts }), saved: await repo.readNote(path), signal: new AbortController().signal };
}
async function outlined(summary, researched) {
  const { runs, path, saved, signal } = await aCard();
  const answer = await runs.writeOutline({ path, saved, researched, summary, preview: 'A preview.', language: 'en', map: undefined, origin: 'view', signal, onWritten() {} });
  if (answer !== 'written') throw new Error(answer);
}
async function proofread(change) {
  const { runs, path, saved, signal } = await aCard(), read = { summary: saved.summary, detail: saved.detail };
  const answer = await runs.proof.writeTreeCard({ path, read, next: change(read), map: undefined, origin: 'view', signal, onWritten() {} });
  if (answer !== 'written') throw new Error(answer);
}
/** Two cards of a map are researched, and each gets what the AI's reply, read as the product reads it, holds. */
async function researchedWith(load, reply, plan) {
  const support = require('./support-research-plan.cjs'), { parseAiResult } = load('core/steps/task/parse.ts');
  const h = await support.harness({ plan: plan ?? support.goodPlan, ask: () => parseAiResult(JSON.stringify({ summary: 'S', detail: '### Key insights\n\nRent is high.', suggestions: [], visualReferences: [], ...reply }), 'AI', 'en') });
  h.select(support.allIds(h));
  await support.startRaw(h);
  await h.finished();
  if (h.asks.length < 3) throw new Error('not every card was researched');
}
/** 核對 of one text that says a wrong year (a better sentence may only have the signs the old one has, so it has them), and the press that puts the AI's better sentence in. `plain`: a note that is no card. */
async function checked({ support, load, text, plain = false }) {
  const { app, repo, contents } = support.fixture('en'), { obsidian, core } = support;
  const { NoteChecks } = load('experiences/visual-map/note-check-run.ts', { obsidian }, { setTimeout, clearTimeout });
  const { AiNoteWriter } = load('experiences/visual-map/ai-note-write.ts');
  const { plainNotesOf } = load('experiences/visual-map/note-check-plain.ts', { obsidian });
  const mapPath = 'Agent Workspace/Topics/map-a/Map.md', page = 'https://e.org/a', wrong = 'The `tower` ($ = % < >) was built in 1530 by the guild.';
  const map = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  const node = await repo.createNote('Tower', 'm', map, mapPath, 'workspace');
  map.nodes.push(node);
  await app.vault.create(mapPath, core.serializeMap(map));
  await repo.updateNote(node.path, { summary: 'Towers.', detail: wrong });
  if (plain) await app.vault.create('Plain.md', `# Tower\n\n${wrong}\n`);
  const answers = {
    'Note check': ({ cited, sources }) => ({ facts: cited.map(({ id, text: said }) => (said.includes('1530') ? { id, verdict: 'different', proofs: [{ source: sources[0].id, quote: 'The tower was built in 1503' }], year: '', says: 'Built in 1503.' } : { id, verdict: 'absent', proofs: [], year: '', says: '' })), checks: [], prior: [] }),
    'Note check search': () => ({ pages: [page] }),
    recheck: ({ items }) => ({ facts: items.map(({ id }) => ({ id, verdict: 'same' })) }),
    fix: ({ targets }) => ({ edits: targets.map(({ id, chapter, quote }) => ({ id, chapter, quote, replacement: text })) })
  };
  const aiCalls = { run: async ({ input }, { topic, task }, finish) => {
    if (topic === 'Note check search') task.onWebSearchEvent({ method: 'item/completed', params: { item: { type: 'webSearch', action: { type: 'search', structured: true, urls: [page] } } } });
    return finish(JSON.stringify((answers[topic] ?? answers[topic.endsWith('recheck') ? 'recheck' : 'fix'])(input)), {});
  } };
  const files = { ...obsidian, MarkdownView: class {}, Component: class {} };
  const { MarkdownAnnotations } = load('experiences/markdown-context/annotations/controller.ts', { obsidian: new Proxy(files, { get: (own, name) => own[name] ?? class {} }) });
  const markdownAnnotations = new MarkdownAnnotations(Object.assign(app, { workspace: { getLeavesOfType: () => [] } }), { store: { get: () => [], set() {} } });
  const checks = new NoteChecks({
    proof: () => ({ aiCalls: () => aiCalls, parseHtml: html => html, timeoutMs: () => 60_000, pageFetch: () => async ({ url }) => ({ status: 200, url, headers: { 'content-type': 'text/plain' }, text: 'The tower was built in 1503 by masons' }) }),
    repository: () => repo, busy: () => false, model: () => ({ model: 'm', reasoning: 'low' }), language: () => 'en',
    writer: () => new AiNoteWriter({ repository: () => repo, mutate: () => async work => work(), clearOtherHistory() {} }),
    plain: () => plainNotesOf({ markdownAnnotations }), readRaw: async path => contents.get(path), recordFailure: error => { throw error; }
  });
  const card = plain ? { id: 'plain', path: 'Plain.md', title: 'Plain', mapId: '', mapPath: '', plain: true } : { id: node.id, path: node.path, title: 'Tower', mapId: map.id, mapPath };
  await checks.start(card);
  const items = checks.of(card.id).items.filter(item => item.state === 'different').map(item => item.id);
  const answer = await checks.press(card.id, items, 'fix', { origin: null, record() {} });
  if (answer !== 'written') throw new Error(`${answer} ${items.length}`);
}
const PICTURE = { url: 'https://cdn.example/key.png', source: 'https://drums.example/how-to-read' };

const tick = () => new Promise(resolve => setImmediate(resolve));
/** What the pictures of a book chapter stand for, and the chapter with their two places. */
const SLOTS = [1, 2].map(index => ({ index, kind: 'diagram', explains: `explains ${index}`, anchor: `after paragraph ${index}`, search: `s${index}` }));
const WORK = { title: 'Work', caption: 'Caption', url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/W1.jpg/1280px-W1.jpg', source: 'https://commons.wikimedia.org/wiki/File:W1.jpg' };
/**
 * A book of a root and two chapters over the real repository: the program runs, plans, writes and proofreads it, and each answer of the AI is what
 * `say` gives for that step. `start()` runs to the plan review, `go()` to the end.
 */
async function aBook({ say = {}, ports: more = {}, kind } = {}) {
  const support = require('./support.cjs'), { load, obsidian } = support;
  const { BookPipelineRuns } = load('experiences/visual-map/book-pipeline-run.ts', { obsidian }, { setTimeout, clearTimeout });
  const { readBookPipeline } = load('core/book-pipeline/model.ts');
  const { app, repo, contents } = support.fixture('en'), mapPath = await repo.createMap('Book'), doc = await repo.readMap(mapPath), nodes = [];
  for (const title of ['Preface', 'Water', 'Harvest']) nodes.push(await repo.createNote(title, 'm', doc, mapPath, 'workspace', { summary: `About ${title}.` }));
  nodes.forEach((node, i) => Object.assign(node, { x: i * 300, y: 0, ...(i ? { parentId: nodes[0].id } : {}) }));
  await repo.updateMap(mapPath, map => { map.nodes.push(...nodes); });
  const answers = {
    global: () => ({ thread: 'one thread', cards: nodes.map((node, i) => ({ id: node.id, role: i ? 'body' : 'intro' })), materials: [], decisions: {} }),
    card: () => ({}), planEdit: () => [], notes: () => ({ paragraphs: [], refused: [] }), author: title => `All about ${title}.`, proof: () => ({}),
    aiProof: () => [], pictures: () => [], ...say
  };
  let queue = Promise.resolve(), ids = 0;
  const paid = run => run.admission.reserve();
  const found = list => ({ bySlot: new Map(list.map((work, i) => [i + 1, [work]])), found: list.length, offTopic: 0 });
  const ports = {
    mutate: work => { const next = queue.then(work); queue = next.catch(() => undefined); return next; },
    readMap: path => repo.readMap(path),
    updateMap: (path, change) => repo.updateMap(path, map => { change(map); if (map.bookPipeline) delete map.bookPipeline.trial; }),
    readCard: async path => {
      const note = await repo.readNote(path), { pipelineStage, pipelineIssue, bookRole } = note;
      return { path, title: note.title, summary: note.summary, prompt: note.prompt, detail: note.detail, raw: contents.get(path), aiLocked: false, settings: note.bookSettings ?? {}, fields: { ...(pipelineStage ? { pipelineStage } : {}), ...(pipelineIssue ? { pipelineIssue } : {}), ...(bookRole ? { bookRole } : {}) }, ...(kind && path === nodes[0].path ? { bookKind: kind } : {}) };
    },
    writePipelineFields: (...args) => repo.writePipelineFields(...args), writePipelineRole: (...args) => repo.writePipelineRole(...args),
    updateNoteGuarded: (...args) => repo.updateNoteGuarded(...args), updateNoteRawGuarded: (...args) => repo.updateNoteRawGuarded(...args),
    runPlan: async (step, request, run) => {
      await paid(run);
      if (step.id === 'book-pipeline.global-plan') return answers.global(nodes);
      if (step.id === 'book-pipeline.plan-edit') return { changes: answers.planEdit(request) };
      // The product's own reading of the reply: it refuses a rewrite with signs the paragraph did not have.
      if (step.id === 'book-pipeline.apply-notes') return step.parse(JSON.stringify({ paragraphs: answers.notes(request).paragraphs }), request);
      return { covers: 'covers', entry: 'entry', handoff: 'handoff', previous: 'p', next: 'n', checklist: [{ id: 'C1', type: 'structure', text: 'has a beginning' }], ...answers.card(request) };
    },
    runProofread: async (request, run) => { await paid(run); return { items: request.checklist.map(({ id, type }) => ({ id, type, status: 'met', note: 'fine', sources: [], ...answers.proof(request) })), aggregate: 'checked' }; },
    author: async ({ path, admission, authorize, finalize }) => {
      await admission.reserve();
      const { title } = await repo.readNote(path);
      return { outcome: await repo.updateNoteGuarded(path, { detail: answers.author(title), aiDetail: 'rewrite' }, { authorize, finalize }) };
    },
    probeImage: async () => ({ ok: true }), commonsQueue: new (load('core/book-pipeline/commons-search.ts').CommonsQueue)(0, async () => {}),
    findImages: async (request, run) => { await paid(run); return found(request.chapter.includes('Water') ? answers.pictures(request) : []); },
    backupNote: async path => ({ ok: true, path: `${path}.bak` }), blocked: () => false,
    config: () => ({ planModel: 'm1', authorModel: 'm2', imageModel: 'm4', proofModel: 'm3', reasoning: 'low', language: 'en' }),
    now: () => '2026-11-17T00:00:00.000Z', newId: () => `run-${++ids}`, log() {}, ...more
  };
  const runs = new BookPipelineRuns(ports);
  const over = async () => { while (runs.isRunning(mapPath)) await tick(); for (let i = 0; i < 30; i++) await tick(); };
  return {
    support, load, app, repo, contents, mapPath, nodes, ports, runs, over, water: nodes[1],
    state: async () => readBookPipeline(await repo.readMap(mapPath)).data,
    start: () => runs.start(mapPath),
    go: async () => { await runs.start(mapPath); await runs.confirmGate1(mapPath); await over(); }
  };
}
/** The reader's note on a paragraph of a chapter, and the AI's new paragraph. */
async function noted(text, paragraph) {
  const b = await aBook({ say: { notes: ({ items }) => ({ paragraphs: items.map(({ id }) => ({ id, text })), refused: [] }) } });
  const { createNoteWriter } = b.load('experiences/visual-map/book-pipeline-callouts.ts', { obsidian: b.support.obsidian });
  await b.start();
  await b.repo.updateNoteGuarded(b.water.path, { detail: `${paragraph.replace('beta', '==beta==%%備註#1：shorter%%')}\n\nA plain paragraph.` }, { authorize: () => true, finalize: content => content });
  b.ports.notes = { readText: async path => b.contents.get(path), write: createNoteWriter({ openViews: () => [], rawGuarded: (...args) => b.repo.updateNoteRawGuarded(...args) }), keepWords: (...args) => b.repo.userWords.inEdit(...args) };
  const before = b.contents.get(b.water.path);
  await b.runs.applyNotes(b.mapPath, b.water.id);
  return b.contents.get(b.water.path).includes('==beta==') || b.contents.get(b.water.path) === before ? { refused: true } : undefined;
}
const PLACES = '正文一。\n\n〔圖位 1：explains 1〕\n\n正文二。\n\n〔圖位 2：explains 2〕\n\n正文三。\n';

const drivers = {
  'merge-into-title': async ({ text }) => mergeInto({}, text),
  'merge-into-summary': async ({ text }) => mergeInto({ summary: text }),
  'merge-into-detail': async ({ text }) => mergeInto({ detail: text }),

  'book-thread': async ({ support, load, text }) => {
    const { app, repo } = support.fixture('en');
    const { applyBookThreadEdit } = load('experiences/visual-map/book-plan-chat.ts', { obsidian: {} });
    const planText = load('core/book-pipeline/plan-text.ts'), { replaceBookPlanSection } = load('core/book-pipeline/note-sections.ts');
    const plan = planText.composeBookPlan({ thread: 'old thread', decisions: {}, materials: [] }, 'en').replace(/^## .*\n\n?/, '');
    const path = 'Root.md', file = await app.vault.create(path, replaceBookPlanSection('# Root\n\nintro\n', plan));
    const bookPipeline = load('core/book-pipeline/machine.ts').newBookPipeline({ runId: 'run-1', order: ['r'], now: '2026-11-16T00:00:00.000Z' });
    delete bookPipeline.trial;
    Object.assign(bookPipeline, { phase: 'gate1', planReview: true });
    const map = { id: 'map', title: 'Book', version: 1, topicRelations: [], canvasItems: [], viewport: { x: 0, y: 0, zoom: 1 }, nodes: [{ ...support.node('r', null), path }], bookPipeline: clone(bookPipeline) };
    const deps = {
      map: () => map, readMap: async () => map, language: () => 'en',
      readCard: async at => ({ path: at, title: 'Root', summary: '', prompt: '', detail: '', raw: await app.vault.read(file), fields: {}, settings: {} }),
      updateNoteRawGuarded: (...args) => repo.updateNoteRawGuarded(...args)
    };
    const outcome = await applyBookThreadEdit(deps, { kind: 'edit_book_thread', content: text }, { bookPlan: { runId: 'run-1', phaseStartedAt: map.bookPipeline.phaseStartedAt, unlocked: ['r'], thread: 'old thread', nodes: [{ id: 'r', parentId: null, title: 'Root' }], busy: false, prompts: {} } });
    if (outcome.status !== 'done') throw new Error(JSON.stringify(outcome));
  },

  passage: async ({ support, load, text }) => {
    const { app, repo } = support.fixture('en'), { withPassages } = load('experiences/visual-map/research-passages.ts', { obsidian: support.obsidian }, { setTimeout, clearTimeout });
    const url = 'https://example.org/page', path = 'Card.md';
    // The same words without the signs: taken over when they stand on the page, so what is refused below is refused for its signs.
    const plain = `${text.replace(/[^\p{L}\p{N} ]+/gu, ' ').trim()} at 6 30 every morning.`, detail = `### Key insights\n\nThe card says so at 6 30 every morning.[^1]\n\n[^1]: [A page](${url})`;
    await app.vault.create(path, detail);
    const quoted = quote => withPassages({
      saved: { detail }, result: { sourceQuotes: [{ url, quote }], sourceUrls: [url] }, context: {}, language: 'en', record: undefined,
      fetch: async () => ({ status: 200, text: `${plain}\n\n${quote}`, headers: { 'content-type': 'text/plain' }, url }), parseHtml: html => html, signal: new AbortController().signal, watch: work => work
    });
    if ((await quoted(plain)) === null) throw new Error('an ordinary sentence of the page is not taken either');
    const next = await quoted(text);
    if (next === null) return { refused: true };
    await repo.updateNote(path, { detail: next });
  },

  // ---- the chat
  'chat-redo': async ({ text }) => {
    const { turnWorld, SLEEP, applyReply } = require('./support-chat-turns.cjs'), { SUMMARY_MANUAL } = loadHash();
    const h = await turnWorld(SLEEP), { path } = h.node('a');
    await h.repo.updateNote(path, { summary: 'Rent is not the problem, 83,500 is.', summaryTextHash: SUMMARY_MANUAL, detail: '' });
    await h.write.hydrate();
    const [line] = await applyReply(h, [{ kind: 'update_summary', nodeId: h.ids.a, summary: text }], {}, undefined, undefined, { message: 'What do you think of this card?' });
    if (!(await h.turns.writer.letGo(line.kept))) throw new Error('the button did nothing');
  },
  'chat-kind-question': ({ text }) => chatDoes(h => ({ kind: 'set_topic_kind', nodeIds: [h.ids.a], topicKind: 'conclusion', question: text })),
  'chat-image-note': ({ text }) => chatDoes(() => ({ kind: 'set_image_note', imageId: 'img1', note: text })),
  'chat-anchor-note': ({ text }) => chatDoes(() => ({ kind: 'add_anchor', imageId: 'img1', ref: 'p1', x: 0.2, y: 0.2, note: text })),
  'chat-relation-note': ({ text }) => chatDoes(h => ({ kind: 'add_relation', fromId: h.ids.a, toId: h.ids.b, relationKind: 'contradicts', description: text })),
  'chat-map-rename': async ({ support, load, text }) => {
    const { ChatMapSwitch } = load('experiences/visual-map/chat-map-switch.ts', { obsidian: support.obsidian });
    const { repo } = support.fixture('en');
    const path = await repo.createMap('Untitled mind map');
    const session = { path, map: await repo.readMap(path), history: { ownWrites: work => work() } };
    const maps = new ChatMapSwitch({ session, plugin: { repo, mutate: work => work() }, renameMapTo: async title => { session.path = await repo.renameTopic(session.path, title); } });
    const outcome = await maps.rename({ kind: 'rename_map', title: text }, { path, id: session.map.id }, () => true);
    if (outcome.status !== 'done') throw new Error(JSON.stringify(outcome));
  },

  // ---- outlines and proofreading
  'outline-title': async ({ support, load, text }) => {
    const { repo } = support.fixture('en');
    const { createOutlineMap } = load('experiences/visual-map/outline-import.ts', { obsidian: support.obsidian });
    const { parseOutlineReply } = load('core/steps/outline-generate/step.ts', { obsidian: support.obsidian });
    const { nodes } = parseOutlineReply(`# Root\n> The root.\n\n## ${text}\n> A card.\n`, 'en');
    await createOutlineMap(repo, 'm', nodes, 'Plan');
  },
  'deep-summary': ({ text }) => outlined(text, false),
  'rewrite-summary': ({ text }) => outlined(text, true),
  'proof-summary': ({ text }) => proofread(({ detail }) => ({ summary: text, detail })),
  'proof-detail': ({ text }) => proofread(({ summary }) => ({ summary, detail: text })),

  // ---- research
  'visual-refs': ({ load, text }) => researchedWith(load, { visualReferences: [{ title: 'A key', description: text, imageUrl: PICTURE.url, sourceUrl: PICTURE.source, palette: [], formula: '' }] }),
  'title-reason': ({ load, text }) => researchedWith(load, { titleSuggestion: { title: 'A better title', reason: text } }),
  'research-plan': ({ load, text }) => {
    const { goodPlan } = require('./support-research-plan.cjs');
    return researchedWith(load, {}, request => { const plan = goodPlan(request); return { ...plan, cards: plan.cards.map(card => ({ ...card, question: text })) }; });
  },
  'log-line': async ({ support, load, text }) => {
    const { composeWriteback } = load('ai/note-writeback.ts'), { standardTemplate } = load('ai/detail-templates.ts');
    const { repo } = support.fixture('en'), { path } = await support.topicNote(repo, 'Cost');
    const done = composeWriteback({ mode: 'top', oldDetail: '### Key insights\n\nOld.', aiDetail: '### Key insights\n\nNew.', summary: text, template: standardTemplate('en'), language: 'en', now: new Date() });
    if (!done.ok) throw new Error(done.reason);
    await repo.updateNote(path, { detail: done.detail, aiDetail: 'rewrite' });
  },
  charts: async ({ text }) => {
    let asked, failed;
    const { runs, path, saved } = await aCard({ aiTasks: () => ({ chartEligible: () => true, chartDetail: async () => text, failExchange: (_id, why) => { failed = why; } }) });
    const { standardTemplate } = require('./support.cjs').load('ai/detail-templates.ts');
    const written = new Promise(done => { asked = done; });
    runs.charts.queue(
      { path, saved, detail: saved.detail, context: {}, formatIssues: 0, model: 'm', reasoning: 'low', language: 'en', template: standardTemplate('en'), updateMode: 'merge' },
      { map: () => undefined, record: asked }
    );
    await Promise.race([written, new Promise((_, no) => setTimeout(() => no(new Error(`no chart was written: ${failed}`)), 5000).unref())]);
  },
  'research-picture': async ({ text }) => {
    const { runs, path, saved } = await aCard(), controller = new AbortController();
    const found = [{ ...PICTURE, title: text }];
    const done = await runs.image.findImage({ path, saved, model: 'm', template: undefined, options: {}, controller, admission: {}, ports: { search: async () => found, probe: async list => list, timeoutMs: () => 5000 } });
    if (!done?.added) throw new Error(JSON.stringify(done));
  },
  'page-picture': async ({ support, load, text }) => {
    const { repo } = support.fixture('en'), { path } = await support.topicNote(repo, 'Drums');
    const { placeChosenPictures } = load('experiences/visual-map/page-picture-run.ts', { obsidian: support.obsidian }, { setTimeout, clearTimeout });
    const pages = [{ ...PICTURE, title: 'Key' }], detail = '### Key\n\nEach line is one drum.';
    const result = { detail, chosenPictures: [{ picture: 1, slot: { section: 'Key', after: 'Each line is one drum', want: text } }] };
    await placeChosenPictures(result, pages, { detail: '' }, { probe: async list => list }, new AbortController().signal);
    await repo.updateNote(path, { detail: result.detail, aiDetail: 'rewrite' });
  },
  'check-card': ({ support, load, text }) => checked({ support, load, text }),
  'check-note': ({ support, load, text }) => checked({ support, load, text, plain: true }),

  // ---- new cards and the chat's own files
  'structure-card': async ({ support, load, text }) => {
    const { parseStructureReview } = load('core/steps/structure-review/step.ts', { obsidian: support.obsidian });
    const h = await written();
    h.view.mapWrite.hydrate = async () => { h.view.notes = new Map(await Promise.all(h.view.map.nodes.map(async node => [node.id, await h.repo.readNote(node.path)]))); };
    await h.view.mapWrite.hydrate();
    const tree = h.view.map.nodes.map(node => ({ id: node.id, title: h.view.notes.get(node.id).title, summary: '', status: '', parentId: node.parentId ?? null }));
    const { suggestions: [said] } = parseStructureReview(JSON.stringify({ suggestions: [{ kind: 'strengthen', targetId: h.kids[0].id, reason: 'Thin.', title: text }] }), tree, 'en');
    await h.view.reviewControl.applyStructureSuggestion(said, said.title, () => null);
  },
  'suggested-card': async ({ text }) => {
    const h = await written();
    h.view.suggested.cards.shown = true;
    await h.repo.updateNote(h.root.path, { detail: `### Key insights\n\nRent is high.\n\n### Worth researching next\n\n- ${text}\n`, aiDetail: 'rewrite' });
    h.view.notes.set(h.root.id, { ...(await h.repo.readNote(h.root.path)), status: 'completed' });
    const open = h.view.suggested.cards.of(h.root.id);
    await h.view.suggested.cards.add([{ id: h.root.id, titles: open }]);
  },
  'chat-merge-title': async ({ text }) => {
    const h = await written(), { combine } = h.view.chatTurns;
    await combine.merge(h.view.map, { kind: 'run_map_action', action: 'merge', title: text }, h.kids.map(kid => kid.id), { ids: h.kids.map(kid => kid.id) }, undefined, undefined);
  },
  'chat-picture': async ({ text }) => {
    const { turnWorld, MAP } = require('./support-chat-turns.cjs'), h = await turnWorld();
    const done = await h.turns.images.placeNow({ query: 'q', nodeId: h.ids.a, nodeTitle: 'Ribeye', canvas: false, mapPath: MAP, mapId: 'map-a', state: 'searching', items: [] }, { ...PICTURE, title: text }, () => true);
    if (!done.ok) throw new Error(done.reason);
  },
  'chat-record': async ({ text }) => {
    const { turnWorld } = require('./support-chat-turns.cjs'), h = await turnWorld();
    const done = await h.turns.forPanel().saveTranscript([{ question: { role: 'user', text: 'How old is it?', lines: [] }, answer: { role: 'assistant', text, lines: [] } }]);
    if (!done.ok) throw new Error(done.reason);
  },
  'comparison-card': async ({ support, load, text }) => {
    const { turnWorld, MAP } = require('./support-chat-turns.cjs'), h = await turnWorld();
    const { ComparisonCard } = load('experiences/visual-map/chat-comparison-card.ts', { obsidian: support.obsidian });
    const card = new ComparisonCard({ plugin: h.plugin, session: h.session, planBlock: () => null, isMerging: () => false, topicTitle: id => h.notes.get(id)?.title ?? null, writeNewBranches: (...args) => h.write.host.crossMapPaste().writeNewBranches(...args) });
    const done = await card.save({ attributes: [{ name: text }], rows: ['a', 'b'].map(key => ({ nodeId: h.ids[key], values: [{ value: text }] })) }, { path: MAP, id: 'map-a' });
    if (!done.ok) throw new Error(done.reason);
  },
  // A tone may bring no sign in that the original does not have, so the original has one.
  'plain-tone': async ({ support, load, text }) => {
    const { fast, raHarness } = require('./support-research-plan.cjs'), { plainLanguageStep } = load('core/steps/plain-language/step.ts', { obsidian: support.obsidian });
    const h = await fast({ make: raHarness, knowledge: true, children: 2 }), tab = { id: 'kid', name: 'A child', instruction: 'for a child' };
    h.view.treeProof.levels.plainRun.call = async request => plainLanguageStep.parse(JSON.stringify({ mode: 'reword', cards: request.cards.map((_, at) => ({ card: `n${at + 1}`, summary: 'Short.', preview: 'A little more.', content: text, insufficient: false, invented: [] })) }), request);
    h.view.plugin.logs ??= { appendLog() {} };
    h.view.mapWrite.hydrate = async () => { for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map)); };
    h.view.map.plainTabs = { [h.root.id]: [tab] };
    for (const node of [h.root, ...h.kids]) await h.repo.updateNote(node.path, { summary: 'The original.', autoPreview: 'Its preview.', detail: 'Its text &lt; it.' });
    await h.view.mapWrite.hydrate();
    await h.view.treeProof.levels.start('plain', [h.root.id], { tabs: new Map([[h.root.id, tab]]), redo: false });
  },

  // ---- books
  'book-plan-card': async ({ text }) => (await aBook({ say: { card: () => ({ covers: text, entry: text }) } })).start(),
  'book-plan-all': async ({ text }) => (await aBook({ say: { global: nodes => ({ thread: text, cards: nodes.map((node, i) => ({ id: node.id, role: i ? 'body' : 'intro' })), materials: [], decisions: {} }) } })).start(),
  'book-neighbour': async ({ load, text }) => {
    const b = await aBook(), { NeighbourPlans } = load('experiences/visual-map/neighbour-plans.ts');
    await b.go();
    const state = await b.state(), map = await b.repo.readMap(b.mapPath), { path, id } = b.water;
    // What the plan step has just been told of the chapter, before its own note is written.
    const readCard = async at => ({ ...(await b.ports.readCard(at)), ...(at === path ? { prompt: '', summary: text } : {}) });
    const plans = new NeighbourPlans({ dead: () => false, mayOverwriteCard: () => true, readCard, updateNoteGuarded: b.ports.updateNoteGuarded });
    await plans.refreshNeighbourPlans({
      mapPath: b.mapPath, rootId: b.nodes[0].id, controller: new AbortController(), store: { state }, config: { language: 'en' },
      cards: new Map(b.nodes.map(node => [node.id, { id: node.id, path: node.path, title: '' }])), parents: new Map(map.nodes.map(node => [node.id, node.parentId ?? null]))
    }, id);
  },
  'book-plan-edit': async ({ text }) => {
    const b = await aBook({ say: { planEdit: request => [{ id: request.cards[1].id, covers: text, previous: 'before', checklist: [{ id: 'C1', type: 'structure', text: 'has a beginning' }] }] } });
    await b.start();
  },
  'book-chapter': async ({ support, load, text }) => {
    const b = await aBook();
    await b.go();
    const { RunWrites } = load('experiences/visual-map/run-writes.ts', { obsidian: support.obsidian }), { path, id } = b.water, raw = b.contents.get(path);
    const writes = new RunWrites({ dead: () => false, stillOnMap: async () => path, readCard: b.ports.readCard, backupNote: b.ports.backupNote, updateNoteRawGuarded: b.ports.updateNoteRawGuarded });
    const drive = { mapPath: b.mapPath, rootId: b.nodes[0].id, controller: new AbortController(), backedUp: new Set(), config: { language: 'en' } };
    const done = await writes.rewriteChapter(drive, { id, raw, text: '' }, { detail: text }, () => true);
    if (done.kind !== 'applied') throw new Error(done.kind);
  },
  'book-proof': async ({ text }) => (await aBook({ say: { proof: () => ({ status: 'unmet', note: text }) } })).go(),
  'book-title': async ({ support, load, text }) => {
    const h = await written(), { BookTreeBuild } = load('experiences/visual-map/book-tree-build.ts', { obsidian: support.obsidian });
    // The card already has the AI's title, as older versions wrote it.
    await h.app.vault.process(h.app.vault.getAbstractFileByPath(h.kids[0].path), content => content.replace(/^title: .*$/m, () => `title: ${JSON.stringify(text)}`).replace(/^# .*$/m, () => `# ${text}`));
    const notes = new Map(await Promise.all(h.view.map.nodes.map(async node => [node.id, await h.repo.readNote(node.path)])));
    const book = new BookTreeBuild({
      plugin: () => h.view.plugin, map: () => h.view.map, path: () => h.view.path, notes: () => notes, selection: () => h.view.selection, render() {}, focusNode() {}, cardHeightOf: () => h.view.mapLayout.cardHeightOf,
      writeNewBranches: (before, create, place) => h.view.crossMapPaste.writeNewBranches(before, null, create, undefined, place)
    });
    if (!(await book.make(h.root.id))) throw new Error('no book was made');
  },
  'book-title-change': async ({ support, load, text }) => {
    const { createBookStructurePort } = load('experiences/visual-map/book-structure-port.ts', { obsidian: support.obsidian });
    const b = await aBook({ say: { global: nodes => ({ thread: 'one thread', cards: nodes.map((node, i) => ({ id: node.id, role: i ? 'body' : 'intro' })), materials: [], decisions: {}, structure: [{ id: 'o1', kind: 'rename', card: nodes[1].id, title: text, reason: 'clearer' }] }) } });
    b.ports.editBookStructure = createBookStructurePort({ repo: b.repo, rebuildDerivedData: async () => undefined });
    await b.start();
  },
  'book-note': ({ text }) => noted(text, 'Alpha beta gamma.'),
  'book-note-code': ({ text }) => noted(text, 'Alpha beta `code` ($ = % < >) gamma.'),
  'book-swap-picture': async ({ support, load, text }) => {
    const b = await aBook({ say: { card: ({ card }) => (card.title === 'Water' ? { images: SLOTS } : {}), author: title => (title === 'Water' ? PLACES : 'Else.'), pictures: ({ again }) => (again ? [{ ...WORK, title: text, caption: text, url: WORK.url.replaceAll('W1', 'W3'), source: WORK.source.replace('W1', 'W3') }] : [WORK]) } });
    await b.go();
    const { createNoteWriter } = load('experiences/visual-map/book-pipeline-callouts.ts', { obsidian: support.obsidian });
    b.ports.notes = { readText: async path => b.contents.get(path), write: createNoteWriter({ openViews: () => [], rawGuarded: (...args) => b.repo.updateNoteRawGuarded(...args) }) };
    await b.runs.refindSlot(b.mapPath, b.water.id, WORK.url);
  },
  'book-picture': async ({ text }) => {
    const b = await aBook({ say: { card: ({ card }) => (card.title === 'Water' ? { images: SLOTS } : {}), author: title => (title === 'Water' ? PLACES : 'Else.'), pictures: () => [{ ...WORK, title: text, caption: text }] } });
    await b.go();
  },
  'book-figure': async ({ text }) => {
    const headings = ['First', 'Second'], bar = { type: 'bar', unit: '%', groups: [{ label: 'A', values: [{ value: '25' }] }, { label: 'B', values: [{ value: '45' }] }] };
    const b = await aBook({
      kind: 'figures',
      say: { card: ({ card }) => (card.title === 'Water' ? { images: SLOTS.map(slot => ({ ...slot, explains: text })) } : {}), author: title => (title === 'Water' ? headings.map((name, i) => `### ${name}\n\nA was 25% and B was 45%, which nobody had expected at all.\n\n〔圖位 ${i + 1}：explains ${i + 1}〕\n`).join('\n') : 'Else.') },
      ports: {
        composeFigures: async (request, run) => { await run.admission.reserve(); return request.sections.map((section, i) => ({ from: section.heading, slot: i + 1, title: 'Two bars', text: 'B was higher.', figure: bar })); },
        checkFigures: async (request, run) => { await run.admission.reserve(); return request.blocks.map(({ id }) => ({ id, supported: true, retells: false, dangling: false, missing: [], reason: '' })); }
      }
    });
    await b.go();
  },
  'book-issues': async ({ load, text }) => {
    const { writeOpenIssuesFile } = load('experiences/visual-map/book-open-issues-file.ts'), held = {};
    const check = request => ({ checks: [{ id: 'P1', kind: 'fact', quote: request.body.slice(0, 9), verdict: 'problem', problem: text, fixable: false, suggestion: '', sources: [] }], prior: [], dropped: {} });
    // The vault's own functions, so that the page is written by the product and not by this driver.
    const files = { read: async path => held.b.contents.get(path), get create() { return held.b.app.vault.create; }, get modify() { return held.b.app.vault.adapter.write; } };
    held.b = await aBook({ ports: {
      aiProof: async (request, run) => { await run.admission.reserve(); return check(request); }, aiFix: async () => [], aiBookProof: async () => ({ checks: [], prior: [], dropped: {} }),
      writeOpenIssues: (...args) => writeOpenIssuesFile(files, ...args)
    } });
    await held.b.go();
  }
};

module.exports = { drivers };
