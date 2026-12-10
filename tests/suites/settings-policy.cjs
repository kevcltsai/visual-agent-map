// Settings and model-policy unit tests use their owning modules, not the plugin shell.
const assert = require('node:assert/strict');
const { test, load, plain } = require('../support.cjs');
const { DEFAULT_SETTINGS } = load('core/repository-settings.ts');

const modelResolution = load('ai/model-resolution.ts');
const resolveInput = (extra = {}) => ({ current: { model: 'cur', reasoning: 'low' }, ...extra });
test('model resolution: run-once beats override and current, and keeps current reasoning when none is given', () => {
  const out = modelResolution.resolveTaskModel(resolveInput({ runOnce: { model: 'once' }, override: { model: 'ov', reasoning: 'high' } }));
  assert.deepEqual(plain(out), { model: 'once', reasoning: 'low', origin: 'run-once' });
  const withReasoning = modelResolution.resolveTaskModel(resolveInput({ runOnce: { model: 'once', reasoning: 'medium' } }));
  assert.equal(withReasoning.reasoning, 'medium');
});
test('model resolution: override beats current', () => {
  const out = modelResolution.resolveTaskModel(resolveInput({ override: { model: 'ov', reasoning: 'high' } }));
  assert.deepEqual(plain(out), { model: 'ov', reasoning: 'high', origin: 'override' });
});
test('model resolution: current is used when nothing else is set', () => {
  assert.deepEqual(plain(modelResolution.resolveTaskModel(resolveInput())), { model: 'cur', reasoning: 'low', origin: 'current' });
});
test('model resolution: an empty run-once model does not count and falls to override then current', () => {
  const withOverride = modelResolution.resolveTaskModel(resolveInput({ runOnce: { model: '' }, override: { model: 'ov', reasoning: 'low' } }));
  assert.equal(withOverride.origin, 'override');
  const whitespace = modelResolution.resolveTaskModel(resolveInput({ runOnce: { model: '  ' } }));
  assert.equal(whitespace.origin, 'current');
});
test('model resolution: the single fallback constant is the default current model', () => {
  assert.equal(modelResolution.FALLBACK_MODEL, DEFAULT_SETTINGS.cliModel);
});

test('N1: a data.json that still carries sampleTourVersionSeen loads without error and the key is dropped', () => {
  const { settingsFromSaved } = load('settings-from-saved.ts');
  const result = settingsFromSaved({ sampleTourVersionSeen: 3, workspaceInitialized: true, language: 'en' });
  assert.ok(!('sampleTourVersionSeen' in result));
  assert.ok(!JSON.stringify(result).includes('sampleTourVersionSeen'));
  assert.equal(result.workspaceInitialized, true);
  assert.equal(result.language, 'en');
});

test('share book open: shareOpenMapIds keeps only strings and is absent when empty or not an array', () => {
  const { settingsFromSaved } = load('settings-from-saved.ts');
  assert.deepEqual(Array.from(settingsFromSaved({ shareOpenMapIds: ['a', 3, null, 'b'] }).shareOpenMapIds), ['a', 'b']);
  assert.ok(!('shareOpenMapIds' in settingsFromSaved({ shareOpenMapIds: [] })));
  assert.ok(!('shareOpenMapIds' in settingsFromSaved({ shareOpenMapIds: 'a' })));
  assert.ok(!('shareOpenMapIds' in settingsFromSaved(null)));
});


test('mapChatRecords defaults off and sanitizes', () => {
  const saved = load('settings-from-saved.ts');
  assert.equal(DEFAULT_SETTINGS.mapChatRecords, false);
  assert.equal(saved.settingsFromSaved(null).mapChatRecords, false);
  assert.equal(saved.settingsFromSaved({}).mapChatRecords, false);
  for (const bad of ['true', 1, 'yes', null, {}, [], 0]) assert.equal(saved.settingsFromSaved({ mapChatRecords: bad }).mapChatRecords, false, String(bad));
  assert.equal(saved.settingsFromSaved({ mapChatRecords: false }).mapChatRecords, false);
  assert.equal(saved.settingsFromSaved({ mapChatRecords: true }).mapChatRecords, true);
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

const treeInput = (extra = {}) => { const input = { content: { model: 'claude:sonnet', reasoning: 'high' }, model: '', reasoning: 'medium', fastAvailable: () => true, ...extra }; return { provider: load('ai/providers/provider.ts').providerForModel(input.content.model), ...input }; };
test('resolveTreeModel: automatic on Claude is the Claude fast model with the tree reasoning, never the content reasoning', () => {
  assert.deepEqual(plain(modelResolution.resolveTreeModel(treeInput())), { model: 'claude:haiku', reasoning: 'medium' });
  assert.deepEqual(plain(modelResolution.resolveTreeModel(treeInput({ model: '   ' }))), { model: 'claude:haiku', reasoning: 'medium' }, 'blank counts as automatic');
});
test('resolveTreeModel: automatic on Codex is the Codex fast model and stays on the content model\'s provider', () => {
  const out = modelResolution.resolveTreeModel(treeInput({ content: { model: 'gpt-5.5', reasoning: 'high' } }));
  assert.deepEqual(plain(out), { model: modelResolution.FALLBACK_MODEL, reasoning: 'medium' });
  assert.equal(modelResolution.FAST_TREE_MODELS.claude, 'claude:haiku'); assert.equal(modelResolution.FAST_TREE_MODELS.codex, modelResolution.FALLBACK_MODEL);
  const asked = []; modelResolution.resolveTreeModel(treeInput({ content: { model: 'gpt-5.5', reasoning: 'high' }, fastAvailable: model => { asked.push(model); return true; } }));
  assert.deepEqual(asked, [modelResolution.FALLBACK_MODEL], 'availability is asked for the content provider\'s fast model only');
});
test('resolveTreeModel: when the fast model is missing the content model runs with low reasoning (tree reasoning high does not raise it)', () => {
  for (const content of [{ model: 'claude:opus', reasoning: 'high' }, { model: 'gpt-5.5', reasoning: 'medium' }]) {
    assert.deepEqual(plain(modelResolution.resolveTreeModel(treeInput({ content, reasoning: 'high', fastAvailable: () => false }))), { model: content.model, reasoning: 'low' });
  }
});
test('resolveTreeModel: a chosen model runs with the tree reasoning; the content setting and availability are not consulted', () => {
  let asked = 0;
  const out = modelResolution.resolveTreeModel(treeInput({ model: ' claude:opus ', reasoning: 'high', fastAvailable: () => { asked++; return false; } }));
  assert.deepEqual(plain(out), { model: 'claude:opus', reasoning: 'high' }); assert.equal(asked, 0);
  assert.deepEqual(plain(modelResolution.resolveTreeModel(treeInput({ model: 'gpt-5.5', content: { model: 'claude:sonnet', reasoning: 'low' } }))), { model: 'gpt-5.5', reasoning: 'medium' }, 'a chosen model may be of the other provider');
});


test('saved settings: data from before the tree setting keeps the content model and reasoning and gets the tree defaults', () => {
  const { settingsFromSaved } = load('settings-from-saved.ts');
  const old = settingsFromSaved({ cliModel: 'claude:opus', cliReasoning: 'high', language: 'en' });
  assert.equal(old.cliModel, 'claude:opus'); assert.equal(old.cliReasoning, 'high');
  assert.equal(old.treeModel, ''); assert.equal(old.treeReasoning, 'low');
  assert.equal(DEFAULT_SETTINGS.treeModel, ''); assert.equal(DEFAULT_SETTINGS.treeReasoning, 'low');
  const fresh = settingsFromSaved(null);
  assert.equal(fresh.treeModel, ''); assert.equal(fresh.treeReasoning, 'low'); assert.equal(fresh.cliModel, DEFAULT_SETTINGS.cliModel);
});
test('saved settings: a saved tree setting is kept (model trimmed), and invalid values fall back without touching the content setting', () => {
  const { settingsFromSaved } = load('settings-from-saved.ts');
  const kept = settingsFromSaved({ treeModel: ' claude:haiku ', treeReasoning: 'high', cliModel: 'gpt-5.5', cliReasoning: 'medium' });
  assert.equal(kept.treeModel, 'claude:haiku'); assert.equal(kept.treeReasoning, 'high'); assert.equal(kept.cliModel, 'gpt-5.5'); assert.equal(kept.cliReasoning, 'medium');
  for (const bad of [7, null, {}, ['x'], true]) assert.equal(settingsFromSaved({ treeModel: bad, treeReasoning: bad }).treeModel, '', `treeModel ${JSON.stringify(bad)}`);
  for (const bad of ['', 'maximum', 7, null, {}]) assert.equal(settingsFromSaved({ treeReasoning: bad }).treeReasoning, 'low', `treeReasoning ${JSON.stringify(bad)}`);
  const bad = settingsFromSaved({ treeModel: 7, treeReasoning: 'maximum', cliModel: 'claude:opus', cliReasoning: 'high' });
  assert.equal(bad.cliModel, 'claude:opus'); assert.equal(bad.cliReasoning, 'high');
});

