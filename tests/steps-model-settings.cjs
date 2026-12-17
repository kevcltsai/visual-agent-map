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
  assert.deepEqual(plain(migration.modelMigrationNotice(owner)), { before: { chat: { model: 'claude:opus', reasoning: 'low' }, content: { model: 'claude:opus', reasoning: 'medium' } }, mediaReset: false, booksChanged: false });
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
          assert.equal(!told.before, same, `old values are told only when some work changes: ${JSON.stringify(old)}`);
        }
});

test('missing and broken old values fall back without an error; own web and picture models are told as dropped', () => {
  const broken = settingsFromSaved({ cliModel: 7, cliReasoning: null, treeModel: {}, treeReasoning: 3, researchModel: ['x'] });
  assert.equal(typeof broken.cliReasoning, 'string'); assert.deepEqual(plain(broken.modelSettingsBackup), {});
  assert.equal(migration.modelMigrationNotice({ ...owner, imageSearchModel: 'claude:haiku' }).mediaReset, true);
  assert.equal(migration.modelMigrationNotice({ cliModel: 'claude:opus', cliReasoning: 'auto' }).before.chat.reasoning, '', 'data from before the tree setting');
});

test('a new install and data without the old settings migrate nothing', () => {
  for (const saved of [null, undefined, {}, { cliModel: 'claude:opus', cliReasoning: 'high' }]) {
    assert.equal(migration.hasSplitModelSettings(saved), false); assert.equal(migration.modelMigrationNotice(saved), null);
    assert.ok(!settingsFromSaved(saved).modelSettingsBackup);
  }
  assert.deepEqual([DEFAULT_SETTINGS.cliModel, DEFAULT_SETTINGS.cliReasoning], ['gpt-5.6-luna', 'low']);
});

test('the notice stays until it is clicked away and names the new pair, the old ones and the dropped search models', () => {
  const shown = [];
  const { tellModelMigration } = load('experiences/visual-map/model-choices.ts', { obsidian: { ...obsidian, Notice: class { constructor(text, ms) { shown.push([text, ms]); } } } });
  const plugin = { modelDiscovery: { state: () => ({ models: [] }) }, settings: settingsFromSaved({ ...owner, treeModel: '', treeReasoning: 'auto', researchModel: 'claude:haiku' }) };
  tellModelMigration(plugin, null); assert.equal(shown.length, 0);
  tellModelMigration(plugin, migration.modelMigrationNotice({ ...owner, treeModel: '', treeReasoning: 'auto', researchModel: 'claude:haiku' }));
  assert.equal(shown.length, 1); assert.equal(shown[0][1], 0);
  assert.match(shown[0][0], /Claude · Opus, Medium.*chat Fast \(automatic\), Auto.*writing Claude · Opus, Medium.*Web and picture/s);
});

test('an upgrade notice is taken off the header buttons to the bottom right; a second one joins it', () => {
  const { upgradeNotice } = load('ui/background-run.ts', { obsidian: { ...obsidian, Notice: class { constructor() { this.containerEl = { ownerDocument: { body } }; made.push(this.containerEl); } } } });
  const made = [], places = [];
  const body = { querySelector: selector => places.find(place => selector === `.${place.cls}`) ?? null, createDiv: cls => { const place = { cls, held: [], appendChild(el) { this.held.push(el); } }; places.push(place); return place; } };
  upgradeNotice('one'); upgradeNotice('two');
  assert.equal(places.length, 1); assert.deepEqual(places[0].held, made);
  const rule = require('node:fs').readFileSync(require('node:path').join(__dirname, '../styles.css'), 'utf8').match(/\.vam-upgrade-notices \{([^}]*)\}/)[1];
  assert.match(rule, /position: fixed; right: 12px; bottom: 96px;/); assert.doesNotMatch(rule, /top:/);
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
  assert.equal(gone.rows('model').length, 2); assert.match(gone.said(), /unavailable/i);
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

// Picture books (the last step of the move): the shared model plans and writes, pictures and the proofread follow its provider.
const OLD_BOOKS = { bookPlanModel: 'claude:opus', bookWriteModel: 'claude:opus', bookImageModel: 'claude:haiku', bookProofModel: 'claude:sonnet' };

test('books: the shared model plans and writes; pictures and the proofread get an automatic model of the same provider', () => {
  const { bookModels } = load('core/book-pipeline/run-models.ts');
  assert.deepEqual(plain(bookModels('claude:opus')), { planModel: 'claude:opus', authorModel: 'claude:opus', imageModel: 'claude:haiku', proofModel: 'claude:sonnet' });
  assert.deepEqual(plain(bookModels('gpt-6-sol')), { planModel: 'gpt-6-sol', authorModel: 'gpt-6-sol', imageModel: 'gpt-5.6-luna', proofModel: 'gpt-6-sol' }, 'Codex never reaches a Claude model');
});

test('books: the four old settings are backed up and go; the notice speaks of books only when a new book runs on other models', () => {
  const saved = { ...owner, ...OLD_BOOKS };
  const now = save(settingsFromSaved(saved));
  for (const key of Object.keys(OLD_BOOKS)) { assert.ok(!(key in now), `${key} is gone`); assert.equal(now.modelSettingsBackup[key], OLD_BOOKS[key]); }
  assert.equal(now.modelSettingsBackup.treeReasoning, 'low');
  assert.equal(migration.modelMigrationNotice(saved).booksChanged, false, 'the same four models as before');
  assert.equal(migration.modelMigrationNotice({ ...saved, bookPlanModel: 'claude:sonnet' }).booksChanged, true);
  assert.deepEqual(save(settingsFromSaved(now)), now, 'the second load changes nothing'); assert.equal(migration.modelMigrationNotice(now), null);
});

test('books: settings that already moved to one model keep that backup and choice, get the book values added, and are told about books only', () => {
  const { cliModel, cliReasoning, language, ...kept } = owner;
  const before = { cliModel: 'gpt-5.5', cliReasoning: 'medium', ...kept };
  const saved = { cliModel: 'claude:opus', cliReasoning: 'high', language, modelSettingsBackup: before, ...OLD_BOOKS, bookPlanModel: 'claude:sonnet' };
  const now = save(settingsFromSaved(saved));
  assert.equal(now.cliModel, 'claude:opus'); assert.equal(now.cliReasoning, 'high');
  assert.deepEqual(now.modelSettingsBackup, { ...before, ...OLD_BOOKS, bookPlanModel: 'claude:sonnet' });
  assert.deepEqual(plain(migration.modelMigrationNotice(saved)), { mediaReset: false, booksChanged: true });
  assert.equal(migration.modelMigrationNotice({ ...saved, bookPlanModel: 'claude:opus' }), null, 'nothing changes: nothing to say');
  // The old keys come back from another device later: the backup keeps the first values, and nothing is said again.
  const again = { ...now, ...OLD_BOOKS, bookWriteModel: 'claude:haiku' };
  assert.deepEqual(save(settingsFromSaved(again)).modelSettingsBackup, now.modelSettingsBackup); assert.equal(migration.modelMigrationNotice(again), null);
});

test('books: an older run without stored models goes on with the book settings of then; a new book takes the shared model', () => {
  const { bookRunConfig } = load('experiences/visual-map/model-choices.ts', { obsidian });
  const { keepRunModels } = load('core/book-pipeline/run-models.ts');
  const config = extra => bookRunConfig({
    settings: { ...DEFAULT_SETTINGS, ...extra }, currentModelChoice: () => ({ model: 'claude:opus', reasoning: 'medium' }),
    aiRuntime: { runtimeFor: model => ({ capabilities: { id: model.startsWith('claude:') ? 'claude' : 'codex' } }) }
  });
  const old = { ...OLD_BOOKS, bookPlanModel: 'claude:sonnet', bookWriteModel: 'claude:haiku' };
  const c = config({ modelSettingsBackup: old });
  assert.equal(c.planModel, 'claude:opus'); assert.equal(c.authorModel, 'claude:opus'); assert.equal(c.reasoning, 'medium');
  const run = keepRunModels({ phase: 'chapters' }, c);
  assert.deepEqual(plain(run.state.models), { planModel: 'claude:sonnet', authorModel: 'claude:haiku', imageModel: 'claude:haiku', proofModel: 'claude:sonnet', reasoning: 'medium' });
  assert.equal(run.config.authorModel, 'claude:haiku');
  assert.equal(keepRunModels({ phase: 'chapters' }, config({})).state.models.authorModel, 'claude:opus', 'no backup: the model in use');
  assert.equal(keepRunModels({ phase: 'done' }, c).config.authorModel, 'claude:opus', 'a finished book: new work on the shared model');
});

test("books: this device's backup wins, key by key, over one that an older version on another device cut short or dropped", () => {
  const { withModelBackup } = load('experiences/visual-map/model-choices.ts', { obsidian });
  const { language: _language, ...old } = owner;
  const full = { ...old, ...OLD_BOOKS, bookWriteModel: 'claude:haiku' };
  const app = { loadLocalStorage: key => (key === 'vam-model-settings-backup' ? full : null) };
  // The step before this one does not know the book keys: it drops them from the backup and writes its defaults back.
  const synced = { cliModel: 'claude:opus', cliReasoning: 'medium', modelSettingsBackup: old, ...OLD_BOOKS, bookPlanModel: 'claude:sonnet' };
  for (const saved of [synced, { ...synced, modelSettingsBackup: undefined }]) {
    const read = withModelBackup(app, saved);
    assert.deepEqual(save(settingsFromSaved(read)).modelSettingsBackup, full);
    assert.equal(migration.modelMigrationNotice(read), null, 'told before');
  }
  const none = { loadLocalStorage: () => null };
  assert.equal(withModelBackup(none, synced), synced); assert.equal(withModelBackup(app, null), null);
});

test('books: a started Claude book stays on Claude when the shared model is on Codex, also without the Claude usage notice; a service never used stays refused', () => {
  const { bookRunConfig } = load('experiences/visual-map/model-choices.ts', { obsidian });
  const { keepRunModels } = load('core/book-pipeline/run-models.ts');
  const config = modelSettingsBackup => bookRunConfig({
    settings: { ...DEFAULT_SETTINGS, modelSettingsBackup, claudeUsageNoticeSeen: false, codexUsageNoticeSeen: false }, currentModelChoice: () => ({ model: 'gpt-6-sol', reasoning: 'low' }),
    aiRuntime: { runtimeFor: model => ({ capabilities: { id: model.startsWith('claude:') ? 'claude' : 'codex' } }) }
  });
  const claude = { planModel: 'claude:sonnet', authorModel: 'claude:opus', imageModel: 'claude:haiku', proofModel: 'claude:sonnet', reasoning: 'medium' };
  assert.deepEqual(plain(keepRunModels({ phase: 'chapters', models: claude }, config(OLD_BOOKS)).state.models), claude);
  assert.equal(keepRunModels({ phase: 'chapters' }, config(OLD_BOOKS)).config.authorModel, 'claude:opus');
  assert.equal(keepRunModels({ phase: 'chapters', models: claude }, config(undefined)).config.authorModel, 'gpt-6-sol', 'a map from someone else cannot bring Claude');
});

test('books: data so old that the chat had its own model compares the books with the model that becomes the shared one', () => {
  const saved = { mapChatModel: 'claude:opus', cliModel: 'gpt-6-sol', cliReasoning: 'low', ...OLD_BOOKS };
  assert.equal(settingsFromSaved(saved).cliModel, 'claude:opus'); assert.equal(migration.modelMigrationNotice(saved), null, 'nothing changes: nothing to say');
});
