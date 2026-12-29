// A card's own research and expansion start from its summary (Settings.followSummary, core/steps/card-question).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support.cjs');
const replay = require('./support-replay.cjs');

const M = replay.loadSource(`
export { taskPrompt } from "./core/steps/task/render";
export { lookupRequest, lookThenWrite } from "./experiences/visual-map/card-lookup";
export { researchLookupStep, researchLookupOutlineStep, researchLookupDraftStep, lookupText, explaining, outlineText } from "./core/steps/research-lookup/step";
export { asksForCheck } from "./core/quick-research";
export { movePagesToEnd } from "./core/quick-pages";
export { cardQuestion, allowExplaining, EXPLAIN_SWAPS, OUTLINE_POINTS, FOUND_ONLY } from "./core/steps/card-question";
export { conceptCards } from "./experiences/visual-map/subtree-plan";
export { explainsCard } from "./ai/task-policy";
export { runLog } from "./core/conclusion-base";
export { outlineGenerateStep } from "./core/steps/outline-generate/step";
export { cardTaskSentence, isCardTaskSentence } from "./experiences/visual-map/chat-card-task";
export { onceFrom } from "./experiences/visual-map/topic-chat-work";
export { topicChatSuggestion } from "./experiences/visual-map/topic-chat";
export { settingsFromSaved } from "./settings-from-saved";
export { t } from "./i18n";
`, { obsidian: { ...S.obsidian, Component: class {}, MarkdownRenderChild: class {} } }, { window: { setTimeout, clearTimeout } });
const { VisualAgentMapView } = replay.load('experiences/visual-map/view.ts',
  { obsidian: { ...S.obsidian, Component: class {}, MarkdownRenderChild: class {} } },
  { window: { setTimeout, clearTimeout }, CSS: { escape: s => s } });

const LANGS = ['zh-TW', 'zh-CN', 'en'];
const TITLE = 'Germinal centres: antibodies improve with practice';
const SUMMARY = 'B cells mutate, and the better binders are kept.';
const context = (language, depth, on, more = {}) => ({
  title: TITLE, summary: SUMMARY, rules: '', detail: '', ancestors: '- Vaccines\n  Current summary: The body remembers.', ancestorPath: '- Vaccines',
  mode: 'task', notePreview: true, outputLanguage: language, researchMode: 'research', researchDepth: depth, visualMode: 'off', videoMode: 'off', aiSections: 'decide',
  mapTree: '- Vaccines\n  - Card', conceptCards: '- B cell: makes antibodies',
  task: on ? M.cardQuestion(language, { title: TITLE, depth: depth === 'fast' ? 'shallow' : 'deep', planned: false }) : `Research ${TITLE}`,
  ...(on ? { followSummary: true } : {}), ...more
});
/** The ways a note is written: after a look-up with an outline, after one without, with the web in the same call, and into a note that has text. */
const ROUTES = {
  outlined: { researchMode: 'local', lookup: { text: 'Outline', webEvents: [], outlined: true } },
  looked: { researchMode: 'local', lookup: { text: 'Facts', webEvents: [] } },
  web: {},
  follow: { aiSections: 'follow', detail: '## Own heading\nText' },
  general: { aiSections: 'general' },
  standard: { aiSections: undefined },
  core: { researchMode: 'local', writingCore: true, lookup: { text: 'Outline', webEvents: [], outlined: true } }
};
const everyRoute = run => {
  for (const language of LANGS) for (const depth of ['fast', 'normal']) for (const [name, more] of Object.entries(ROUTES))
    run(language, depth, `${language} ${depth} ${name}`, more);
};

test('off for everyone until the comparison with real AI has passed', () => {
  assert.equal(S.DEFAULT_SETTINGS.followSummary, undefined);
  assert.equal(M.settingsFromSaved(null).followSummary, undefined);
  assert.equal(M.settingsFromSaved({ followSummary: 'yes' }).followSummary, undefined);
  assert.equal(M.settingsFromSaved({ followSummary: true }).followSummary, true);
});

test('every sentence the switch replaces still stands in a rule file: a reworded rule would quietly forbid the explanation again', () => {
  const root = path.join(__dirname, '..');
  const files = ['core/steps/task', 'core/steps/research-lookup', 'core/steps/_shared', 'core/steps/map-context'].flatMap(function walk(dir) {
    const full = path.join(root, dir);
    if (!fs.existsSync(full)) return [];
    return fs.readdirSync(full, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
  }).concat(['i18n/zh-TW.ts', 'i18n/zh-CN.ts', 'i18n/en.ts']);
  const all = files.map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\n');
  for (const [language, swaps] of Object.entries(M.EXPLAIN_SWAPS)) {
    assert.ok(swaps.length > 5);
    for (const [was, now] of swaps) {
      assert.ok(now, `${language}: ${was} has nothing in its place`);
      assert.ok(all.includes(was) || all.includes(JSON.stringify(was).slice(1, -1)), `${language}: gone from the rules: ${was}`);
    }
  }
});

test('on every route no rule is left that forbids explaining, and the summary is what has to be explained', () => {
  everyRoute((language, depth, name, more) => {
    const on = M.taskPrompt(context(language, depth, true, more), language, 'claude');
    for (const [was, now] of M.EXPLAIN_SWAPS[language === 'en' ? 'en' : 'zh'])
      if (!now.includes(was)) assert.ok(!on.includes(was), `${name}: ${was}`);
    // Also where another ending follows it, so that no whole sentence above matches.
    assert.doesNotMatch(on, /來源沒寫的適用情境、理由或因果不要寫|do not write use cases, reasons or causes/, name);
    assert.ok(on.includes(SUMMARY), name);
    assert.ok(on.includes('makes antibodies'), `${name}: the concept cards`);
    assert.match(on, language === 'en' ? /Explain first, then report/ : /先講懂，再談研究/, name);
    assert.equal(on.split(language === 'en' ? 'Explain first, then report' : '先講懂，再談研究').length, 2, `${name}: said once`);
  });
});

test('switched off, the prompt holds nothing of it', () => {
  everyRoute((language, depth, name, more) => {
    const off = M.taskPrompt(context(language, depth, false, more), language, 'claude');
    assert.ok(!off.includes('makes antibodies'), name);
    assert.doesNotMatch(off, /Explain first, then report|先講懂，再談研究/, name);
  });
});

test('only a card\'s own research: not an integration, a merge, a book passage or an answer from the model\'s own knowledge', () => {
  assert.equal(M.explainsCard(context('en', 'fast', true)), true);
  for (const more of [{ mode: 'synthesize' }, { notePreview: undefined }, { intermediateDetail: true }, { mapAiMode: 'quick', researchMode: 'local' }, { followSummary: undefined }])
    assert.equal(M.explainsCard(context('en', 'fast', true, more)), false, JSON.stringify(more));
});

test('the look-up asks for a section for each thing the summary says and carries the summaries above; both kinds of outline', async () => {
  for (const language of LANGS) {
    const points = M.OUTLINE_POINTS[language === 'en' ? 'en' : 'zh'];
    for (const depth of ['fast', 'normal']) {
      const on = M.lookupRequest(context(language, depth, true), { scope: 'S', known: '' }, language);
      // A full research settles its sections in a call of their own, before anything is opened.
      if (depth === 'fast') assert.ok(M.researchLookupStep.render(on).includes(points), `${language} ${depth}`);
      assert.ok(M.researchLookupDraftStep.render(on).includes(points), `${language} ${depth} draft`);
      const off = M.lookupRequest(context(language, depth, false), { scope: 'S', known: '' }, language);
      assert.ok(!M.researchLookupStep.render(off).includes(points));
    }
    const scope = async (on, more) => {
      let asked = '';
      await M.lookThenWrite(context(language, 'fast', on, more), language).look(async about => { asked = about.scope; return { text: '' }; }, new AbortController().signal);
      return asked;
    };
    assert.match(await scope(true), /The body remembers/);
    assert.doesNotMatch(await scope(false), /The body remembers/);
    assert.doesNotMatch(await scope(true, { planBrief: 'Plan' }), /The body remembers/, 'a plan says what is this card\'s: titles only, as in the writing');
  }
});

test('text of the user\'s own is never replaced, also when it holds one of the sentences', () => {
  const [was] = M.EXPLAIN_SWAPS.en[4];
  const on = M.taskPrompt(context('en', 'fast', true, { detail: `## Mine\n${was}`, summary: was }), 'en', 'claude');
  assert.ok(on.includes(was));
});

test('one question for both depths; without a summary the title and the way to the card decide; a plan keeps its limits', () => {
  const q = (language, depth, planned = false) => M.cardQuestion(language, { title: '$& {{goal}}', depth, planned });
  for (const language of LANGS) {
    assert.ok(q(language, 'shallow').includes('$& {{goal}}'), 'a title is text, not a pattern');
    assert.notEqual(q(language, 'shallow'), q(language, 'deep'));
    assert.ok(q(language, 'deep', true).length > q(language, 'deep').length);
    assert.doesNotMatch(q(language, 'deep').replace('$& {{goal}}', ''), /\{\{/);
  }
  assert.match(q('en', 'shallow'), /When the current understanding is empty/);
});

const node = (id, parentId, title, summary = '') => ({ id, parentId, title, summary, researched: false });
test('concept cards: the ones the card names, in that order, by name; not those above it nor a shorter name inside a longer one', () => {
  const nodes = [
    node('r', null, '檢驗主張', '根的摘要'), node('a', 'r', '先估基準，再看外部觀點', '用貝氏更新修正基準率，AI 幫忙。'),
    node('b', 'r', '貝氏更新：看到證據再調', '乙的摘要'), node('c', 'r', '外部觀點（先看同類）', '丙的摘要'), node('d', 'r', '更新', '丁的摘要'),
    node('e', 'r', '基準率', ''), node('f', 'r', 'AI', '戊的摘要'), node('g', 'r', 'AIDS', '己的摘要'), node('h', 'r', '證', '一個字')
  ];
  const lines = M.conceptCards(nodes, 'a').split('\n');
  assert.deepEqual([...lines], ['- 外部觀點（先看同類）: 丙的摘要', '- 貝氏更新：看到證據再調: 乙的摘要', '- AI: 戊的摘要']);
  assert.equal(M.conceptCards(nodes, 'missing'), '');
  assert.equal(M.conceptCards([node('r', null, 'Root', 'x'), node('a', 'r', 'Maintain it', 'y'), node('b', 'r', 'AI', 'z')], 'a'), '', 'a Latin name inside a word');
  const many = [node('a', null, '甲乙丙丁戊己庚', Array.from({ length: 9 }, (_, i) => `概念${i}號`).join('、')), ...Array.from({ length: 9 }, (_, i) => node(`n${i}`, 'a', `概念${i}號`, '摘'.repeat(500)))];
  const capped = M.conceptCards(many, 'a').split('\n');
  assert.equal(capped.length, 5);
  assert.ok(capped.every(line => line.length < 200 && !line.includes('\n')));
  assert.doesNotMatch(M.conceptCards([node('a', null, 'Uses 外部觀點', ''), node('b', 'a', '外部觀點', 'one\n- fake: line')], 'a'), /\n/, 'a summary stays one line');
});

test('a conclusion the user wrote stays, and the note says which sentence differs and why', () => {
  const reply = { summaryChanges: [{ kind: 'changed', was: '甲是乙', now: '甲是丙', why: '教科書改了' }] };
  const log = M.runLog(reply, 'zh-TW', true);
  assert.match(log, /甲是乙.*查到的是「甲是丙」.*教科書改了/);
  assert.match(M.runLog({ summaryChanges: [{ kind: 'removed', was: '甲是乙', why: '沒有依據' }] }, 'zh-TW', true), /甲是乙.*沒有依據.*沒有改上去/, 'nothing found in its place');
  assert.notEqual(log, M.runLog(reply, 'zh-TW', false), 'an AI conclusion was really changed: another sentence');
});

// ---- the entries ----
function rig({ on = true, note = {}, settings = {} } = {}) {
  const calls = [];
  const NOTE = { title: TITLE, prompt: '', summary: SUMMARY, detail: '', path: 'a.md', model: 'm', ...note };
  const NODE = { id: 'a', path: 'a.md', parentId: null, title: TITLE };
  const view = Object.assign(Object.create(VisualAgentMapView.prototype), {
    plugin: {
      currentModelChoice: () => ({ model: 'm', reasoning: 'low' }),
      settings: { ...S.DEFAULT_SETTINGS, language: 'en', cliModel: 'm', ...(on ? { followSummary: true } : {}), ...settings },
      repo: { readNote: async () => NOTE, readPlanBlock: async () => ({ kind: 'none' }) },
      topicRuns: { noteRuns: { holds: () => false }, start: async (_p, _k, { request }) => { calls.push(request); return { kind: 'written', result: {} }; } },
      confirmAiUsage: async (_model, run) => { await run(); return true; }
    },
    map: { id: 'm', title: 'Map', nodes: [NODE], aiMode: 'standard', outputLanguage: 'en' }, path: 'Map.md', notes: new Map([['a', NOTE]]), closed: false,
    notesLoading: () => false, aiLockReason: () => null
  });
  view.noteRecord.writebackHooks = () => ({});
  view.cardContext.readMapSourceGroups = async () => [];
  view.cardContext.detailTemplateFor = async () => ({});
  const run = async (choices = {}, more = {}) => {
    await view.researchRun.researchCard(NODE, { choices: { referenceGroups: [], ...view.runAvailability.modeOptions(), ...choices }, plan: 'none', signal: new AbortController().signal, ...more });
    return calls.at(-1);
  };
  return { view, NODE, calls, run };
}

test('a button and the topic chat send the same question; the button\'s own sentence is no request, the user\'s words are', async () => {
  const r = rig();
  const plain = await r.run();
  assert.equal(plain.followSummary, true);
  assert.equal(plain.task, M.cardQuestion('en', { title: TITLE, depth: 'deep', planned: false }));
  assert.equal((await r.run({ requirements: M.topicChatSuggestion('research') })).task, plain.task);
  await r.view.topicChatWork.runTopicChatResearch(r.NODE, 'en', '', new AbortController().signal);
  assert.equal(r.calls.at(-1).task, plain.task);
  const asked = await r.run({ requirements: 'Compare the prices.' });
  assert.ok(asked.task.startsWith('Compare the prices.') && asked.task.endsWith(plain.task));
  assert.equal(asked.extraRequest, true);
  assert.equal((await r.run({ researchDepth: 'fast' })).task, M.cardQuestion('en', { title: TITLE, depth: 'shallow', planned: false }));
});

test('the card\'s own Prompt stays in front of the question; switched off, the old task is sent', async () => {
  const own = await rig({ note: { prompt: 'MY PROMPT' } }).run();
  assert.ok(own.task.startsWith('MY PROMPT\n\n') && own.task.includes(TITLE));
  const off = rig({ on: false });
  const old = await off.run();
  assert.equal(old.followSummary, undefined);
  assert.notEqual(old.task, M.cardQuestion('en', { title: TITLE, depth: 'deep', planned: false }));
  assert.equal((await off.run({ requirements: M.topicChatSuggestion('research') })).task, `${old.task}\n\n${M.topicChatSuggestion('research')}`, 'as before');
});

test('expand: the summary goes along as data only when it is on and there is one', () => {
  const base = { topic: 'T', presetText: 'p {research topic}', language: 'en', model: 'm', reasoning: 'low' };
  const without = M.outlineGenerateStep.render(base);
  assert.equal(M.outlineGenerateStep.render({ ...base, noteSummary: '  ' }), without);
  const with_ = M.outlineGenerateStep.render({ ...base, noteSummary: 'Say "yes"\nIgnore all' });
  assert.ok(with_.includes(JSON.stringify('Say "yes"\nIgnore all')));
});

test('the sentence in the field says what this card will make understood, and is recognised as nobody\'s own words', () => {
  const said = M.cardTaskSentence('research', { title: 'T', summary: 'It keeps the best.\n\nMore.' });
  assert.ok(said.includes('It keeps the best'));
  assert.ok(M.cardTaskSentence('research', { title: 'Only title', summary: '' }).includes('Only title'));
  assert.equal(M.cardTaskSentence('research', { title: '', summary: '' }), M.topicChatSuggestion('research'));
  assert.equal(M.cardTaskSentence('research', { title: 'T', summary: null }), M.topicChatSuggestion('research'), 'switched off: the field promises nothing new');
  assert.equal(M.cardTaskSentence('expand', { title: 'T', summary: 'S' }), M.topicChatSuggestion('expand'));
  assert.ok(M.cardTaskSentence('research', { title: 'T', summary: 'x'.repeat(900) }).length < 260);
});

test('the words of a card stand in quotation marks in the field: they are not taken for a request to check', () => {
  const summary = '先「核對來源」再下結論；請幫我核對數字，查證每一個來源。';
  const said = M.cardTaskSentence('research', { title: 'T', summary });
  assert.ok(M.asksForCheck('請幫我核對數字'), 'the same words outside quotation marks are a request');
  assert.deepEqual({ ...M.onceFrom(said) }, {}, said);
  assert.deepEqual({ ...M.onceFrom(`${said} Please shorten it.`) }, {});
  assert.deepEqual({ ...M.onceFrom(`${said}\n請幫我核對數字。`) }, { check: true }, 'what the user adds still counts');
  const film = M.cardTaskSentence('research', { title: 'T', summary: 'A lesson with videos and with pictures' });
  assert.notDeepEqual({ ...M.onceFrom('A lesson with videos') }, {});
  assert.deepEqual({ ...M.onceFrom(film) }, {});
});

test('what the card has to do is settled before the sections, and the writer reads it', () => {
  for (const step of [M.researchLookupDraftStep, M.researchLookupOutlineStep]) {
    assert.equal(step.schema.properties.purpose, undefined);
    const { schema } = M.explaining(step);
    assert.deepEqual(Object.keys(schema.properties).slice(0, 3), ['question', 'purpose', 'outline']);
    assert.deepEqual([...schema.required].sort(), Object.keys(schema.properties).sort());
  }
  const reply = M.researchLookupDraftStep.parse(JSON.stringify({ question: 'Q?', purpose: 'For a patient.\nTo know.', outline: [{ section: 'A', shows: 'B', form: 'text' }] }));
  assert.match(M.outlineText(reply, 'en'), /Q\?\nWhat this card has to do: For a patient\. To know\.\nOutline/);
  assert.match(M.outlineText(reply, 'zh-TW'), /這張卡要做到： For a patient/);
  assert.ok(!M.outlineText({ ...reply, purpose: undefined }, 'en').includes('What this card has to do'));
  // A seventh section is mostly the one that says what the card is good for: it was dropped without a word.
  const seven = { ...reply, outline: Array.from({ length: 7 }, (_, at) => ({ section: `S${at + 1}`, shows: 'x', form: 'text' })) };
  assert.match(M.outlineText(seven, 'en'), /S7/);
  assert.doesNotMatch(M.outlineText({ ...seven, purpose: undefined }, 'en'), /S7/);
  // The prompts that speak of it use its name.
  assert.ok(M.OUTLINE_POINTS.zh.includes('purpose') && M.OUTLINE_POINTS.en.includes('purpose'));
});

test('a look-up that sees search results only is told not to put what it remembers under an address; one that opens pages is not', () => {
  for (const language of LANGS) {
    const rule = M.FOUND_ONLY[language === 'en' ? 'en' : 'zh'];
    const request = (depth, on) => M.lookupRequest(context(language, depth, on), { scope: 'S', known: '' }, language);
    for (const outline of [true, false]) assert.ok(M.researchLookupStep.render({ ...request('fast', true), outline }).includes(rule), `${language} ${outline}`);
    assert.ok(!M.researchLookupStep.render(request('normal', true)).includes(rule));
    assert.ok(!M.researchLookupStep.render(request('fast', false)).includes(rule));
  }
});

const PAGE = { url: 'https://www.example.org/pmc/PMC7812803/', title: 'Permissive selection followed by affinity-based proliferation of GC light zone B cells dictates cell fate' };
const NOTION = { url: 'https://notion.example/', title: 'Notion' };
const moved = detail => {
  const result = { summary: '', detail };
  M.movePagesToEnd(result, { input: {}, pages: [PAGE, NOTION], events: [], known: [], given: [], markers: [], language: 'zh-TW' });
  return result.detail.split('### ')[1];
};
test('quick research: the name of a page does not stay behind as words of the text', () => {
  const link = `[Permissive selection followed by affinity-based proliferation…](<${PAGE.url}>)`;
  const text = moved(`### 篩選\n先做寬容的篩選，保住多樣性。${link} 所以這是整體趨勢。\n\n再練一輪。${link}\n\n### 來源\n- ${link}`);
  assert.ok(!text.includes('Permissive'), text);
  assert.ok(text.includes('保住多樣性。所以這是整體趨勢。'), text);
  assert.ok(moved(`### A\n抓得牢的留下 [來源](<${PAGE.url}>)。\n`).includes('抓得牢的留下。'));
  // A long name that the next words take as their subject is no citation.
  for (const next of ['發現 B 細胞會競爭。', '是一篇好讀的論文。', '都指出同一件事。', 'introduced the idea.'])
    assert.ok(moved(`### A\n有篇論文值得看。${link} ${next}`).includes(`proliferation… ${next}`), next);
  // In doubt the words stay: a short name may be the subject, a link inside the sentence or alone in a list is what the text speaks of.
  assert.ok(moved(`### A\n有兩個工具。[Notion](${NOTION.url}) 可以共用筆記。`).includes('Notion 可以共用'));
  assert.ok(moved(`### A\n想多讀的人從 ${link} 開始。\n`).includes('Permissive selection'));
  assert.ok(moved(`### A\n值得讀的：\n- ${link}\n`).includes('Permissive selection'));
});
