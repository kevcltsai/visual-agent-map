// Packet 4b: the proofread shown to the user: the 核對中 stage, the completion lines (single and batch) and the consumers that print them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const S = require('./support.cjs');
const { checked } = require('./support-research-plan.cjs');
const { core, fixture, DEFAULT_SETTINGS, obsidian, withExpansionCoordinator, attachTopicRuns, startResearch, until } = S;

const { loadSource } = require('./support-replay.cjs');
const { researchProofLine, setUiLanguage } = loadSource('export { researchProofLine } from "./experiences/visual-map/research-proof-lines"; export { setUiLanguage } from "./i18n";');
const { ResearchProgressStore } = S.load('experiences/visual-map/research-progress.ts');
const read = file => fs.readFileSync(require('node:path').join(__dirname, '..', file), 'utf8');

const o = (over = {}) => ({ fixed: 0, unverified: 0, unreadable: 0, unchanged: 0, noSources: false, ...over });
const skip = (phase, reason, over = {}) => o({ skipped: { phase, reason }, ...over });

test('single card lines, zh-TW: every outcome', () => {
  setUiLanguage('zh-TW');
  const line = outcome => researchProofLine([outcome]);
  assert.equal(line(o()), '核對：沒有發現問題');
  assert.equal(line(o({ fixed: 2 })), '核對：修正 2 處');
  assert.equal(line(o({ fixed: 2, unverified: 1 })), '核對：修正 2 處，1 處沒有查證到');
  assert.equal(line(o({ fixed: 2, unverified: 1, unreadable: 3 })), '核對：修正 2 處，1 處沒有查證到，3 個來源沒有核對到');
  assert.equal(line(o({ unverified: 1 })), '核對：1 處沒有查證到');
  assert.equal(line(o({ unreadable: 2 })), '核對：2 個來源沒有核對到');
  assert.equal(line(o({ noSources: true })), '核對：沒有來源可以對，所以沒有核對');
  assert.equal(line(skip('proof', 'timeout')), '未核對（逾時），筆記已保留');
  assert.equal(line(skip('proof', 'stopped')), '未核對（已停止），筆記已保留');
  assert.equal(line(skip('fix', 'refused')), '核對發現問題，但沒有修正（修正沒有通過檢查），筆記已保留');
  assert.equal(line(skip('fix', 'edited')), '核對發現問題，但沒有修正（筆記在核對期間被修改），筆記已保留');
  // A fix that was not written is never reported as written, even when the counts were filled in.
  assert.equal(line(skip('fix', 'locked', { fixed: 3, unverified: 2 })), '核對發現問題，但沒有修正（筆記在核對期間被鎖定），筆記已保留');
  for (const reason of ['failed', 'timeout', 'stopped', 'bad_reply', 'budget', 'too_long', 'edited', 'locked', 'gone', 'refused'])
    assert.ok(line(skip('proof', reason)).startsWith('未核對（') && !/ui\./.test(line(skip('proof', reason))), reason);
});

test('unchanged problems and unverified checks: the line never says no problems were found', () => {
  setUiLanguage('zh-TW');
  assert.equal(researchProofLine([o({ unchanged: 1 })]), '核對：1 處疑似問題沒有更動');
  assert.equal(researchProofLine([o({ unverified: 2, unchanged: 1 })]), '核對：2 處沒有查證到，1 處疑似問題沒有更動');
  assert.equal(researchProofLine([o({ unchanged: 1, unreadable: 2 })]), '核對：1 處疑似問題沒有更動，2 個來源沒有核對到');
  assert.equal(researchProofLine([o({ unchanged: 1 }), o({ unchanged: 2 }), o()]), '核對：3 處疑似問題沒有更動');
  assert.equal(researchProofLine([o({ unverified: 1 }), o({ unverified: 2 }), o()]), '核對：3 處沒有查證到');
  assert.equal(researchProofLine([o(), o()]), '核對：沒有發現問題');
  setUiLanguage('en');
  assert.equal(researchProofLine([o({ unchanged: 2 })]), 'Check against sources: 2 possible problems left unchanged');
  assert.equal(researchProofLine([o({ unverified: 2 })]), 'Check against sources: 2 not verified');
  assert.equal(researchProofLine([skip('fix', 'too_long')]), 'The check found problems but did not fix them (the note is too long); the note is kept');
  setUiLanguage('zh-CN');
  assert.equal(researchProofLine([o({ unchanged: 2 })]), '核对：2 处疑似问题没有更改');
  assert.equal(researchProofLine([skip('proof', 'too_long')]), '未核对（笔记太长），笔记已保留');
  setUiLanguage('zh-TW');
  assert.equal(researchProofLine([skip('proof', 'too_long')]), '未核對（筆記太長），筆記已保留');
});

test('single card lines, en and zh-CN exist and read as one sentence', () => {
  setUiLanguage('en');
  assert.equal(researchProofLine([o({ fixed: 2, unverified: 1 })]), 'Check against sources: 2 fixed, 1 not verified');
  assert.equal(researchProofLine([skip('proof', 'timeout')]), 'Not checked against sources (time limit reached); the note is kept');
  setUiLanguage('zh-CN');
  assert.equal(researchProofLine([o({ fixed: 2 })]), '核对：修正 2 处');
  setUiLanguage('zh-TW');
});

test('batch lines give counts, not a line per card; nothing for no proofread card', () => {
  setUiLanguage('zh-TW');
  assert.equal(researchProofLine([]), undefined);
  assert.equal(researchProofLine([o(), o(), o()]), '核對：沒有發現問題');
  assert.equal(researchProofLine([o({ claimsRemoved: 2 })]), '核對：拿掉 2 處在網頁上找不到的內容');
  assert.equal(researchProofLine([o({ claimsRemoved: 2 }), o({ unverified: 1 })]), '核對：拿掉 2 處在網頁上找不到的內容，1 處沒有查證到');
  assert.equal(researchProofLine([o({ compared: 4, unreadable: 1 })]), '核對：沒有發現問題', 'a picture address that did not open rests under no sentence');
  assert.equal(researchProofLine([o({ fixed: 2, unverified: 1 }), o({ fixed: 1, unreadable: 2 }), o()]), '核對：修正 3 處，1 處沒有查證到，2 個來源沒有核對到');
  assert.equal(researchProofLine([o({ noSources: true }), o({ noSources: true }), o()]), '核對：2 張沒有來源可以對，沒有核對');
  assert.equal(researchProofLine([skip('proof', 'timeout'), skip('proof', 'budget'), o({ fixed: 1 })]), '核對：修正 1 處，2 張未核對，筆記已保留');
  assert.equal(researchProofLine([skip('fix', 'refused', { fixed: 4, unchanged: 2 }), o()]), '核對：1 張發現問題但沒有修正，筆記已保留');
  assert.equal(researchProofLine([skip('proof', 'timeout'), skip('proof', 'failed')]).split('\n').length, 1);
});

// ---- the real run ---------------------------------------------------------------------------------------------------------
const MAP = 'Agent Workspace/Topics/map-a/Map.md';
const SENTENCE = 'The tower was built in 1530 by the guild.';
const check = () => ({ id: 'C1', kind: 'fact', chapter: 2, quote: SENTENCE, verdict: 'problem', problem: 'wrong year', fixable: true, why: '', suggestion: 'use 1503', sources: [] });
const forever = signal => new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))));

async function harness({ script = {}, depth = 'normal' } = {}) {
  const { repo, app } = fixture('en');
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(mapDoc));
  const node = await repo.createNote('Tower', 'gpt-6-luna', mapDoc, MAP, 'workspace');
  await repo.updateNote(node.path, { prompt: 'Research the tower', detail: 'Old text.', aiDetail: 'result' });
  mapDoc.nodes.push(node);
  await repo.saveMap(MAP, mapDoc);
  const log = { proof: 0, done: [], notices: [], stages: [], readable: [] };
  const store = new ResearchProgressStore();
  const tracked = Object.create(store);
  for (const name of ['begin', 'stage', 'end']) tracked[name] = (...args) => {
    store[name](...args);
    log.stages.push(`${name}:${name === 'stage' ? args[2] : args[1]}`);
    if (name === 'stage' && args[2] === 'proof') log.pending = repo.readNote(node.path, mapDoc).then(n => log.readable.push(n.status));
  };
  tracked.get = path => store.get(path);
  const aiCalls = {
    run: async (prepared, options, finish) => {
      const kind = options.topic.endsWith('fix') ? 'fix' : 'proof';
      if (kind === 'proof') log.proof++;
      const reply = await (script[kind] ?? (() => (kind === 'proof' ? { checks: [], prior: [] } : { edits: [] })))(options);
      return finish(JSON.stringify(reply), {});
    }
  };
  const host = withExpansionCoordinator({
    repo, settings: { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna', cliReasoning: 'low', aiTaskTimeoutMinutes: 1 }, running: new Set(),
    rebuildDerivedData: async () => {}, researchProgress: tracked,
    recordFailure: (_label, error) => String(error?.message ?? error), views: () => [], mutate: async work => work(),
    confirmAiUsage: async (_model, run) => { await run(); return true; },
    askModel: async (_c, _m, _r, _s, _e, accepted) => { accepted?.(); return { summary: 'AI summary', detail: `${SENTENCE} [a](https://e.org/a)\n\nThe guild met every spring.`, visualReferences: [], suggestions: [], sourceUrls: ['https://e.org/a'] }; }
  });
  host.proofPorts = { aiCalls: () => aiCalls, pageFetch: () => async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: 'page text' }), parseHtml: x => x, timeoutMs: () => 60_000 };
  repo.settings = host.settings;
  const { VisualAgentMapView } = S.load('main.ts', { obsidian: { ...obsidian, Notice: class { constructor(message) { log.notices.push(message); } hide() {} } } });
  const view = new VisualAgentMapView({ app }, attachTopicRuns(host));
  view.chatHighlight.armHighlightFade = () => {};
  const hydrate = async () => { view.notes = new Map(await Promise.all(mapDoc.nodes.map(async n => [n.id, await repo.readNote(n.path, mapDoc)]))); };
  Object.assign(view, { path: MAP, map: mapDoc, contentEl: { querySelector: () => null }, render() {}, ancestorContext: async () => '' }); Object.assign(view.mapWrite ??= {}, { hydrate });
  view.plugin.topicRuns.charts.ask = () => {};
  await hydrate();
  const request = { researchMode: 'local', researchDepth: depth, visualMode: 'off', referenceGroups: [], switches: { check: true } };
  const start = () => startResearch(host, node, { map: mapDoc, request: { task: 'go', ...request }, done: r => log.done.push(r), notify() {} });
  return { host, view, node, log, mapDoc, hydrate, store, request, start, note: () => repo.readNote(node.path, mapDoc) };
}

test('核對中 begins after the write and ends on success, with the note readable while it shows', async () => {
  const h = await harness({ script: { proof: () => ({ checks: [check()], prior: [] }), fix: () => ({ edits: [{ id: 'C1', chapter: 2, quote: SENTENCE, replacement: 'The tower was built in 1503 by the guild.' }] }) } });
  await (await h.start()).finished;
  await h.log.pending;
  assert.ok(h.log.stages.includes('stage:proof'));
  assert.deepEqual(h.log.readable, ['completed'], 'the note was written and readable when the stage showed');
  assert.ok(h.log.stages.indexOf('end:proof-1') > h.log.stages.indexOf('stage:proof'));
  assert.equal(h.store.get(h.node.path), undefined, 'nothing is left showing');
});

test('核對中 ends when the proofread fails and when Stop ends it, keeping the note', async () => {
  const failing = await harness({ read: true, script: { proof: () => { throw new Error('boom'); } } });
  await (await failing.start()).finished;
  assert.ok(failing.log.stages.some(s => s.startsWith('end:proof-')));
  assert.equal(failing.store.get(failing.node.path), undefined);
  assert.equal((await failing.note()).status, 'completed');

  const stopping = await harness({ read: true, script: { proof: options => forever(options.signal) } });
  const handle = await stopping.start();
  await until(() => stopping.log.stages.includes('stage:proof'));
  assert.equal(stopping.store.get(stopping.node.path).stage, 'proof');
  stopping.host.activeTasks.get(stopping.node.path).abort();
  await handle.finished;
  assert.equal(stopping.store.get(stopping.node.path), undefined);
  assert.equal((await stopping.note()).status, 'completed');
  assert.deepEqual(JSON.parse(JSON.stringify(stopping.log.done[0].proof.skipped)), { phase: 'proof', reason: 'stopped' });
});

test('Quick (簡要) shows no 核對中 and its result has no proof, so no line', async () => {
  const h = await harness({ depth: 'fast' });
  await (await h.start()).finished;
  assert.ok(!h.log.stages.includes('stage:proof'));
  assert.equal(h.log.done[0].proof, undefined);
  assert.equal(researchProofLine(h.log.done.map(r => r.proof).filter(Boolean)), undefined);
});

test('the card and progress views name the stage 核對中 (all three languages)', () => {
  for (const [lang, text] of [['en', 'Ready to read, checking against sources'], ['zh-TW', '可以先看，核對中'], ['zh-CN', '可以先看，核对中']]) assert.ok(read(`i18n/${lang}.ts`).includes(`"ui.research_stage_proof": "${text}"`), `${lang}: what the user can do comes first, a card cuts the end off`);
  assert.match(read('experiences/visual-map/research-stage-clock.ts'), /case "proof":\s*return t\("ui\.research_stage_proof"\)/);
  assert.match(read('experiences/visual-map/research-progress.ts'), /"charts" \| "proof"/);
});

// ---- the consumers --------------------------------------------------------------------------------------------------------
test('multi-select and 全部研究 research: what the proofread came to is tallied, and the notice does not tell it (no next step in it)', async () => {
  const h = await harness({ read: true, script: { proof: () => ({ checks: [{ ...check(), kind: 'fluency' }], prior: [] }), fix: () => ({ edits: [{ id: 'C1', chapter: 2, quote: SENTENCE, replacement: 'The guild built the tower in 1530.' }] }) } });
  h.view.selection = h.view.selection ?? { state: { multiSelected: new Set(), multiSelectMode: false }, exitMultiSelect() {} };
  checked(h);
  const { web } = await h.view.multiResearch.startMultiResearch({ request: { requirements: '', ...h.request, imageSearch: false }, ids: [h.node.id] });
  const [outcome] = web.proof;
  assert.deepEqual([web.proof.length, outcome.fixed, outcome.unchanged], [1, 1, 0]);
  assert.ok(outcome.open.includes('The guild built the tower in 1530.'), 'nobody compared the new wording');
  const notice = h.log.notices.join('\n');
  assert.doesNotMatch(notice, /Proofread/);
});

test('the consumers: tally, map chat, notices and topic chat', () => {
  const view = `${read('experiences/visual-map/view.ts')}\n${read('experiences/visual-map/chat-research-run.ts')}\n${read('experiences/visual-map/topic-chat-request.ts')}\n${read('experiences/visual-map/topic-chat-work.ts')}\n${read('experiences/visual-map/topic-chat-turn.ts')}\n${read('experiences/visual-map/multi-research.ts')}\n${read('experiences/visual-map/research-all-control.ts')}`;
  assert.match(view, /proof\?: ResearchProofOutcome\[\]/);
  assert.match(view, /if \(result\.proof\) \(web\.proof \?\?= \[\]\)\.push\(result\.proof\)/);
  const lines = view.slice(view.indexOf('function researchWebLines'), view.indexOf('const answerRecord'));
  assert.match(lines, /researchProofLine\(web\.proof \?\? \[\]\)/, 'the folded record keeps the proofread');
  assert.match(lines, /researchImageLine\(web\.image \?\? \[\]\)/, 'and the picture search');
  assert.doesNotMatch(lines.slice(lines.indexOf('researchWebText')), /researchProofLine|researchImageLine|web\.media/, 'the notice tells neither');
  assert.equal((view.match(/researchWeb(?:Lines|Text)\((?:result\.|outcome\.)?web\)/g) ?? []).length, 5, 'the definition of researchWebText is not a call; the map chat line, its line for a look-up again and the topic chat (quick research and integration) go through them');
  assert.equal((view.match(/tallyResearch\(/g) ?? []).length, 4, 'topic chat research_standard, research-first children and chain steps fill the tally (plus its definition)');
  assert.match(view, /researchProofLine\(result\.proof \? \[result\.proof\] : \[\]\)/);
});

test('the settings text names the proofread and the shared time limit; the research depth setting is gone', () => {
  const tw = read('i18n/zh-TW.ts'), en = read('i18n/en.ts'), cn = read('i18n/zh-CN.ts');
  assert.ok(tw.includes('寫作一段時間；核對和修正合起來另有同樣長的時間。'));
  assert.ok(en.includes('the check against sources and its fixes together get the same amount again'));
  assert.ok(cn.includes('核对和修正合起来另有同样长的时间'));
  for (const text of [tw, en, cn]) assert.ok(!text.includes('ui.settings_research_depth'));
});
