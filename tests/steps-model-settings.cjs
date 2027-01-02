// One model and one reasoning level for all AI work: the move from the separate settings, and the menu in the chat box.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian, plain, DEFAULT_SETTINGS } = require('./support.cjs');
const dom = require('./support-dom.cjs');

const { settingsFromSaved } = load('main.ts', { obsidian });
const migration = load('core/model-settings-migration.ts');
const save = settings => JSON.parse(JSON.stringify(settings));
const OLD = ['treeModel', 'treeReasoning', 'researchModel', 'imageSearchModel'];
// The old format, as version 0.38 wrote it.
const owner = { cliModel: 'claude:opus', cliReasoning: 'medium', treeModel: 'claude:opus', treeReasoning: 'low', researchModel: '', imageSearchModel: '', language: 'zh-TW' };

test('separate settings become the content pair; the old values are backed up and the old keys go', () => {
  const now = settingsFromSaved(owner);
  assert.equal(now.cliModel, 'claude:opus'); assert.equal(now.cliReasoning, 'medium'); assert.equal(now.language, 'zh-TW');
  const { language: _language, ...old } = owner;
  assert.deepEqual(plain(now.modelSettingsBackup), old);
  for (const key of OLD) assert.ok(!(key in now), `${key} is gone`);
  assert.deepEqual(plain(migration.modelMigrationNotice(owner)), { changed: true, mediaReset: false });
});

test('the move runs once: saved data loads the same again, tells nothing, and a later change never touches the backup', () => {
  const first = save(settingsFromSaved(owner));
  assert.equal(migration.hasSplitModelSettings(first), false); assert.equal(migration.modelMigrationNotice(first), null);
  assert.deepEqual(save(settingsFromSaved(first)), first);
  const changed = save(settingsFromSaved({ ...first, cliModel: 'gpt-5.5', cliReasoning: 'high' }));
  assert.equal(changed.cliModel, 'gpt-5.5'); assert.equal(changed.cliReasoning, 'high');
  assert.deepEqual(changed.modelSettingsBackup, first.modelSettingsBackup);
});

test('old keys that come back from an older version on another device do not overwrite the backup or the choice, and say nothing again', () => {
  const synced = { ...save(settingsFromSaved(owner)), cliModel: 'claude:sonnet', treeModel: 'claude:haiku', treeReasoning: 'high' };
  const now = settingsFromSaved(synced);
  assert.equal(now.cliModel, 'claude:sonnet'); assert.equal(now.modelSettingsBackup.treeModel, 'claude:opus');
  assert.equal(migration.modelMigrationNotice(synced), null);
});

test('every old combination of models and levels lands on the content model, and on its level (automatic becomes low)', () => {
  for (const cliModel of ['claude:opus', 'gpt-5.5', 'custom-model'])
    for (const treeModel of ['', 'claude:haiku', 'gpt-5.5', cliModel])
      for (const cliReasoning of ['auto', 'low', 'medium', 'high'])
        for (const treeReasoning of ['auto', 'low', 'medium', 'high']) {
          const old = { cliModel, cliReasoning, treeModel, treeReasoning };
          const now = settingsFromSaved(old);
          assert.deepEqual([now.cliModel, now.cliReasoning], [cliModel, cliReasoning === 'auto' ? 'low' : cliReasoning], JSON.stringify(old));
          assert.deepEqual(plain(now.modelSettingsBackup), old);
          const told = migration.modelMigrationNotice(old);
          const same = treeModel === cliModel && treeReasoning === cliReasoning && cliReasoning !== 'auto';
          assert.equal(told === null, same, `old values are told only when some work changes: ${JSON.stringify(old)}`);
        }
});

test('missing and broken old values fall back without an error; own web and picture models are told as dropped', () => {
  const broken = settingsFromSaved({ cliModel: 7, cliReasoning: null, treeModel: {}, treeReasoning: 3, researchModel: ['x'] });
  assert.equal(typeof broken.cliReasoning, 'string'); assert.deepEqual(plain(broken.modelSettingsBackup), {});
  assert.equal(migration.modelMigrationNotice({ ...owner, imageSearchModel: 'claude:haiku' }).mediaReset, true);
  assert.equal(migration.modelMigrationNotice({ cliModel: 'claude:opus', cliReasoning: 'auto' }).changed, true, 'the automatic level is now a fixed one');
});

test('a new install and data without the old settings migrate nothing', () => {
  for (const saved of [null, undefined, {}, { cliModel: 'claude:opus', cliReasoning: 'high' }]) {
    assert.equal(migration.hasSplitModelSettings(saved), false); assert.equal(migration.modelMigrationNotice(saved), null);
    assert.ok(!settingsFromSaved(saved).modelSettingsBackup);
  }
  assert.deepEqual([DEFAULT_SETTINGS.cliModel, DEFAULT_SETTINGS.cliReasoning], ['gpt-5.6-luna', 'low']);
});

test('the notice stays until it is clicked away, names the model used now and where to change it, and says that search models are automatic', () => {
  const shown = [];
  const { tellModelMigration } = load('experiences/visual-map/model-choices.ts', { obsidian: { ...obsidian, Notice: class { constructor(text, ms) { shown.push([text, ms]); } } } });
  const plugin = { modelDiscovery: { state: () => ({ models: [] }) }, settings: settingsFromSaved({ ...owner, treeModel: '', treeReasoning: 'auto', researchModel: 'claude:haiku' }) };
  tellModelMigration(plugin, null); assert.equal(shown.length, 0);
  tellModelMigration(plugin, migration.modelMigrationNotice({ ...owner, treeModel: '', treeReasoning: 'auto', researchModel: 'claude:haiku' }));
  assert.equal(shown.length, 1); assert.equal(shown[0][1], 0);
  assert.match(shown[0][0], /^All work now uses Claude · Opus, Medium\. To change it, click the model name in the chat box\. Web and picture/);
  shown.length = 0;
  const sameModel = { cliModel: 'claude:opus', cliReasoning: 'medium', treeModel: 'claude:opus', treeReasoning: 'medium' };
  assert.equal(migration.modelMigrationNotice(sameModel), null, 'nothing runs on another model: nothing is said');
  tellModelMigration(plugin, migration.modelMigrationNotice({ ...sameModel, imageSearchModel: 'claude:haiku' }));
  assert.match(shown[0][0], /^Web and picture searches/, 'only what changed is told');
});

test('a notice that stays starts the whole column under the map header, and gives the place back when the last one is gone', () => {
  let header = { height: 48, top: 78, bottom: 126.3, left: 44, right: 1440 }; let left; const vars = {}, classes = new Set(); let held = [];
  let runs; const place = box => ({ getBoundingClientRect: () => box, closest: () => ({ querySelector: () => (runs ? place(runs) : null) }) });
  const ownerDocument = { querySelectorAll: selector => (/notices/.test(selector) ? (classes.size ? [column] : []) : [place({ height: 0 }), place(header)]) };
  const column = { getBoundingClientRect: () => ({ top: 22, bottom: 89, left: 1144, right: 1440 }), ownerDocument, style: { setProperty: (name, value) => { vars[name] = value; } }, addClass: cls => classes.add(cls), removeClass: cls => classes.delete(cls), hasClass: cls => classes.has(cls), querySelector: () => held[0] ?? null };
  const Notice = class { constructor() { this.containerEl = { parentElement: column, ownerDocument, addClass: () => held.push(this) }; } };
  class MutationObserver { constructor(run) { left = run; } observe() {} disconnect() {} }
  const { upgradeNotice, backgroundResultNotice, keepNoticesClear } = require('./support-replay.cjs').load('ui/background-run.ts', { obsidian: { ...obsidian, Notice } }, { MutationObserver });
  upgradeNotice('one'); backgroundResultNotice('done', undefined, 15000);
  assert.ok(classes.has('vam-notices-under-header')); assert.equal(vars['--vam-notice-top'], '127px');
  runs = { height: 40, bottom: 167, left: 44, right: 1440 }; keepNoticesClear(ownerDocument); assert.equal(vars['--vam-notice-top'], '167px', 'below the line of the AI work and its keys');
  held.pop(); left(); assert.equal(classes.size, 1, 'one is still there');
  held.pop(); left(); assert.equal(classes.size, 0);
  header = { height: 48, top: 500, bottom: 548, right: 1440 }; upgradeNotice('map in the lower pane'); assert.equal(classes.size, 0, 'nothing covered, nothing moved');
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../styles.css'), 'utf8');
  assert.match(css, /\.notice-container\.vam-notices-under-header \{ top: var\(--vam-notice-top\); \}/);
});
test('the cost of a setting is set apart from its description', () => {
  const { costNote } = load('ui/settings-tab.ts', { obsidian });
  const said = [];
  costNote({ descEl: { appendText: text => said.push(text), createDiv: ({ text }) => said.push(text) } }, 'Higher takes longer');
  assert.deepEqual(said, [' ', 'Higher takes longer']);
});

// ---- the choice ----
function choicePlugin(efforts = {}) {
  const plugin = { settings: { cliModel: 'claude:opus', cliReasoning: 'high' }, currentModelListeners: new Set(), saves: 0, saveSettings: async () => { plugin.saves++; }, rereadAllViews() {}, views: () => [], modelDiscovery: { state: () => ({ status: 'ready', models: [], reasoningEfforts: efforts }) } };
  return plugin;
}
const choices = load('experiences/visual-map/model-choices.ts', { obsidian: { ...obsidian, Notice: class {} } });
test('a model that cannot run at the current level moves it to one it has, in the same save', async () => {
  const plugin = choicePlugin({ 'gpt-a': ['low', 'medium'], 'gpt-b': ['low', 'medium', 'high'], 'gpt-c': ['minimal'] });
  const heard = []; choices.subscribeCurrentModel(plugin, () => heard.push({ ...plugin.settings }));
  await choices.setCurrentModel(plugin, 'gpt-a');
  assert.deepEqual([plugin.settings.cliModel, plugin.settings.cliReasoning, plugin.saves, heard.length], ['gpt-a', 'medium', 1, 1]);
  await choices.setCurrentReasoning(plugin, 'high'); await choices.setCurrentModel(plugin, 'gpt-b');
  assert.equal(plugin.settings.cliReasoning, 'high', 'a level the model has stays');
  await choices.setCurrentModel(plugin, 'gpt-c'); assert.equal(plugin.settings.cliReasoning, 'high', 'nothing known about the levels: kept');
});

test('a saved level the model cannot run at is sent as one it has; the setting itself stays', () => {
  const plugin = choicePlugin({ 'gpt-a': ['low', 'medium'] });
  plugin.settings.cliModel = 'gpt-a';
  assert.deepEqual(plain(choices.currentModelChoice(plugin)), { model: 'gpt-a', reasoning: 'medium' });
  assert.equal(plugin.settings.cliReasoning, 'high');
});

// ---- the menu ----
const { ModelMenu } = load('experiences/visual-map/model-menu.ts', { obsidian });
function menuFixture({ running = () => null, models = ['claude:opus', 'claude:sonnet', 'gpt-5.5'], levels = () => ['low', 'medium', 'high'] } = {}) {
  const doc = { activeElement: null, listeners: {}, addEventListener(name, fn) { (this.listeners[name] ??= []).push(fn); }, removeEventListener(name, fn) { this.listeners[name] = this.listeners[name].filter(f => f !== fn); } };
  const box = dom.element('div'); box.root = doc; box.ownerDocument = doc;
  const foot = box.createDiv('foot');
  const now = { model: 'claude:opus', reasoning: 'medium' }, told = new Set(), calls = [];
  const changed = () => { for (const tell of [...told]) tell(); };
  const source = {
    current: () => ({ ...now }), models: () => models, levels,
    label: id => ({ 'claude:opus': 'Claude · Opus', 'claude:sonnet': 'Claude · Sonnet', 'gpt-5.5': 'Codex · gpt-5.5' })[id] ?? id,
    setModel: async model => { calls.push(model); now.model = model; changed(); }, setReasoning: async level => { calls.push(level); now.reasoning = level; changed(); },
    watch: tell => { told.add(tell); return () => told.delete(tell); }
  };
  const menu = new ModelMenu(box, foot, { source, id: 'menu', running, opening: () => calls.push('opening') });
  const button = foot.children[0], pop = box.children.find(item => dom.hasCls(item, 'vam-model-menu'));
  for (const el of [button, pop]) el.ownerDocument = doc;
  const rows = group => dom.findAll(pop, item => item.dataset?.group === group);
  return { doc, menu, now, told, calls, changed, button, pop, rows, said: () => dom.texts(pop).join('|'), checked: group => rows(group).filter(row => row.attrs['aria-checked'] === 'true') };
}

test('menu: models told while it is being built redraw the menu but do not call the host, whose box is not ready', () => {
  const doc = { activeElement: null, addEventListener() {}, removeEventListener() {} };
  const box = dom.element('div'); box.root = doc; box.ownerDocument = doc;
  let tell, hostCalls = 0;
  const source = { current: () => ({ model: 'm', reasoning: 'low' }), models: () => ['m'], levels: () => ['low'], label: id => id, setModel: async () => {}, setReasoning: async () => {}, watch: fn => { tell = fn; fn(); return () => {}; } };
  new ModelMenu(box, box.createDiv('foot'), { source, id: 'menu', running: () => null, changed: () => { hostCalls++; }, opening() {} });
  assert.equal(hostCalls, 0); tell(); assert.equal(hostCalls, 1);
});

test('menu: the button says provider, model and level; the menu groups the models by service and marks the choice', () => {
  const f = menuFixture();
  assert.equal(f.button.children.map(part => part.text).join(''), 'Claude Opus · Medium');
  assert.equal(f.button.attrs['aria-label'], 'Model and reasoning level: Claude Opus, Medium');
  assert.equal(f.pop.hidden, true);
  f.button.click();
  assert.equal(f.pop.hidden, false); assert.equal(f.button.attrs['aria-expanded'], 'true'); assert.deepEqual(f.calls, ['opening']);
  assert.deepEqual(f.rows('model').map(row => row.children[0].text), ['Opus', 'Sonnet', 'gpt-5.5']);
  assert.deepEqual(f.rows('level').map(row => row.text), ['Low', 'Medium', 'High'], 'no automatic level');
  assert.equal(f.checked('model').length, 1); assert.equal(f.checked('level')[0].text, 'Medium');
  assert.equal(f.doc.activeElement, f.checked('model')[0], 'the focus starts on the chosen model');
});

test('menu: a pick is saved, the menu stays open, and the focus goes to the new choice; picking the same one saves nothing', () => {
  const f = menuFixture(); f.button.click();
  f.rows('model')[0].click(); assert.deepEqual(f.calls, ['opening']);
  f.rows('model')[2].click();
  assert.deepEqual(f.calls, ['opening', 'gpt-5.5']); assert.equal(f.pop.hidden, false); assert.equal(f.doc.activeElement, f.checked('model')[0]);
  f.rows('level')[2].click();
  assert.equal(f.calls.at(-1), 'high'); assert.equal(f.doc.activeElement, f.checked('level')[0]); assert.match(f.said(), /uses the most/);
  assert.equal(f.button.children.map(part => part.text).join(''), 'Codex gpt-5.5 · High');
});

test('menu: the arrow keys choose and wrap around, Escape closes only the menu and returns to the button, a press outside closes it', () => {
  const f = menuFixture(); f.button.click();
  f.rows('level')[1].keydown({ key: 'ArrowRight' }); assert.equal(f.now.reasoning, 'high');
  f.rows('level')[2].keydown({ key: 'ArrowRight' }); assert.equal(f.now.reasoning, 'low');
  f.rows('model')[0].keydown({ key: 'ArrowUp' }); assert.equal(f.now.model, 'gpt-5.5');
  let stopped = 0; f.pop.keydown({ key: 'Escape', stopPropagation: () => stopped++ });
  assert.equal(f.pop.hidden, true); assert.equal(stopped, 1); assert.equal(f.doc.activeElement, f.button);
  f.button.click();
  for (const fn of [...f.doc.listeners.pointerdown]) fn({ target: dom.element('div') });
  assert.equal(f.pop.hidden, true); assert.equal(f.doc.listeners.pointerdown.length, 0);
});

test('menu: while a message runs on another pair it says so; with the same pair, or nothing running, it does not', () => {
  let run = { model: 'claude:opus', reasoning: 'medium' };
  const f = menuFixture({ running: () => run }); f.button.click();
  assert.doesNotMatch(f.said(), /still uses/);
  f.rows('level')[0].click(); assert.match(f.said(), /This message still uses Claude Opus · Medium\. A new choice starts with the next one\./);
  run = null; f.changed(); assert.doesNotMatch(f.said(), /still uses/);
});

test('menu: a model that is not offered any more stays listed and says so; a model with one level cannot change it; unsupported levels are left out', () => {
  const gone = menuFixture({ models: ['gpt-5.5'] }); gone.button.click();
  assert.equal(gone.rows('model').length, 2); assert.match(gone.said(), /Can't be used now, pick another/);
  const one = menuFixture({ levels: () => ['medium'] }); one.button.click();
  assert.equal(one.rows('level').length, 0); assert.match(one.said(), /cannot be changed/); assert.equal(one.button.children[2].text, '');
  const two = menuFixture({ levels: () => ['low', 'medium'] }); two.button.click();
  assert.deepEqual(two.rows('level').map(row => row.text), ['Low', 'Medium']);
});

test('menu: a change made elsewhere shows at once, and a disposed menu stops listening', () => {
  const f = menuFixture(); f.now.model = 'claude:sonnet'; f.changed();
  assert.equal(f.button.children[1].text, 'Sonnet');
  f.menu.dispose(); assert.equal(f.told.size, 0);
});

test('a book run that started at the old level "automatic" goes on with its own models, at low', () => {
  const { bookRunModels } = load('core/book-pipeline/run-models.ts');
  const models = { planModel: 'claude:opus', authorModel: 'claude:opus', imageModel: 'claude:haiku', proofModel: 'claude:sonnet' };
  assert.deepEqual(plain(bookRunModels({ ...models, reasoning: 'auto' })), { ...models, reasoning: 'low' });
  assert.equal(bookRunModels({ ...models, reasoning: 'extreme' }), undefined);
});

// Picture books have their own four models again (#547): a version where books followed the shared model kept them only in the backup.
const OLD_BOOKS = { bookPlanModel: 'claude:opus', bookWriteModel: 'claude:sonnet', bookImageModel: 'claude:haiku', bookProofModel: 'claude:opus' };

test('books: the four book models saved only in the backup come back as the settings; a saved value wins; none: the defaults', () => {
  const { language: _language, ...old } = owner;
  const shared = { cliModel: 'gpt-6-sol', cliReasoning: 'medium', language: 'zh-TW', modelSettingsBackup: { ...old, ...OLD_BOOKS } };
  const now = save(settingsFromSaved(shared));
  for (const [key, value] of Object.entries(OLD_BOOKS)) assert.equal(now[key], value, `${key} comes back from the backup`);
  assert.equal(now.cliModel, 'gpt-6-sol', 'the shared model is untouched');
  assert.deepEqual(now.modelSettingsBackup, { ...old, ...OLD_BOOKS }, 'the backup is kept');
  assert.equal(migration.modelMigrationNotice(shared), null, 'nothing is said');
  assert.equal(settingsFromSaved({ ...shared, bookWriteModel: 'claude:opus' }).bookWriteModel, 'claude:opus', 'a value saved since wins over the backup');
  const fresh = settingsFromSaved({ cliModel: 'gpt-6-sol' });
  assert.deepEqual([fresh.bookPlanModel, fresh.bookWriteModel, fresh.bookImageModel, fresh.bookProofModel], ['claude:sonnet', 'claude:opus', 'claude:haiku', 'claude:sonnet'], 'the defaults of before');
});

test('books: the book models are settings, not old ones: saving and loading again keeps them, migrates nothing and tells nothing', () => {
  const saved = save({ ...settingsFromSaved({ cliModel: 'claude:opus', cliReasoning: 'low' }), ...OLD_BOOKS });
  assert.equal(migration.hasSplitModelSettings(saved), false);
  assert.equal(migration.modelMigrationNotice(saved), null);
  assert.deepEqual(save(settingsFromSaved(saved)), saved);
});

test("books: this device's backup wins, key by key, over one that an older version on another device cut short", () => {
  const { withModelBackup } = load('experiences/visual-map/model-choices.ts', { obsidian });
  const { language: _language, ...old } = owner;
  const full = { ...old, ...OLD_BOOKS };
  const app = { loadLocalStorage: key => (key === 'vam-model-settings-backup' ? full : null) };
  const synced = { cliModel: 'claude:opus', cliReasoning: 'medium', modelSettingsBackup: old };
  const read = settingsFromSaved(withModelBackup(app, synced));
  assert.equal(read.bookWriteModel, 'claude:sonnet');
  assert.deepEqual(save(read).modelSettingsBackup, full);
  assert.equal(withModelBackup({ loadLocalStorage: () => null }, synced), synced);
});

test('books: a new book runs on the book models, not the shared one; a started book keeps its own', () => {
  const { bookRunConfig } = load('experiences/visual-map/model-choices.ts', { obsidian });
  const { keepRunModels } = load('core/book-pipeline/run-models.ts');
  const config = bookRunConfig({
    settings: { ...DEFAULT_SETTINGS, ...OLD_BOOKS, claudeUsageNoticeSeen: true, codexUsageNoticeSeen: true },
    currentModelChoice: () => ({ model: 'gpt-6-sol', reasoning: 'high' }),
    aiRuntime: { runtimeFor: model => ({ capabilities: { id: model.startsWith('claude:') ? 'claude' : 'codex' } }) }
  });
  assert.deepEqual([config.planModel, config.authorModel, config.imageModel, config.proofModel], Object.values(OLD_BOOKS));
  assert.equal(config.reasoning, 'high', 'the level stays the shared one');
  const fresh = keepRunModels({ phase: 'chapters' }, config);
  assert.equal(fresh.state.models.authorModel, 'claude:sonnet');
  const started = { planModel: 'gpt-6-sol', authorModel: 'gpt-6-sol', imageModel: 'gpt-5.6-luna', proofModel: 'gpt-6-sol', reasoning: 'low' };
  assert.equal(keepRunModels({ phase: 'chapters', models: started }, config).config.authorModel, 'gpt-6-sol', 'a book started on the shared model goes on with it');
});
