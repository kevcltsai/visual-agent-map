const assert = require('node:assert/strict');
const { attachTopicRuns, startResearch } = require('../support.cjs');
const { test, integrationTest, load, core, map, plain, obsidian, DEFAULT_SETTINGS, fixture, topicNote } = require('../support.cjs');
const { loadSource } = require('../support-replay.cjs');
test('AI result formatting always produces the canonical knowledge structure', async () => {
  const { canonicalDetail } = load('ai/result-utils.ts', { obsidian });
  const result = canonicalDetail('New analysis');
  for (const heading of ['核心結論', '背景與機制', '不同看法與限制', '待確認問題', '來源', '更新紀錄']) assert.match(result, new RegExp(`### ${heading}`));
  assert.equal((result.match(/New analysis/g) || []).length, 1);
  const english = canonicalDetail('New analysis', 'en');
  for (const heading of ['Core conclusions', 'Background and mechanism', 'Disagreements and limits', 'Open questions to check', 'Sources', 'Update log']) assert.match(english, new RegExp(`### ${heading}`));
  assert.doesNotMatch(english, /核心結論|尚待補充|整理為結構化知識/);
  const bilingual = canonicalDetail('### 核心結論\n\n中文結論\n\n### 證據與來源\n\n[[來源.md]]', 'en');
  assert.equal((bilingual.match(/中文結論/g) || []).length, 1);
  assert.match(bilingual, /### Core conclusions\n\n中文結論/);
  assert.doesNotMatch(bilingual, /### 核心結論/);
  assert.doesNotMatch(bilingual, /To be added/);
});
test('AI visual references render as image cards', () => {
  const { visualReferencesMarkdown } = load('ai/result-utils.ts', { obsidian });
  const markdown = visualReferencesMarkdown([{ title: 'Navy + Beige', imageUrl: 'https://example.com/outfit.jpg', sourceUrl: 'https://example.com/page', description: '乾淨休閒穿搭', palette: ['navy', 'white', 'beige'], formula: '深色外套 + 白色內搭 + 淺色褲' }]);
  assert.match(markdown, /!\[Navy \+ Beige\]\(https:\/\/example.com\/outfit.jpg\)/);
  assert.match(markdown, /來源：https:\/\/example.com\/page/);
  assert.match(markdown, /配色：navy \/ white \/ beige/);
  const english = visualReferencesMarkdown([{ title: 'Map', imageUrl: 'https://example.com/map.jpg', sourceUrl: 'https://example.com/page', description: 'Route', palette: [], formula: '' }], 'en');
  assert.match(english, /Source: https:\/\/example.com\/page/);
  assert.doesNotMatch(english, /來源：|用途：/);
});
integrationTest('AI prompt defaults to the selected language across task modes', async () => {
  const { default: Plugin } = load('main.ts', { obsidian });
  const plugin = new Plugin(); plugin.app = { vault: { adapter: new obsidian.FileSystemAdapter() } }; plugin.manifest = { dir: '.obsidian/plugins/visual-agent-map' };
  const prompts = [];
  plugin.runtime = () => ({ runTask: async prompt => { prompts.push(prompt); return '{"summary":"done","detail":"details","suggestions":[],"visualReferences":[]}'; } });
  const context = { title: 'English topic', summary: 'English summary', rules: '', detail: '', task: 'Expand the map', ancestors: '', researchMode: 'local', researchDepth: 'fast', visualMode: 'off' };
  plugin.settings.language = 'en';
  for (const mode of ['task', 'decompose', 'synthesize']) await plugin.askModel({ ...context, mode }, 'test-model', 'low');
  for (const prompt of prompts) {
    assert.match(prompt, /Write newly generated content in English by default/);
    assert.doesNotMatch(prompt, /[一-龥]/);
  }
  assert.match(prompts[0], /### Core conclusions/);
  assert.match(prompts[0], /Insufficient information/);
  assert.doesNotMatch(prompts[0], /現有資料不足/);
  assert.doesNotMatch(prompts[0], /detail 必須是完整繁體中文/);
  plugin.settings.language = 'zh-TW';
  await plugin.askModel({ ...context, mode: 'task' }, 'test-model', 'low');
  assert.match(prompts[3], /新產生的內容預設使用繁體中文/);
  assert.match(prompts[3], /### 核心結論/);
});
integrationTest('Claude Code uses the shared task prompt and structured result parser without provider fallback', async () => {
  const { default: Plugin } = load('main.ts', { obsidian });
  const plugin = new Plugin(); plugin.app = { vault: { adapter: new obsidian.FileSystemAdapter() } }; plugin.manifest = { dir: '.obsidian/plugins/visual-agent-map' };
  let call;
  plugin.claudeCli = () => ({ runTask: async (...args) => { call = args; return JSON.stringify({ summary: 'Claude result', detail: 'Claude detail', suggestions: [], visualReferences: [] }); } });
  plugin.runtime = () => { assert.fail('Claude selection must not fall back to Codex'); };
  const result = await plugin.askModel({ title: 'Topic', summary: 'Existing summary', rules: '', detail: 'Full detail', task: 'One-run requirement', ancestors: '', mode: 'synthesize', researchMode: 'research', researchDepth: 'fast', visualMode: 'off' }, 'claude:sonnet', 'high');
  assert.equal(call[1], 'sonnet'); assert.equal(call[2], 'high');
  assert.match(call[0], /One-run requirement/); assert.match(call[0], /Full detail/);
  assert.ok(call[3] && typeof call[3] === 'object');
  assert.equal(call[4].searchBudget, 0);
  assert.equal(call[4].webSearch, true);
  assert.deepEqual(plain(result), { summary: 'Claude result', detail: 'Claude detail', suggestions: [], visualReferences: [] });
});
integrationTest('Claude Haiku is accepted by the AI task service and runs as the haiku alias', async () => {
  const { default: Plugin } = load('main.ts', { obsidian });
  const plugin = new Plugin(); plugin.app = { vault: { adapter: new obsidian.FileSystemAdapter() } }; plugin.manifest = { dir: '.obsidian/plugins/visual-agent-map' };
  let call;
  plugin.claudeCli = () => ({ runTask: async (...args) => { call = args; return JSON.stringify({ summary: 'Haiku result', detail: 'Haiku detail', suggestions: [], visualReferences: [] }); } });
  plugin.runtime = () => { assert.fail('Claude selection must not fall back to Codex'); };
  const result = await plugin.askModel({ title: 'Topic', summary: '', rules: '', detail: '', task: 'Haiku task', ancestors: '', mode: 'synthesize', researchMode: 'local', researchDepth: 'fast', visualMode: 'off' }, 'claude:haiku', 'medium');
  assert.equal(call[1], 'haiku'); assert.equal(call[2], 'medium');
  assert.equal(result.summary, 'Haiku result');
  assert.equal(plugin.modelLabel('claude:haiku'), 'Claude · Haiku');
});
integrationTest('AI response fallback keeps the language captured when the task started', async () => {
  const { default: Plugin } = load('main.ts', { obsidian });
  const plugin = new Plugin(); plugin.app = { vault: { adapter: new obsidian.FileSystemAdapter() } }; plugin.manifest = { dir: '.obsidian/plugins/visual-agent-map' };
  plugin.settings.language = 'en';
  plugin.runtime = () => ({ runTask: async () => {
    plugin.settings.language = 'zh-TW';
    return JSON.stringify({ summary: 'Done', detail: 'Details', suggestions: [], visualReferences: [{ imageUrl: 'https://example.com/image.jpg', sourceUrl: 'https://example.com' }] });
  } });
  const result = await plugin.askModel({ title: 'Topic', summary: '', rules: '', detail: '', task: 'Research', ancestors: '', mode: 'task', researchMode: 'local', visualMode: 'off' }, 'test-model', 'low');
  assert.equal(result.visualReferences[0].title, 'Visual reference');
});
test('hover helpers extract image and table from user notes markdown', () => {
  const { firstMarkdownImage, firstMarkdownTable, markdownImages } = load('ui/preview-utils.ts', { obsidian });
  const markdown = '我的筆記\n\n![配色](https://example.com/style.jpg)\n![髮型](https://example.com/hair.jpg)\n![鞋子](https://example.com/shoes.jpg)\n![外套](https://example.com/jacket.jpg)\n![忽略](https://example.com/ignored.jpg)\n\n| 面向 | 判斷 |\n| --- | --- |\n| 顏色 | navy / beige |\n| 鞋子 | white sneakers |';
  const image = firstMarkdownImage(markdown);
  assert.equal(image.alt, '配色');
  assert.equal(image.url, 'https://example.com/style.jpg');
  assert.equal(markdownImages(markdown, 4).length, 4);
  assert.equal(markdownImages(markdown, 4)[3].alt, '外套');
  assert.equal(JSON.stringify(firstMarkdownTable(markdown)), JSON.stringify([['面向', '判斷'], ['顏色', 'navy / beige'], ['鞋子', 'white sneakers']]));
});
integrationTest('new notes omit inactive rules and working findings; clearing legacy findings removes the section', async () => {
  const { repo, contents } = fixture(), n = await topicNote(repo, 'Direct write', 'a');
  // Answer first: summary, Preview (when written), Detail; an empty Prompt is not written.
  // The zh-TW interface writes zh-TW headings (C8).
  assert.match(contents.get(n.path), /## 目前摘要[\s\S]*## 詳細內容/);
  assert.doesNotMatch(contents.get(n.path), /## 預覽|\[!info\]- 預覽/, 'an empty (placeholder) Preview is not written');
  assert.doesNotMatch(contents.get(n.path), /## Prompt|\[!info\]- (Prompt|提示)/);
  assert.doesNotMatch(contents.get(n.path), /## (Rules|規則)/);
  assert.doesNotMatch(contents.get(n.path), /## (Working Findings|進行中的發現)/);
  await repo.updateNote(n.path, { newFindings: 'Legacy finding' });
  assert.match(contents.get(n.path), /## 進行中的發現\n\nLegacy finding/);
  await repo.updateNote(n.path, { newFindings: '' });
  assert.doesNotMatch(contents.get(n.path), /## (Working Findings|進行中的發現)/);
  assert.equal((await repo.readNote(n.path)).newFindings, '');
});
integrationTest('the "no conclusion yet" placeholder in a task prompt follows the output language, not the interface language (D-2026-10-96)', async () => {
  const { isPlaceholder } = load('repository.ts', { obsidian });
  for (const [outputLanguage, expected, absent] of [['en', /No conclusion yet/, /尚未形成結論/], ['zh-TW', /尚未形成結論/, /No conclusion yet/]]) {
    const { repo, app } = fixture(), n = await topicNote(repo, 'How to plan a trip to Taipei', 'a'), root = await topicNote(repo, 'Root', 'a');
    n.parentId = root.id; await repo.updateNote(n.path, { prompt: 'Research this' });
    assert.equal(isPlaceholder((await repo.readNote(n.path)).summary), true);
    const mapPath = 'Agent Workspace/Topics/map-a/Map.md', mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [root, n], viewport: { x: 0, y: 0, zoom: 1 } };
    await app.vault.create(mapPath, core.serializeMap(mapDoc));
    const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian }); let view, seen;
    const plugin = { repo, settings: { ...DEFAULT_SETTINGS, language: 'zh-TW' }, running: new Set(), abortChartJobs: () => {}, addChartsAfterWrite: () => {}, activeTasks: new Map(), pendingSuggestions: new Map(),
      askModel: async context => { seen = context; const error = new Error('stop'); error.name = 'AbortError'; throw error; }, mutate: async work => work(), views: () => [view] };
    view = new VisualAgentMapView({ app }, attachTopicRuns(plugin)); view.path = mapPath; view.map = mapDoc; view.render = () => {}; view.mapWrite.hydrate = async () => {};
    try { await view.researchRun.runAgent(n, undefined, undefined, { task: 'Research it', outputLanguage }); } catch { /* the model call is the stop point */ }
    assert.ok(seen, 'the model was asked');
    assert.match(seen.summary, expected); assert.doesNotMatch(seen.summary, absent);
    assert.match(seen.ancestors, expected); assert.doesNotMatch(seen.ancestors, absent);
  }
});
integrationTest('counterexample: an ordinary research run starts its progress entry with the model that askModel runs (MS-08 F1)', async () => {
  const { repo, app } = fixture(), n = await topicNote(repo, 'Progress model', 'a');
  await repo.updateNote(n.path, { prompt: 'Research this' });
  const mapPath = 'Agent Workspace/Topics/map-a/Map.md', mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [n], viewport: { x: 0, y: 0, zoom: 1 } };
  await app.vault.create(mapPath, core.serializeMap(mapDoc));
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian }); let view, askedModel; const begun = [];
  const plugin = { repo, settings: { ...DEFAULT_SETTINGS }, running: new Set(), abortChartJobs: () => {}, addChartsAfterWrite: () => {}, activeTasks: new Map(), pendingSuggestions: new Map(),
    researchProgress: { begin: (...args) => begun.push(args), newAttempt() {}, stage() {}, preview() {}, markSlow() {}, end() {}, get: () => undefined },
    askModel: async (_context, model) => { askedModel = model; const error = new Error('stop'); error.name = 'AbortError'; throw error; }, mutate: async work => work(), views: () => [view] };
  view = new VisualAgentMapView({ app }, attachTopicRuns(plugin)); view.path = mapPath; view.map = mapDoc; view.render = () => {}; view.mapWrite.hydrate = async () => {};
  try { await startResearch(plugin, n, { map: mapDoc, request: { task: 'Research it' } }); } catch { /* the model call is the stop point */ }
  assert.ok(askedModel, 'the model was asked with a model id');
  assert.equal(begun.length, 1);
  assert.equal(begun[0][3], askedModel, 'begin carries the model askModel runs');
});
integrationTest('a successful AI task immediately updates summary and MD detail', async () => {
  const { repo, app, contents } = fixture(), n = await topicNote(repo, 'Direct write', 'a');
  await repo.updateNote(n.path, { prompt: 'Research this', rules: 'Use a comparison table.', detail: 'Existing detail', newFindings: 'Legacy finding', sourcePaths: ['Other.md'] });
  const mapPath = 'Agent Workspace/Topics/map-a/Map.md';
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [n], viewport: { x: 0, y: 0, zoom: 1 } };
  await app.vault.create(mapPath, core.serializeMap(mapDoc));
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian }); let view;
  let acceptedLaunch = false, acceptedSignal;
  let finishAi;
  const plugin = {
    repo, settings: { ...DEFAULT_SETTINGS }, running: new Set(), abortChartJobs: () => {}, addChartsAfterWrite: () => {}, activeTasks: new Map(), pendingSuggestions: new Map(),
    askModel: (context, _model, _reasoning, signal, _onExchange, onAccepted) => { acceptedSignal = signal; assert.equal(context.mode, 'task'); assert.equal(context.task, 'One-time request'); assert.equal(context.rules, ''); assert.equal(context.detail, 'Existing detail'); assert.equal(context.workingFindings, 'Legacy finding'); assert.equal(context.sourceContext, ''); onAccepted?.(); return new Promise(resolve => { finishAi = () => resolve({ summary: 'Direct summary', detail: '### 核心結論\n\nDirect detail\n\n### 關鍵知識\n\nExisting detail; Legacy finding\n\n### 證據與來源\n\nSource\n\n### 取捨與限制\n\nNone\n\n### 待確認事項\n\nNone\n\n### 更新紀錄\n\n- Updated', suggestions: [] }); }); },
    rebuildDerivedData: async () => {}, mutate: async work => work(), views: () => [view]
  };
  view = new VisualAgentMapView({ app }, attachTopicRuns(plugin)); view.path = mapPath; view.map = mapDoc; view.render = () => {}; view.mapWrite.hydrate = async () => {};
  const run = view.researchRun.runAgent(n, undefined, undefined, { task: 'One-time request' }, () => {
    acceptedLaunch = true;
    assert.ok(plugin.activeTasks.has(n.path)); assert.ok(plugin.running.has(n.path));
    assert.equal(acceptedSignal.aborted, false);
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(acceptedLaunch, true);
  finishAi();
  await run; await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(acceptedLaunch, true); assert.equal(acceptedSignal.aborted, false);
  const updated = await repo.readNote(n.path);
  assert.equal(updated.prompt, 'Research this'); assert.equal(updated.summary, 'Direct summary'); assert.equal(updated.rules, 'Use a comparison table.');
  assert.equal(updated.status, 'completed');
  assert.equal(updated.newFindings, '');
  assert.match(updated.detail, /Direct detail/);
  assert.match(updated.detail, /Legacy finding/);
  assert.match(updated.detail, /Existing detail/);
  assert.doesNotMatch(contents.get(n.path), /## Working Findings/);
  assert.equal(updated.previewInitialized, true);
  assert.match(updated.previewAutoHash, /^v1:/);
  await view.historyTravel.travel(false);
  const restored = await repo.readNote(n.path);
  assert.equal(restored.status, 'idea');
  assert.equal(restored.previewInitialized, false);
  assert.doesNotMatch(restored.previewSection, /Direct summary/);
  assert.equal(restored.previewAutoHash, '');
  assert.doesNotMatch(contents.get(n.path), /preview-auto-hash/);
  await view.historyTravel.travel(true);
  assert.equal((await repo.readNote(n.path)).previewInitialized, true);
  assert.match((await repo.readNote(n.path)).previewAutoHash, /^v1:/);
});

integrationTest('research with an AI preview: the same reply writes summary, Detail and the preview, one undo and redo restore all of them, and the request asked for it', async () => {
  const { repo, app, contents } = fixture(), n = await topicNote(repo, 'Direct write', 'a');
  await repo.updateNote(n.path, { prompt: 'Research this', rules: 'Use a comparison table.', detail: 'Existing detail', newFindings: 'Legacy finding', sourcePaths: ['Other.md'] });
  const mapPath = 'Agent Workspace/Topics/map-a/Map.md';
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [n], viewport: { x: 0, y: 0, zoom: 1 } };
  await app.vault.create(mapPath, core.serializeMap(mapDoc));
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian }); let view;
  let acceptedLaunch = false, acceptedSignal;
  let finishAi, askedFlag;
  const plugin = {
    repo, settings: { ...DEFAULT_SETTINGS }, running: new Set(), abortChartJobs: () => {}, addChartsAfterWrite: () => {}, activeTasks: new Map(), pendingSuggestions: new Map(),
    askModel: (context, _model, _reasoning, signal, _onExchange, onAccepted) => { acceptedSignal = signal; askedFlag = context.notePreview; assert.equal(context.mode, 'task'); assert.equal(context.task, 'One-time request'); assert.equal(context.rules, ''); assert.equal(context.detail, 'Existing detail'); assert.equal(context.workingFindings, 'Legacy finding'); assert.equal(context.sourceContext, ''); onAccepted?.(); return new Promise(resolve => { finishAi = () => resolve({ summary: 'Direct summary', detail: '### 核心結論\n\nDirect detail\n\n### 關鍵知識\n\nExisting detail; Legacy finding\n\n### 證據與來源\n\nSource\n\n### 取捨與限制\n\nNone\n\n### 待確認事項\n\nNone\n\n### 更新紀錄\n\n- Updated', suggestions: [], preview: '預覽第一段，比摘要詳細。\n\n| 項目 | 值 |\n| --- | --- |\n| a | 1 |' }); }); },
    rebuildDerivedData: async () => {}, mutate: async work => work(), views: () => [view]
  };
  view = new VisualAgentMapView({ app }, attachTopicRuns(plugin)); view.path = mapPath; view.map = mapDoc; view.render = () => {}; view.mapWrite.hydrate = async () => {};
  const run = view.researchRun.runAgent(n, undefined, undefined, { task: 'One-time request' }, () => {
    acceptedLaunch = true;
    assert.ok(plugin.activeTasks.has(n.path)); assert.ok(plugin.running.has(n.path));
    assert.equal(acceptedSignal.aborted, false);
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(acceptedLaunch, true);
  finishAi();
  await run; await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(acceptedLaunch, true); assert.equal(acceptedSignal.aborted, false);
  const updated = await repo.readNote(n.path);
  assert.equal(updated.prompt, 'Research this'); assert.equal(updated.summary, 'Direct summary'); assert.equal(updated.rules, 'Use a comparison table.');
  assert.equal(updated.status, 'completed');
  assert.equal(updated.newFindings, '');
  assert.match(updated.detail, /Direct detail/);
  assert.match(updated.detail, /Legacy finding/);
  assert.match(updated.detail, /Existing detail/);
  assert.doesNotMatch(contents.get(n.path), /## Working Findings/);
  assert.equal(askedFlag, true, 'a normal research asks for a preview');
  assert.equal(updated.previewInitialized, true);
  assert.match(updated.previewAutoHash, /^v1:/);
  assert.equal(updated.preview, '預覽第一段，比摘要詳細。\n\n| 項目 | 值 |\n| --- | --- |\n| a | 1 |');
  const written = { preview: updated.preview, hash: updated.previewAutoHash };
  await view.historyTravel.travel(false);
  const restored = await repo.readNote(n.path);
  assert.equal(restored.status, 'idea');
  assert.equal(restored.previewInitialized, false);
  assert.doesNotMatch(restored.previewSection, /Direct summary/);
  assert.equal(restored.previewAutoHash, '');
  assert.doesNotMatch(contents.get(n.path), /preview-auto-hash/);
  await view.historyTravel.travel(true);
  const redone = await repo.readNote(n.path);
  assert.equal(redone.previewInitialized, true); assert.equal(redone.preview, written.preview); assert.equal(redone.previewAutoHash, written.hash);
  assert.equal(redone.summary, 'Direct summary'); assert.match(redone.detail, /Direct detail/);
  await repo.updateNote(n.path, { preview: '使用者自己改的預覽' });
  await view.historyTravel.travel(false).catch(() => {});
  const stale = await repo.readNote(n.path);
  assert.equal(stale.preview, '使用者自己改的預覽', 'an undo after the user edited the preview is refused by the stale check');
  assert.equal(stale.summary, 'Direct summary');
  assert.equal(stale.previewAutoHash, 'manual');
});
integrationTest('cancelling a node task keeps its earlier Markdown and status', async () => {
  const { repo, app } = fixture(), n = await topicNote(repo, 'Cancel');
  await repo.updateNote(n.path, { prompt: 'Research', detail: 'Keep this' });
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian }); let view;
  const plugin = {
    repo, settings: { ...DEFAULT_SETTINGS }, running: new Set(), abortChartJobs: () => {}, addChartsAfterWrite: () => {}, activeTasks: new Map(), pendingSuggestions: new Map(),
    askModel: (_context, _model, _reasoning, signal, _exchange, accepted) => { accepted?.(); return new Promise((_resolve, reject) => signal.addEventListener('abort', () => { const error = new Error('cancelled'); error.name = 'AbortError'; reject(error); }, { once: true })); },
    mutate: async work => work(), views: () => [view]
  };
  view = new VisualAgentMapView({ app }, attachTopicRuns(plugin)); view.path = 'Map.md'; view.map = map([n]); view.render = () => {}; view.mapWrite.hydrate = async () => {};
  await startResearch(plugin, n, { map: view.map });
  assert.equal((await repo.readNote(n.path)).status, 'running');
  plugin.activeTasks.get(n.path).abort();
  await new Promise(resolve => setTimeout(resolve, 20));
  const after = await repo.readNote(n.path);
  assert.equal(after.status, 'idea'); assert.equal(after.detail, 'Keep this'); assert.equal(plugin.activeTasks.size, 0);
});
integrationTest('prelaunch AI failures release task ownership and preserve startup errors', async () => {
  const { repo, app } = fixture(), n = await topicNote(repo, 'Startup cleanup');
  await repo.updateNote(n.path, { prompt: 'Research', detail: 'Keep this' });
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian }); let view;
  const plugin = { repo, settings: { ...DEFAULT_SETTINGS }, running: new Set(), abortChartJobs: () => {}, addChartsAfterWrite: () => {}, activeTasks: new Map(), pendingSuggestions: new Map(), askModel: async () => { assert.fail('provider must not start'); }, mutate: async work => work(), views: () => [view] };
  view = new VisualAgentMapView({ app }, attachTopicRuns(plugin)); view.path = 'Map.md'; view.map = map([n]); view.render = () => {}; view.mapWrite.hydrate = async () => { throw new Error('hydrate failed'); };
  await assert.rejects(view.researchRun.runAgent(n), /hydrate failed/);
  assert.equal((await repo.readNote(n.path)).status, 'idea'); assert.equal(plugin.activeTasks.size, 0); assert.equal(plugin.running.size, 0);

  const { repo: abortRepo, app: abortApp } = fixture(), abortNode = await topicNote(abortRepo, 'Abort startup cleanup');
  await abortRepo.updateNote(abortNode.path, { prompt: 'Research' });
  const originalUpdate = abortRepo.updateNote.bind(abortRepo); let enteredRunning = false;
  abortRepo.updateNote = async (path, patch) => {
    if (patch.status === 'running') enteredRunning = true;
    if (enteredRunning && patch.status === 'idea') throw new Error('status restore failed');
    return originalUpdate(path, patch);
  };
  // The status restore now goes through settleRunningNote (guarded settle); inject the same failure there.
  const originalSettle = abortRepo.settleRunningNote.bind(abortRepo);
  abortRepo.settleRunningNote = async (path, patch) => {
    if (enteredRunning && patch.status === 'idea') throw new Error('status restore failed');
    return originalSettle(path, patch);
  };
  const abortPlugin = { repo: abortRepo, settings: { ...DEFAULT_SETTINGS }, running: new Set(), abortChartJobs: () => {}, addChartsAfterWrite: () => {}, activeTasks: new Map(), pendingSuggestions: new Map(), askModel: async () => { assert.fail('provider must not start'); }, mutate: async work => work(), views: () => [abortView] }; let abortView;
  abortView = new VisualAgentMapView({ app: abortApp }, attachTopicRuns(abortPlugin)); abortView.path = 'Map.md'; abortView.map = map([abortNode]); abortView.render = () => {};
  await assert.rejects(startResearch(abortPlugin, abortNode, { map: abortView.map, onStarted: async () => { abortPlugin.activeTasks.get(abortNode.path).abort(); } }), /status restore failed/);
  assert.equal(abortPlugin.activeTasks.size, 0); assert.equal(abortPlugin.running.size, 0);
});
integrationTest('cancelling child synthesis restores the topic status and does not report a failure', async () => {
  const { repo, app } = fixture(), parent = await topicNote(repo, 'Synthesis parent');
  await repo.updateNote(parent.path, { status: 'completed', summary: 'Existing conclusion', detail: 'Existing knowledge' });
  const child = await topicNote(repo, 'Synthesis child');
  const mapPath = 'Agent Workspace/Topics/map-a/Map.md';
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [{ ...parent, status: 'completed' }, { ...child, parentId: parent.id }], viewport: { x: 0, y: 0, zoom: 1 } };
  await app.vault.create(mapPath, core.serializeMap(mapDoc));
  const controller = new AbortController(); let view, reported = '';
  const plugin = {
    repo, settings: { ...DEFAULT_SETTINGS }, running: new Set(), abortChartJobs: () => {}, addChartsAfterWrite: () => {}, activeTasks: new Map(),
    askModel: (_context, _model, _reasoning, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => { const error = new Error('cancelled'); error.name = 'AbortError'; reject(error); }, { once: true })),
    mutate: async work => work(), views: () => [view], recordFailure: (_context, error) => { reported = error.message; return error.message; }
  };
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
  view = new VisualAgentMapView({ app }, attachTopicRuns(plugin)); view.path = mapPath; view.map = mapDoc; view.render = () => {}; view.mapWrite.hydrate = async () => {};
  const pending = view.topicIntegration.integrateChildren(parent, { researchMode: 'local', researchDepth: 'normal', visualMode: 'off', referenceGroups: [], signal: controller.signal });
  await new Promise(resolve => setImmediate(resolve)); controller.abort(); await pending;
  const after = await repo.readNote(parent.path);
  assert.equal(after.status, 'completed'); assert.equal(after.summary, 'Existing conclusion'); assert.equal(after.detail, 'Existing knowledge');
  assert.equal(reported, ''); assert.equal(plugin.running.has(parent.path), false);
});
integrationTest('provider failure keeps its original AI log stage during node error writeback', async () => {
  const { repo, app } = fixture(), n = await topicNote(repo, 'Provider failure');
  await repo.updateNote(n.path, { prompt: 'Research' });
  const entry = { id: 'exchange-1', status: 'failed', error: '等待 AI 回覆：provider timeout' };
  const exchanges = { getEntries: () => [entry], failed: (_id, error) => { entry.error = error; } };
  let view;
  const plugin = { repo, settings: { ...DEFAULT_SETTINGS, aiExchangeLoggingEnabled: true }, exchanges, running: new Set(), abortChartJobs: () => {}, addChartsAfterWrite: () => {}, activeTasks: new Map(), pendingSuggestions: new Map(),
    askModel: async (_context, _model, _reasoning, _signal, onExchange) => { onExchange(entry.id); throw new Error('provider timeout'); },
    mutate: async work => work(), views: () => [view], recordFailure: (_context, error) => error.message };
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
  view = new VisualAgentMapView({ app }, attachTopicRuns(plugin)); view.path = 'Map.md'; view.map = map([n]); view.render = () => {}; view.mapWrite.hydrate = async () => {};
  const originalError = console.error; console.error = () => {};
  try { await startResearch(plugin, n, { map: view.map }); await new Promise(resolve => setTimeout(resolve, 20)); }
  finally { console.error = originalError; }
  assert.equal((await repo.readNote(n.path)).status, 'error');
  assert.equal(entry.error, '等待 AI 回覆：provider timeout');
});
integrationTest('shallow research with reply suggestions never touches the pending store, even one that would fail, and completes', async () => {
  const { repo, app } = fixture(), n = await topicNote(repo, 'Research result');
  await repo.updateNote(n.path, { prompt: 'Research' });
  const pending = new Map(); pending.flush = async () => { throw new Error('disk unavailable'); };
  let exchangeStatus = 'parsed', view, reported = '';
  const plugin = { repo, settings: { ...DEFAULT_SETTINGS, aiExchangeLoggingEnabled: true }, exchanges: { completed: () => { exchangeStatus = 'completed'; }, getEntries: () => [{ id: 'exchange-1', status: exchangeStatus }], failed: () => { exchangeStatus = 'failed'; } }, running: new Set(), abortChartJobs: () => {}, addChartsAfterWrite: () => {}, activeTasks: new Map(), pendingSuggestions: pending,
    askModel: async (_context, _model, _reasoning, _signal, onExchange) => { onExchange('exchange-1'); return { summary: 'Researched', detail: 'Result body', suggestions: [{ title: 'Proposal', task: 'Investigate', contribution: '' }], visualReferences: [] }; },
    mutate: async work => work(), views: () => [view], recordFailure: (_context, error) => { reported = error.message; return reported; } };
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
  view = new VisualAgentMapView({ app }, attachTopicRuns(plugin)); view.path = 'Map.md'; view.map = map([n]); view.render = () => {}; view.mapWrite.hydrate = async () => {};
  await startResearch(plugin, n, { map: view.map }); await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal((await repo.readNote(n.path)).status, 'completed');
  assert.equal((await repo.readNote(n.path)).summary, 'Researched');
  assert.equal(exchangeStatus, 'completed'); assert.equal(reported, ''); assert.equal(pending.has(n.path), false);
});
integrationTest('a completed but stale answer cannot overwrite an edited note', async () => {
  const { repo, app } = fixture(), n = await topicNote(repo, 'Stale');
  await repo.updateNote(n.path, { prompt: 'Research', detail: 'Original' });
  let finish; const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian }); let view;
  const plugin = {
    repo, settings: { ...DEFAULT_SETTINGS }, running: new Set(), abortChartJobs: () => {}, addChartsAfterWrite: () => {}, activeTasks: new Map(), pendingSuggestions: new Map(),
    askModel: (_context, _model, _reasoning, _signal, _exchange, accepted) => { accepted?.(); return new Promise(resolve => { finish = resolve; }); }, mutate: async work => work(), views: () => [view]
  };
  view = new VisualAgentMapView({ app }, attachTopicRuns(plugin)); view.path = 'Map.md'; view.map = map([n]); view.render = () => {}; view.mapWrite.hydrate = async () => {};
  await startResearch(plugin, n, { map: view.map });
  await repo.updateNote(n.path, { detail: 'User edit' });
  finish({ summary: 'Stale summary', detail: 'Stale detail', suggestions: [], visualReferences: [] });
  await new Promise(resolve => setTimeout(resolve, 20));
  const after = await repo.readNote(n.path);
  assert.equal(after.detail, 'User edit'); assert.equal(after.status, 'idea'); assert.notEqual(after.summary, 'Stale summary');
});
integrationTest('new child topics follow the resolved reasoning without activating legacy rules (MS-04)', async () => {
  const { repo, app, contents } = fixture(), parent = await topicNote(repo, 'Parent', 'a');
  await repo.updateNote(parent.path, { rules: 'Use official sources and tables.', reasoning: 'high' });
  const mapPath = 'Agent Workspace/Topics/map-a/Map.md';
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [parent], viewport: { x: 0, y: 0, zoom: 1 } };
  await app.vault.create(mapPath, core.serializeMap(mapDoc));
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
  const view = new VisualAgentMapView({ app }, attachTopicRuns({ repo, settings: { ...DEFAULT_SETTINGS }, rebuildDerivedData: async () => {} }));
  view.path = mapPath; view.map = mapDoc; view.render = () => {};
  await view.topicCreate.addNode(parent, 'Child');
  const child = (await repo.readMap(mapPath)).nodes.at(-1);
  assert.equal((await repo.readNote(child.path)).rules, '');
  assert.equal(contents.get(child.path).match(/^reasoning-level:/m), null, 'MS-04: an inherited child is created without reasoning-level');
  assert.equal((await repo.readNote(child.path)).reasoning, DEFAULT_SETTINGS.cliReasoning, 'MS-04: no manual ancestor, so the child follows the current reasoning');
  await repo.updateNote(parent.path, { model: 'own', modelSource: 'manual', reasoning: 'high' });
  const manualChild = (await repo.readMap(mapPath)).nodes.at(-1);
  assert.equal((await repo.readNote(manualChild.path, await repo.readMap(mapPath))).reasoning, 'high', 'MS-04: a manual parent with high gives its child high');
});
integrationTest('AI task timeout override reaches both providers with accurate non-Coffee timeout text', async () => {
  const { AiTaskService } = load('core/ai-task-service.ts');
  for (const model of ['gpt-6-luna', 'claude:sonnet']) {
    let seen;
    const runtime = { runTask: async (_p, _m, _e, _s, controls) => { seen = controls; return JSON.stringify({summary:'S',detail:'D',suggestions:[],visualReferences:[]}); } };
    const service = new AiTaskService({ pluginDirectory:()=>'/plugin', language:()=> 'en', defaultReasoning:()=> 'low', exchangeLoggingEnabled:()=>false, exchanges:()=>null, codexRuntime:()=>runtime, claudeRuntime:()=>runtime });
    const context = { title:'Goal', summary:'', rules:'', detail:'', task:'Write', ancestors:'', mode:'task', researchMode:'local', timeoutMs:600_000 };
    await service.askModel(context, model, 'low');
    assert.equal(seen.timeoutMs, 600_000);
    assert.match(seen.timeoutMessage, /10 minutes/);
    assert.ok(!seen.timeoutMessage.includes('Coffee'));
    await service.askModel({...context,timeoutMs:undefined}, model, 'low');
    assert.equal(seen.timeoutMs, undefined);
  }
});
integrationTest('A task timeout text follows the interface language while the prompt follows the content language', async () => {
  const { AiTaskService } = load('core/ai-task-service.ts');
  for (const [ui, content, pattern] of [['en', 'zh-TW', /exceeded 10 minutes/], ['zh-TW', 'en', /超過 10 分鐘/]]) {
    let seen;
    const runtime = { runTask: async (_p, _m, _e, _s, controls) => { seen = controls; return JSON.stringify({summary:'S',detail:'D',suggestions:[],visualReferences:[]}); } };
    const service = new AiTaskService({ pluginDirectory:()=>'/plugin', language:()=> ui, defaultReasoning:()=> 'low', exchangeLoggingEnabled:()=>false, exchanges:()=>null, codexRuntime:()=>runtime, claudeRuntime:()=>runtime });
    await service.askModel({ title:'Goal', summary:'', rules:'', detail:'', task:'Write', ancestors:'', mode:'task', researchMode:'local', timeoutMs:600_000, outputLanguage: content }, 'gpt-6-luna', 'low');
    assert.match(seen.timeoutMessage, pattern);
  }
});
test('summary truncation never leaves trailing whitespace and prefers a sentence boundary', () => {
  const { truncateSummary } = load('ai/result-utils.ts');
  const width = text => Array.from(text).reduce((sum, ch) => sum + (/[\u1100-\u115f\u2e80-\u303e\u3040-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u.test(ch) ? 1 : 0.5), 0);
  const spacedInput = `${'a'.repeat(159)} tail that continues past the limit`;
  assert.ok(width(spacedInput) > 80, 'the sample really exceeds the width limit');
  const spaced = truncateSummary(spacedInput);
  assert.notEqual(spaced, spacedInput, 'it is truncated');
  assert.equal(spaced, spaced.trimEnd()); assert.ok(Array.from(spaced).length <= 160); assert.ok(width(spaced) <= 80, `display width ${width(spaced)} <= 80`);
  const observed = truncateSummary('三個來源大致一致，公開版為 1.14.4（2026-10-05）；但 changelog 公開條目標為「1.14」，需注意 Catalyst 1.14.4 於 10/1 先行，且尚有標示差異，另外還有許多補充說明與後續追蹤事項需要再確認');
  assert.equal(observed, observed.trimEnd()); assert.ok(Array.from(observed).length <= 160); assert.ok(width(observed) <= 80, `display width ${width(observed)} <= 80`); assert.match(observed, /…$/);
  assert.equal(truncateSummary(`${'第一句完整結論'.repeat(7)}。${'後續補充說明'.repeat(15)}`), `${'第一句完整結論'.repeat(7)}。`);
  assert.equal(truncateSummary('  Short.  '), 'Short.');
  assert.equal(Array.from(truncateSummary('字'.repeat(200))).length, 80);
});
test('summary truncation measures display width: English keeps 100-150 chars, Chinese keeps 80', () => {
  const { truncateSummary } = load('ai/result-utils.ts');
  const english = `${'Reduce cognitive load by chunking '.repeat(4).trim()}.`; // ~135 chars
  assert.ok(english.length > 100 && english.length < 150);
  assert.equal(truncateSummary(english), english, 'English between 100 and 150 chars is kept whole');
  const sentence = 'Short sentence.';
  const long = `${sentence} ${'word '.repeat(60)}`; // > 160 chars
  const cut = truncateSummary(long);
  assert.ok(long.length > 160); assert.ok(cut.length <= 160); assert.match(cut, /…$|\.$/); assert.equal(cut, cut.trimEnd());
  const noStop = truncateSummary('word '.repeat(80));
  assert.ok(noStop.length <= 160 && noStop.length > 100); assert.match(noStop, /…$/);
  const chinese = `${'字'.repeat(79)}。`;
  assert.equal(truncateSummary(chinese), chinese, 'Chinese within 80 and ending a sentence is unchanged');
  assert.equal(Array.from(truncateSummary('字'.repeat(81))).length, 80);
  assert.equal(truncateSummary(`中文${'a'.repeat(200)}`).length <= 159, true);
});
integrationTest('task prompt uses the context template; no template keeps the Standard text', async () => {
  const { AiTaskService } = load('core/ai-task-service.ts');
  const templates = load('ai/detail-templates.ts');
  const teach = () => {
    const t = templates.copyTemplate(templates.standardTemplate('zh-TW'), '教學', 't1');
    t.sections[1] = { ...t.sections[1], name: '概念', aliases: ['關鍵知識', 'Key knowledge'] };
    t.sections.splice(2, 0, { id: 'ex', name: '範例', description: '', role: 'none', count: { mode: 'exact', n: 3 }, aliases: [] });
    t.sections = t.sections.filter(s => s.id !== 'tradeoffs');
    return t;
  };
  const prompts = [];
  const runtime = { runTask: async prompt => { prompts.push(prompt); return JSON.stringify({ summary: 'S', detail: 'D', suggestions: [], visualReferences: [] }); } };
  const service = new AiTaskService({ pluginDirectory: () => '/plugin', language: () => 'zh-TW', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false, exchanges: () => null, codexRuntime: () => runtime, claudeRuntime: () => runtime });
  const base = { title: 'Goal', summary: '', rules: '', detail: '', task: 'Write', ancestors: '', mode: 'task', researchMode: 'local', outputLanguage: 'zh-TW' };
  await service.askModel(base, 'gpt-6-luna', 'low');
  await service.askModel({ ...base, detailTemplate: teach() }, 'gpt-6-luna', 'low');
  assert.match(prompts[0], /### 核心結論, ### 背景與機制/);
  assert.match(prompts[0], /依序使用以下六個三級標題/);
  assert.match(prompts[1], /### 範例 必須剛好有 3 個項目/);
  assert.match(prompts[1], /6 個三級標題/);
  assert.doesNotMatch(prompts[1], /### 取捨與限制/);
});
const countFixture = () => {
  const { AiTaskService } = load('core/ai-task-service.ts');
  const templates = load('ai/detail-templates.ts');
  const template = templates.copyTemplate(templates.standardTemplate('zh-TW'), '教學', 't1');
  template.sections.splice(2, 0, { id: 'ex', name: '範例', description: '', role: 'none', count: { mode: 'exact', n: 3 }, aliases: [] });
  const detailWith = (items, extra = '') => `### 核心結論\n\n- a\n\n### 範例\n\n${Array.from({ length: items }, (_, i) => `- ${i + 1}`).join('\n')}${extra}`;
  const reply = detail => JSON.stringify({ summary: 'S', detail, suggestions: [], visualReferences: [] });
  const prompts = [];
  const run = async (replies, { signal, input } = {}) => {
    const queue = [...replies];
    const runtime = { runTask: async prompt => { prompts.push(prompt); const next = queue.shift(); if (next instanceof Error) throw next; if (typeof next === 'function') return next(); return next; } };
    const service = new AiTaskService({ pluginDirectory: () => '/plugin', language: () => 'zh-TW', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false, exchanges: () => null, codexRuntime: () => runtime, claudeRuntime: () => runtime });
    const base = { title: 'Goal', summary: '', rules: '', detail: '', task: 'Write', ancestors: '', mode: 'task', researchMode: 'local', outputLanguage: 'zh-TW', detailTemplate: template, ...input };
    return service.askModel(base, 'gpt-6-luna', 'low', signal);
  };
  return { prompts, run, reply, detailWith };
};
integrationTest('enforced count met on first reply: no repair request, no issues', async () => {
  const { prompts, run, reply, detailWith } = countFixture();
  const result = await run([reply(detailWith(3))]);
  assert.equal(prompts.length, 1);
  assert.deepEqual(plain(result.formatIssues), []);
});
integrationTest('enforced count unmet: one repair request with the issue, fixed reply wins', async () => {
  const { prompts, run, reply, detailWith } = countFixture();
  const first = detailWith(2);
  const result = await run([reply(first), reply(detailWith(3))]);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /### 範例/);
  assert.match(prompts[1], /要求剛好 3 個，實際 2 個/);
  assert.ok(prompts[1].includes('- 2'), 'repair prompt carries the first reply as the previous detail');
  assert.equal((result.detail.match(/^- \d$/gm) || []).length, 3);
  assert.match(result.detail, /- 3/);
  assert.deepEqual(plain(result.formatIssues), []);
});
integrationTest('enforced count still unmet after repair: second result kept, issues reported, no third call', async () => {
  const { prompts, run, reply, detailWith } = countFixture();
  const result = await run([reply(detailWith(2)), reply(detailWith(1)), reply(detailWith(3))]);
  assert.equal(prompts.length, 2);
  assert.deepEqual(plain(result.formatIssues), [{ section: '範例', mode: 'exact', n: 3, actual: 1 }]);
});
integrationTest('repair request failure keeps the first result and reports its issues', async () => {
  const { prompts, run, reply, detailWith } = countFixture();
  const result = await run([reply(detailWith(2)), new Error('boom')]);
  assert.equal(prompts.length, 2);
  assert.match(result.detail, /- 2/);
  assert.deepEqual(plain(result.formatIssues), [{ section: '範例', mode: 'exact', n: 3, actual: 2 }]);
});
integrationTest('abort during repair propagates as AbortError', async () => {
  const { run, reply, detailWith } = countFixture();
  const controller = new AbortController();
  const abort = () => { controller.abort(); const error = new Error('Aborted'); error.name = 'AbortError'; throw error; };
  await assert.rejects(run([reply(detailWith(2)), abort], { signal: controller.signal }), error => error.name === 'AbortError');
});
integrationTest('count repair keeps a source footnote whose definition the repair reply omitted', async () => {
  const { prompts, run, reply, detailWith } = countFixture();
  const first = `${detailWith(2).replace('- a', '- a[^1]')}\n\n### 證據與來源\n\n[^1]: [[來源.md]]`;
  const second = detailWith(3).replace('- a', '- a[^1]');
  const result = await run([reply(first), reply(second)]);
  assert.equal(prompts.length, 2);
  assert.match(result.detail, /\[\^1\]: \[\[來源\.md\]\]/);
  assert.deepEqual(plain(result.formatIssues), []);
});
const exchangeFixture = () => {
  const { AiTaskService } = load('core/ai-task-service.ts');
  const templates = load('ai/detail-templates.ts');
  const template = templates.copyTemplate(templates.standardTemplate('zh-TW'), '教學', 't1');
  template.sections.splice(2, 0, { id: 'ex', name: '範例', description: '', role: 'none', count: { mode: 'exact', n: 3 }, aliases: [] });
  const detail = n => `### 核心結論\n\n- a\n\n### 範例\n\n${Array.from({ length: n }, (_, i) => `- ${i + 1}`).join('\n')}`;
  const reply = n => JSON.stringify({ summary: 'S', detail: detail(n), suggestions: [], visualReferences: [] });
  const status = {}; const seen = [];
  const exchanges = {
    milestones: () => {}, begin: e => { status[e.id] = 'begun'; seen.push(e.id); }, sent: id => { status[id] = 'sent'; }, received: id => { status[id] = 'received'; },
    parsed: id => { status[id] = 'parsed'; }, completed: id => { status[id] = 'completed'; }, failed: id => { status[id] = 'failed'; }
  };
  const run = async (replies, signal) => {
    const queue = [...replies];
    const runtime = { runTask: async () => { const next = queue.shift(); return typeof next === 'function' ? next() : next; } };
    const service = new AiTaskService({ pluginDirectory: () => '/plugin', language: () => 'zh-TW', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => true, exchanges: () => exchanges, codexRuntime: () => runtime, claudeRuntime: () => runtime });
    let last = '';
    const base = { title: 'Goal', summary: '', rules: '', detail: '', task: 'Write', ancestors: '', mode: 'task', researchMode: 'local', outputLanguage: 'zh-TW', detailTemplate: template };
    const promise = service.askModel(base, 'gpt-6-luna', 'low', signal, id => { last = id; });
    return { promise, last: () => last };
  };
  return { run, reply, status, seen };
};
integrationTest('count repair leaves no exchange in the parsed state when the repair succeeds', async () => {
  const { run, reply, status, seen } = exchangeFixture();
  const { promise, last } = await run([reply(2), reply(3)]);
  await promise;
  assert.equal(seen.length, 2);
  assert.equal(status[seen[0]], 'completed');
  assert.equal(status[seen[1]], 'parsed');
  assert.equal(last(), seen[1]);
});
integrationTest('abort during count repair does not turn the first exchange into a failure', async () => {
  const { run, reply, status, seen } = exchangeFixture();
  const controller = new AbortController();
  const abort = () => { controller.abort(); const error = new Error('Aborted'); error.name = 'AbortError'; throw error; };
  const { promise } = await run([reply(2), abort], controller.signal);
  await assert.rejects(promise, error => error.name === 'AbortError');
  assert.equal(status[seen[0]], 'completed');
  assert.equal(status[seen[1]], 'failed');
});
integrationTest('count repair takes only the detail: first summary, suggestions and visual references survive', async () => {
  const { prompts, run, detailWith } = countFixture();
  const visual = { title: 'Pic', imageUrl: 'https://example.com/pic.jpg', sourceUrl: 'https://example.com/page', description: 'd', palette: [], formula: '' };
  const first = JSON.stringify({ summary: 'First summary', detail: detailWith(2), suggestions: [{ title: 'Keep me', task: 'Do it', contribution: '' }], visualReferences: [visual] });
  const repair = JSON.stringify({ summary: 'Repair summary', detail: detailWith(3), suggestions: [], visualReferences: [] });
  const result = await run([first, repair]);
  assert.equal(prompts.length, 2);
  assert.match(result.detail, /- 3/);
  assert.equal(result.summary, 'First summary');
  assert.deepEqual(plain(result.suggestions.map(s => s.title)), ['Keep me']);
  assert.deepEqual(plain(result.visualReferences.map(v => v.imageUrl)), ['https://example.com/pic.jpg']);
  assert.deepEqual(plain(result.formatIssues), []);
});

// ---- Segment B: observed main call, first-event watchdog and user re-send (fake clock, fake runtime) ----
function fakeClock() {
  const clock = { time: 0, timers: new Map(), next: 1 };
  clock.now = () => clock.time;
  clock.setTimeout = (callback, ms) => { const id = clock.next++; clock.timers.set(id, { at: clock.time + ms, callback }); return id; };
  clock.clearTimeout = id => { clock.timers.delete(id); };
  clock.advance = ms => {
    const target = clock.time + ms;
    for (;;) {
      const due = [...clock.timers.entries()].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      clock.timers.delete(due[0]); clock.time = due[1].at; due[1].callback();
    }
    clock.time = target;
  };
  return clock;
}
function observedHarness({ attempts, logging = true } = {}) {
  const { AiTaskService } = load('core/ai-task-service.ts');
  const clock = fakeClock();
  const calls = [];
  const events = [];
  const entries = new Map();
  const exchanges = {
    begin: entry => entries.set(entry.id, { ...entry, status: 'preparing' }),
    sent: id => { entries.get(id).status = 'sent'; }, received: id => { entries.get(id).status = 'received'; },
    parsed: id => { entries.get(id).status = 'parsed'; }, completed: id => { entries.get(id).status = 'completed'; },
    failed: (id, error) => { Object.assign(entries.get(id), { status: 'failed', error }); },
    milestones: (id, data) => { entries.get(id).milestones = JSON.parse(JSON.stringify(data)); }
  };
  const answer = JSON.stringify({ summary: 'Synthetic summary', detail: 'Synthetic detail', suggestions: [], visualReferences: [] });
  const service = new AiTaskService({
    pluginDirectory: () => '/plugin', language: () => 'en', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => logging, exchanges: () => exchanges, clock,
    codexRuntime: () => { throw new Error('unexpected provider'); },
    claudeRuntime: () => ({ runTask: (prompt, model, effort, schema, controls) => { const call = { prompt, controls, number: calls.length + 1 }; calls.push(call); return attempts(call); } })
  });
  const observer = {
    onAttempt: (id, number) => events.push(['attempt', number]), onStage: (id, stage, query) => events.push(['stage', stage, query]),
    onPreview: (id, fields) => events.push(['preview', fields]), onSlow: (id, slow, resend) => { events.push(['slow', slow]); observer.resend = resend; }
  };
  const context = { title: 'Synthetic topic', summary: '', rules: '', detail: '', task: 'Research the synthetic topic', ancestors: '', mode: 'task', researchMode: 'local', researchDepth: 'fast', visualMode: 'off' };
  const ask = (signal, accepted) => service.askModel(context, 'claude:sonnet', 'low', signal, undefined, accepted, undefined, observer);
  const waitFor = async predicate => { for (let i = 0; i < 200 && !predicate(); i++) await new Promise(resolve => setImmediate(resolve)); assert.ok(predicate(), 'condition reached'); };
  return { clock, calls, events, entries, observer, ask, answer, waitFor, service, context };
}
const abortOn = (signal, ignore = false) => new Promise((resolve, reject) => { if (!ignore) signal.addEventListener('abort', () => reject(Object.assign(new Error('cancelled'), { name: 'AbortError' }))); });

test('W2: synthesize and merge are observed on the main request only; reference extraction (when the sources do not fit one batch) is not', async () => {
  const { AiTaskService } = load('core/ai-task-service.ts');
  const reply = JSON.stringify({ summary: 'S', detail: 'D', suggestions: [], visualReferences: [] });
  const run = async (mode, delivery, content) => {
    const calls = [];
    const service = new AiTaskService({ pluginDirectory: () => '/plugin', language: () => 'en', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false, exchanges: () => null, codexRuntime: () => { throw new Error('x'); },
      claudeRuntime: () => ({ runTask: async (prompt, _m, _e, _s, controls) => { calls.push({ prompt, stream: controls.stream }); controls.onStreamMode?.('stream-json'); controls.onAccepted?.(); return reply; } }) });
    const attempts = [];
    const context = { title: 'T', summary: '', rules: '', detail: '', task: 'Combine', ancestors: '', mode, researchMode: 'local', researchDepth: 'normal', visualMode: 'off', ...(delivery ? { referenceDelivery: delivery } : {}), referenceGroups: [{ id: 'g', name: 'Sources', location: 'Map.md', documents: [{ path: 'A.md', content }, { path: 'B.md', content: 'second' }] }] };
    await service.askModel(context, 'claude:sonnet', 'low', undefined, undefined, undefined, undefined, { onAttempt: id => attempts.push(id) });
    return { calls, attempts };
  };
  for (const mode of ['synthesize', 'merge']) {
    const direct = await run(mode, 'direct', 'short');
    assert.equal(direct.calls.length, 1, `${mode}: one request`); assert.equal(direct.calls[0].stream, true, `${mode}: the one request streams`); assert.equal(direct.attempts.length, 1);
    // Direct is decided by the full request against the 48k-token budget (192k characters), not the 160k batch size.
    const extracted = await run(mode, 'direct', 'x'.repeat(200_001));
    assert.ok(extracted.calls.length >= 2, `${mode}: over-budget sources are extracted first`);
    assert.deepEqual(extracted.calls.slice(0, -1).map(call => call.stream), extracted.calls.slice(0, -1).map(() => undefined), `${mode}: extraction is not observed`);
    assert.equal(extracted.calls.at(-1).stream, true, `${mode}: the main request streams`); assert.equal(extracted.attempts.length, 1);
  }
  const old = await run('synthesize', undefined, 'short');
  assert.equal(old.calls.length, 2, 'without the direct flag a synthesis still extracts first'); assert.equal(old.calls[0].stream, undefined); assert.equal(old.calls[1].stream, true);
});
test('merge supplement over budget (ticket 03): only the map sources are condensed, the merged card text is never in an extraction request, and the count is bounded', async () => {
  const { AiTaskService } = load('core/ai-task-service.ts');
  const reply = JSON.stringify({ summary: 'S', detail: 'D', suggestions: [], visualReferences: [] });
  const calls = [];
  const service = new AiTaskService({ pluginDirectory: () => '/plugin', language: () => 'en', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false, exchanges: () => null, codexRuntime: () => { throw new Error('x'); },
    claudeRuntime: () => ({ runTask: async prompt => { calls.push(prompt); return reply; } }) });
  const documents = [100_000, 100_000].map((size, index) => ({ path: `Policy/p${index}.md`, content: `SOURCE_SENTINEL_${index} ${'x'.repeat(size)}` }));
  await service.askModel({ title: 'T', summary: 'CARD_SUMMARY', rules: '', detail: 'CARD_TEXT 不得公開客戶資料', task: 'supplement', ancestors: '', mode: 'merge', researchMode: 'local', researchDepth: 'normal', visualMode: 'off', referenceDelivery: 'direct', referenceGroups: [{ id: 'g', name: 'Sources', location: 'Map.md', documents }] }, 'claude:sonnet', 'low');
  assert.ok(calls.length >= 3 && calls.length <= 16, `extraction batches, then the main request (${calls.length} requests)`);
  const extraction = calls.slice(0, -1), main = calls.at(-1);
  for (const prompt of extraction) { assert.match(prompt, /Extract relevant facts/); assert.doesNotMatch(prompt, /CARD_TEXT|CARD_SUMMARY|不得公開客戶資料/, 'the cards are not part of any extraction'); }
  assert.match(main, /CARD_TEXT 不得公開客戶資料/, 'the card text reaches the main request whole');
  assert.doesNotMatch(main, /SOURCE_SENTINEL_0 x{1000}/, 'the sources arrive condensed, not whole');
  // The same sources that fit one request are sent as they are, with no extraction.
  calls.length = 0;
  await service.askModel({ title: 'T', summary: '', rules: '', detail: 'CARD_TEXT', task: 'supplement', ancestors: '', mode: 'merge', researchMode: 'local', researchDepth: 'normal', visualMode: 'off', referenceDelivery: 'direct', referenceGroups: [{ id: 'g', name: 'Sources', location: 'Map.md', documents: [{ path: 'a.md', content: 'SOURCE_SENTINEL_SMALL' }] }] }, 'claude:sonnet', 'low');
  assert.equal(calls.length, 1); assert.match(calls[0], /SOURCE_SENTINEL_SMALL/);
});
test('research with sources: one request holds the original text when it fits one batch, or for Claude while the whole request fits the Claude limit; over that it is still extracted; the source budget is 48k tokens', async () => {
  const { AiTaskService } = load('core/ai-task-service.ts');
  const reply = JSON.stringify({ summary: 'S', detail: 'D', suggestions: [], visualReferences: [] });
  const run = async (sizes, sourceContext) => {
    const calls = [];
    const service = new AiTaskService({ pluginDirectory: () => '/plugin', language: () => 'en', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false, exchanges: () => null, codexRuntime: () => { throw new Error('x'); },
      claudeRuntime: () => ({ runTask: async prompt => { calls.push(prompt); return reply; } }) });
    const documents = sizes.map((size, index) => ({ path: `Notes/n${index}.md`, content: `SENTINEL_${index} ${'x'.repeat(size)}` }));
    await service.askModel({ title: 'T', summary: '', rules: '', detail: '', task: 'Research it', ancestors: '', mode: 'task', researchMode: 'local', researchDepth: 'normal', visualMode: 'off', referenceDelivery: 'direct', ...(sourceContext ? { sourceContext } : {}), referenceGroups: [{ id: 'g', name: 'Sources', location: 'Map.md', documents }] }, 'claude:sonnet', 'low');
    return calls;
  };
  const fit = await run(Array(8).fill(16_000));
  assert.equal(fit.length, 1, 'one main request only');
  assert.doesNotMatch(fit[0], /Extract relevant facts/);
  for (let index = 0; index < 8; index++) assert.match(fit[0], new RegExp(`SENTINEL_${index} `));
  assert.match(fit[0], /Source registry/);
  const whole = await run([100_000, 100_000]);
  assert.equal(whole.length, 1, 'Claude, one research card: over the usual budget but within the Claude limit, the documents go whole');
  assert.match(whole[0], /SENTINEL_1 /);
  const over = await run([250_000, 250_000]);
  assert.ok(over.length >= 3, 'over the Claude limit: the batches are extracted, then the main request');
  assert.match(over[0], /Extract relevant facts/);
  await run([1_000], 'y'.repeat(180_000));
  await assert.rejects(run([1_000], 'y'.repeat(192_004)), /budget|exceed/i);
});
test('S3: 20 s without a model event shows the slow notice; re-send replaces the attempt with the same prompt and nothing from the old one counts', async () => {
  const h = observedHarness({ attempts: call => {
    call.controls.onStreamMode?.('stream-json'); call.controls.onAccepted();
    if (call.number === 1) return abortOn(call.controls.signal);
    call.controls.onFirstEvent(); call.controls.onStage('writing'); call.controls.onStructuredDelta({ summary: 'Syn', summaryComplete: false, detailComplete: false });
    return Promise.resolve(h.answer);
  } });
  let accepted = 0;
  const done = h.ask(undefined, () => { accepted++; });
  await h.waitFor(() => h.calls.length === 1);
  assert.equal(h.calls[0].controls.stream, true, 'an observed call asks for stream mode');
  h.clock.advance(19_999); assert.deepEqual(h.events.filter(e => e[0] === 'slow'), [], 'not before 20 s');
  h.clock.advance(1); assert.deepEqual(h.events.filter(e => e[0] === 'slow'), [['slow', true]]);
  const first = h.calls[0];
  h.observer.resend();
  const result = await done;
  assert.equal(result.summary, 'Synthetic summary');
  assert.equal(h.calls.length, 2); assert.equal(h.calls[1].prompt, first.prompt, 'the same prompt is sent again');
  assert.ok(first.controls.signal.aborted && !h.calls[1].controls.signal.aborted);
  assert.deepEqual(h.events.filter(e => e[0] === 'attempt'), [['attempt', 1], ['attempt', 2]]);
  assert.ok(accepted >= 1);
  // A late event from the replaced attempt reaches nobody.
  const before = h.events.length;
  first.controls.onStage('searching', 'late'); first.controls.onStructuredDelta({ summary: 'OLD' }); first.controls.onFirstEvent();
  assert.equal(h.events.length, before);
  const [one, two] = [...h.entries.values()];
  assert.equal(one.status, 'failed'); assert.match(one.error, /Resent by the user|使用者重新送出/);
  assert.equal(one.milestones.resentAs, two.id); assert.ok(one.milestones.slowShownAt); assert.ok(one.milestones.acceptedAt);
  assert.equal(two.milestones.resendOf, one.id); assert.equal(two.milestones.resentAs, undefined); assert.ok(two.milestones.firstEventAt);
  assert.notEqual(two.status, 'failed');
  // The new attempt's timer is its own: nothing fires once the first event arrived.
  h.clock.advance(60_000); assert.equal(h.events.filter(e => e[0] === 'slow').length, 1);
});

test('S3: the first event cancels the notice, and a notice already shown disappears when the event arrives', async () => {
  let release;
  const h = observedHarness({ attempts: call => { call.controls.onStreamMode?.('stream-json'); call.controls.onAccepted(); return new Promise(resolve => { release = () => resolve(h.answer); call.release = release; }); } });
  const done = h.ask();
  await h.waitFor(() => h.calls.length === 1);
  h.clock.advance(10_000); h.calls[0].controls.onFirstEvent(); h.clock.advance(60_000);
  assert.deepEqual(h.events.filter(e => e[0] === 'slow'), [], 'an early first event means no notice');
  release(); await done;
  const slow = observedHarness({ attempts: call => { call.controls.onStreamMode?.('stream-json'); call.controls.onAccepted(); return new Promise(resolve => { call.release = () => resolve(slow.answer); }); } });
  const second = slow.ask(); await slow.waitFor(() => slow.calls.length === 1);
  slow.clock.advance(20_000); slow.calls[0].controls.onStage('searching', 'q');
  assert.deepEqual(slow.events.filter(e => e[0] === 'slow'), [['slow', true], ['slow', false]]);
  assert.deepEqual(slow.events.filter(e => e[0] === 'stage'), [['stage', 'searching', 'q']]);
  slow.calls[0].release(); await second;
  assert.equal([...slow.entries.values()][0].milestones.slowShownAt !== undefined, true);
});

test('S3: json mode has no model events to wait for, so no notice is raised', async () => {
  const h = observedHarness({ attempts: call => { call.controls.onStreamMode?.('json'); call.controls.onAccepted(); return new Promise(resolve => { call.release = () => resolve(h.answer); }); } });
  const done = h.ask(); await h.waitFor(() => h.calls.length === 1);
  h.clock.advance(120_000); assert.deepEqual(h.events.filter(e => e[0] === 'slow'), []);
  h.calls[0].release(); await done;
});

test('S3: Stop wins over re-send, also when both happen together; the old exchange is not resent', async () => {
  const h = observedHarness({ attempts: call => { call.controls.onStreamMode?.('stream-json'); call.controls.onAccepted(); return abortOn(call.controls.signal); } });
  const stop = new AbortController();
  const done = h.ask(stop.signal);
  const outcome = done.then(() => 'resolved', error => error.name);
  await h.waitFor(() => h.calls.length === 1);
  h.clock.advance(20_000);
  h.observer.resend(); stop.abort();
  assert.equal(await outcome, 'AbortError');
  assert.equal(h.calls.length, 1, 'no attempt starts after Stop');
  const later = observedHarness({ attempts: call => { call.controls.onStreamMode?.('stream-json'); call.controls.onAccepted(); return abortOn(call.controls.signal); } });
  const stopLater = new AbortController(); const doneLater = later.ask(stopLater.signal); const outcomeLater = doneLater.then(() => 'resolved', error => error.name);
  await later.waitFor(() => later.calls.length === 1); later.clock.advance(20_000);
  stopLater.abort(); later.observer.resend();
  assert.equal(await outcomeLater, 'AbortError'); assert.equal(later.calls.length, 1);
});

test('S3: a runtime that ignores the abort cannot hold up the re-send, and its late result is discarded', async () => {
  const h = observedHarness({ attempts: call => {
    call.controls.onStreamMode?.('stream-json'); call.controls.onAccepted();
    if (call.number === 1) return new Promise(resolve => { call.late = () => resolve(JSON.stringify({ summary: 'OLD', detail: 'OLD', suggestions: [], visualReferences: [] })); });
    return Promise.resolve(h.answer);
  } });
  const done = h.ask(); await h.waitFor(() => h.calls.length === 1);
  h.clock.advance(20_000); h.observer.resend();
  assert.equal((await done).summary, 'Synthetic summary');
  const firstId = [...h.entries.keys()][0];
  assert.equal(h.entries.get(firstId).status, 'failed', 'the replaced attempt is marked failed');
  h.calls[0].late();
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.entries.get(firstId).status, 'failed', 'its late reply does not flip the entry back to received');
  assert.match(h.entries.get(firstId).error, /./);
});

test('S3: there is no automatic re-send and only the main call is observed', async () => {
  const h = observedHarness({ attempts: call => { call.controls.onStreamMode?.('stream-json'); call.controls.onAccepted(); return new Promise(resolve => { call.release = () => resolve(h.answer); }); } });
  const done = h.ask(); await h.waitFor(() => h.calls.length === 1);
  h.clock.advance(10 * 60_000);
  assert.equal(h.calls.length, 1, 'waiting never sends again by itself');
  h.calls[0].release(); await done;
  // A call without an observer is a plain call: no stream request, no accepted wrapper needed.
  const { AiTaskService } = load('core/ai-task-service.ts'); let controls;
  const plain = new AiTaskService({ pluginDirectory: () => '/plugin', language: () => 'en', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false, exchanges: () => null, codexRuntime: () => { throw new Error('x'); }, claudeRuntime: () => ({ runTask: async (_p, _m, _e, _s, c) => { controls = c; return h.answer; } }) });
  await plain.askModel({ title: 'T', summary: '', rules: '', detail: '', task: 'Research', ancestors: '', mode: 'task', researchMode: 'local', researchDepth: 'fast', visualMode: 'off' }, 'claude:sonnet', 'low');
  assert.equal(controls.stream, undefined);
});

// ---- Topic chat steer: user additions into a running request (P1 plumbing) ----------------------------------------------------
const steerReply = () => JSON.stringify({ summary: 'Synthetic summary', detail: 'Synthetic detail', suggestions: [], visualReferences: [] });
function steerFake() {
  const log = [];
  return { log, last: null, bind(send) { log.push(['bind', send ? 'fn' : null]); if (send) this.last = send; }, live(on) { log.push(['live', on]); } };
}

test('steer: an attempt the user replaced takes no addition and nothing reaches its process', async () => {
  const { renderTaskSteer } = load('core/steps/task-steer/steer.ts', { obsidian });
  const written = [];
  const senders = new Map();
  const h = observedHarness({ attempts: call => {
    call.controls.onStreamMode?.('stream-json'); call.controls.onAccepted();
    call.controls.onSteer?.(async text => { written.push([call.number, text]); });
    if (call.number === 1) return abortOn(call.controls.signal);
    return new Promise(resolve => { release2 = () => resolve(h.answer); });
  } });
  let release2;
  const offers = [];
  h.observer.onSteer = (id, send) => { offers.push(id); senders.set(h.calls.length, send); };
  const done = h.ask();
  await h.waitFor(() => h.calls.length === 1);
  await senders.get(1)('first');
  assert.deepEqual(written, [[1, renderTaskSteer('first')]], 'a live attempt writes the wrapped text');
  h.clock.advance(20_000); h.observer.resend();
  await h.waitFor(() => h.calls.length === 2);
  await assert.rejects(senders.get(1)('late'), error => error.name === 'AbortError');
  assert.deepEqual(written.map(entry => entry[0]), [1], 'the replaced attempt wrote nothing more');
  await senders.get(2)('again');
  assert.deepEqual(written.map(entry => entry[0]), [1, 2]);
  release2();
  await done;
  // The replacement did not cancel the task; once the task is over its attempt takes nothing either.
  await assert.rejects(senders.get(2)('after the end'), error => error.name === 'AbortError');
  assert.deepEqual(written.map(entry => entry[0]), [1, 2], 'an ended attempt wrote nothing more');
  // A hook the old attempt calls after the replacement is not offered to the observer.
  const offered = offers.length;
  h.calls[0].controls.onSteer(async () => {});
  assert.equal(offers.length, offered);
});

test('steer: every new attempt binds again through steerObserver, and a json run is marked not live', async () => {
  const { steerObserver } = load('ai/research-observer.ts');
  const fake = steerFake();
  const written = [];
  const h = observedHarness({ attempts: call => {
    call.controls.onStreamMode?.('stream-json'); call.controls.onAccepted();
    call.controls.onSteer?.(async text => { written.push([call.number, text]); });
    return call.number === 1 ? abortOn(call.controls.signal) : new Promise(resolve => { release2 = () => resolve(h.answer); });
  } });
  let release2;
  const base = h.observer;
  const wrapped = steerObserver(base, fake);
  const done = h.service.askModel(h.context, 'claude:sonnet', 'low', undefined, undefined, undefined, undefined, wrapped);
  await h.waitFor(() => fake.log.some(e => e[0] === 'bind' && e[1]));
  await fake.last('one');
  h.clock.advance(20_000); base.resend();
  await h.waitFor(() => fake.log.filter(e => e[0] === 'bind' && e[1]).length === 2);
  assert.deepEqual(fake.log, [['bind', null], ['bind', 'fn'], ['bind', null], ['bind', 'fn']], 'each attempt clears, then binds its own handler');
  await fake.last('two');
  release2();
  await done;
  assert.deepEqual(written.map(entry => entry[0]), [1, 2], 'one addition per attempt, each to its own process');
  assert.ok(!fake.log.some(e => e[0] === 'live'), 'stream-json stays live');
  // json mode: the steer hook is never offered by the runtime, and the run is marked not live.
  const json = steerFake();
  const jsonObserver = steerObserver({}, json);
  jsonObserver.onAttempt('a1', 1); jsonObserver.onStreamMode('a1', 'json');
  jsonObserver.onAttempt('a2', 2); jsonObserver.onStreamMode('a1', 'json-fallback');
  assert.deepEqual(json.log, [['bind', null], ['live', false], ['bind', null]], 'only the current attempt decides');
});

test('steer: no onSteer on the observer means no onSteer control; count repair and chart never carry one', async () => {
  const { AiTaskService } = load('core/ai-task-service.ts');
  const seen = [];
  const reply = steerReply();
  const make = () => new AiTaskService({ pluginDirectory: () => '/plugin', language: () => 'en', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false, exchanges: () => null, diagramsEnabled: () => true,
    codexRuntime: () => { throw new Error('x'); }, claudeRuntime: () => ({ runTask: async (prompt, _m, _e, _s, controls) => { seen.push({ prompt, controls }); controls.onStreamMode?.('stream-json'); controls.onAccepted?.(); controls.onSteer?.(async () => {}); return reply; } }) });
  const context = { title: 'T', summary: '', rules: '', detail: '', task: 'Research', ancestors: '', mode: 'task', researchMode: 'local', researchDepth: 'fast', visualMode: 'off' };
  const events = [];
  const withSteer = { onAttempt: () => events.push('attempt'), onSteer: () => events.push('steer'), onStreamMode: (id, mode) => events.push(mode) };
  await make().askModel(context, 'claude:sonnet', 'low', undefined, undefined, undefined, undefined, { onAttempt: () => {} });
  assert.equal(seen.at(-1).controls.onSteer, undefined, 'an observer without onSteer leaves the request as it was');
  await make().askModel(context, 'claude:sonnet', 'low', undefined, undefined, undefined, undefined, withSteer);
  assert.equal(typeof seen.at(-1).controls.onSteer, 'function', 'an observer with onSteer opens the hook');
  assert.deepEqual(events, ['attempt', 'stream-json', 'steer'], 'the hook is offered while the attempt runs');
  // A hook an ended attempt reports late is not offered to the observer.
  seen.at(-1).controls.onSteer(async () => {});
  assert.deepEqual(events, ['attempt', 'stream-json', 'steer']);
  // Count repair is a plain call even when an observer is given.
  seen.length = 0; events.length = 0;
  await make().askModel({ ...context, countRepair: true }, 'claude:sonnet', 'low', undefined, undefined, undefined, undefined, withSteer);
  assert.equal(seen.length, 1); assert.equal(seen[0].controls.onSteer, undefined); assert.equal(seen[0].controls.stream, undefined); assert.deepEqual(events, []);
  // The chart step has no observer at all.
  seen.length = 0;
  await make().chartDetail({ input: { ...context, addCharts: true }, detail: '### Core\n\nText', model: 'claude:sonnet' }).catch(() => undefined);
  assert.ok(seen.length >= 1, 'the chart call ran'); assert.equal(seen[0].controls.onSteer, undefined); assert.equal(seen[0].controls.stream, undefined);
});

test('steer: outline generation on Codex binds per attempt and renders the neutral template; on Claude it is marked not live', async () => {
  const { OutlineGenerationService } = load('core/outline-generation-service.ts', { obsidian });
  const { renderTaskSteer } = load('core/steps/task-steer/steer.ts', { obsidian });
  const good = '# Root\n> About root.\n## A\n> About A.\n';
  const bad = '# Root\n## A\n> About A.\n';
  const request = model => ({ topic: 'Sleep', presetText: 'Make a tree for {research topic}.', language: 'en', model, reasoning: 'low' });
  const makeSteer = () => { const log = []; return { log, handler: null, bind(send) { log.push(['bind', send ? 'fn' : null]); this.handler = send; }, live(on) { log.push(['live', on]); } }; };
  // Codex: attempt 1 has a heading without a summary, so a second call follows; each call binds its own handler.
  const codex = makeSteer(); const sent = []; const hooksSeen = [];
  let call = 0, firstHandler;
  const run = async (_request, _signal, _prepared, _json, hooks) => {
    call++; hooksSeen.push(hooks);
    hooks.onSteer(async text => { sent.push([call, text]); });
    if (call === 1) { firstHandler = codex.handler; await codex.handler('during one'); return bad; }
    await assert.rejects(firstHandler('late from one'), error => error.name === 'OutlineGenerateError' && error.code === 'stopped');
    await codex.handler('during two');
    return good;
  };
  const result = await new OutlineGenerationService(run).generate(request('gpt-6-luna'), new AbortController().signal, codex);
  assert.equal(result.nodes.length, 2);
  assert.deepEqual(codex.log, [['bind', null], ['bind', 'fn'], ['bind', null], ['bind', 'fn']], 'the retry binds again');
  assert.deepEqual(sent, [[1, renderTaskSteer('during one')], [2, renderTaskSteer('during two')]], 'each attempt took its own addition once');
  // A hook that fires late from attempt 1 does not bind over attempt 2, and its handler no longer sends.
  const staleLog = codex.log.length; hooksSeen[0].onSteer(async () => { sent.push(['stale']); });
  assert.equal(codex.log.length, staleLog); assert.equal(sent.length, 2);
  // A stopped call: the handler throws and sends nothing.
  const stop = new AbortController(); const stopped = makeSteer(); let handler;
  await assert.rejects(new OutlineGenerationService(async (_r, signal, _p, _j, hooks) => { hooks.onSteer(async text => { sent.push(['after stop', text]); }); handler = stopped.handler; stop.abort(); await assert.rejects(handler('x')); throw new Error('stopped'); }).generate(request('gpt-6-luna'), stop.signal, stopped));
  assert.ok(!sent.some(entry => entry[0] === 'after stop'));
  // Claude: live(false) once, no hook, no bind.
  const claude = makeSteer(); let claudeHooks = 'unset';
  await new OutlineGenerationService(async (_r, _s, _p, _j, hooks) => { claudeHooks = hooks; return good; }).generate(request('claude:sonnet'), new AbortController().signal, claude);
  assert.deepEqual(claude.log, [['live', false]]); assert.equal(claudeHooks, undefined);
  // No steer: the runner gets no hooks at all (nothing changes for the other callers).
  let plainHooks = 'unset';
  await new OutlineGenerationService(async (_r, _s, _p, _j, hooks) => { plainHooks = hooks; return good; }).generate(request('gpt-6-luna'), new AbortController().signal);
  assert.equal(plainHooks, undefined);
});

// ---- AI mode Quick / Standard (D-2026-10-228..233, 239..248) --------------------------------------------------------
const quickBase = { title: 'Topic T', summary: 'Summary S', rules: '', detail: 'Detail D', task: 'Research the topic', ancestors: '', sourceContext: 'Source [S1]: a fact', mode: 'task', researchMode: 'local', researchDepth: 'normal', visualMode: 'off' };
const QUICK_MARKERS = { en: 'Model knowledge is insufficient', 'zh-TW': '模型知識不足', 'zh-CN': '模型知识不足' };
const promptOf = (context, language) => load('core/steps/task/render.ts', { obsidian }).generalTaskPrompt({ ...context, outputLanguage: language }, language, 'codex');
integrationTest('Quick prompt: the Quick source-safety and knowledge texts replace the local-research text; no web policy and no LOCAL_FIRST; the marker sentence is quoted in each language', () => {
  for (const language of ['en', 'zh-TW', 'zh-CN']) {
    const standard = promptOf({ ...quickBase, researchMode: 'research' }, language);
    const local = promptOf(quickBase, language);
    const quick = promptOf({ ...quickBase, mapAiMode: 'quick' }, language);
    assert.notEqual(quick, local); assert.notEqual(quick, standard);
    assert.ok(quick.includes(QUICK_MARKERS[language]), `${language}: the fixed marker sentence is in the Quick prompt`);
    assert.equal(local.includes(QUICK_MARKERS[language]), false, 'the old local text does not carry it');
    const t = load('i18n.ts').translate;
    assert.ok(local.includes(t(language, 'research.local')) && !quick.includes(t(language, 'research.local')), 'research.local is replaced');
    assert.equal(quick.includes(t(language, 'research.web')), false, 'no web policy');
    assert.equal(quick.includes(load('core/steps/_shared/fragments.ts').inLanguage(load('core/steps/_shared/fragments.ts').LOCAL_FIRST, language)), false, 'no LOCAL_FIRST');
    assert.ok(quick.includes('[S#]') || quick.includes('[S'), 'provided sources keep their [S#] markers');
  }
  // Standard is the current research text, byte for byte, whether or not the context says so.
  assert.equal(promptOf({ ...quickBase, researchMode: 'research', mapAiMode: 'standard' }, 'en'), promptOf({ ...quickBase, researchMode: 'research' }, 'en'));
  // Quick with a fast depth keeps the depth sentence and swaps only the knowledge text.
  const fast = promptOf({ ...quickBase, mapAiMode: 'quick', researchDepth: 'fast' }, 'en');
  assert.ok(fast.includes(load('i18n.ts').translate('en', 'research.fast'))); assert.equal(fast.includes(load('i18n.ts').translate('en', 'research.normal')), false);
});
integrationTest('Quick prompt guards: a helper request, a count repair or an intermediate extraction keeps the original source-safety and local-research text even with mapAiMode quick', () => {
  const cases = {
    synthesize: { mode: 'synthesize' }, merge: { mode: 'merge' }, decompose: { mode: 'decompose' },
    countRepair: { countRepair: true }, intermediateDetail: { intermediateDetail: true }
  };
  for (const [name, patch] of Object.entries(cases)) for (const language of ['en', 'zh-TW']) {
    const context = { ...quickBase, ...patch };
    assert.equal(promptOf({ ...context, mapAiMode: 'quick' }, language), promptOf(context, language), `${name}/${language}: unchanged by mapAiMode`);
    assert.equal(promptOf({ ...context, mapAiMode: 'quick' }, language).includes(QUICK_MARKERS[language]), false, `${name}/${language}: no Quick text`);
  }
  // F2: the ROLE text is the original byte for byte whenever the prompt is not Quick; only a Quick task gets ROLE_QUICK.
  {
    const fr = load('core/steps/_shared/fragments.ts');
    for (const language of ['en', 'zh-TW', 'zh-CN']) {
      const role = fr.inLanguage(fr.ROLE, language), roleQuick = fr.inLanguage(fr.ROLE_QUICK, language);
      assert.notEqual(role, roleQuick);
      for (const [name, patch] of Object.entries(cases)) {
        const text = promptOf({ ...quickBase, ...patch, mapAiMode: 'quick' }, language);
        assert.ok(text.includes(role), `${name}/${language}: original ROLE`); assert.equal(text.includes(roleQuick), false, `${name}/${language}: no ROLE_QUICK`);
      }
      const researchStd = promptOf({ ...quickBase, researchMode: 'research', mapAiMode: 'quick' }, language);
      assert.ok(researchStd.includes(role) && !researchStd.includes(roleQuick), `${language}: standard research keeps ROLE`);
      const quick = promptOf({ ...quickBase, mapAiMode: 'quick' }, language);
      assert.ok(quick.includes(roleQuick) && !quick.includes(role), `${language}: Quick uses ROLE_QUICK`);
      assert.equal(/web search|網路搜尋|网络搜索/.test(roleQuick), false, `${language}: no permission to search the web`);
    }
  }
  // The only requests a Quick map research is allowed to change: a plain task, and it must be local.
  assert.equal(promptOf({ ...quickBase, researchMode: 'research', mapAiMode: 'quick' }, 'en'), promptOf({ ...quickBase, researchMode: 'research' }, 'en'), 'a web request with a stray quick flag is not Quick');
  const gate = load('core/steps/task/render.ts', { obsidian }).isQuickTask;
  assert.equal(gate({ ...quickBase, mapAiMode: 'quick' }), true);
  assert.equal(gate({ ...quickBase, mode: undefined, mapAiMode: 'quick' }), true, 'no mode means a task');
  for (const patch of [{ mapAiMode: 'standard' }, { mapAiMode: undefined }, { researchMode: 'research' }, { mode: 'synthesize' }, { countRepair: true }, { intermediateDetail: true }])
    assert.equal(gate({ ...quickBase, mapAiMode: 'quick', ...patch }), false, JSON.stringify(patch));
});
// V3.3 #07: both source-safety texts, in both instruction languages, carry the same evidence rules, and every task prompt
// gets the variant of its content language whatever the UI language is (one bundle, so setUiLanguage reaches the prompt).
integrationTest('Source safety (V3.3 #07): evidence and inference apart, counter-evidence kept in the disagreements section or the body, missing or outdated data said, style and citation format first; same rules in en and zh, Standard and Quick, for every content and UI language', () => {
  const RULES = {
    en: ['Keep evidence and inference apart', "carries that source's citation", 'marked as inference', 'Keep counter-evidence and unresolved contradictions', "the template's section on disagreements and limits", 'in the body if the template has no such section', 'When evidence is insufficient', 'may be outdated', 'do not state a certain conclusion', 'The note style and the source citation format take precedence over these rules'],
    zh: ['證據與推論分開', '要附上該來源的引用', '標明是推論', '保留反證與未解的矛盾', '模板中談不同看法與限制的段落', '模板沒有這類段落時寫在正文', '不足時', '資料可能過時', '不要下確定的結論', '筆記風格與來源引用格式的規則優先於這些規則']
  };
  const m = loadSource(`
export { SOURCE_SAFETY, SOURCE_SAFETY_QUICK } from "./core/steps/_shared/fragments";
export { generalTaskPrompt } from "./core/steps/task/render";
export { setUiLanguage, instructionLanguageOf } from "./i18n";
`, { obsidian });
  for (const instruction of ['en', 'zh']) for (const [name, pair] of [['standard', m.SOURCE_SAFETY], ['quick', m.SOURCE_SAFETY_QUICK]]) {
    for (const rule of RULES[instruction]) assert.ok(pair[instruction].includes(rule), `${name}/${instruction}: ${rule}`);
  }
  // The existing missing-data wording stays: Standard keeps its fixed sentence, Quick still forbids invented citations.
  assert.ok(m.SOURCE_SAFETY.en.includes("write 'Insufficient information'") && m.SOURCE_SAFETY.zh.includes('寫出「現有資料不足」'));
  assert.ok(m.SOURCE_SAFETY_QUICK.en.includes('do not invent citations') && m.SOURCE_SAFETY_QUICK.zh.includes('不得編造引用'));
  for (const ui of ['en', 'zh-TW', 'zh-CN']) {
    m.setUiLanguage(ui);
    for (const language of ['en', 'zh-TW', 'zh-CN', 'ja']) for (const provider of ['codex', 'claude']) for (const [name, patch] of [['standard', { researchMode: 'research' }], ['local', {}], ['quick', { mapAiMode: 'quick' }]]) {
      const own = m.instructionLanguageOf(language), other = own === 'en' ? 'zh' : 'en';
      const [chosen, unused] = name === 'quick' ? [m.SOURCE_SAFETY_QUICK, m.SOURCE_SAFETY] : [m.SOURCE_SAFETY, m.SOURCE_SAFETY_QUICK];
      const text = m.generalTaskPrompt({ ...quickBase, ...patch, outputLanguage: language }, language, provider);
      const where = `ui ${ui}, ${language}, ${provider}, ${name}`;
      assert.equal(text.split(chosen[own]).length, 2, `${where}: the ${own} source-safety text once`);
      for (const rule of RULES[other]) assert.equal(text.includes(rule), false, `${where}: no ${other} rule`);
      assert.equal(text.includes(unused[own]), false, `${where}: not the other variant`);
    }
  }
  m.setUiLanguage('en');
});
integrationTest('A local (no web) task reaches the providers without any web tool; a research, expansion or brief research has the web available but never forced (D-2026-12-02)', async () => {
  const { aiModeOptions } = load('experiences/visual-map/ai-mode.ts');
  const make = () => {
    const { default: Plugin } = load('main.ts', { obsidian });
    const plugin = new Plugin(); plugin.app = { vault: { adapter: new obsidian.FileSystemAdapter() } }; plugin.manifest = { dir: '.obsidian/plugins/visual-agent-map' };
    const calls = [];
    const reply = JSON.stringify({ summary: 'S', detail: 'D', suggestions: [], visualReferences: [], searchStatus: 'completed' });
    plugin.claudeCli = () => ({ runTask: async (...args) => { calls.push({ provider: 'claude', prompt: args[0], options: args[4] }); return reply; } });
    plugin.runtime = (_directory, local) => ({ runTask: async (prompt, _model, _effort, _schema, options) => { calls.push({ provider: 'codex', local, prompt, options }); return reply; } });
    return { plugin, calls };
  };
  const research = (kind = 'research') => ({ ...quickBase, sourceContext: undefined, ...aiModeOptions(kind) });
  const local = { ...quickBase, sourceContext: undefined, researchMode: 'local', researchDepth: 'normal', visualMode: 'off', mapAiMode: 'quick' };
  for (const model of ['claude:sonnet', 'gpt-test']) {
    const q = make(); await q.plugin.askModel(local, model, 'low');
    assert.equal(q.calls.length, 1, `${model}: one request`);
    assert.equal(q.calls[0].options.webSearch, false, `${model}: a local task has no web tools`);
    assert.equal('webSearchOnly' in q.calls[0].options, false, `${model}: a local task never takes the web-only thread`);
    if (model.startsWith('gpt')) assert.equal(q.calls[0].local, true, 'Codex runs the local (no network) runtime');
    assert.equal(q.calls[0].prompt.includes('Model knowledge is insufficient'), true);
    assert.equal(q.calls[0].prompt.includes('Use only the provided topic and source context'), false);
    const s = make(); await s.plugin.askModel(research(), model, 'low');
    assert.equal(s.calls[0].options.webSearch, true, `${model}: research keeps the web`);
    assert.equal(s.calls[0].options.webSearchOnly, true, `${model}: research keeps the web-only sandbox`); assert.equal(s.calls[0].options.optionalWebSearch, true, `${model}: research is not forced to search`);
    assert.ok(s.calls[0].prompt.includes(load('i18n.ts').translate('en', 'research.web_judgement')) || s.calls[0].prompt.includes(load('i18n.ts').translate('zh-TW', 'research.web_judgement')));
  }
  // D-2026-12-02: a subtopic research (the short overview) may use the web but is not forced to.
  for (const model of ['claude:sonnet', 'gpt-test']) {
    const sub = make(); await sub.plugin.askModel(research('subtopic'), model, 'low');
    // Web-default (2026-12-06, requirement change): the brief research may search but is not failed when it did not.
    assert.equal(sub.calls[0].options.webSearch, true, `${model}: Standard subtopic keeps the web`); assert.equal(sub.calls[0].options.webSearchOnly, true, `${model}: Standard subtopic research keeps the web-only sandbox`); assert.equal(sub.calls[0].options.optionalWebSearch, true, `${model}: Standard subtopic research accepts 0 retrievals`);
  }
});
// Reference documents are the user's own notes: a page URL could carry their text out, so such a run searches but opens no page.
integrationTest('A web research, expansion or brief research that carries reference documents may search but not open pages; without them pages can be opened; the searched urls are not marked unverified', async () => {
  const { aiModeOptions } = load('experiences/visual-map/ai-mode.ts');
  const referenceGroups = [{ id: 'g', name: 'Notes', location: 'Notes', documents: [{ key: 'p', path: 'private.md', content: 'PRIVATE-NOTE-TEXT' }] }];
  const found = 'https://found.example.org/report', invented = 'https://invented.example.org/?q=PRIVATE';
  const reply = JSON.stringify({ summary: 'S', detail: `A [found](${found}) and [invented](${invented}).`, suggestions: [], visualReferences: [], searchStatus: 'completed' });
  const ask = async (model, context) => {
    const { default: Plugin } = load('main.ts', { obsidian });
    const plugin = new Plugin(); plugin.app = { vault: { adapter: new obsidian.FileSystemAdapter() } }; plugin.manifest = { dir: '.obsidian/plugins/visual-agent-map' };
    const calls = [];
    const runTask = async (prompt, _model, _effort, _schema, options) => {
      calls.push({ prompt, options });
      if (options.webSearch) options.onWebSearchEvent?.({ method: 'item/completed', params: { item: { id: 'w', type: 'webSearch', action: { type: 'search', query: 'q', urls: [found] } } } });
      return reply;
    };
    plugin.claudeCli = () => ({ runTask }); plugin.runtime = () => ({ runTask });
    const result = await plugin.askModel(context, model, 'low');
    return { result, main: calls.at(-1), calls };
  };
  for (const model of ['claude:sonnet', 'gpt-test']) {
    for (const kind of ['research', 'subtopic']) {
      const base = { ...quickBase, sourceContext: undefined, ...aiModeOptions(kind) };
      const withSources = await ask(model, { ...base, referenceGroups });
      assert.ok(withSources.calls.some(call => call.prompt.includes('PRIVATE-NOTE-TEXT')), `${model} ${kind}: the documents are sent`);
      for (const call of withSources.calls) assert.equal(call.options.webSearch === true && call.options.webFetch !== false, false, `${model} ${kind}: no request with them can open a page`);
      assert.equal(withSources.main.options.webSearch, true, `${model} ${kind}: it may still search`);
      assert.equal(withSources.main.options.webSearchOnly, true);
      assert.equal(withSources.main.options.webFetch, false, `${model} ${kind}: no page can be opened`);
      assert.ok(withSources.main.prompt.includes('web pages cannot be opened'));
      if (kind === 'research') {
        assert.equal(withSources.result.detail.includes(`[found](${found})（`) || withSources.result.detail.includes(`[found](${found}) (source`), false, 'a searched url stands in for an opened one');
        assert.match(withSources.result.detail, /q=PRIVATE\) ?(\(source not verified\)|（來源未驗證）)/);
      }
      const without = await ask(model, base);
      assert.equal('webFetch' in without.main.options, false, `${model} ${kind}: without documents pages can be opened`);
      assert.equal(without.main.prompt.includes('web pages cannot be opened'), false);
    }
    const whole = await ask(model, { ...quickBase, sourceContext: undefined, ...aiModeOptions('research'), task: '把 SKILL.md 全文放進去', outputLanguage: 'zh-TW', referenceGroups });
    assert.ok(whole.result.detail.includes('全文未取得：這次帶有你的參考資料'), `${model}: a full-text request says why the file is missing`);
    assert.equal(whole.main.prompt.includes(load('i18n.ts').translate('zh-TW', 'research.full_text')), false, `${model}: it is not told to open the file`);
    const expansion = await ask(model, { ...quickBase, sourceContext: undefined, ...aiModeOptions('research'), mode: 'decompose', referenceGroups }).catch(error => assert.fail(String(error)));
    assert.equal(expansion.main.options.webFetch, false, `${model}: an expansion too`);
  }
});
// Ticket 03: research write-back is new AI text, so an angle-bracket link inside an inline tag is rewritten; the old Detail is not touched.
integrationTest('research write-back: a <sup> line with an angle-bracket link is written without the brackets so later headings and mermaid still parse; the old Detail is kept as it was', async () => {
  for (const updateMode of ['merge', 'top']) {
    const { repo, app } = fixture('en'), n = await topicNote(repo, `Sup ${updateMode}`);
    const old = '### Earlier\n\n<sup>0</sup> user wrote this';
    await repo.updateNote(n.path, { prompt: 'Research', detail: old });
    const reply = '### Core conclusions\n\n<sup>1 [S](<https://a.org/s>)</sup> Sleep matters.\n\n<details>\n<summary>More</summary>\nx\n</details>\n\n```mermaid\nflowchart TD\n  A["a"] --> B["b"]\n```\n\n```text\n<sup>2</sup> fenced\n```\n\n### Sources\n\n- s';
    let view;
    const plugin = { repo, settings: { ...DEFAULT_SETTINGS, language: 'en' }, running: new Set(), abortChartJobs: () => {}, addChartsAfterWrite: () => {}, activeTasks: new Map(), pendingSuggestions: new Map(),
      askModel: async () => ({ summary: 'Researched', detail: reply, suggestions: [], visualReferences: [] }), mutate: async work => work(), views: () => [view] };
    const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
    // The update way comes from the note style; the run's own style is kept with only that changed.
    const { NoteStyleStore } = load('ai/note-style-store.ts', { obsidian });
    const store = new NoteStyleStore({ settings: () => plugin.settings, port: {}, save: async () => {} });
    plugin.noteStyles = { runStyle: input => ({ ...store.runStyle(input), updateMode }) };
    view = new VisualAgentMapView({ app }, attachTopicRuns(plugin)); view.path = 'Map.md'; view.map = map([n]); view.render = () => {}; view.mapWrite.hydrate = async () => {};
    await startResearch(plugin, n, { map: view.map, request: { task: 'Research it' } }); await new Promise(resolve => setTimeout(resolve, 20));
    const detail = (await repo.readNote(n.path)).detail;
    assert.ok(detail.includes('<sup>1 <a href="https://a.org/s">S</a></sup> Sleep matters.'), `${updateMode}: ${detail}`);
    assert.doesNotMatch(detail, /\]\(<https/, updateMode);
    assert.match(detail, /^<details>$/m, `${updateMode}: a lone block tag stays`);
    assert.match(detail, /^```mermaid\nflowchart TD\n {2}A\["a"\] --> B\["b"\]\n```$/m, `${updateMode}: the mermaid block is still a code block`);
    assert.match(detail, /^```text\n<sup>2<\/sup> fenced\n```$/m, `${updateMode}: fence content is unchanged`);
    assert.match(detail, /^### Sources$/m, `${updateMode}: a later heading is still a heading`);
    if (updateMode === 'top') assert.ok(detail.includes(old), `top keeps the old Detail byte for byte: ${detail}`);
  }
});
// Ticket 04: research write-back does not embed the same image twice. A full rewrite replaces the old Detail (its images do
// not count); "top" keeps it (they do). Source text stays; a visual reference repeating an image keeps its text only.
integrationTest('research write-back: old Detail has A and the rewrite has A (twice) → exactly one A; appended on top → A not embedded again; source text kept', async () => {
  const thumb = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Latte.jpg/1280px-Latte.jpg';
  const original = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Latte.jpg';
  for (const updateMode of ['merge', 'top']) {
    const { repo, app } = fixture('en'), n = await topicNote(repo, `Img ${updateMode}`);
    const old = `### Earlier\n\n![A](<${thumb}>)\n\n[A](<https://s.example/old>)`;
    await repo.updateNote(n.path, { prompt: 'Research', detail: old });
    const reply = `### Core conclusions\n\n![A](<${original}>)\n\n[A](<https://s.example/new>)\n\nText\n\n![A](${thumb})\n\n### Sources\n\n- s`;
    const refs = [{ title: 'Latte ref', imageUrl: original, sourceUrl: 'https://s.example/ref', description: '', palette: [], formula: '' }];
    let view;
    const plugin = { repo, settings: { ...DEFAULT_SETTINGS, language: 'en' }, running: new Set(), abortChartJobs: () => {}, addChartsAfterWrite: () => {}, activeTasks: new Map(), pendingSuggestions: new Map(),
      askModel: async () => ({ summary: 'Researched', detail: reply, suggestions: [], visualReferences: refs }), mutate: async work => work(), views: () => [view] };
    const { NoteStyleStore } = load('ai/note-style-store.ts', { obsidian });
    const store = new NoteStyleStore({ settings: () => plugin.settings, port: {}, save: async () => {} });
    plugin.noteStyles = { runStyle: input => ({ ...store.runStyle(input), updateMode }) };
    const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian });
    view = new VisualAgentMapView({ app }, attachTopicRuns(plugin)); view.path = 'Map.md'; view.map = map([n]); view.render = () => {}; view.mapWrite.hydrate = async () => {};
    await startResearch(plugin, n, { map: view.map, request: { task: 'Research it' } }); await new Promise(resolve => setTimeout(resolve, 20));
    const detail = (await repo.readNote(n.path)).detail;
    assert.equal((detail.match(/!\[A\]/g) || []).length, 1, `${updateMode}: exactly one A: ${detail}`);
    assert.match(detail, /https:\/\/s\.example\/new/, `${updateMode}: the new source text stays`);
    assert.match(detail, /\*\*Latte ref\*\*/, `${updateMode}: the reference title stays`); assert.match(detail, /https:\/\/s\.example\/ref/, `${updateMode}: its source stays`);
    assert.doesNotMatch(detail, /!\[Latte ref\]/, `${updateMode}: its image line goes`);
    if (updateMode === 'top') assert.ok(detail.includes(old), `top keeps the old Detail as it was: ${detail}`);
  }
});
test('live sources: completed web events of the running attempt reach observer.onSource; started events and replaced attempts do not', async () => {
  const web = (method, action) => ({ method, params: { item: { id: 'w', type: 'webSearch', action } } });
  const h = observedHarness({ attempts: call => {
    call.controls.onStreamMode?.('stream-json'); call.controls.onAccepted();
    if (call.number === 1) return abortOn(call.controls.signal);
    call.controls.onFirstEvent();
    call.controls.onWebSearchEvent(web('item/started', null));
    call.controls.onWebSearchEvent(web('item/completed', { type: 'search', query: 'synthetic query' }));
    call.controls.onWebSearchEvent(web('item/completed', { type: 'openPage', url: 'https://example.org/page' }));
    return Promise.resolve(h.answer);
  } });
  h.observer.onSource = (id, source) => h.events.push(['source', source]);
  const done = h.ask();
  await h.waitFor(() => h.calls.length === 1);
  h.clock.advance(20_000);
  const first = h.calls[0];
  h.observer.resend();
  await done;
  first.controls.onWebSearchEvent(web('item/completed', { type: 'search', query: 'late' }));
  assert.deepEqual(JSON.parse(JSON.stringify(h.events.filter(e => e[0] === 'source'))), [
    ['source', { kind: 'search', query: 'synthetic query' }], ['source', { kind: 'page', url: 'https://example.org/page' }]
  ]);
});

test('subtreeIds: the roots and everything below them, limited by within, and a cycle cannot loop', () => {
  const { subtreeIds } = load('core/subtree-ids.ts');
  const nodes = [{ id: 'a', parentId: null }, { id: 'b', parentId: 'a' }, { id: 'c', parentId: 'b' }, { id: 'd', parentId: 'a' }, { id: 'e', parentId: null }];
  assert.deepEqual([...subtreeIds(nodes, ['a'])].sort(), ['a', 'b', 'c', 'd']);
  assert.deepEqual([...subtreeIds(nodes, ['b', 'e'])].sort(), ['b', 'c', 'e']);
  assert.deepEqual([...subtreeIds(nodes, ['a'], id => id !== 'b')].sort(), ['a', 'd'], 'a rejected child takes its own children out with it');
  assert.deepEqual([...subtreeIds(nodes, ['gone'])], ['gone'], 'a root not on the map is still in the set');
  const cycle = [{ id: 'x', parentId: 'y' }, { id: 'y', parentId: 'x' }];
  assert.deepEqual([...subtreeIds(cycle, ['x'])].sort(), ['x', 'y']);
});
