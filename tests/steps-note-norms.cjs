// What a researched card's note keeps, whichever style writes it. The default style was once swapped for one whose prompt did not
// say these, and nothing failed: notes lost the source numbers and the page sentences under them. Every built-in style is run here;
// a new style, or a new way to choose the sections, fails until it says them too.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, loadSource } = require('./support-replay.cjs');

const m = loadSource(`
export { assembleTaskPrompt, promptStepOf, selectionFromContext } from "./core/steps/task/assemble";
export { builtinTemplateText } from "./core/blocks/builtin";
export { BUILTIN_RECIPES, KIND_DEFAULT_RECIPE } from "./ai/note-style-recipe";
export { templateFromDetail } from "./ai/detail-sections";
export { standardTemplate } from "./ai/detail-templates";
export { noteLanguageOf } from "./i18n";
`);
const { AiTaskService } = load('core/ai-task-service.ts');
const LANGUAGES = ['zh-TW', 'zh-CN', 'en'];
const base = { title: 'Topic', today: '2026-01-15', summary: '', rules: '', detail: '', task: 'T', ancestors: '', workingFindings: '', sourceContext: '', mode: 'task', researchMode: 'research', researchDepth: 'normal', visualMode: 'off' };
const lookup = extra => ({ researchMode: 'local', lookup: { text: 'Facts', webEvents: [], outlined: true, ...extra } });
const own = language => m.templateFromDetail(['Answer', 'Pitfalls', 'Sources', 'Update log'].map(name => `### ${name}\nBody.`).join('\n\n'), m.noteLanguageOf(language)).template;

/** Every way a plain topic's note is written under "AI suggested", the default. */
const AI_ROUTES = {
  decided: () => ({ aiSections: 'decide' }),
  'decided, whole rewrite': () => ({ aiSections: 'decide', updateMode: 'fresh', detail: 'Old' }),
  'full research': () => ({ aiSections: 'decide', ...lookup() }),
  'full research, whole rewrite': () => ({ aiSections: 'decide', updateMode: 'fresh', detail: 'Old', ...lookup() }),
  'quick research': () => ({ aiSections: 'decide', researchDepth: 'fast', ...lookup({ searchedPages: [] }) }),
  'full research, shared writing rules': () => ({ aiSections: 'decide', writingCore: true, ...lookup() }),
  'quick research, shared writing rules': () => ({ aiSections: 'decide', writingCore: true, researchDepth: 'fast', ...lookup({ searchedPages: [] }) }),
  followed: language => ({ aiSections: 'follow', detail: 'Old', detailTemplate: own(language) })
};
const promptOf = (extra, language, template) => {
  const context = { ...base, outputLanguage: language, ...extra };
  const selection = m.selectionFromContext(context, language);
  if (template) selection.template = { id: template, body: m.builtinTemplateText(template, m.noteLanguageOf(language)) };
  return m.assembleTaskPrompt(selection, m.promptStepOf(context), context, language, 'codex').text;
};

// The rule, the words that say it, and the routes that need not: a structure with a first section of its own, or the reason beside it.
const FIRST_ANSWERS = /第一句直接回答|用一到三句直接回答|answers? (?:the topic's question|it) directly/i;
const NORMS = {
  'the first section answers the question first': { said: FIRST_ANSWERS, not: ['followed'] },
  'two to four reasons, a conclusion and a reason each, no background': { said: /2–4 [點点]理由[^\n]*[結结][論论]加一句理由[^\n]*不放背景|2[-–]4 reasons[^\n]*reason[^\n]*background/i, not: ['followed'] },
  'disputes, counterexamples, conditions and what was not covered': { said: /反例[^\n]*[適适]用[條条]件[^\n]*[沒没]涵[蓋盖]|counterexamples[^\n]*(?:conditions|conclusions apply)[^\n]*did not cover/i },
  'the sources section only lists sources': { said: /只放[來来]源清[單单][^\n]*不重述正文|holds only the (?:source list|list of sources)[^\n]*(?:without restating|not repeat)/i },
  'the update log is one line': { said: /只新增一行|只[寫写]一行|one line/i, not: ['decided, whole rewrite', 'full research, whole rewrite'] }
};
const AI_ONLY = {
  'the number of points the user asked for': /使用者指定了[數数]量|用[戶户]指定了[數数]量|asks for a number of points/i,
  'what was not found is said': /[查][無无]|Not found/i
};

for (const language of LANGUAGES)
  test(`every rule of the note is said on every route of the default style, and by the two general templates (${language})`, () => {
    assert.equal(m.KIND_DEFAULT_RECIPE.topic, 'builtin:ai-suggested', 'a new default style: add its routes to this file first');
    const routes = Object.entries(AI_ROUTES).map(([name, extra]) => [name, promptOf(extra(language), language)]);
    for (const template of ['standard', 'textbook']) routes.push([template, promptOf({}, language, template)]);
    for (const [name, text] of routes) {
      for (const [rule, { said, not = [] }] of Object.entries(NORMS)) if (!not.includes(name)) assert.match(text, said, `${name}: ${rule}`);
      if (name in AI_ROUTES) for (const [rule, said] of Object.entries(AI_ONLY)) if (name !== 'followed' || !/found/.test(rule)) assert.match(text, said, `${name}: ${rule}`);
    }
  });

test('the whole rewrite is not told both to write an update log and not to', () => {
  for (const name of ['decided, whole rewrite', 'full research, whole rewrite']) {
    const text = promptOf(AI_ROUTES[name]('zh-TW'), 'zh-TW');
    assert.match(text, /不要寫更新紀錄段/);
    assert.doesNotMatch(text, /最後一段固定叫「更新紀錄」/);
  }
});

test('a chart and the summary callout are left to the format rules; quick research still draws none', () => {
  const full = promptOf(AI_ROUTES['full research']('zh-TW'), 'zh-TW');
  assert.match(full, /\[!summary\]/);
  assert.match(full, /```mermaid```/);
  assert.doesNotMatch(full, /不寫 Mermaid|不放進 callout|不畫圖表/);
  assert.match(promptOf(AI_ROUTES['quick research']('zh-TW'), 'zh-TW'), /不畫圖表、示意圖或 Mermaid/);
});

test('the shared writing rules change how the note is written and nothing else, only when they are on', async () => {
  const { settingsFromSaved } = load('settings-from-saved.ts');
  assert.equal(settingsFromSaved({}).writingCore, undefined);
  assert.equal(settingsFromSaved({ writingCore: 'yes' }).writingCore, undefined);
  assert.equal(settingsFromSaved({ writingCore: true }).writingCore, true);
  const sent = async (on, extra, language) => {
    const prompts = [];
    const runtime = { runTask: async prompt => { prompts.push(prompt); return JSON.stringify({ summary: 'S', detail: REPLY, suggestions: [], visualReferences: [] }); } };
    const service = new AiTaskService({ pluginDirectory: () => '/plugin', language: () => language, defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false, exchanges: () => undefined, codexRuntime: () => runtime, ...(on === undefined ? {} : { writingCore: () => on }) });
    await service.askModel({ ...base, outputLanguage: language, ...extra }, 'gpt-6-luna', 'low');
    assert.equal(prompts.length, 1);
    return prompts[0];
  };
  for (const language of LANGUAGES) {
    for (const route of ['full research', 'quick research']) {
      const extra = AI_ROUTES[route](language);
      const off = await sent(false, extra, language), on = await sent(true, extra, language);
      assert.equal(await sent(undefined, extra, language), off);
      assert.match(on, language === 'en' ? /words a ten-year-old can follow/ : /小[學学]五年[級级]/);
      assert.doesNotMatch(on, /\{\{/);
      // Everything before the note's own rules and after them is the same, character for character.
      const start = language === 'en' ? 'The sections of this note follow the outline' : off.match(/[這这]篇[筆笔][記记]的段落照/)[0];
      const around = text => { const at = text.indexOf(start); assert.ok(at > 0); return [text.slice(0, at), text.slice(text.indexOf('\n\n', at))]; };
      assert.deepEqual(around(on), around(off), `${language}, ${route}`);
      // Of the rules themselves, the forms, the grid, the closing sections and the questions to the user stay word for word.
      const kept = around(off)[0].length, rules = text => text.slice(kept).split('\n\n')[0].split('\n');
      const gone = rules(off).filter(line => !rules(on).includes(line));
      assert.ok(gone.length <= 7, gone.join('\n'));
    }
    // A card whose sections nobody outlined, and an integration, are written as before.
    for (const extra of [{ aiSections: 'decide' }, { aiSections: 'follow', detail: 'Old', detailTemplate: own(language) }, { mode: 'synthesize', researchMode: 'local' }])
      assert.equal(await sent(true, { searchOptional: true, ...extra }, language), await sent(false, { searchOptional: true, ...extra }, language));
  }
});

test('an example marked the way the shared writing rules ask for owes no source, in either language', () => {
  const { owesSource } = load('core/unfound-numbers.ts');
  for (const [marked, plain] of [['假設一杯賣 100 元，成本 60 元，毛利就是 40 元。', '一杯賣 100 元，成本 60 元，毛利就是 40 元。'], ['Assume a cup sells for 100 dollars and costs 60 dollars.', 'A cup sells for 100 dollars and costs 60 dollars.']]) {
    assert.equal(owesSource(marked), false, marked);
    assert.equal(owesSource(plain), true, plain);
  }
});

// The numbers do not hang on the prompt: whatever the style, the AI's links become numbers after the writing.
const A = 'https://a.example.org/rent';
const B = 'https://b.example.org/cost';
const REPLY = `### Answer\n\nRents rose 3% ([Site A](${A})).\n\n| Item | Value | Source |\n|---|---|---|\n| Rent | 3 | [B](${B}) |\n\n### Sources\n\n- [The A report](${A})\n- [The B report](${B})\n\n### Update log\n\nNew.`;
const write = async extra => {
  const service = new AiTaskService({
    pluginDirectory: () => '/plugin', language: () => 'en', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false, exchanges: () => undefined,
    codexRuntime: () => ({ runTask: async (_prompt, _model, _effort, _schema, controls) => {
      if (extra.researchMode !== 'local') controls.onWebSearch?.({ method: 'item/completed', params: { item: { type: 'webSearch', action: { type: 'openPage', url: A } } } });
      return JSON.stringify({ summary: 'S', detail: REPLY, suggestions: [], visualReferences: [] });
    } })
  });
  return (await service.askModel({ ...base, searchOptional: true, outputLanguage: 'en', ...extra }, 'gpt-6-luna', 'low')).detail;
};
const body = detail => detail.slice(0, detail.indexOf('### Sources'));

test('every built-in style: the text carries numbers only and the sources section lists what they stand for', async () => {
  const styles = Object.fromEntries(m.BUILTIN_RECIPES.filter(recipe => recipe.id !== 'aim').map(recipe => [recipe.id, { styleSelection: { template: { id: recipe.structure, body: m.builtinTemplateText(recipe.structure, 'en') }, format: { id: 'none', body: '' }, tone: { id: 'academic' } } }]));
  assert.ok(Object.keys(styles).length >= 7);
  const routes = { ...styles, ...Object.fromEntries(Object.entries(AI_ROUTES).filter(([name]) => !name.startsWith('quick research')).map(([name, extra]) => [name, extra('en')])), integration: { mode: 'synthesize', researchMode: 'local' } };
  for (const [name, extra] of Object.entries(routes)) {
    const detail = await write(extra);
    assert.doesNotMatch(body(detail), /\]\(https?:/, `${name}: no link in the text`);
    assert.match(body(detail), /Rents rose 3%\[\^1\]\./, name);
    assert.match(body(detail), /\| Rent \| 3 \| \[\^2\] \|/, name);
    assert.match(detail, /### Sources\n\n\[\^1\]: \[The A report\]\(https:\/\/a\.example\.org\/rent\)[^\n]*\n\[\^2\]: \[The B report\]\(https:\/\/b\.example\.org\/cost\)/, name);
  }
});

test('quick research keeps its own rule: no source beside a sentence, neither a link nor a number', async () => {
  const detail = await write({ aiSections: 'decide', researchDepth: 'fast', ...lookup({ searchedPages: [{ url: A, title: 'The A report' }] }) });
  assert.doesNotMatch(body(detail), /\]\(https?:|\[\^/);
});

test('an edit without research, a merge and an adaptive answer keep their links as written', async () => {
  for (const extra of [{ researchMode: 'local' }, { mode: 'merge', researchMode: 'local' }, { detailFormat: 'adaptive' }]) assert.match(await write(extra), /Rents rose 3% \(\[Site A\]\(/, JSON.stringify(extra));
});
