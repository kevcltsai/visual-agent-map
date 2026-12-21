const assert = require('node:assert/strict');
const { test, integrationTest, load, core, plain, obsidian, DEFAULT_SETTINGS, normalizeReasoningLevel, fixture, TFile } = require('../support.cjs');
const dom = require('../support-dom.cjs');
test('workspace defaults to the configured low-cost model and low reasoning', () => {
  assert.equal(DEFAULT_SETTINGS.cliModel, 'gpt-5.6-luna');
  assert.equal(DEFAULT_SETTINGS.cliReasoning, 'low');
  assert.equal(DEFAULT_SETTINGS.codexPath, 'codex');
  assert.equal(DEFAULT_SETTINGS.claudePath, 'claude');
  assert.ok(!('firstUseNoticeSeen' in DEFAULT_SETTINGS));
  assert.equal(DEFAULT_SETTINGS.codexUsageNoticeSeen, false);
  assert.equal(DEFAULT_SETTINGS.claudeUsageNoticeSeen, false);
  assert.equal(DEFAULT_SETTINGS.workspaceInitialized, false);
  assert.ok(!('sampleTourVersionSeen' in DEFAULT_SETTINGS));
  assert.equal(DEFAULT_SETTINGS.canvasHintSeen, false);
  assert.doesNotMatch(DEFAULT_SETTINGS.models, /claude:/);
  assert.equal(normalizeReasoningLevel('medium'), 'medium');
  assert.equal(normalizeReasoningLevel('high'), 'high');
  assert.equal(normalizeReasoningLevel('auto'), 'low', 'the old automatic level');
  assert.equal(normalizeReasoningLevel('unsupported'), 'low');
});
test('model identifiers select one provider and preserve stable Claude aliases', () => {
  const providers = load('ai/providers/provider.ts');
  assert.equal(providers.providerForModel('gpt-5.6-luna'), 'codex');
  assert.equal(providers.providerForModel('claude:sonnet'), 'claude');
  assert.equal(providers.providerModelId('claude:opus'), 'opus');
  assert.equal(providers.claudeModelChoice('claude:sonnet').model, 'sonnet');
  assert.equal(providers.claudeModelChoice('claude:unknown'), undefined);
  assert.equal(providers.providerModelId('claude:haiku'), 'haiku');
  assert.equal(providers.claudeModelChoice('claude:haiku').label, 'Claude · Haiku');
  assert.deepEqual([...providers.CLAUDE_MODEL_CHOICES.map(choice => choice.id)], ['claude:sonnet', 'claude:opus', 'claude:haiku']);
});
test('stale Codex discovery cannot replace the current models or reasoning catalog', async () => {
  const { ModelDiscovery } = load('core/model-discovery.ts');
  let first, second;
  const discovery = new ModelDiscovery(() => true, () => new Promise(resolve => { if (!first) first = resolve; else second = resolve; }), () => false);
  const stale = discovery.refresh('codex');
  discovery.invalidate('codex');
  const current = discovery.refresh('codex');
  second({ models: ['current'], reasoningEfforts: { current: ['high'] } });
  await current;
  first({ models: ['stale'], reasoningEfforts: { stale: ['low'] } });
  await stale;
  assert.deepEqual(plain(discovery.state('codex')), { provider: 'codex', status: 'ready', models: ['current'], reasoningEfforts: { current: ['high'] } });
});
test('Codex reasoning metadata survives loading and error refresh states', async () => {
  const { ModelDiscovery } = load('core/model-discovery.ts'); let fail;
  let loadCount = 0;
  const discovery = new ModelDiscovery(() => true, () => {
    if (loadCount++ === 0) return Promise.resolve({ models: ['model'], reasoningEfforts: { model: ['high'] } });
    return new Promise((_resolve, reject) => { fail = reject; });
  }, () => false);
  await discovery.refresh('codex');
  const loading = discovery.refresh('codex');
  assert.deepEqual(plain(discovery.state('codex').reasoningEfforts), { model: ['high'] });
  fail(new Error('temporary failure'));
  await loading;
  assert.deepEqual(plain(discovery.state('codex').reasoningEfforts), { model: ['high'] });
});
test('local tasks avoid research', () => {
  const { researchGuidance } = load('ai/task-policy.ts');
  const task = { title: 'Topic', summary: '', rules: '', detail: '', task: 'Organize', ancestors: '', mode: 'task', researchMode: 'local' };
  assert.match(researchGuidance(task), /不要搜尋網路/);
  assert.match(researchGuidance(task), /現有資料不足/);
  assert.match(researchGuidance({ ...task, researchMode: 'research' }), /沒有固定/);
  assert.match(researchGuidance({ ...task, researchMode: 'research' }), /預期價值偏低時停止/);
});
test('research depth remains qualitative and imposes no fixed query or source count', () => {
  const { researchGuidance } = load('ai/task-policy.ts');
  assert.match(researchGuidance({ researchMode: 'local', researchDepth: 'fast' }), /淺研究.*600 字/);
  assert.match(researchGuidance({ researchMode: 'local', researchDepth: 'deep' }), /深入研究/);
  assert.match(researchGuidance({ researchMode: 'research', researchDepth: 'fast' }), /沒有固定/);
  assert.doesNotMatch(researchGuidance({ researchMode: 'research', researchDepth: 'fast' }), /最多 \\d+ 次/);
});
test('explicit source context survives long existing Markdown', () => {
  const { buildPreparedTaskContext } = load('ai/context-builder.ts');
  const context = { title: 'Topic', summary: '', rules: '', detail: 'old '.repeat(1_100), task: 'Review selected note', ancestors: '', workingFindings: '', sourceContext: '來源：selected.md\nverified evidence', mode: 'task', researchMode: 'local', researchDepth: 'normal', visualMode: 'off' };
  const prepared = buildPreparedTaskContext(context, 'test-model', 1_000);
  assert.match(prepared.context.sourceContext, /verified evidence/);
  assert.ok(prepared.context.detail.length < context.detail.length);
});
test('general tasks retain existing Detail', () => {
  const { buildPreparedTaskContext } = load('ai/context-builder.ts');
  const { extractJsonObject } = load('core/ai-task-service.ts', { obsidian });
  const input = { title: 'Topic', summary: 'Existing summary', detail: 'Existing Detail', rules: '', task: 'Research the topic', ancestors: '', mode: 'task' };
  assert.equal(buildPreparedTaskContext(input, 'gpt-5.6-luna').context.detail, 'Existing Detail');
  assert.deepEqual(JSON.parse(extractJsonObject('我會先查核。\n{"summary":"ok","detail":"brace } in string"}\n完成。')), { summary: 'ok', detail: 'brace } in string' });
  assert.throws(() => extractJsonObject('沒有結構化回應'), /JSON object/);
});

test('saved content templates are normalized with the same call onload uses', () => {
  // Plugin.onload needs a full Obsidian workspace (editor extensions, views), so this exercises the exact
  // normalizeTemplates call that main.ts makes on `saved?.detailTemplates`, plus the DEFAULT_SETTINGS default.
  const templates = load('ai/detail-templates.ts');
  const valid = (id, name) => templates.copyTemplate(templates.standardTemplate('en'), name, id);
  const saved = { detailTemplates: [valid('t1', 'Teach'), { id: 'x', name: 'X', sections: [] }, valid('t1', 'Other')], defaultDetailTemplateId: 't1' };
  assert.deepEqual(plain(templates.normalizeTemplates(saved.detailTemplates).map(item => item.id)), ['t1']);
  assert.deepEqual(plain(templates.normalizeTemplates(undefined)), []);
  assert.deepEqual(plain(DEFAULT_SETTINGS.detailTemplates), []);
});
// model resolution: run-once, then the current model
const modelResolution = load('ai/model-resolution.ts');
const resolveInput = (extra = {}) => ({ current: { model: 'cur', reasoning: 'low' }, ...extra });
test('model resolution: a run-once model wins and keeps the current reasoning when none is given; blank or absent falls to current', () => {
  const run = runOnce => plain(modelResolution.resolveTaskModel(resolveInput({ runOnce })));
  assert.deepEqual(run({ model: 'once' }), { model: 'once', reasoning: 'low' });
  assert.deepEqual(run({ model: 'once', reasoning: 'medium' }), { model: 'once', reasoning: 'medium' });
  for (const none of [undefined, null, { model: '' }, { model: '  ' }]) assert.deepEqual(run(none), { model: 'cur', reasoning: 'low' });
});
test('model resolution: the single fallback constant is the default current model', () => {
  assert.equal(modelResolution.FALLBACK_MODEL, DEFAULT_SETTINGS.cliModel);
});
// A stored reasoning-level is never used.
integrationTest('MS-04: upgrade-0.18 notes keep their stored reasoning-level byte for byte; reading ignores it', async () => {
  const fs = require('node:fs'), path = require('node:path'), support = require('../support.cjs');
  const root = path.join(__dirname, '..', 'fixtures', 'upgrade-0.18', 'vault');
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
  const notes = walk(root).filter(f => /reasoning-level:/.test(fs.readFileSync(f, 'utf8')));
  assert.ok(notes.length >= 5, `fixture notes with reasoning-level: ${notes.length}`);
  const { repo, app, contents } = support.fixture('en'); repo.settings.cliReasoning = 'high';
  for (const file of notes) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    await repo.folder(path.posix.dirname(rel)); await app.vault.create(rel, fs.readFileSync(file, 'utf8'));
  }
  for (const file of notes) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    const note = await repo.readNote(rel);
    assert.equal(note.reasoning, 'high', `${rel}: stored low is ignored`);
    assert.equal(contents.get(rel), fs.readFileSync(file, 'utf8'), `${rel} is byte-identical after reading`);
  }
});
/** The rows of a definitions tree, groups and pages opened (the order a person reads them). */
function flattenDefinitions(items) { return items.flatMap(item => (item.type === 'group' || item.type === 'page') ? flattenDefinitions(item.items || []) : [item]); }
test('N1: a data.json that still carries sampleTourVersionSeen loads without error and the key is dropped', () => {
  const { settingsFromSaved } = load('main.ts', { obsidian });
  const result = settingsFromSaved({ sampleTourVersionSeen: 3, workspaceInitialized: true, language: 'en' });
  assert.ok(!('sampleTourVersionSeen' in result));
  assert.ok(!JSON.stringify(result).includes('sampleTourVersionSeen'));
  assert.equal(result.workspaceInitialized, true);
  assert.equal(result.language, 'en');
});

test('share book open: shareOpenMapIds keeps only strings and is absent when empty or not an array', () => {
  const { settingsFromSaved } = load('main.ts', { obsidian });
  assert.deepEqual(Array.from(settingsFromSaved({ shareOpenMapIds: ['a', 3, null, 'b'] }).shareOpenMapIds), ['a', 'b']);
  assert.ok(!('shareOpenMapIds' in settingsFromSaved({ shareOpenMapIds: [] })));
  assert.ok(!('shareOpenMapIds' in settingsFromSaved({ shareOpenMapIds: 'a' })));
  assert.ok(!('shareOpenMapIds' in settingsFromSaved(null)));
});

// ---- Settings page groups and pages (Obsidian 1.13 type: group / page) ----
function groupedTab(overrides = {}) {
  const { VisualAgentMapSettingTab } = load('ui/settings-tab.ts', { obsidian: { ...obsidian, PluginSettingTab: class { hide() {} }, Setting: class {}, Modal: class {} } });
  const recipes = [
    { ref: 'builtin:general', name: 'General research', kind: 'builtin', issues: [] },
    { ref: 'builtin:hypothesis', name: 'Hypothesis test', kind: 'builtin', issues: [] },
    { ref: 'builtin:aim', name: 'AIM report', kind: 'builtin', aimOnly: true, issues: [] },
    { ref: 'file:mine', name: 'Mine', kind: 'file', issues: [] }
  ];
  const plugin = {
    settings: { cliModel: 'm', language: 'en', ...(overrides.settings || {}) },
    subscribeModelDiscovery: () => () => {}, subscribeCurrentModel: () => () => {},
    codexDiagnostic: () => ({ installed: overrides.codex ?? true, executable: 'codex' }),
    claudeDiagnostic: () => ({ installed: overrides.claude ?? true, executable: 'claude' }),
    noteStyles: { listRecipes: () => overrides.recipes || recipes }
  };
  return { tab: new VisualAgentMapSettingTab({}, plugin), plugin };
}
const pagesOf = items => items.flatMap(item => item.type === 'group' ? item.items.filter(x => x.type === 'page') : item.type === 'page' ? [item] : []);
const allPages = items => items.flatMap(item => item.type === 'page' ? [item, ...allPages(item.items || [])] : item.type === 'group' ? allPages(item.items || []) : []);
const valueOf = page => typeof page.displayValue === 'function' ? page.displayValue() : page.displayValue;
const statusOf = page => typeof page.status === 'function' ? page.status() : page.status;
const pageNamed = (tab, name) => allPages(tab.getSettingDefinitions()).find(p => p.name === name);

test('settings page: eight top-level groups in order, twenty rows (the Research group holds Web research, the detailed summary limit and a note on the depths; the Tone templates group holds one row: its intro and list; the Quality, time and usage group holds where the model and level are set, one "Time and usage details" page (all on / all off, AI task time limit, short research for new subtopics, most AI calls in one automatic run, the note-style text row), the Models for picture books sub-heading row, four book model rows and a note; no AIM folder row since AIM was removed), four top-level pages and no nested page', () => {
  const { tab } = groupedTab();
  const defs = tab.getSettingDefinitions();
  assert.ok(defs.every(d => d.type === 'group'), 'the top level holds only groups');
  assert.deepEqual(plain(defs.map(d => d.heading)), ['General', 'AI', 'Quality, time and usage', 'Notes', 'Map', 'Research', 'Tone templates', 'Advanced']);
  assert.equal(defs.reduce((n, d) => n + d.items.length, 0), 20);
  assert.equal(flattenDefinitions(defs).some(r => r.name === 'Research depth'), false, 'the research depth row is gone');
  assert.deepEqual(plain(pagesOf(defs).map(p => p.name)), ['AI connection', 'Time and usage details', 'Note style', 'Advanced and troubleshooting']);
  const note = pageNamed(tab, 'Note style');
  assert.deepEqual(plain(pagesOf(note.items).map(p => p.name)), [], 'the "By topic type" sub-page is gone (grilling Q11)');
  assert.equal(allPages(defs).length, 4);
});

test('settings page: every control and saved key is still reachable after the regroup', () => {
  const rows = flattenDefinitions(groupedTab().tab.getSettingDefinitions());
  const namesOf = (defs, heading) => defs.find(d => d.heading === heading).items.map(i => i.name);
  const quality = namesOf(groupedTab().tab.getSettingDefinitions(), 'Quality, time and usage');
  assert.deepEqual(plain(quality.slice(0, quality.indexOf('Models for picture books'))), ['Model and reasoning level', 'Time and usage details'], 'the home holds the pointer to the chat box and one page for the rest');
  assert.deepEqual(plain(pageNamed(groupedTab().tab, 'Time and usage details').items.map(i => i.name).slice(1)), ['AI task time limit', 'Quick research after an outline import', 'Most AI calls in one automatic run', 'Note style (paragraph structure, tone, update method) also affects length and quality. Set it on the Note style page.'], 'the page keeps the time limit, short research, call limit and the note-style text row, in that order (the all on / all off row leads it)');
  assert.deepEqual(plain(namesOf(groupedTab().tab.getSettingDefinitions(), 'Research').slice(0, 2)), ['Web research', 'Detailed summary limit (characters)'], 'the research menus open this group (研究設定…)');
  for (const name of ['Find images', 'Find images while researching', 'Find videos while researching', 'Add diagrams after research']) assert.equal(rows.some(r => r.name === name), false, `${name} follows the research depth: no settings row`);
  assert.ok(rows.some(r => r.control && r.control.key === 'codexPath'));
  assert.ok(rows.some(r => r.control && r.control.key === 'claudePath'));
  assert.equal(rows.some(r => ['cliModel', 'cliReasoning', 'treeModel', 'treeReasoning'].includes(r.control?.key)), false, 'the model and level are set in the chat box only');
  const names = rows.map(r => r.name);
  for (const name of ['Interface language', 'Hover preview size', 'Mind Maps folder', 'Record AI exchanges', 'Save map AI conversations', 'Reconnect existing Workspace', 'File location', 'Card']) assert.ok(names.includes(name), `${name} is on the page`);
  for (const name of ['AIM folder', 'AIM conclusion note']) assert.equal(names.includes(name), false, `${name} is gone with AIM (the saved aimFolder value is kept)`);
});

test('settings page: the two sub-page intro rows render with an empty name and the sentence as the description, and stay out of search', () => {
  const { tab, plugin } = groupedTab();
  const intros = [["AI connection"]];
  for (const [pageName] of intros) {
    const item = pageNamed(tab, pageName).items[0];
    assert.equal(item.searchable, false, `${pageName} intro is not a search entry`);
    assert.equal(typeof item.render, 'function', `${pageName} intro has a render`);
    assert.ok(item.name, 'the definition keeps a name, as Obsidian requires');
    const view = { name: item.name, desc: '', buttons: [] };
    const setting = { setName(n) { view.name = n; return this; }, setDesc(d) { view.desc = d; return this; }, addButton(cb) { const b = { text: '', onClick(h) { view.click = h; return this; }, setButtonText(x) { b.text = x; return this; }, buttonEl: { addClass() {} } }; cb(b); view.buttons.push(b); return this; } };
    item.render(setting);
    assert.equal(view.name, '', `${pageName} intro: no name left after render`);
    assert.equal(view.desc, item.name, `${pageName} intro: desc is the intro text`);
  }
  // P3: the Note style page opens with the "How notes are written" card instead of an intro row (its Preview button is tested in steps-note-style-settings.cjs)
  const noteItem = pageNamed(tab, 'Note style').items[0];
  assert.equal(noteItem.name, 'How notes are written');
  assert.equal(typeof noteItem.render, 'function');
  assert.notEqual(noteItem.searchable, false, 'the card is a search entry');
});

test('AI connection entry: shows how many CLIs are connected and warns only when none is', () => {
  for (const [codex, claude, text, status] of [[true, true, '2 connected', null], [true, false, '1 connected', null], [false, true, '1 connected', null], [false, false, 'Not connected', 'warning']]) {
    const page = pageNamed(groupedTab({ codex, claude }).tab, 'AI connection');
    assert.equal(valueOf(page), text);
    assert.equal(statusOf(page), status);
  }
  const { tab, plugin } = groupedTab({ codex: false, claude: false });
  const page = pageNamed(tab, 'AI connection');
  assert.equal(statusOf(page), 'warning');
  plugin.codexDiagnostic = () => ({ installed: true, executable: 'codex' });
  assert.equal(valueOf(page), '1 connected', 'the value is recomputed on every render, not frozen');
  assert.equal(statusOf(page), null);
});

test('Note style page: a "Card types" group of six rows in kind order (no AIM row since AIM was removed), then "My styles" with one row, then "More" with only File location; no Structure, Voice or By topic type row', () => {
  const note = pageNamed(groupedTab().tab, 'Note style');
  const groups = note.items.filter(item => item.type === 'group');
  assert.deepEqual(plain(groups.map(group => group.heading)), ['Card types', 'My styles', 'More']);
  assert.deepEqual(plain(groups[0].items.map(row => row.name)), ['Card', 'Atomic knowledge', 'Hypothesis', 'Evidence', 'Conclusion', 'Action']);
  assert.deepEqual(plain(groups[1].items.map(row => row.name)), ['My styles']);
  assert.deepEqual(plain(groups[2].items.map(row => row.name)), ['File location']);
  const names = flattenDefinitions(note.items).map(row => row.name);
  for (const gone of ['Structure', 'Voice', 'By topic type']) assert.ok(!names.includes(gone), `${gone} row is gone`);
});

test('Note style entry: shows the general topic row style by name, falls back to the ref, warns when a saved style is gone', () => {
  const ok = pageNamed(groupedTab().tab, 'Note style');
  assert.equal(valueOf(ok), 'General research');
  assert.equal(statusOf(ok), null);
  const chosen = pageNamed(groupedTab({ settings: { noteStyleByKind: { topic: 'file:mine' } } }).tab, 'Note style');
  assert.equal(valueOf(chosen), 'Mine');
  const unnamed = pageNamed(groupedTab({ recipes: [] }).tab, 'Note style');
  assert.doesNotThrow(() => valueOf(unnamed));
  assert.equal(valueOf(unnamed), 'builtin:general', 'no name found: the ref is shown');
  const gone = pageNamed(groupedTab({ settings: { noteStyleByKind: { action: 'file:deleted' } } }).tab, 'Note style');
  assert.equal(statusOf(gone), 'warning', 'any row whose saved style is gone');
  assert.doesNotThrow(() => valueOf(gone));
  const aimOnTopic = pageNamed(groupedTab({ settings: { noteStyleByKind: { topic: 'builtin:aim' } } }).tab, 'Note style');
  assert.equal(statusOf(aimOnTopic), 'warning', 'the AIM report is not a style a topic type can use');
  const aimOnAim = pageNamed(groupedTab({ settings: { noteStyleByKind: { aim: 'file:mine' } } }).tab, 'Note style');
  assert.equal(statusOf(aimOnAim), null);
});

// ---- Bug bash E: #18 language refocus in a popout window, #19 CLI path commit refreshes the status ----
function tabWithDoc(extra = {}) {
  const { VisualAgentMapSettingTab } = load('ui/settings-tab.ts', { obsidian: { ...obsidian, PluginSettingTab: class { hide() {} update() { this.updates = (this.updates || 0) + 1; this.onUpdate?.(); } }, Setting: class {}, Modal: class {} } });
  const saved = [];
  const plugin = {
    settings: { cliModel: 'm', language: 'en', codexPath: 'codex', claudePath: 'claude' },
    subscribeModelDiscovery: () => () => {}, subscribeCurrentModel: () => () => {}, rereadAllViews() {},
    codexDiagnostic() { return { installed: this.settings.codexPath === '/ok/codex', executable: this.settings.codexPath }; },
    claudeDiagnostic() { return { installed: false, executable: 'claude' }; },
    resetCodexRuntime() {}, modelDiscovery: { invalidate() {} }, refreshModelDiscovery: async () => {},
    saveSettings: async () => { saved.push({ ...plugin.settings }); },
    ...extra
  };
  return { tab: new VisualAgentMapSettingTab({}, plugin), plugin, saved };
}
const languageSelect = (id, log) => {
  const select = { tag: 'select', id, options: ['en', 'zh-TW', 'zh-CN'].map(value => ({ value })), instanceOf: () => true, focus() { log.push(id); } };
  return select;
};
test('Bug bash E #18: after a language change the language select of a popout Settings window is focused again (the window own document, not the global one)', () => {
  const log = [];
  const { tab } = tabWithDoc();
  const oldSelect = languageSelect('old', log), newSelect = languageSelect('new', log);
  const popoutDoc = { activeElement: oldSelect };
  let selects = [oldSelect];
  tab.containerEl = { doc: popoutDoc, contains: el => el === oldSelect || el === newSelect, querySelectorAll: () => selects };
  tab.onUpdate = () => { selects = [newSelect]; popoutDoc.activeElement = null; };
  tab.refreshAfterLanguageChange();
  assert.deepEqual(log, ['new'], 'the new language select got the focus back');
  // not focused in the language select: nothing is moved
  log.length = 0;
  popoutDoc.activeElement = { tag: 'button', instanceOf: () => false };
  tab.containerEl.contains = () => true;
  tab.refreshAfterLanguageChange();
  assert.deepEqual(log, []);
});
test('Bug bash E #19: committing a Codex or Claude CLI path redraws the page after saving, and picking a reasoning level or typing does not', async () => {
  const { tab, plugin, saved } = tabWithDoc();
  const seen = [];
  tab.onUpdate = () => seen.push({ saved: saved.length, value: tab.aiConnectionValue() });
  assert.equal(tab.aiConnectionValue(), 'Not connected');
  await tab.setControlValue('codexPath', ' /ok/codex ');
  assert.equal(plugin.settings.codexPath, '/ok/codex');
  assert.equal(seen.length, 1, 'redrawn once, after the save');
  assert.equal(seen[0].saved, 1);
  assert.notEqual(seen[0].value, 'Not connected', 'the status follows the diagnostic of the new path');
  await tab.setControlValue('claudePath', '/x/claude');
  assert.equal(seen.length, 2);
  await tab.setControlValue('cliReasoning', 'high');
  assert.equal(seen.length, 2, 'other values do not redraw the page');
});

test('Bug bash E #18 (round 2): the language select is focused again after the redraw even though it had already lost focus when the refresh ran', async () => {
  const log = [];
  const pendingBox = { pending: true };
  const { tab, plugin } = tabWithDoc({ languageSwitchPending: true, changeLanguage: async () => {} });
  const oldSelect = languageSelect('old', log), newSelect = languageSelect('new', log);
  const doc = { activeElement: oldSelect };
  let selects = [oldSelect];
  tab.containerEl = { doc, contains: el => el === oldSelect || el === newSelect, querySelectorAll: () => selects };
  tab.onUpdate = () => { selects = [newSelect]; };
  // render the language row and take its onChange
  let onChange;
  const row = flattenDefinitions(tab.getSettingDefinitions()).find(d => d.render && /Interface language|介面語言|界面语言/.test(d.name));
  const setting = { setName() { return this; }, setDesc() { return this; }, addDropdown(cb) { cb({ addOption() {}, setValue() { return this; }, setDisabled() { return this; }, onChange: fn => { onChange = fn; }, selectEl: oldSelect }); return this; } };
  row.render(setting);
  onChange('zh-TW'); // the change event: the select is still the focused one here
  doc.activeElement = { tag: 'body', instanceOf: () => false }; // ...but focus is gone when the refresh runs
  tab.refreshAfterLanguageChange(); // first refresh: switch pending, the new select is disabled
  assert.deepEqual(log, [], 'a disabled select cannot take the focus yet');
  plugin.languageSwitchPending = false;
  tab.refreshAfterLanguageChange(); // final refresh
  assert.deepEqual(log, ['new']);
  log.length = 0;
  tab.refreshAfterLanguageChange();
  assert.deepEqual(log, [], 'the request is used once');
});

// A page of settings rows as the redraw builds it: [setting name, [control label, ...]]. Every control knows its row, as in the DOM.
function settingsPage(doc, rows) {
  const items = rows.map(([name]) => ({ name, querySelector: () => ({ textContent: name }) }));
  const controls = [];
  rows.forEach(([, labels], row) => labels.forEach(label => {
    controls.push({ id: `${rows[row][0]}/${label}`, tagName: 'BUTTON', textContent: label, getAttribute: () => null, closest: () => items[row], focus() { doc.activeElement = this; }, instanceOf: () => false });
  }));
  return { items, controls };
}
const pageRoot = (doc, page) => ({ doc, contains: el => page().controls.includes(el), querySelectorAll: sel => (sel === '.setting-item' ? page().items : page().controls) });
test('Bug bash E #19 (round 3): committing a CLI path with Tab keeps the keyboard on the control Tab moved to, and the redrawn page has it focused again', async () => {
  const { tab } = tabWithDoc();
  const doc = { activeElement: null };
  const rows = [['Path', ['path']], ['Next', ['next']], ['Other', ['other']]];
  let page = settingsPage(doc, rows);
  tab.containerEl = pageRoot(doc, () => page);
  tab.onUpdate = () => { page = settingsPage(doc, rows); doc.activeElement = { id: 'container' }; }; // a redraw drops the focus to the container
  page.controls[1].focus(); // Tab moved the focus to the next control before the change was committed
  const before = page.controls[1];
  await tab.setControlValue('codexPath', '/ok/codex');
  assert.equal(doc.activeElement.id, 'Next/next', 'activeElement is the redrawn equivalent of the control that had focus');
  assert.notEqual(doc.activeElement, before, 'it is the new element, not the destroyed one');
  // no focus inside the page: nothing is moved
  tab.onUpdate = () => { page = settingsPage(doc, [['Path', ['path']]]); doc.activeElement = null; };
  doc.activeElement = { id: 'elsewhere' };
  await tab.setControlValue('claudePath', '/c');
  assert.equal(doc.activeElement, null);
});
test('Bug bash E #19 (follow-up): when the redraw adds a control (an invalid path adds the Installation guide button), the focus still lands on the same control, not on the one now at its old position', async () => {
  const { tab } = tabWithDoc();
  const doc = { activeElement: null };
  const before = [['Status', ['Check again']], ['CLI path', ['path']], ['Model', ['model']]];
  const after = [['Status', ['Installation guide', 'Check again']], ['CLI path', ['path']], ['Model', ['model']]];
  let page = settingsPage(doc, before);
  tab.containerEl = pageRoot(doc, () => page);
  tab.onUpdate = () => { page = settingsPage(doc, after); doc.activeElement = { id: 'container' }; };
  page.controls[1].focus(); // the path entry: index 1 before the redraw, index 2 after
  await tab.setControlValue('codexPath', '/bad/codex');
  assert.equal(doc.activeElement.id, 'CLI path/path');
  // the same label in two same-named rows (Codex and Claude status): the same one of the two
  const twin = [['Status', ['Check again']], ['Status', ['Check again']]];
  const twinAfter = [['Status', ['Installation guide', 'Check again']], ['Status', ['Check again']]];
  page = settingsPage(doc, twin);
  tab.onUpdate = () => { page = settingsPage(doc, twinAfter); doc.activeElement = null; };
  page.controls[1].focus();
  await tab.setControlValue('claudePath', '/bad/claude');
  assert.equal(doc.activeElement, page.controls[2], 'the second Status row Check again, not the first');
  // the control count does not change: still the same control
  page = settingsPage(doc, before);
  tab.onUpdate = () => { page = settingsPage(doc, before); doc.activeElement = null; };
  page.controls[2].focus();
  await tab.setControlValue('codexPath', '/ok/codex');
  assert.equal(doc.activeElement.id, 'Model/model');
});
test('UX B2: the AI usage notice says in plain words what is sent where and whose allowance it uses, and its button is a verb', () => {
  const dom = require('../support-dom.cjs');
  const buttons = [];
  class Setting { constructor() {} addButton(build) { const b = { text: '', cta: false, setButtonText(text) { this.text = text; return this; }, setCta() { this.cta = true; return this; }, onClick(fn) { this.click = fn; return this; } }; build(b); buttons.push(b); return this; } }
  const { AiUsageModal } = load('ui/settings-tab.ts', { obsidian: { ...obsidian, PluginSettingTab: class { hide() {} }, Setting, Modal: dom.makeModal() } });
  for (const [provider, title, service, allowance] of [['codex', 'Before sending to Codex', /to Codex/, /Codex allowance/], ['claude', 'Before sending to Claude', /to Claude/, /Claude account's usage/]]) {
    buttons.length = 0; const answers = [];
    const modal = new AiUsageModal({}, provider, ok => answers.push(ok)); modal.open();
    assert.equal(modal.titleEl.text, title);
    const intro = dom.find(modal.contentEl, i => i.tag === 'p').text;
    assert.match(intro, /your message/); assert.match(intro, /current map/); assert.match(intro, service); assert.match(intro, allowance);
    assert.deepEqual(buttons.map(b => [b.text, b.cta]), [['Cancel', false], ['Agree and send', true]]);
    buttons[1].click(); assert.deepEqual(answers, [true], 'agreeing still answers yes, once');
  }
});

// Map chat records switch (A2, A10)
test('mapChatRecords defaults off and sanitizes', () => {
  const Main = load('main.ts', { obsidian });
  assert.equal(DEFAULT_SETTINGS.mapChatRecords, false);
  assert.equal(Main.settingsFromSaved(null).mapChatRecords, false);
  assert.equal(Main.settingsFromSaved({}).mapChatRecords, false);
  for (const bad of ['true', 1, 'yes', null, {}, [], 0]) assert.equal(Main.settingsFromSaved({ mapChatRecords: bad }).mapChatRecords, false, String(bad));
  assert.equal(Main.settingsFromSaved({ mapChatRecords: false }).mapChatRecords, false);
  assert.equal(Main.settingsFromSaved({ mapChatRecords: true }).mapChatRecords, true);
});
test('turning records off asks keep/delete with count N', async () => {
  const notices = [];
  const Modal = dom.makeModal();
  const modals = [];
  const { turnMapChatRecordsOff } = load('ui/modals/map-chat-records-off-modal.ts', { obsidian: { ...obsidian, Modal: class extends Modal { constructor(a) { super(a); modals.push(this); } }, Notice: dom.makeNotice(notices) } });
  const rec = (root, n) => `${root}/Chats/records/20261106-0000${String(n).padStart(2, '0')}-abc12${n}.jsonl`;
  const build = async () => {
    const { app, trashed, files } = fixture('en');
    app.vault.getFiles = () => Array.from(files.values()).filter(f => f instanceof TFile);
    const paths = [
      rec('Agent Workspace/Mind Maps/Alpha', 1), rec('Agent Workspace/Mind Maps/Alpha', 2),
      rec('Agent Workspace/Mind Maps/Gone', 3) // Map.md deleted, folder and records still there
    ];
    for (const path of paths) await app.vault.create(path, '{"v":1}\n');
    // Counter-examples: never deleted
    const keepers = ['Agent Workspace/Mind Maps/Alpha/Chats/records/notes.md', 'Agent Workspace/Mind Maps/Alpha/Chats/other.jsonl', 'Agent Workspace/Mind Maps/Alpha/Chats/records/bad-name.jsonl', 'Agent Workspace/Mind Maps/Alpha/Map.md', '.obsidian/Chats/records/20261106-000001-abc123.jsonl'];
    for (const path of keepers) await app.vault.create(path, 'x');
    return { app, trashed, paths };
  };
  const writer = () => { const w = { enabled: true, idles: 0, setEnabled(on) { w.enabled = on; }, async idle() { w.idles++; } }; return w; };
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const clickBy = (modal, text) => dom.findAll(modal.modalEl, i => i.tag === 'button').find(b => b.text.startsWith(text)).click();

  // keep: default focus is on Keep, files untouched, writers stopped
  {
    const { app, trashed, paths } = await build();
    const w = writer();
    const pending = turnMapChatRecordsOff({ app, writers: [w] });
    await tick();
    assert.equal(modals.length, 1);
    const m = modals[0];
    assert.equal(w.enabled, false);
    assert.match(m.contentEl.children[0].text, /Saved conversations: 3/);
    const buttons = dom.findAll(m.modalEl, i => i.tag === 'button');
    assert.deepEqual(buttons.map(b => b.text), ['Keep', 'Delete conversations (3)']);
    assert.equal(dom.focusedNow(), buttons[0]);
    clickBy(m, 'Keep');
    assert.deepEqual(plain(await pending), { deleted: 0, failed: 0 });
    assert.deepEqual(trashed, []);
    assert.ok(paths.every(p => app.vault.getAbstractFileByPath(p)));
  }
  // Escape / closing the dialog keeps too
  {
    modals.length = 0;
    const { app, trashed } = await build();
    const pending = turnMapChatRecordsOff({ app, writers: [] });
    await tick();
    modals[0].close();
    assert.deepEqual(plain(await pending), { deleted: 0, failed: 0 });
    assert.deepEqual(trashed, []);
  }
  // delete: only the 3 record files go to trashFile, after the writers' queues drained; the others stay
  {
    modals.length = 0;
    const { app, trashed, paths } = await build();
    const w = writer();
    const vaultDelete = []; app.vault.delete = async f => { vaultDelete.push(f.path); };
    const pending = turnMapChatRecordsOff({ app, writers: [w] });
    await tick();
    clickBy(modals[0], 'Delete conversations (3)');
    assert.deepEqual(plain(await pending), { deleted: 3, failed: 0 });
    assert.deepEqual(plain([...trashed].sort()), plain([...paths].sort()));
    assert.deepEqual(vaultDelete, []);
    assert.ok(w.idles >= 2);
  }
  // switched back on while the dialog was open: nothing is deleted
  {
    modals.length = 0;
    const { app, trashed } = await build();
    let off = true;
    const pending = turnMapChatRecordsOff({ app, writers: [], stillOff: () => off });
    await tick();
    off = false;
    clickBy(modals[0], 'Delete conversations (3)');
    await pending;
    assert.deepEqual(trashed, []);
  }
  // N=0: no dialog; an unrelated .md / other .jsonl does not count
  {
    modals.length = 0;
    const { app, trashed, files } = fixture('en');
    app.vault.getFiles = () => Array.from(files.values()).filter(f => f instanceof TFile);
    for (const path of ['A/Chats/records/notes.md', 'A/Chats/other.jsonl', 'A/Chats/records/bad-name.jsonl', 'A/Chats/records/sub/20261106-000001-abc123.jsonl']) await app.vault.create(path, 'x');
    const w = writer();
    assert.deepEqual(plain(await turnMapChatRecordsOff({ app, writers: [w] })), { deleted: 0, failed: 0 });
    assert.equal(modals.length, 0);
    assert.equal(w.enabled, false);
    assert.deepEqual(trashed, []);
  }
});

test('AI task time limit: a saved choice is kept, anything else falls back to 3 minutes', () => {
  const { settingsFromSaved } = load('settings-from-saved.ts');
  assert.equal(settingsFromSaved(null, 'en').aiTaskTimeoutMinutes, 3);
  assert.equal(settingsFromSaved({ aiTaskTimeoutMinutes: 20 }, 'en').aiTaskTimeoutMinutes, 20);
  for (const bad of [7, 0, -5, 'ten', 600]) assert.equal(settingsFromSaved({ aiTaskTimeoutMinutes: bad }, 'en').aiTaskTimeoutMinutes, 3);
});

test('reading size: a saved step is kept, anything else falls back to 1', () => {
  const { settingsFromSaved } = load('settings-from-saved.ts');
  assert.equal(settingsFromSaved(null, 'en').readingScale, 1);
  assert.equal(settingsFromSaved({}, 'en').readingScale, 1);
  assert.equal(settingsFromSaved({ readingScale: 1.15 }, 'en').readingScale, 1.15);
  for (const bad of ['x', 2, null, 0, '1.15']) assert.equal(settingsFromSaved({ readingScale: bad }, 'en').readingScale, 1);
});

test('saved settings normalization is available without the plugin shell and preserves its public facade', () => {
  const direct = load('settings-from-saved.ts');
  const shell = load('main.ts', { obsidian });
  for (const [saved, locale] of [
    [null, 'zh-TW'],
    [{ mapChatModel: ' legacy-model ', cliModel: 'new-model', previewSize: 'small' }, 'en'],
    [{ noteStyleByKind: { topic: 'builtin:topic', bogus: 'builtin:topic' }, noteStyleDefaults: { voice: 'builtin:academic', format: 'builtin:standard' }, noteStyleRecipe: { migrated: 1, mapsNotified: true, legacy: { templates: { old: 'style:New' }, tones: {} } } }, 'zh-CN'],
    [{ noteStyleByKind: [], noteStyleDefaults: false, noteStyleRecipe: { migrated: 2 }, previewScale: 'bad' }, 'en']
  ]) {
    const before = JSON.stringify(saved);
    assert.deepEqual(plain(direct.settingsFromSaved(saved, locale)), plain(shell.settingsFromSaved(saved, locale)));
    assert.equal(direct.hasLegacyChatModel(saved), shell.hasLegacyChatModel(saved));
    assert.equal(JSON.stringify(saved), before);
  }
  for (const name of ['normalizeNoteStyleByKind', 'normalizeNoteStyleDefaults', 'normalizeNoteStyleRecipeMarker']) {
    assert.equal(typeof direct[name], 'function');
    assert.equal(typeof shell[name], 'function');
  }
});

const media = (extra = {}) => ({ task: 'research', model: 'claude:opus', chosen: false, provider: 'claude', ...extra });
test('resolveMediaModel: automatic gives Sonnet to the web look-up and the picture search on Claude; on Codex the look-up keeps the content model and the search gets the fast model', () => {
  assert.equal(modelResolution.resolveMediaModel(media()), 'claude:sonnet');
  assert.equal(modelResolution.resolveMediaModel(media({ task: 'image' })), 'claude:sonnet');
  const codex = { provider: 'codex', model: 'gpt-5.5' };
  assert.equal(modelResolution.resolveMediaModel(media(codex)), 'gpt-5.5');
  assert.equal(modelResolution.resolveMediaModel(media({ ...codex, task: 'image' })), modelResolution.FALLBACK_MODEL);
});
test('resolveMediaModel: a model chosen by hand is kept for pictures only; the web look-up is automatic, on the service of the run', () => {
  assert.equal(modelResolution.resolveMediaModel(media({ task: 'image', model: 'claude:fable', chosen: true })), 'claude:fable');
  assert.equal(modelResolution.resolveMediaModel(media({ task: 'image', chosen: true })), 'claude:opus', 'a hand-picked model equal to the content model is still kept');
  assert.equal(modelResolution.resolveMediaModel(media({ model: 'claude:fable', chosen: true })), 'claude:sonnet');
  assert.equal(modelResolution.resolveMediaModel(media({ model: 'gpt-5.5', provider: 'codex', chosen: true })), 'gpt-5.5', 'a run moved to the other service looks up there too');
});

test('settings page: the model and level row has no control, only where to set them; the AI connection page lists the models found and looks again on request', () => {
  const { tab, plugin } = groupedTab();
  const asked = []; plugin.modelDiscoveryState = provider => ({ provider, status: 'ready', models: [] }); plugin.refreshModelDiscovery = async provider => { asked.push(provider); };
  const rows = flattenDefinitions(tab.getSettingDefinitions());
  const seen = { desc: '' }; let click;
  const status = { text: '', setText(value) { this.text = value; } };
  const setting = { descEl: { createDiv: () => status }, setName() { return this; }, setDesc(value) { seen.desc = value; return this; }, addButton(cb) { cb({ setButtonText() { return this; }, onClick(run) { click = run; return this; } }); return this; } };
  rows.find(row => row.name === 'Model and reasoning level').render(setting);
  assert.match(seen.desc, /chat box/);
  rows.find(row => row.name === 'Available models').render(setting);
  assert.notEqual(status.text, ''); assert.deepEqual(asked, [], 'known models are not looked up again');
  click(); assert.deepEqual(asked, ['codex', 'claude']);
});
test('settings page: all on and all off leave the model and the level alone', async () => {
  const { tab, plugin } = groupedTab({ settings: { cliModel: 'gpt-a', cliReasoning: 'medium' } });
  plugin.saveSettings = async () => {}; plugin.rereadAllViews = () => {}; tab.updateKeepingFocus = () => {};
  for (const on of [true, false]) {
    await tab.setQualityPreset(on);
    assert.deepEqual([plugin.settings.autoShortResearch, plugin.settings.cliModel, plugin.settings.cliReasoning], [on, 'gpt-a', 'medium']);
  }
});

const providerError = load('ai/provider-error.ts');
test('a new user who never chose a model gets the Codex default; a Codex failure moves a Claude-only user to Sonnet, never Opus', () => {
  const { settingsFromSaved } = load('settings-from-saved.ts');
  for (const saved of [null, {}, { cliModel: '' }]) assert.equal(settingsFromSaved(saved, 'en').cliModel, modelResolution.FALLBACK_MODEL);
  const available = ['gpt-5.6-luna', 'claude:sonnet', 'claude:opus', 'claude:haiku'];
  assert.equal(providerError.otherProviderModel('codex', available, modelResolution.FALLBACK_MODEL), 'claude:sonnet', 'a Codex failure moves a Claude-only user to Sonnet, never Opus');
  assert.equal(providerError.otherProviderModel('codex', ['claude:opus', 'claude:haiku'], modelResolution.FALLBACK_MODEL), null);
});
test('picture books have their own models, as before the shared model: plan Sonnet, author Opus, pictures Haiku, proofread Sonnet; the shared choice does not move them', () => {
  const { settingsFromSaved } = load('settings-from-saved.ts');
  const fresh = settingsFromSaved({ cliModel: 'claude:sonnet' }, 'en');
  assert.deepEqual([fresh.bookPlanModel, fresh.bookWriteModel, fresh.bookImageModel, fresh.bookProofModel], ['claude:sonnet', 'claude:opus', 'claude:haiku', 'claude:sonnet']);
  assert.equal(settingsFromSaved({ cliModel: 'claude:opus' }, 'en').cliModel, 'claude:opus', 'a saved choice is never overwritten');
});

// ---- 語氣範本 (tone templates) on the settings page ----
test('tone templates: a new install gets the built-ins in its language; a saved list (even an empty one) is kept', () => {
  const { settingsFromSaved } = load('main.ts', { obsidian });
  const { builtinPlainTemplates } = load('core/plain-language/templates.ts');
  assert.deepEqual(plain(settingsFromSaved(null, 'zh-TW').plainTemplates), plain(builtinPlainTemplates('zh-TW')));
  assert.deepEqual(plain(settingsFromSaved({ language: 'zh-CN' }).plainTemplates), plain(builtinPlainTemplates('zh-CN')), 'an upgrade without the key is seeded');
  assert.equal(settingsFromSaved({ language: 'en' }).plainTemplates.length, 5);
  assert.deepEqual(plain(settingsFromSaved({ language: 'en', plainTemplates: [] }).plainTemplates), [], 'deleting them all is kept');
  assert.deepEqual(plain(settingsFromSaved({ language: 'en', plainTemplates: [{ name: 'Mine', tone: 'My tone' }, { name: 'x' }] }).plainTemplates), [{ name: 'Mine', tone: 'My tone' }]);
});

function templatesList(list) {
  const { renderPlainTemplateList } = load('ui/plain-templates-list.ts', { obsidian });
  const page = { list, saved: 0 };
  const store = { list: () => page.list, async save(next) { page.list = next; page.saved++; } };
  page.root = dom.element('div');
  renderPlainTemplateList(page.root, store);
  page.rows = () => dom.findAll(page.root, item => dom.hasCls(item, 'vam-plain-template-row'));
  page.fields = () => dom.findAll(page.root, item => item.tag === 'input' || item.tag === 'textarea');
  page.editor = () => dom.find(page.root, item => dom.hasCls(item, 'vam-plain-template-editor'));
  page.press = async label => { dom.button(page.root, label).click(); await dom.tick(); };
  page.fill = async (name, tone) => { const [n, t] = page.fields(); n.value = name; t.value = tone; await page.press(ui('ui.save')); };
  return page;
}
const ui = key => require('../support.cjs').load('i18n.ts').translate('en', key);
const addLabel = () => `＋ ${ui('ui.plain_templates_add')}`;

test('tone templates: the list shows one row per template (name, start of its tone, Delete only), then ＋ New template', () => {
  const page = templatesList([{ name: '白話', tone: '寫'.repeat(60) }, { name: '我的', tone: '短' }]);
  assert.deepEqual(page.rows().map(row => dom.texts(row)[0]), ['白話', '我的']);
  assert.match(dom.texts(page.rows()[0])[1], /……$/, 'a long tone shows its start');
  assert.deepEqual(dom.buttons(page.root), [ui('ui.plain_templates_delete'), ui('ui.plain_templates_delete'), addLabel()]);
  assert.equal(page.fields().length, 0, 'a closed row has no fields');
});

test('tone templates: a click opens a row in place; Save keeps the change, Cancel and Escape drop it, an empty name keeps it open', async () => {
  const page = templatesList([{ name: 'A', tone: 'a' }, { name: 'B', tone: 'b' }]);
  page.rows()[0].click();
  assert.deepEqual(page.fields().map(field => field.value), ['A', 'a']);
  page.rows()[0].click();
  assert.deepEqual(page.fields().map(field => field.value), ['B', 'b'], 'one row is open at a time');
  await page.fill('  B  2 ', 'b2');
  assert.deepEqual(plain(page.list), [{ name: 'A', tone: 'a' }, { name: 'B 2', tone: 'b2' }]);
  assert.equal(page.fields().length, 0, 'saving closes the row');
  page.rows()[0].click();
  page.fields()[0].value = 'changed';
  await page.press(ui('ui.cancel'));
  assert.equal(page.list[0].name, 'A');
  page.rows()[0].click();
  page.editor().keydown({ key: 'Escape', target: page.fields()[0] });
  assert.equal(page.fields().length, 0);
  page.rows()[0].click();
  await page.fill('', 'x');
  assert.equal(page.fields().length, 2);
  assert.equal(page.saved, 1);
});

test('tone templates: ＋ New template opens an empty row and adds it at the end; Delete removes a row without opening it', async () => {
  const page = templatesList([{ name: 'A', tone: 'a' }, { name: 'B', tone: 'b' }]);
  await page.press(addLabel());
  assert.deepEqual(page.fields().map(field => field.value), ['', '']);
  await page.fill('新的', '新語氣');
  assert.deepEqual(plain(page.list.map(item => item.name)), ['A', 'B', '新的']);
  await page.press(ui('ui.plain_templates_delete'));
  assert.deepEqual(plain(page.list.map(item => item.name)), ['B', '新的']);
  assert.equal(page.fields().length, 0);
  assert.equal(page.saved, 2);
});

test('tone templates: a row opened while a save is still being written stays open when the write ends', async () => {
  const { renderPlainTemplateList } = load('ui/plain-templates-list.ts', { obsidian });
  let list = [{ name: 'A', tone: 'a' }, { name: 'B', tone: 'b' }];
  let finish;
  const root = dom.element('div');
  renderPlainTemplateList(root, { list: () => list, save(next) { list = next; return new Promise(resolve => { finish = resolve; }); } });
  dom.button(root, ui('ui.plain_templates_delete')).click();
  dom.find(root, item => dom.hasCls(item, 'vam-plain-template-row')).click();
  const [name] = dom.findAll(root, item => item.tag === 'input');
  name.value = 'typing';
  finish();
  await dom.tick();
  assert.equal(dom.findAll(root, item => item.tag === 'input')[0], name, 'the open row is not drawn again');
  assert.equal(name.value, 'typing');
});

test('tone templates: the settings section is one row with the intro and the same list', () => {
  const { plainTemplatesGroup } = load('ui/plain-templates-setting.ts', { obsidian });
  const group = plainTemplatesGroup({ settings: { plainTemplates: [] }, saveSettings: async () => {}, recordFailure() {} });
  assert.equal(group.items.length, 1);
  const settingEl = dom.element('div');
  const setting = { settingEl, setName() { return this; }, setDesc(desc) { this.desc = desc; return this; } };
  group.items[0].render(setting);
  assert.equal(setting.desc, ui('ui.plain_templates_intro'));
  assert.deepEqual(dom.buttons(settingEl), [addLabel()]);
});
