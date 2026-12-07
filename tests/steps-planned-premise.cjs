// A final question's premise line travels in ancestorPath; a planned run (research or integration) reduces its ancestors to titles
// but must still show that line, and the context builder never cuts the path.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./support-replay.cjs');
const M = loadSource(`
export { assembleTaskPrompt, selectionFromContext, promptStepOf } from "./core/steps/task/assemble";
export { premiseLine } from "./core/steps/task/fragments";
export { buildPreparedTaskContext } from "./ai/context-builder";
`);
const premise = M.premiseLine('Which plan?', 'Budget 1M, ship by June.');
const path = `- Root R\n${premise}`;
const base = { title: 'Leaf', summary: 'Old summary', rules: '', detail: '', task: 'Do X', ancestors: `- Root R\n  Summary: ${'r'.repeat(300)}`, ancestorPath: path, researchMode: 'local', researchDepth: 'normal', visualMode: 'off', planBrief: '- ask: the share' };
function prompt(mode, language = 'en') {
  const context = { ...base, mode, outputLanguage: language };
  return M.assembleTaskPrompt(M.selectionFromContext(context, language), M.promptStepOf(context), context, language).text ?? '';
}
for (const language of ['en', 'zh-TW'])
  for (const mode of ['task', 'synthesize'])
    test(`planned ${mode} (${language}): ancestors are titles only and the final question's premise line is still sent`, () => {
      const text = prompt(mode, language);
      assert.ok(text.includes(premise), 'premise line present');
      assert.ok(!text.includes('r'.repeat(300)), 'ancestor summaries are not sent');
    });
test('the context builder keeps the premise line when it cuts the ancestor summaries', () => {
  const r = M.buildPreparedTaskContext({ ...base, planBrief: undefined, ancestors: `- Root R\n  Summary: ${'r'.repeat(4000)}` }, 'm', 1_000);
  assert.equal(r.context.ancestorPath, path);
});
