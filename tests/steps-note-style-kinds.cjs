// Topic-kind built-in template blocks (hypothesis, evidence, action, atomic), P1: the 12 section files parse in every
// language, the store resolves them without a legacy template, and the prompt carries them as a custom detail structure.
// Unit level, over an in-memory vault.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./support-replay.cjs');

const M = loadSource(`
export { NoteStyleStore } from "./ai/note-style-store";
export { BUILTIN_BLOCKS, builtinTemplateText, lookupBuiltinBlock } from "./core/blocks/builtin";
export { builtinBlockIdOfName } from "./core/blocks/block-files";
export { parseTemplateBlock, splitTemplateZones } from "./core/blocks/template-block";
export { assembleTaskPrompt, selectionFromContext, promptStepOf } from "./core/steps/task/assemble";
export { OBSIDIAN_FORMAT, inLanguage } from "./core/steps/_shared/fragments";
export { translate } from "./i18n";
export { TOPIC_KINDS } from "./note-values";
export { runStyleLabelText } from "./ai/note-style-label";
`);

const LANGUAGES = ['zh-TW', 'zh-CN', 'en'];
const HEADINGS = {
  hypothesis: {
    'zh-TW': ['主張', '目前判斷', '如果成立會看到', '什麼會推翻它', '驗證方式', '證據對照', '來源', '更新紀錄'],
    en: ['Claim', 'Current judgment', 'If true we would see', 'What would refute it', 'How to test', 'Evidence table', 'Sources', 'Update log']
  },
  evidence: {
    'zh-TW': ['摘要', '原文或數據', '怎麼得到的', '可信度', '和哪些議題有關', '出處', '更新紀錄'],
    en: ['Summary', 'Source text or data', 'How it was obtained', 'Credibility', 'Related topics', 'Source', 'Update log']
  },
  action: {
    'zh-TW': ['狀態', '目標與完成條件', '下一步', '步驟', '阻礙與風險', '預期產出', '參考資料', '更新紀錄'],
    en: ['Status', 'Goal and done-when', 'Next step', 'Steps', 'Blockers and risks', 'Expected output', 'References', 'Update log']
  },
  atomic: {
    'zh-TW': ['一句話', '為什麼', '例子', '和誰不同', '出處', '更新紀錄'],
    en: ['In one sentence', 'Why', 'Example', 'How it differs', 'Source', 'Update log']
  },
  conclusion: {
    'zh-TW': ['結論', '信心', '依據', '什麼會改變這個結論', '適用範圍', '影響與下一步', '來源', '更新紀錄'],
    en: ['Conclusion', 'Confidence', 'Basis', 'What would change it', 'Scope', 'Impact and next steps', 'Sources', 'Update log']
  },
  guide: {
    'zh-TW': ['適用情境', '做法', '常見錯誤', '判斷準則', '來源', '更新紀錄'],
    en: ['When to use', 'How to do it', 'Common mistakes', 'Decision rules', 'Sources', 'Update log']
  }
};
for (const id of Object.keys(HEADINGS)) HEADINGS[id]['zh-CN'] = HEADINGS[id]['zh-TW'];
// The names are the design's part names (decisions: a part is named for what it holds, not "... structure").
const NAMES = {
  'zh-TW': { hypothesis: '主張到判斷', evidence: '內容與可信度', action: '目標到完成', atomic: '定義解釋例子', conclusion: '結論與依據', guide: '操作指南' },
  'zh-CN': { hypothesis: '主张到判断', evidence: '内容与可信度', action: '目标到完成', atomic: '定义解释例子', conclusion: '结论与依据', guide: '操作指南' },
  en: { hypothesis: 'Claim to verdict', evidence: 'Content & credibility', action: 'Goal to done', atomic: 'Definition & example', conclusion: 'Conclusion & basis', guide: 'How-to guide' }
};
const IDS = Object.keys(HEADINGS);
// The guide is a structure only (no style of its own): a style picks it by name.
const KIND_IDS = IDS.filter(id => id !== 'guide');

const STYLES = 'WS/S';
const TPL = `${STYLES}/Structures`;
function vault(files = {}) {
  const state = { files: { ...files }, writes: [] };
  const under = folder => Object.keys(state.files).filter(file => file.startsWith(`${folder}/`) && !file.slice(folder.length + 1).includes('/'));
  state.port = {
    list: async folder => under(folder).map(file => file.slice(folder.length + 1)).filter(name => name.endsWith('.md')),
    read: async file => { if (!(file in state.files)) throw new Error(file); return state.files[file]; },
    folderExists: folder => Object.keys(state.files).some(file => file.startsWith(`${folder}/`)),
    createFolder: async folder => { state.writes.push(`folder ${folder}`); },
    create: async file => { state.writes.push(`create ${file}`); },
    trash: async file => { state.writes.push(`trash ${file}`); }
  };
  return state;
}
async function world(settingsPatch = {}, files = {}) {
  const v = vault(files);
  const settings = { detailTemplates: [], promptPresets: [], workspaceFolder: 'WS', noteStylesFolder: STYLES, language: 'en', ...settingsPatch };
  const store = new M.NoteStyleStore({ settings: () => settings, port: v.port, save: async () => {} });
  await store.refresh();
  return { store, v, settings };
}
const names = template => template.sections.map(section => section.name);

// Since note-style-recipe T2 a run reads styles (recipes) and their parts. A style file "Mix" in `Styles/` names a structure and a
// voice (a built-in by its English name, an own file by its base name); `mixWorld` makes it the style of `kind` (default topic).
const RECIPES = `${STYLES}/Styles`;
const partNameOf = (ref, part) => (ref.startsWith('file:') ? ref.slice(5) : M.translate('en', part === 'tone' ? `ui.preset_name_${ref.slice(8)}` : `ui.structure_name_${ref.slice(8)}`));
function mixWorld({ structure, voice } = {}, settingsPatch = {}, files = {}, kind = 'topic') {
  const lines = ['---', ...(structure ? [`structure: ${partNameOf(structure, 'template')}`] : []), ...(voice ? [`voice: ${partNameOf(voice, 'tone')}`] : []), '---', ''];
  return world({ ...settingsPatch, noteStyleByKind: { ...settingsPatch.noteStyleByKind, [kind]: 'file:Mix' } }, { ...files, [`${RECIPES}/Mix.md`]: lines.join('\n') });
}
const base = { title: 'Topic T', summary: 'S', rules: 'R', detail: 'D', task: 'Do X', ancestors: 'A', workingFindings: 'F', sourceContext: 'Source [S1]: fact', mode: 'task', researchMode: 'research', researchDepth: 'normal', visualMode: 'auto' };
/** The prompt a run builds from a runStyle result, as the production call sites put it together. */
function promptOf(style, language) {
  const context = { ...base, outputLanguage: language, detailTemplate: style.template };
  const selection = style.contextFields.styleSelection ?? M.selectionFromContext(context, language);
  return M.assembleTaskPrompt(selection, M.promptStepOf(context), context, language);
}

test('kinds: the kind templates and the guide are registered after Textbook, with names in three languages', () => {
  const templates = M.BUILTIN_BLOCKS.filter(block => block.category === 'template');
  assert.equal(templates.map(block => block.id).join(), 'standard,textbook,hypothesis,evidence,action,atomic,conclusion,guide,book-chapter');
  for (const id of IDS) for (const language of LANGUAGES) {
    const block = templates.find(item => item.id === id);
    assert.equal(M.translate(language, block.nameKey), NAMES[language][id], `${id} ${language}`);
  }
});

test('kinds: each kind template parses without an issue in every language, with the source and log roles on the standard headings', () => {
  for (const id of IDS) for (const language of LANGUAGES) {
    const text = M.builtinTemplateText(id, language);
    const parsed = M.parseTemplateBlock(text, { id, name: id });
    assert.equal(parsed.ok, true, `${id} ${language}`);
    assert.deepEqual(JSON.parse(JSON.stringify(names(parsed.template))), HEADINGS[id][language], `${id} ${language}`);
    const roles = Object.fromEntries(parsed.template.sections.map(section => [section.name, section.role]));
    const log = language === 'en' ? 'Update log' : '更新紀錄';
    assert.equal(Object.values(roles).filter(role => role === 'sources').length, 1, `${id} ${language}: exactly one sources section`);
    assert.equal(Object.values(roles).filter(role => role === 'log').length, 1, `${id} ${language}: exactly one log section`);
    assert.equal(roles[log], 'log', `${id} ${language}`);
    for (const section of parsed.template.sections) assert.ok(section.description.trim().length > 0, `${id} ${language} ${section.name}`);
    for (const section of parsed.template.sections) assert.ok(section.description.length <= 300, `${id} ${language} ${section.name}: within the 300-character description limit of a copied structure`);
    assert.ok(parsed.template.sections.every(section => !section.count), `${id} ${language}: no count line`);
  }
});

test('kinds: the log sentence is the Standard one word for word, the source sentence names its role; zh-CN files hold the same text as zh-TW', () => {
  for (const id of IDS) for (const language of LANGUAGES) {
    const standard = M.parseTemplateBlock(M.builtinTemplateText('standard', language), { id: 'standard', name: 's' }).template;
    const kind = M.parseTemplateBlock(M.builtinTemplateText(id, language), { id, name: id }).template;
    const a = standard.sections.find(section => section.role === 'log');
    const b = kind.sections.find(section => section.role === 'log');
    assert.equal(b.name, a.name, `${id} ${language} log`);
    assert.equal(b.description, a.description, `${id} ${language} log`);
    // the source section is one of the three source names and holds the list only (the footnotes stay in the body)
    const source = kind.sections.find(section => section.role === 'sources');
    assert.ok(['來源', '出處', '參考資料', 'Sources', 'Source', 'References'].includes(source.name), `${id} ${language} ${source.name}`);
    assert.match(source.description, language === 'en' ? /source list/i : /來源清單/, `${id} ${language}`);
  }
  for (const id of IDS) assert.equal(M.builtinTemplateText(id, 'zh-CN').split('\n# ')[0], M.builtinTemplateText(id, 'zh-TW').split('\n# ')[0], id);
});

test('kinds: builtinTemplateText is the sections only; the format rules are a part of their own (Q1)', () => {
  for (const id of IDS) for (const language of LANGUAGES) {
    const text = M.builtinTemplateText(id, language);
    const zones = M.splitTemplateZones(text);
    assert.equal(zones.separatorLines.length, 0, `${id} ${language}`);
    assert.equal(zones.format, undefined, `${id} ${language}`);
    assert.equal(text.includes(M.inLanguage(M.OBSIDIAN_FORMAT, language).trim()), false, `${id} ${language}`);
  }
});

test('kinds: the atomic note keeps itself short in its section descriptions, not with a count line', () => {
  const zh = M.parseTemplateBlock(M.builtinTemplateText('atomic', 'zh-TW'), { id: 'atomic', name: 'a' }).template;
  assert.match(zh.sections[0].description, /40/);
  assert.match(zh.sections[1].description, /三句/);
});

test('kinds: a store whose kind style is a kind template gives that template, named, in the output language; the interface language stays out of the headings', async () => {
  for (const id of KIND_IDS) {
    const { store, v } = await world({ language: 'zh-TW', noteStyleByKind: { topic: `builtin:${id}` } });
    const got = store.runStyle({ outputLanguage: 'en' });
    assert.equal(got.template.id, id);
    assert.deepEqual(JSON.parse(JSON.stringify(names(got.template))), HEADINGS[id].en, id);
    assert.equal(got.label.templateName, NAMES['zh-TW'][id], 'the name follows the interface language, not the bare id');
    assert.deepEqual(JSON.parse(JSON.stringify(got.issues)), { missing: [], blockIssues: [], notices: [] });
    assert.deepEqual(v.writes, []);
    const zh = store.runStyle({ outputLanguage: 'zh-TW' });
    assert.deepEqual(JSON.parse(JSON.stringify(names(zh.template))), HEADINGS[id]['zh-TW'], id);
  }
});

test('kinds: the hypothesis prompt goes through the custom detail structure with the eight headings in order, in each output language', async () => {
  for (const language of LANGUAGES) {
    const { store } = await world({ language: 'en', noteStyleByKind: { topic: 'builtin:hypothesis' } });
    const style = store.runStyle({ outputLanguage: language });
    const { text, segments } = promptOf(style, language);
    const headings = HEADINGS.hypothesis[language];
    let at = -1;
    for (const heading of headings) {
      const next = text.indexOf(`### ${heading}`, at + 1);
      assert.ok(next > at, `${language}: ${heading} after position ${at}`);
      at = next;
    }
    assert.ok(text.includes(headings.map(heading => `### ${heading}`).join(', ')), `${language}: the headings are listed in order`);
    assert.ok(text.includes(M.inLanguage(M.OBSIDIAN_FORMAT, language)), `${language}: the Obsidian format rules are in the prompt`);
    assert.ok(segments.some(segment => segment.source.kind === 'block' && segment.source.part === 'format'), language);
    // Standard's own headings are not in it.
    assert.equal(text.includes(language === 'en' ? '### Core conclusions' : '### 核心結論'), false, language);
  }
});

test('kinds (was: an override file of a built-in; grilling Q5/decision #22): a file named like a built-in structure, equal to it or changed, is never read; the built-in stands', async () => {
  for (const text of [M.builtinTemplateText('action', 'en'), '## Only\nOne section.\n']) {
    const { store } = await world({ noteStyleByKind: { topic: 'builtin:action' } }, { [`${TPL}/Goal to done.md`]: text });
    const got = store.runStyle({ outputLanguage: 'en' });
    assert.deepEqual(JSON.parse(JSON.stringify(names(got.template))), HEADINGS.action.en);
    assert.equal(got.contextFields.styleSelection, undefined);
    assert.equal(got.label.templateName, 'Goal to done');
    assert.deepEqual(JSON.parse(JSON.stringify(got.issues.blockIssues)), []);
  }
});

test('kinds (was: a broken override of a kind template; grilling Q5/decision #22): a broken file named like a kind structure is not read, so the built-in has no issue; nothing throws or is written', async () => {
  // A count line that is not a number: still a problem the sections parser reports (a second format heading is not one any more, Q1).
  const BROKEN = '## A\nCount: x\nbody\n';
  for (const id of KIND_IDS) {
    const file = NAMES.en[id];
    const { store, v } = await world({ noteStyleByKind: { topic: `builtin:${id}` } }, { [`${TPL}/${file}.md`]: BROKEN });
    let got;
    assert.doesNotThrow(() => { got = store.runStyle({ outputLanguage: 'en' }); }, id);
    assert.equal(got.template.id, id);
    assert.deepEqual(JSON.parse(JSON.stringify(names(got.template))), HEADINGS[id].en, id);
    assert.deepEqual(JSON.parse(JSON.stringify(got.issues.blockIssues)), [], id);
    assert.ok(promptOf(got, 'en').text.includes(`### ${HEADINGS[id].en[0]}`), id);
    assert.deepEqual(v.writes, []);
  }
  // a broken structure file a style names is stood in for by Standard, with the issues
  for (const id of IDS) {
    const { store } = await mixWorld({ structure: 'file:Broken' }, {}, { [`${TPL}/Broken.md`]: BROKEN });
    const got = store.runStyle({ outputLanguage: 'en' });
    assert.equal(got.template.id, 'standard', id);
    assert.equal(got.issues.blockIssues[0].fileName, 'Broken.md');
    assert.doesNotThrow(() => promptOf(got, 'en'), id);
  }
});

test('kinds: a style that names the guide structure gets the guide, with its six headings in each output language', async () => {
  for (const language of LANGUAGES) {
    const { store } = await mixWorld({ structure: 'builtin:guide' });
    const got = store.runStyle({ outputLanguage: language });
    assert.equal(got.template.id, 'guide');
    assert.deepEqual(JSON.parse(JSON.stringify(names(got.template))), HEADINGS.guide[language], language);
    assert.deepEqual(JSON.parse(JSON.stringify(got.issues.blockIssues)), [], language);
    assert.equal(got.template.omitEmpty, undefined, 'the guide keeps the placeholder sentence');
  }
});

test('kinds: atomic and evidence leave an empty section out whole; the other structures do not', async () => {
  for (const id of KIND_IDS) {
    const { store } = await world({ noteStyleByKind: { topic: `builtin:${id}` } });
    const style = store.runStyle({ outputLanguage: 'en' });
    assert.equal(style.template.omitEmpty === true, id === 'atomic' || id === 'evidence', id);
    const { text } = promptOf(style, 'en');
    assert.equal(/leave out the whole section|Leave out/i.test(text) && /overrides the later formatting rule/.test(text), id === 'atomic' || id === 'evidence', id);
  }
});

test('kinds: judgments that change are kept as one (hypothesis, conclusion, action), and the evidence text is protected by its description', () => {
  const sectionOf = (id, language, name) => M.parseTemplateBlock(M.builtinTemplateText(id, language), { id, name: id }).template.sections.find(section => section.name === name).description;
  const ONLY_ONE = {
    'zh-TW': [/只留一份/, /優先於前面的不一致處理規則/, /從 X 改為 Y：理由/],
    en: [/Keep (only )?one/, /takes precedence over the earlier rule for inconsistencies/, /from X to Y: reason/]
  };
  for (const [id, zh, en] of [['hypothesis', '目前判斷', 'Current judgment'], ['conclusion', '信心', 'Confidence'], ['action', '狀態', 'Status']])
    for (const language of LANGUAGES) {
      const description = sectionOf(id, language, language === 'en' ? en : zh);
      for (const pattern of ONLY_ONE[language === 'en' ? 'en' : 'zh-TW']) assert.match(description, pattern, `${id} ${language}`);
    }
  assert.match(sectionOf('evidence', 'zh-TW', '原文或數據'), /不得改寫或刪掉.*只能補充/);
  assert.match(sectionOf('evidence', 'en', 'Source text or data'), /must not rewrite or delete.*only add/);
  // each section says what it holds; no description is copied between two structures
  const seen = new Map();
  for (const id of IDS) for (const language of ['zh-TW', 'en']) {
    const sections = M.parseTemplateBlock(M.builtinTemplateText(id, language), { id, name: id }).template.sections;
    for (const section of sections.filter(item => item.role === 'none')) {
      assert.ok(!seen.has(`${language}:${section.description}`) || seen.get(`${language}:${section.description}`) === id, `${language} ${id} ${section.name} repeats the description of ${seen.get(`${language}:${section.description}`)}`);
      seen.set(`${language}:${section.description}`, id);
    }
  }
});

test('kinds: the built-in names are not mistaken for the legacy ids, and Standard and Textbook still resolve as before', async () => {
  for (const [id, recipe] of [['standard', 'general'], ['textbook', 'textbook']]) {
    const { store } = await world({ noteStyleByKind: { topic: `builtin:${recipe}` } });
    const got = store.runStyle({ outputLanguage: 'en' });
    assert.equal(got.template.id, id);
    assert.equal(got.label.templateName, id === 'standard' ? 'Standard six' : 'Intro + six');
  }
  const { store } = await world({});
  assert.equal(store.runStyle({ outputLanguage: 'en' }).template.id, 'standard');
  assert.deepEqual(JSON.parse(JSON.stringify(store.listBlocks('template').filter(item => item.kind === 'builtin').map(item => item.ref))), ['builtin:standard', 'builtin:textbook', 'builtin:hypothesis', 'builtin:evidence', 'builtin:action', 'builtin:atomic', 'builtin:conclusion', 'builtin:guide', 'builtin:book-chapter']);
});

test('kinds: a user file named Evidence / Action / Hypothesis / Atomic note stays a file ("mine"), is not claimed by a built-in, and a style naming it resolves to it', async () => {
  const OWN = '## Mine A\nbody\n## Mine B\nbody\n';
  for (const [name, id] of [['Evidence', 'evidence'], ['Action', 'action'], ['Hypothesis', 'hypothesis'], ['Atomic note', 'atomic']]) {
    assert.equal(M.builtinBlockIdOfName('template', name), undefined, name);
    const { store, v } = await mixWorld({ structure: `file:${name}` }, {}, { [`${TPL}/${name}.md`]: OWN });
    const items = store.listBlocks('template');
    const mine = items.find(item => item.kind === 'file' && item.name === name);
    assert.ok(mine, `${name} is listed as a file item`);
    assert.equal(mine.ref, `file:${name}`);
    assert.equal(mine.modified, false, name);
    assert.equal(items.find(item => item.ref === `builtin:${id}`).modified, false, `${id} built-in is untouched`);
    const got = store.runStyle({ outputLanguage: 'en' });
    assert.deepEqual(plainOf(names(got.template)), ['Mine A', 'Mine B'], name);
    assert.deepEqual(v.writes, [], name);
  }
});

// ---- P2: the topic-kind level of the resolution (ticket 07; decisions #10, #18, #19) ----
const KINDS = ['topic', 'action', 'atomic', 'hypothesis', 'evidence', 'conclusion'];
const plainOf = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const FREE_TONE = '---\ntone: Short sentences, friendly.\n---\n## A\ntext\n';
const summaryOf = style => plainOf({ template: style.template, toneText: style.toneText, label: style.label, contextFields: style.contextFields, issues: style.issues });

test('kind level (was: noteTemplateByKind with no topicKind is no kind level; grilling Q5): a request with no kind is the general topic kind; the entries of other kinds do not touch it', async () => {
  const a = await world({ noteStyleByKind: { hypothesis: 'builtin:hypothesis', action: 'builtin:atomic' } });
  const b = await world({});
  for (const request of [{ outputLanguage: 'en' }, { outputLanguage: 'zh-TW', topic: { template: 'textbook' } }])
    assert.deepEqual(summaryOf(a.store.runStyle(request)), summaryOf(b.store.runStyle(request)));
  const topic = await world({ noteStyleByKind: { topic: 'builtin:atomic' } });
  assert.equal(topic.store.runStyle({ outputLanguage: 'en' }).template.id, 'atomic', 'no kind counts as the general topic kind');
});

test('kind level (was: no key gives the same as no topicKind; grilling Q5): a kind with no entry gets its built-in style; an entry for another kind changes nothing', async () => {
  const none = await world({});
  const other = await world({ noteStyleByKind: { action: 'builtin:general' } });
  for (const kind of KINDS) {
    if (kind === 'action') continue;
    for (const extra of [{}, { map: { template: 'textbook', tone: 'summary' } }]) {
      const alone = other.store.runStyle({ outputLanguage: 'en', kind, ...extra });
      const reference = none.store.runStyle({ outputLanguage: 'en', kind });
      assert.deepEqual(summaryOf(alone), summaryOf(reference), kind);
    }
  }
  assert.equal(other.store.runStyle({ outputLanguage: 'en', kind: 'action' }).template.id, 'standard', 'the entry of its own kind applies');
  assert.equal(none.store.runStyle({ outputLanguage: 'en', kind: 'action' }).template.id, 'action');
});

test('kind level (was: the kind structure wins over the map and the workspace; grilling Q5/Q10/Q15): run > topic > kind; the map and the workspace are not levels', async () => {
  const { store } = await world({ noteTemplateBlock: 'builtin:textbook', noteStyleByKind: { hypothesis: 'builtin:hypothesis' } }, { [`${TPL}/Mine.md`]: '## Mine\nText.\n', [`${TPL}/Mine2.md`]: '## Mine2\nText.\n' });
  const request = extra => ({ outputLanguage: 'en', kind: 'hypothesis', map: { template: 'standard' }, ...extra });
  const got = store.runStyle(request({}));
  assert.equal(got.template.id, 'hypothesis');
  assert.equal(got.label.templateSource, 'kind');
  assert.equal(got.recipe.source, 'kind');
  const topic = store.runStyle(request({ topic: { template: 'textbook' } }));
  assert.equal(topic.template.id, 'textbook');
  assert.equal(topic.label.templateSource, 'topic');
  const run = store.runStyle(request({ topic: { template: 'textbook' }, choice: { style: 'builtin:evidence' } }));
  assert.equal(run.template.id, 'evidence');
  assert.equal(run.label.templateSource, 'run');
  // #18: the old structure id on a run is ignored
  assert.equal(store.runStyle(request({ topic: { template: 'textbook' }, choice: { template: 'file:Mine2' } })).label.templateSource, 'topic');
  const evidence = store.runStyle({ outputLanguage: 'en', kind: 'evidence', map: { template: 'standard' } });
  assert.equal(evidence.template.id, 'evidence', 'a kind with no entry has its built-in style, whatever the map holds');
  assert.equal(evidence.label.templateSource, 'kind');
  assert.equal((await world({})).store.runStyle({ outputLanguage: 'en' }).label.templateSource, 'kind');
});

test('kind level (was: a style file at the map level decides its own tone; grilling Q10/Q15): the map\'s stored template and tone never reach the result', async () => {
  const { store } = await world({ noteStyleByKind: { hypothesis: 'builtin:hypothesis' } });
  const map = { template: 'style:Free', tone: 'summary' };
  const without = store.runStyle({ outputLanguage: 'en', kind: 'hypothesis' });
  const got = store.runStyle({ outputLanguage: 'en', kind: 'hypothesis', map });
  assert.equal(got.template.id, 'hypothesis');
  assert.equal(got.toneText, undefined);
  assert.deepEqual(summaryOf(got), summaryOf(without));
  // a topic that names an old tone replaces the voice only
  const topic = store.runStyle({ outputLanguage: 'en', kind: 'hypothesis', topic: { tone: 'summary' }, map });
  assert.equal(topic.template.id, 'hypothesis');
  assert.equal(topic.toneText, M.lookupBuiltinBlock('tone', 'summary', 'en'));
  assert.equal(topic.label.templateSource, 'topic');
});

test('kind level (was: a stored value that is a style file ... is dropped on load; grilling Q5): noteTemplateByKind is not read at all; a noteStyleByKind value that is not a readable style is skipped and reported, with no exception', async () => {
  const dirty = { topic: 'style:Free', action: 'standard', atomic: 'whatever', hypothesis: 'builtin:', evidence: '', conclusion: 7, bogus: 'builtin:hypothesis' };
  const none = await world({});
  const old = await world({ noteTemplateByKind: { ...dirty, atomic: 'builtin:atomic', topic: 'file:Mine' } }); // an old data.json key: the store never sees it, and settingsFromSaved drops it (recipe test)
  const { store } = await world({ noteStyleByKind: dirty });
  for (const kind of KINDS) {
    assert.deepEqual(summaryOf(old.store.runStyle({ outputLanguage: 'en', kind })), summaryOf(none.store.runStyle({ outputLanguage: 'en', kind })), `${kind}: noteTemplateByKind is ignored`);
    let got;
    assert.doesNotThrow(() => { got = store.runStyle({ outputLanguage: 'en', kind }); }, kind);
    const reference = none.store.runStyle({ outputLanguage: 'en', kind });
    assert.equal(got.template.id, reference.template.id, kind);
    assert.equal(got.recipe.ref, reference.recipe.ref, kind);
    assert.equal(got.toneText, undefined, `${kind}: no tone from a dropped value`);
    const stored = dirty[kind];
    assert.deepEqual(plainOf(got.issues.missing), typeof stored === 'string' && stored ? [stored] : [], kind);
  }
});

test('kind level (was: the next level is the map or the workspace; grilling Q5/Q10/Q15): a missing kind style is reported in missing and the kind\'s built-in style is used', async () => {
  const { store } = await world({ noteStyleByKind: { hypothesis: 'file:Nope' }, noteTemplateBlock: 'builtin:textbook' });
  const got = store.runStyle({ outputLanguage: 'en', kind: 'hypothesis', map: { template: 'standard' } });
  assert.deepEqual(plainOf(got.issues.missing), ['file:Nope']);
  assert.equal(got.template.id, 'hypothesis');
  assert.equal(got.recipe.ref, 'builtin:hypothesis');
  assert.equal(got.label.templateSource, 'kind');
  const std = (await world({ noteStyleByKind: { hypothesis: 'builtin:ghost' } })).store.runStyle({ outputLanguage: 'en', kind: 'hypothesis' });
  assert.deepEqual(plainOf(std.issues.missing), ['builtin:ghost']);
  assert.equal(std.recipe.ref, 'builtin:hypothesis');
});

test('kind level: a broken structure file in the kind style gets the Standard stand-in and block issues, and does not fall to another level', async () => {
  // A count line that is not a number: still a problem the sections parser reports (a second format heading is not one any more, Q1).
  const BROKEN = '## A\nCount: x\nbody\n';
  const { store } = await mixWorld({ structure: 'file:Mine' }, { noteTemplateBlock: 'builtin:textbook' }, { [`${TPL}/Mine.md`]: BROKEN }, 'evidence');
  const got = store.runStyle({ outputLanguage: 'en', kind: 'evidence', map: { template: 'standard' } });
  assert.equal(got.label.templateSource, 'kind');
  assert.deepEqual(plainOf(got.issues.missing), []);
  assert.ok(got.issues.blockIssues.length > 0);
  assert.equal(got.issues.blockIssues[0].fileName, 'Mine.md');
  assert.equal(got.template.id, 'standard', 'a non-built-in broken block is stood in for by Standard');
});

test('kind level: interface zh-TW, output language en, kind style builtin:hypothesis gives the eight English headings', async () => {
  const { store } = await world({ language: 'zh-TW', noteStyleByKind: { hypothesis: 'builtin:hypothesis' } });
  const got = store.runStyle({ outputLanguage: 'en', kind: 'hypothesis' });
  assert.deepEqual(plainOf(names(got.template)), HEADINGS.hypothesis.en);
  assert.equal(got.label.templateName, NAMES['zh-TW'].hypothesis);
  assert.equal(got.label.templateSource, 'kind');
  const { text } = promptOf(got, 'en');
  assert.ok(text.includes(HEADINGS.hypothesis.en.map(heading => `### ${heading}`).join(', ')));
  assert.equal(text.includes('### Core conclusions'), false);
});

test('kind level: a user file named like an old kind structure still resolves to that file when the kind style picks file:<name>', async () => {
  const { store } = await mixWorld({ structure: 'file:假設結構' }, {}, { [`${TPL}/假設結構.md`]: '## 自己的\n說明。\n' });
  const got = store.runStyle({ outputLanguage: 'en' });
  assert.deepEqual(plainOf(names(got.template)), ['自己的']);
  assert.equal(got.label.templateSource, 'kind');
});

test('kind level: the i18n Notice text exists in three languages and names the type and the structure', () => {
  const kindName = { 'zh-TW': '假設', en: 'Hypothesis', 'zh-CN': '假设' };
  const text = language => M.translate(language, 'ui.note_style_kind_missing_0_1', kindName[language], 'Nope');
  assert.equal(text('zh-TW'), '為「假設」卡片類型指定的筆記結構「Nope」找不到，這張卡片改用下一順位的結構。');
  assert.equal(text('en'), 'The structure set for Hypothesis cards, "Nope", was not found; this card uses the next one in line.');
  assert.equal(text('zh-CN'), '为“假设”卡片类型指定的笔记结构“Nope”找不到，这张卡片改用下一顺位的结构。');
});

// ---- the view call sites (the real prototype methods over a small stand-in view) ----
const S = require('./support.cjs');
const replay = require('./support-replay.cjs');
const notices = [];
const { VisualAgentMapView } = replay.load(
  'experiences/visual-map/view.ts',
  { obsidian: { ...S.obsidian, Component: class {}, MarkdownRenderChild: class {}, Notice: class { constructor(message) { notices.push(String(message)); } } } },
  { window: { setTimeout, clearTimeout }, CSS: { escape: s => s } }
);
async function viewWorld(settingsPatch, note) {
  const w = await world(settingsPatch);
  const updates = [];
  const view = Object.create(VisualAgentMapView.prototype);
  Object.defineProperty(view.cardContext, 'noteStyles', { value: w.store });
  Object.assign(view, {
    map: { detailTemplateId: undefined, toneId: undefined },
    plugin: { settings: w.settings, repo: { updateNote: async (path, patch) => { updates.push(patch); }, readNote: async () => note } }
  });
  notices.length = 0;
  return { ...w, view, updates };
}

test('kind level (view): topicStyle passes the topic\'s type, a topic without one counts as the general topic; mapStyle passes the kind it is given (none counts as topic)', async () => {
  const { view } = await viewWorld({ noteStyleByKind: { hypothesis: 'builtin:hypothesis', topic: 'builtin:atomic' } }, {});
  assert.equal(view.cardContext.topicStyle({ topicKind: 'hypothesis' }, undefined, 'en').template.id, 'hypothesis');
  assert.equal(view.cardContext.topicStyle({}, undefined, 'en').template.id, 'atomic');
  assert.equal(view.cardContext.topicStyle({ topicKind: 'action' }, undefined, 'en').template.id, 'action');
  assert.equal((await view.cardContext.mapStyle('en', { kind: 'hypothesis' })).template.id, 'hypothesis');
  assert.equal((await view.cardContext.mapStyle('en', { kind: 'topic' })).template.id, 'atomic');
  assert.equal((await view.cardContext.mapStyle('en')).template.id, 'atomic', 'a call site that gives no kind is the general topic kind');
});

test('kind level (view): a missing kind structure raises the kind Notice once per gate and never rewrites the topic', async () => {
  const note = { path: 'T.md', topicKind: 'hypothesis' };
  const { view, updates } = await viewWorld({ noteStyleByKind: { hypothesis: 'file:Nope' } }, note);
  const gate = { shown: false };
  const style = await view.cardContext.detailTemplateFor({ path: 'T.md' }, undefined, gate);
  assert.deepEqual(plainOf(style.issues.missing), ['file:Nope']);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /Nope/);
  assert.match(notices[0], /Hypothesis|假設/);
  await view.cardContext.detailTemplateFor({ path: 'T.md' }, undefined, gate);
  assert.equal(notices.length, 1, 'the same gate tells once');
  assert.deepEqual(updates, [], 'the topic frontmatter is not written');
});

test('kind level (view): when the topic\'s own missing structure is the one named by the kind, only the topic\'s Notice shows', async () => {
  const note = { path: 'T.md', topicKind: 'hypothesis', detailTemplateId: 'file:Nope' };
  const { view } = await viewWorld({ noteStyleByKind: { hypothesis: 'file:Nope' } }, note);
  await view.cardContext.detailTemplateFor({ path: 'T.md' });
  assert.equal(notices.length, 1);
  assert.match(notices[0], /Nope/);
  assert.equal(/topics, "Nope"|議題類型/.test(notices[0]), false, 'the topic Notice, not the kind Notice');
});

test('kind level (view): mapStyle with notify and a kind shows the kind Notice for a missing structure; without notify it is silent', async () => {
  const { view } = await viewWorld({ noteStyleByKind: { topic: 'file:Nope' } }, {});
  await view.cardContext.mapStyle('en', { kind: 'topic' });
  assert.equal(notices.length, 0);
  await view.cardContext.mapStyle('en', { kind: 'topic', notify: true });
  assert.equal(notices.length, 1);
  assert.match(notices[0], /Nope/);
});

test('decision 18: keep current (no explicit choice) writes no detail-template to the topic, even when the kind level applies', async () => {
  const note = { path: 'T.md', topicKind: 'hypothesis' };
  const { view, updates } = await viewWorld({ noteStyleByKind: { hypothesis: 'builtin:hypothesis' } }, note);
  const style = await view.cardContext.detailTemplateFor({ path: 'T.md' });
  assert.equal(style.template.id, 'hypothesis');
  assert.deepEqual(updates, []);
});

test('counterexample 14: a topic detail-template that no longer exists shows its Notice, is not cleared, and a dialog choice of a style writes nothing', async () => {
  const note = { path: 'T.md', detailTemplateId: 'gone-id', toneId: 'gone-tone' };
  const { view, updates } = await viewWorld({}, note);
  await view.cardContext.detailTemplateFor({ path: 'T.md' });
  assert.equal(notices.length, 1, 'the missing template is told');
  assert.deepEqual(updates, [], 'detail-template is not cleared');
  await view.cardContext.detailTemplateFor({ path: 'T.md' }, 'builtin:textbook');
  await view.cardContext.detailTemplateFor({ path: 'T.md' }, 'file:Mine');
  assert.deepEqual(updates, [], 'a choice in the dialog holds for this run only');
});

test('counterexample 1 (view half): the map\'s detailTemplateId / toneId change no request of the view, for every kind', async () => {
  for (const kind of ['topic', 'atomic', 'hypothesis', 'evidence', 'conclusion', 'action']) {
    const note = { path: 'T.md', ...(kind === 'topic' ? {} : { topicKind: kind }) };
    const plain = await viewWorld({}, note);
    const mapped = await viewWorld({}, note);
    mapped.view.map = { detailTemplateId: 'textbook', toneId: 'plain' };
    const summary = async (view, style) => JSON.stringify({ ref: style.recipe.ref, format: style.formatText, tone: style.toneText, tpl: style.template.id, ctx: style.contextFields, proposal: await view.cardContext.proposalTone(note, { outputLanguage: 'en' }) });
    assert.equal(await summary(mapped.view, mapped.view.cardContext.topicStyle(note, undefined, 'en')), await summary(plain.view, plain.view.cardContext.topicStyle(note, undefined, 'en')), `${kind}: topicStyle`);
    assert.equal(await summary(mapped.view, await mapped.view.cardContext.mapStyle('en', { kind })), await summary(plain.view, await plain.view.cardContext.mapStyle('en', { kind })), `${kind}: mapStyle`);
  }
});

// P3: the research progress line.
test('progress label (was: "(<source>)" with map / default brackets; grilling Q5/Q10/Q12): only the topic-type source names a bracket, in three languages; run and topic add none', () => {
  const label = source => ({ templateName: 'Standard', toneName: 'Plain', templateSource: source });
  const text = (source, lang = 'en') => M.runStyleLabelText(label(source), lang);
  assert.equal(text('kind'), 'Note style: Standard · Plain (structure from card type)');
  assert.equal(text('run'), 'Note style: Standard · Plain');
  assert.equal(text('topic'), 'Note style: Standard · Plain');
  assert.equal(M.runStyleLabelText({ templateName: '假設結構', toneName: '學術嚴謹', templateSource: 'kind' }, 'zh-TW'), '筆記風格：假設結構 · 學術嚴謹（結構來自卡片類型）');
  assert.equal(text('kind', 'zh-CN'), '笔记风格：Standard · Plain（结构来自卡片类型）');
  for (const retired of ['workspace', 'standard', 'map']) assert.equal(text(retired), 'Note style: Standard · Plain', `${retired} is no source any more`);
});

test('progress label (was: only for a style file or a topic-type structure; grilling Q10/Q12): the line is passed for every style but the topic type\'s default style, and the old key has no consumer', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const view = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/card-research.ts'), 'utf8');
  assert.match(view, /runStyle\.recipe\.source !== "kind" \|\| runStyle\.recipe\.ref !== KIND_DEFAULT_RECIPE\.topic\s*\?\s*runStyleLabelText\(runStyle\.label, this\.ports\.settings\(\)\.language\)\s*:\s*undefined/);
  assert.match(view, /this\.host\.startProgress\(\s*path,\s*firstModel,\s*styleLabel,\s*planSteps\(context, online, options, this\.ports\)\s*\)/);
  for (const lang of ['en', 'zh-TW', 'zh-CN']) assert.equal(fs.readFileSync(path.join(__dirname, '..', 'i18n', `${lang}.ts`), 'utf8').includes('progress_note_style_0'), false);
  assert.equal(view.includes('progress_note_style_0'), false);
});

test('book pipeline (view): a forced book-chapter template wins over the card\'s own note-style, template and the kind default; no force changes nothing', async () => {
  const { view } = await viewWorld({ noteStyleByKind: { topic: 'builtin:atomic' } }, {});
  const note = { noteStyle: 'builtin:hypothesis', detailTemplateId: 'standard', toneId: undefined, topicKind: 'hypothesis' };
  assert.equal(view.cardContext.topicStyle(note, undefined, 'en', 'book-chapter').template.id, 'book-chapter');
  assert.equal(view.cardContext.topicStyle({}, undefined, 'en', 'book-chapter').template.id, 'book-chapter');
  assert.equal(view.cardContext.topicStyle({}, undefined, 'en').template.id, 'atomic', 'without a forced template the result is as before');
});
