// 研究總編輯 G4: a planned run's prompt shows no old summary, gives the ancestors as titles only, drops the "keep both
// statements" rule and the log line, and asks for conditional results when a multiplier or divisor is missing.
// Runs without a plan keep their text byte for byte. Fake runners only; no real AI.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource, load: loadModule, promptsFor } = require('./support-replay.cjs');

const BRIEF = '- Question to answer: Q-one\n- Own figures: Total cost';
const OLD = 'ZQOLDSUMMARY';
const ANC1 = 'ZQANCSUMONE';
const ANC2 = 'ZQANCSUMTWO';
const ctxFor = language => {
  const understanding = language === 'en' ? 'Current understanding' : '目前理解';
  return {
    title: 'Topic T', today: '2026-01-15', summary: OLD, rules: 'R0', detail: 'DETAILMARK existing text', task: 'Do task X',
    ancestors: `- Ancestor Title One\n  ${understanding}: first line\n- ${ANC1}\n- Ancestor Title Two\n  ${understanding}: ${ANC2}`,
    ancestorPath: '- Ancestor Title One\n- Ancestor Title Two',
    workingFindings: 'FINDINGMARK', sourceContext: 'Source [S1]: fact', mode: 'task', researchMode: 'local', researchDepth: 'normal', visualMode: 'off'
  };
};
const lastPrompt = async (context, language) => (await promptsFor(context, { language })).at(-1).prompt;
const LANGS = ['en', 'zh-TW'];
const KEEP_BOTH = { en: 'keep both statements', 'zh-TW': '兩種說法都保留' };
const LOG_LINE = { en: 'Disagrees with an earlier conclusion', 'zh-TW': '與先前結論不一致' };
const THIS_RUN = { en: "this run's value", 'zh-TW': '這次的值' };
const LABEL_OLD_ANC = { en: 'Ancestor topic context', 'zh-TW': '祖先議題背景' };
const LABEL_NEW_ANC = { en: 'Where this topic sits in the map', 'zh-TW': '這篇筆記在地圖中的位置' };

const cases = [];
for (const mode of ['merge', 'top', 'fresh']) {
  cases.push({ name: `research ${mode}`, mode, extra: { mode: 'task', updateMode: mode } });
  cases.push({ name: `integration ${mode}`, mode, extra: { mode: 'synthesize', updateMode: mode } });
}

for (const c of cases) {
  test(`G4 ${c.name}: a planned prompt has no old summary and no ancestor summaries, keeps the ancestor titles and the Detail where the mode needs it`, async () => {
    for (const language of LANGS) {
      const base = { ...ctxFor(language), ...c.extra };
      const planned = await lastPrompt({ ...base, planBrief: BRIEF }, language);
      assert.ok(!planned.includes(OLD), `${language}: the card's old summary is gone`);
      assert.ok(!planned.includes(ANC1) && !planned.includes(ANC2), `${language}: the ancestors' old summaries are gone`);
      assert.ok(!planned.includes(LABEL_OLD_ANC[language]), `${language}: the old ancestor label is gone`);
      assert.ok(planned.includes(LABEL_NEW_ANC[language]), `${language}: the ancestors have a reader-facing label`);
      assert.ok(planned.includes('Ancestor Title One') && planned.includes('Ancestor Title Two'), `${language}: the titles stay`);
      assert.ok(planned.includes('FINDINGMARK') && planned.includes('Do task X'), `${language}: findings and task stay`);
      // A fresh integration shows the old note as one source (LABEL_DETAIL_FRESH); a fresh research never shows it.
      if (c.mode === 'fresh' && c.extra.mode === 'task') assert.ok(!planned.includes('DETAILMARK'), `${language}: fresh research never shows the Detail`);
      else assert.ok(planned.includes('DETAILMARK'), `${language}: the Detail stays`);
      // The same context without a plan is untouched.
      const plain = await lastPrompt(base, language);
      assert.ok(plain.includes(OLD) && plain.includes(ANC1) && plain.includes(ANC2), `${language}: unplanned keeps all summaries`);
      assert.ok(plain.includes(LABEL_OLD_ANC[language]) && !plain.includes(LABEL_NEW_ANC[language]), `${language}: unplanned keeps its label`);
    }
  });
}

for (const c of cases.filter(item => item.mode === 'merge')) {
  test(`G4 ${c.name}: the planned prompt has no keep-both rule and no log line, says the same figure is written once with this run's value; the unplanned one keeps the rule`, async () => {
    for (const language of LANGS) {
      const base = { ...ctxFor(language), ...c.extra };
      const planned = await lastPrompt({ ...base, planBrief: BRIEF }, language);
      const plain = await lastPrompt(base, language);
      // An unplanned integration carries the integration rule in place of the conflict rule (keep-both and log line).
      if (c.extra.mode === 'synthesize') assert.ok(!plain.includes(KEEP_BOTH[language]) && !plain.includes(LOG_LINE[language]), `${language}: unplanned integration has no conflict rule`);
      else assert.ok(plain.includes(KEEP_BOTH[language]) && plain.includes(LOG_LINE[language]), `${language}: unplanned has the rule`);
      assert.ok(!planned.includes(KEEP_BOTH[language]), `${language}: no keep-both`);
      assert.ok(!planned.includes(LOG_LINE[language]), `${language}: no log line`);
      assert.ok(planned.toLowerCase().includes(THIS_RUN[language]), `${language}: this run's value`);
      // Settled "no source" statements are still deleted, source disagreement is still stated, user text stays.
      assert.ok(language === 'en' ? /delete that statement/.test(planned) : planned.includes('刪除那句舊說法'), `${language}: settled statements go`);
      assert.ok(language === 'en' ? /disagree/.test(planned) : planned.includes('矛盾'), `${language}: source disagreement is stated`);
      assert.ok(language === 'en' ? /written by the user|the user wrote/i.test(planned) : planned.includes('使用者手寫'), `${language}: user text stays`);
    }
  });
}

for (const c of cases) {
  test(`G4 ${c.name}: no text of the planned prompt says both "keep both" and "only this run's value"`, async () => {
    for (const language of LANGS) {
      const planned = await lastPrompt({ ...ctxFor(language), ...c.extra, planBrief: BRIEF }, language);
      assert.ok(!(planned.includes(KEEP_BOTH[language]) && planned.toLowerCase().includes(THIS_RUN[language])), language);
    }
  });
}

for (const kind of ['task', 'synthesize']) {
  test(`G4 ${kind} top: a planned top run states the current value and its date and does not discuss the old text; unplanned top is unchanged`, async () => {
    for (const language of LANGS) {
      const base = { ...ctxFor(language), mode: kind, updateMode: 'top' };
      const planned = await lastPrompt({ ...base, planBrief: BRIEF }, language);
      const plain = await lastPrompt(base, language);
      const marker = language === 'en' ? 'the date it holds for' : '成立的日期';
      assert.ok(planned.includes(marker), `${language}: current value and date`);
      assert.ok(!plain.includes(marker), `${language}: unplanned top has no such text`);
    }
  });
}

test('G4 figures: a missing multiplier or divisor gives 2 or 3 labelled conditional results, value carries the condition, never a fact or a source; the additive rule stays', async () => {
  for (const language of LANGS) {
    const prompt = await lastPrompt({ ...ctxFor(language), planFigureNames: ['Total cost'] }, language);
    if (language === 'en') {
      assert.match(prompt, /2 or 3 conditional results/);
      assert.match(prompt, /If the margin is 60%/);
      assert.match(prompt, /has not been found/);
      assert.match(prompt, /`value` carries the same conditional wording/);
      assert.match(prompt, /never presented as a fact or given a source/);
      assert.doesNotMatch(prompt, /give the formula only/);
      assert.match(prompt, /excluding utilities, at least X/);
    } else {
      assert.match(prompt, /2 或 3 個條件式結果/);
      assert.match(prompt, /若毛利率 60%/);
      assert.match(prompt, /還沒查到/);
      assert.match(prompt, /value 也寫成同樣的條件式/);
      assert.match(prompt, /不當成事實，也不附來源/);
      assert.doesNotMatch(prompt, /只寫算式/);
      assert.match(prompt, /不含水電，至少 X/);
    }
  }
});

test('G4 quoting: the notes, the brief and the parent quote a conditional result with its condition, and a parent may conclude conditionally', async () => {
  const S = loadSource('export * from "./core/research-plan";');
  for (const language of LANGS) {
    const rules = await lastPrompt({ ...ctxFor(language), planBrief: BRIEF }, language);
    const synth = await lastPrompt({ ...ctxFor(language), mode: 'synthesize', planBrief: BRIEF }, language);
    const quote = language === 'en' ? /conditional result.{0,60}with its condition/s : /條件式結果.{0,30}連同條件/s;
    assert.match(rules, quote, `${language}: plan-brief-rules`);
    assert.match(synth, language === 'en' ? /conditional conclusion/ : /條件式結論/, `${language}: parent may conclude conditionally`);
    for (const mode of ['merge', 'top', 'fresh'])
      assert.match(await lastPrompt({ ...ctxFor(language), mode: 'synthesize', updateMode: mode, planBrief: BRIEF }, language), quote, `${language} ${mode}: synthesize-plan`);
    const plan = { assumptions: [], common: '', cards: [{ id: 'a', question: 'Q', points: [], needs: [], ask: '', links: [] }, { id: 'b', question: 'Q', points: [], needs: ['a'], ask: '', links: [] }], figures: [{ name: 'Daily cups', owner: 'a' }] };
    const brief = S.buildCardBrief({ plan, cardId: 'b', titleOf: id => id, prerequisites: ['a'], reported: new Map([['Daily cups', { value: 'If margin 60%, about 90 cups (assumption)', note: 'margin not found' }]]), language });
    assert.match(brief, language === 'en' ? /conditional result.{0,80}with its condition/s : /條件式結果.{0,40}連同條件/s, `${language}: the brief's other-figures text`);
    assert.ok(brief.includes('If margin 60%, about 90 cups (assumption)'), 'the conditional value is carried as reported');
  }
});

test('G4 planner: the planner request still receives each card\'s own summary through the tree', () => {
  const S = loadSource('export * from "./core/steps/research-plan/step";');
  const tree = [{ id: 'r', parentId: null, title: 'Root', summary: 'ROOTSUMMARYTEXT' }, { id: 'k', parentId: 'r', title: 'Kid', summary: 'USERSUMMARYTEXT' }];
  const nodes = S.buildResearchPlanNodes(tree, id => tree.find(n => n.id === id), new Map([['k', 'research']]), 'r');
  const prompt = S.researchPlanStep.render({ rootQuestion: 'Root', nodes, requirements: '', userWords: [], language: 'en', model: 'm', reasoning: 'low' });
  assert.ok(prompt.includes('USERSUMMARYTEXT') && prompt.includes('ROOTSUMMARYTEXT'));
});

test('a planned prompt asks for the same basis as the notes it builds on; a prompt without a plan does not', async () => {
  const same = { en: 'on the same basis as that note', 'zh-TW': '算法要和那篇相同' };
  for (const language of LANGS)
    for (const mode of ['task', 'synthesize']) {
      const base = { ...ctxFor(language), mode };
      assert.ok((await lastPrompt({ ...base, planBrief: BRIEF }, language)).includes(same[language]), `${language} ${mode}`);
      assert.ok(!(await lastPrompt(base, language)).includes(same[language]), `${language} ${mode} without a plan`);
    }
});
