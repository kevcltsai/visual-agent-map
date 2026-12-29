// 淺研究 and 深度研究 each answer their own question (Settings.depthQuestions, off by default until it is compared with real AI).
// 淺研究 looks up and writes in one call; 深度研究 compares the sides and is not proofread after it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, loadSource } = require('./support-replay.cjs');
const S = require('./support.cjs');

const M = loadSource(`
export { aiModeOptions, quickOptions, researchArgs } from "./experiences/visual-map/ai-mode";
export { writesWhileSearching, answersDepthQuestion } from "./ai/task-policy";
export { writesForCheck } from "./ai/types";
export { withoutMarks } from "./core/sentence-marks";
export { picturesForSlots } from "./core/page-pictures";
export { taskPrompt } from "./core/steps/task/render";
export { taskResponseShape } from "./core/steps/task/schemas";
export { lookupRequest } from "./experiences/visual-map/card-lookup";
export { settingsFromSaved } from "./settings-from-saved";`, {}, { window: { setTimeout, clearTimeout } });
const { DEFAULT_SETTINGS } = load('core/repository-settings.ts');
const { AiTaskService } = load('core/ai-task-service.ts', {}, { window: { setTimeout, clearTimeout } });

const PAGE = 'https://coffee.example/temperature';
const OTHER = 'https://coffee.example/other';
const MADE_UP = 'https://nobody.example/a';
const NEW = { ...DEFAULT_SETTINGS, depthQuestions: true };
const card = (run, extra = {}) => ({
  title: '為什麼手沖要控制水溫', summary: '', rules: '', detail: '', task: '研究', ancestors: '', mode: 'task', notePreview: true, outputLanguage: 'zh-TW', ...run, ...extra
});
const search = (urls, structured = true) => ({ method: 'item/completed', params: { item: { id: 's', type: 'webSearch', action: { type: 'search', query: 'q', urls, structured } } } });
const answer = more => ({ summary: '水溫決定萃取。[~]', detail: DETAIL, suggestions: [], visualReferences: [], preview: '- 水溫決定萃取多少。[~]\n- 90 到 96 度最常用。', pictureSlots: [], ...more });
const DETAIL = `### 結論\n\n水溫決定萃取多少。\n\n### 為什麼\n\n溫度越高，溶出越快。[來源](${PAGE})像泡茶一樣。[~]\n\n| 溫度 | 味道 |\n| --- | --- |\n| 96 度 | 偏苦 [來源](${PAGE}) |\n\n第 \`list[0]\` 格是第一杯。[來源](${MADE_UP})\n\n### 來源\n\n- [咖啡站](${PAGE})`;
async function ask(context, reply = answer(), events = [search([PAGE, OTHER])]) {
  const calls = [];
  const runtime = { runTask: async (prompt, _model, _effort, schema, controls) => { for (const event of events) controls.onWebSearchEvent?.(event); calls.push({ prompt, schema, controls }); return JSON.stringify(reply); } };
  const service = new AiTaskService({ pluginDirectory: () => '/plugin', language: () => 'zh-TW', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false, codexRuntime: () => runtime, claudeRuntime: () => runtime });
  return { result: await service.askModel(context, 'claude:sonnet', 'low'), call: calls[0] };
}

test('off by default and after an old data.json; what is sent without it is what was sent before', () => {
  assert.equal(DEFAULT_SETTINGS.depthQuestions, undefined);
  assert.equal(M.settingsFromSaved({}).depthQuestions, undefined);
  assert.equal(M.settingsFromSaved({ depthQuestions: true }).depthQuestions, true);
  for (const run of [M.quickOptions(DEFAULT_SETTINGS), M.aiModeOptions(...M.researchArgs(DEFAULT_SETTINGS))]) {
    assert.equal('depthQuestions' in run.switches, false);
    assert.equal(M.writesWhileSearching(card(run)), false);
    assert.doesNotMatch(M.taskPrompt(card(run), 'zh-TW', 'claude'), /一分鐘讀得完|各方怎麼說/);
  }
});

test('one call only for a plain 淺研究: a picture search, videos, the proofread, no web or a finished look-up keep the steps they need', () => {
  const is = (more, extra) => M.writesWhileSearching(card(M.quickOptions({ ...NEW, ...more }), extra));
  assert.equal(is({}), true);
  for (const more of [{ quickFindImages: true }, { quickFindVideos: true }, { quickProof: true }, { webResearch: false }]) assert.equal(is(more), false, JSON.stringify(more));
  assert.equal(is({}, { lookup: { text: 'x', webEvents: [] } }), false);
  assert.equal(is({}, { notePreview: undefined }), false, 'a helper request or a book chapter');
  assert.equal(M.writesWhileSearching(card(M.aiModeOptions(...M.researchArgs(NEW)))), false, 'a full one');
});

test('淺研究 asks its question in every way it runs, at most five searches and no page in the one call', async () => {
  for (const more of [{}, { quickFindImages: true }, { quickProof: true }, { webResearch: false }]) {
    const prompt = M.taskPrompt(card(M.quickOptions({ ...NEW, ...more })), 'zh-TW', 'claude');
    assert.match(prompt, /先回答標題真正在問的事/); assert.match(prompt, /怎麼判斷、什麼時候該用/); assert.match(prompt, /重要數字要留下/);
    assert.equal(/查和寫一次做完/.test(prompt), !Object.keys(more).length, JSON.stringify(more));
  }
  const { call } = await ask(card(M.quickOptions(NEW)));
  assert.match(call.prompt, /最多 5 次/); assert.doesNotMatch(call.prompt, /\{\{/);
  assert.deepEqual([call.controls.webSearch, call.controls.webFetch, call.controls.maxSearches], [true, false, 5]);
  assert.match(call.schema.properties.preview.description, /第一行直接回答標題/);
  assert.ok('pictureSlots' in call.schema.properties, 'where a picture belongs');
});

test('the note of the one call: no link and no mark in the text, the pages it cited at the end, nothing the search did not return', async () => {
  const { result } = await ask(card(M.quickOptions(NEW)));
  const [body, sources] = result.detail.split('### 來源');
  assert.doesNotMatch(body, /https?:|\]\(|\[~\]/, body);
  assert.match(body, /溫度越高，溶出越快。 ?像泡茶一樣。\n/, 'a mark in the middle of a paragraph leaves no word behind'); assert.match(body, /96 度 \| 偏苦/);
  assert.match(body, /`list\[0\]`/, 'code keeps its brackets');
  assert.ok(sources.includes(`[咖啡站](<${PAGE}>)`), sources); assert.doesNotMatch(result.detail, /nobody\.example/);
  assert.equal(result.summary, '水溫決定萃取。'); assert.doesNotMatch(result.preview, /\[~\]/);
  assert.deepEqual([...result.citedPages], [PAGE]);
  assert.equal(result.retrievals, 1);
});

test('a source mark leaves no word behind after a sentence in bold or on a line of its own', async () => {
  const { result } = await ask(card(M.quickOptions(NEW)), answer({ detail: `### 結論\n\n要控制。\n\n### 為什麼\n\n**水溫越高，溶出越快。**[來源](${PAGE})像泡茶一樣。[~]\n\n[來源](${PAGE})\n\n$x[0]=1$ 是起點。[來源](${PAGE})` }));
  assert.match(result.detail, /\*\*水溫越高，溶出越快。\*\* ?像泡茶一樣。\n/); assert.match(result.detail, /\$x\[0\]=1\$ 是起點。/);
  assert.doesNotMatch(result.detail.split('### 來源')[0], /來源/);
});

test('every field a research may answer with still comes through the one call', async () => {
  const mapTree = '- 咖啡\n  - 手沖 ← 這張卡';
  const context = card(M.quickOptions(NEW), { mapTree, titleCheck: true, summary: '水溫不重要。', detail: '舊的內容。', extraRequest: true });
  const before = M.taskResponseShape(card(M.quickOptions(DEFAULT_SETTINGS), { mapTree, titleCheck: true, summary: '水溫不重要。', detail: '舊的內容。', extraRequest: true }), 'zh-TW').schema;
  const now = M.taskResponseShape(context, 'zh-TW').schema;
  for (const field of Object.keys(before.properties)) assert.ok(field in now.properties, field);
  assert.deepEqual([...now.required].filter(field => field !== 'pictureSlots').sort(), [...before.required].sort());
});

test('a mark goes only where the writer put it', () => {
  const same = ['`a[~]` 是第一個。', '見 [~](https://x.example)。', '```js\nx = [~]\n```', '$x[0]=1$，陣列的 arr[0] 是第一個。'];
  for (const text of same) assert.equal(M.withoutMarks(text), text);
  assert.equal(M.withoutMarks('一句。[~]\n二句 [~]。\n三句。[~][~][來源](u)'), '一句。\n二句。\n三句。[來源](u)');
  assert.equal(M.withoutMarks('我的 [~]', '我的 [~]'), '我的 [~]', 'a line the note had');
});

test('深度研究 compares the sides, looks up both and is not proofread after it; a book chapter and an integration are as before', () => {
  const run = M.aiModeOptions(...M.researchArgs(NEW));
  assert.equal(M.writesForCheck(run), false);
  assert.equal(M.writesForCheck(M.quickOptions({ ...NEW, quickProof: true })), true, 'what the user turned on stays');
  const prompt = M.taskPrompt(card(run), 'zh-TW', 'claude');
  assert.match(prompt, /「看法」「憑什麼」「弱點」/); assert.match(prompt, /不要硬找對立/); assert.doesNotMatch(prompt, /一分鐘讀得完/);
  const asked = context => M.lookupRequest(context, { scope: '水溫', known: '' }, 'zh-TW').scope;
  assert.match(asked(card(run)), /相反或批評它的說法/);
  assert.doesNotMatch(asked(card(M.quickOptions(NEW))), /相反或批評/);
  assert.equal(M.answersDepthQuestion(card(run, { mode: 'synthesize' })), false);
  assert.equal(M.answersDepthQuestion(card(run, { notePreview: undefined })), false);
});

test('a picture for a slot is one whose words on the page say what the slot asks for; none beats a wrong one', () => {
  const pictures = ['三種濾杯並排的外觀比較 / 濾杯', '咖啡店的門口', 'Pour over kettle and thermometer'].map((title, i) => ({ title, url: `https://a.example/${i}.jpg`, source: PAGE }));
  const pick = want => M.picturesForSlots([{ section: 's', after: 'a', want }], pictures).map(item => item.picture);
  assert.deepEqual([...pick('三種濾杯的外觀差異')], [1]);
  assert.deepEqual([...pick('a thermometer in a pour over kettle')], [3]);
  assert.deepEqual([...pick('牛背部的肌肉位置')], []);
  assert.deepEqual([...M.picturesForSlots([{ section: 's', after: 'a', want: '三種濾杯的外觀差異' }], [{ title: '三種咖啡豆的外觀', url: 'https://a.example/b.jpg', source: PAGE }])], [], 'half alike is another thing');
  assert.deepEqual([...M.picturesForSlots([{ section: 's', after: 'a', want: 'the shape of the filter and the cone' }], [{ title: 'a view of the beans and the grinder', url: 'https://a.example/b.jpg', source: PAGE }])], []);
  assert.equal(M.picturesForSlots([{ section: 's', after: 'a', want: '三種濾杯的外觀差異' }], pictures)[0].slot.want, '三種濾杯並排的外觀比較', 'the line under it is what the page says');
  assert.equal(M.picturesForSlots([{ section: 's', after: 'a', want: '三種濾杯外觀' }, { section: 't', after: 'b', want: '三種濾杯外觀' }], pictures).length, 1, 'the same picture once');
});

const HTML = '<p>' + '濾杯的說明文字。'.repeat(40) + '</p><figure><img src="https://cdn.example/filter.jpg"><figcaption>三種濾杯並排的外觀比較</figcaption></figure>';
test('through the real run: one call, the picture found on the cited page, points on the card; Stop and a page that hangs do no harm', async () => {
  const { core, fixture, withExpansionCoordinator, startResearch } = S;
  for (const stopped of [false, true]) {
    const { repo, app } = fixture('zh-TW');
    const path = 'Agent Workspace/Topics/map-a/Map.md';
    const map = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
    await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
    await app.vault.create(path, core.serializeMap(map));
    const node = await repo.createNote('濾杯怎麼選', 'claude:sonnet', map, path, 'workspace');
    map.nodes.push(node);
    await repo.updateNote(node.path, { prompt: '研究', detail: '' });
    const calls = [];
    const host = withExpansionCoordinator({
      repo, settings: { ...NEW, language: 'zh-TW', cliModel: 'claude:sonnet', cliReasoning: 'low' }, running: new Set(), rebuildDerivedData: async () => {}, recordFailure: (_l, error) => String(error?.message ?? error), views: () => [], mutate: async work => work(),
      researchProgress: { begin() {}, newAttempt() {}, stage() {}, end() {}, preview() {}, markSlow() {} },
      askModel: async () => { calls.push('write'); return { summary: '看出水速度', detail: '### 結論\n\n看出水速度選。\n\n### 外觀\n\n三種濾杯長得不一樣。\n\n### 來源\n\n- 一', preview: '- 看出水速度選。\n- 新手選慢的。', visualReferences: [], suggestions: [], citedPages: [PAGE], pictureSlots: [{ section: '外觀', after: '三種濾杯長得不一樣', want: '三種濾杯的外觀' }] }; }
    });
    repo.settings = host.settings;
    host.stagePorts = { lookUp: async () => { calls.push('look'); return { text: '', webEvents: [] }; }, settle: async () => [] };
    host.proofPorts = { pageFetch: () => async ({ url }) => { calls.push('page'); if (stopped) host.activeTasks.get(node.path)?.abort(); return { status: 200, url, headers: { 'content-type': 'text/html' }, text: HTML }; }, aiCalls: () => { throw new Error('no proofread'); }, parseHtml: x => x, timeoutMs: () => 60_000 };
    host.imagePorts = { search: async () => { calls.push('image search'); return []; }, probe: async found => found, timeoutMs: () => 60_000 };
    const handle = await startResearch(host, node, { map, request: { task: '研究', referenceGroups: [], notePreview: true, ...M.quickOptions(NEW) }, failed: () => {} });
    await handle?.finished;
    const note = await repo.readNote(node.path, map);
    assert.deepEqual(calls, ['write', 'page']);
    if (stopped) { assert.equal(note.detail.trim(), ''); continue; }
    assert.match(note.detail, /三種濾杯長得不一樣。\n\n!\[[^\]]*\]\(<https:\/\/cdn\.example\/filter\.jpg>\)/);
    assert.match(note.autoPreview ?? note.preview ?? '', /- 看出水速度選。\n- 新手選慢的。/);
  }
});
