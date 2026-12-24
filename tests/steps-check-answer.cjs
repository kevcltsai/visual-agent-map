// The user asks to check the cards ("how many need correcting? what is missing?"): the answer goes to the chat and the update log, and
// no card's conclusion is replaced by it. The model here is as careless as it can be: it writes the answer into the summary too.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const { fast, allIds } = require('./support-research-plan.cjs');

const OLD = '藝術家先看見還不存在的樣子，再用作品說出來。好壞看它有沒有打動人。';
const CHECK = '九張卡裡需要更正的張數還算不出來，最值得補的是「規定情境」。';
const context = (over = {}) => ({ title: '藝術創作', summary: OLD, rules: '', detail: '', task: 'x', ancestors: '', workingFindings: '', sourceContext: '', mode: 'task', researchMode: 'local', researchDepth: 'normal', visualMode: 'off', notePreview: true, extraRequest: true, ...over });
const step = () => load('core/steps/task/step.ts', { obsidian }).createTaskStep('task.run', {});
const parse = (reply, over) => step().parse(JSON.stringify({ summary: CHECK, detail: 'D', suggestions: [], checkAnswer: CHECK, ...reply }), { context: context(over), language: 'zh-TW', providerLabel: 'x' });
const log = reply => load('core/conclusion-base.ts', { obsidian }).runLog(reply, 'zh-TW');

test('the answer to a check never becomes the conclusion; a sentence that is wrong is still corrected', () => {
  assert.equal(parse({}).summary, OLD);
  assert.equal(parse({}).checkAnswer, CHECK);
  assert.equal(log(parse({})), `你要的檢查結果：${CHECK.slice(0, -1)}`);
  const fixed = parse({ changes: [{ n: 2, what: 'changed', text: '好壞看它有沒有帶來新的可能。', why: '查到的不是打動人。' }] });
  assert.equal(fixed.summary, '藝術家先看見還不存在的樣子，再用作品說出來。好壞看它有沒有帶來新的可能。');
  assert.match(log(fixed), /^你要的檢查結果：.+；.*查到的不是打動人/);
  assert.equal(parse({ changes: [{ n: 1, what: 'removed', text: '', why: '' }] }).summary, OLD, 'no reason: it stays');
  assert.equal(parse({ changes: [1, 2].map(n => ({ n, what: 'removed', text: '', why: '沒有依據。' })) }).summary, OLD, 'a check alone never empties a card');
});

test('every form of a conclusion stays: with an example, as points, as a long paragraph', () => {
  const example = `${OLD}例如導演先想好最後一個鏡頭。`;
  assert.equal(parse({}, { summary: example }).summary, example);
  const points = '創作有三步。\n\n- 先想像\n- 再動手\n- 最後給人看';
  assert.equal(parse({}, { summary: points }).summary, points);
  const long = Array.from({ length: 12 }, (_, i) => `第${'一二三四五六七八九十甲乙'[i]}個重點是先看見樣子再動手做出來。`).join('');
  const paragraphs = `${long}\n\n${long.replaceAll('重點', '理由')}`;
  assert.equal(parse({}, { summary: paragraphs }).summary.replace(/\s/g, ''), paragraphs.replace(/\s/g, ''));
});

test('no check: everything is as before, and a request of the user can still change the conclusion', () => {
  for (const checkAnswer of ['', '  ', null, 3, undefined]) {
    const result = parse({ checkAnswer });
    assert.equal(result.summary, CHECK); assert.equal(result.checkAnswer, undefined);
  }
  assert.equal(parse({}, { extraRequest: undefined }).checkAnswer, undefined, 'a run without a request has no such field');
  const { taskResponseShape } = load('core/steps/task/schemas.ts', { obsidian });
  const render = over => step().render({ context: context(over), language: 'zh-TW', providerLabel: 'x' });
  for (const over of [{}, { mode: 'synthesize' }]) {
    assert.match(render(over), /checkAnswer/);
    assert.ok(taskResponseShape(context(over), 'zh-TW').schema.required.includes('checkAnswer'));
    assert.doesNotMatch(render({ ...over, extraRequest: undefined }), /checkAnswer/);
  }
  assert.ok(parse({ checkAnswer: '字'.repeat(2000) }).checkAnswer.length <= 601);
  assert.doesNotMatch(log(parse({ checkAnswer: '看 [[某卡|這張]] <img src=x> %%藏%%' })), /\[\[|<img|%%/);
});

test('an empty card does not get the check as its conclusion either, but one the reply does state of the topic', () => {
  for (const summary of ['', '尚未形成結論']) {
    assert.equal(parse({}, { summary }).summary, '');
    assert.equal(parse({}, { summary }).checkAnswer, CHECK);
    assert.equal(parse({ summary: `**${CHECK}**\n` }, { summary }).summary, '', 'other marks, the same words');
    assert.equal(parse({ summary: OLD }, { summary }).summary, OLD);
    assert.equal(parse({ checkAnswer: '' }, { summary }).summary, CHECK, 'no check: as before');
  }
});

const row = (n, what, text = '', why = '查到的不是這樣。') => ({ n, what, text, why });
test('a correction lands on its own sentence, also when the same words stand inside an earlier one', () => {
  assert.equal(parse({ changes: [row(2, 'changed', '只有三成會成功。')] }, { summary: '不是每個人都會成功。會成功。' }).summary, '不是每個人都會成功。只有三成會成功。');
  const costs = '成本約 300 萬。\n\n- 人工成本\n- 成本\n- 租金';
  const fixed = parse({ changes: [row(3, 'changed', '材料費')] }, { summary: costs });
  assert.equal(fixed.summary, '成本約 300 萬。\n\n- 人工成本\n- 材料費\n- 租金');
  assert.doesNotMatch(log(fixed), /沒有說明原因/);
  assert.equal(parse({ changes: [row(2, 'removed')] }, { summary: 'A is B.  C is D.  E is F.' }).summary, 'A is B.  E is F.');
});
test('a wrong point goes with its line, whatever number of points is left', () => {
  for (const points of [['先想像', '牛頓發明電燈', '最後給人看'], ['先想像', '再動手', '牛頓發明電燈', '最後給人看']]) {
    const text = list => `創作有幾步。\n\n${list.map(point => `- ${point}`).join('\n')}`;
    const fixed = parse({ changes: [row(points.indexOf('牛頓發明電燈') + 2, 'removed')] }, { summary: text(points) });
    assert.equal(fixed.summary, text(points.filter(point => !point.includes('牛頓'))));
    assert.match(log(fixed), /牛頓發明電燈.*查到的不是這樣/);
  }
  const example = `${OLD}例如導演先想好最後一個鏡頭。`;
  assert.equal(parse({ changes: [row(2, 'removed')] }, { summary: example }).summary, '藝術家先看見還不存在的樣子，再用作品說出來。例如導演先想好最後一個鏡頭。');
});
test('every row with a reason is on the card or named in the log, in every form of a conclusion', () => {
  const NEW = '成本主要是租金。', WHY = '查到的不是這樣';
  const cases = [
    ['成本主要是人工，例如鼎泰豐一半是薪水。', row(1, 'changed', NEW), '成本主要是租金。例如鼎泰豐一半是薪水。'],
    ['成本（例如人工）逐年上升。', row(1, 'changed', NEW)],
    ['Costs are mostly wages, for example half of it at Din Tai Fung.', row(1, 'changed', 'Costs are mostly rent.')],
    ['牛頓發明了電燈。', row(1, 'removed'), '牛頓發明了電燈。'],
    ['牛頓發明了電燈。例如他的實驗室。', row(1, 'removed'), '牛頓發明了電燈。例如他的實驗室。'],
    ['成本主要是人工。例如鼎泰豐一半是薪水。', row(2, 'changed', CHECK), '成本主要是人工。例如鼎泰豐一半是薪水。'],
    ['做法有三步。\n\n1. 先想像\n2. 再動手\n3. 給人看', { ...row(3, 'removed') }],
    ['做法有三步。\n\n- 先想像\n- 再動手\n- 給人看', row(2, 'changed', '- 先練習'), '做法有三步。\n\n- 先練習\n- 再動手\n- 給人看'],
    [OLD, row(1, 'changed', `藝術家先看見還不存在的樣子，再用作品說出來。${'給新手的說法：先閉上眼睛想一個畫面，再把它畫下來。'.repeat(2)}`), OLD]
  ];
  for (const [summary, change, expected] of cases) {
    const result = parse({ summary, changes: [change] }, { summary });
    if (expected) assert.equal(result.summary, expected);
    const told = log(result);
    assert.ok(told.includes(WHY), `${summary} -> ${result.summary} | ${told}`);
    assert.doesNotMatch(result.summary, /需要更正|^\s*\d+\.\s*$|- -/m);
  }
  const width = text => load('ai/result-utils.ts', { obsidian }).summaryWidth(text);
  const long = n => `${'這一句比原來的長很多'.repeat(6)}${n}。`;
  const both = parse({ changes: [row(1, 'changed', long('一')), row(2, 'changed', long('二'))] }, { summary: '甲是乙。丙是丁。' });
  assert.ok(width(both.summary) <= 80, both.summary);
  assert.match(log(both), /該改.*沒有改上去/);
});
test('a conclusion that stays as it is has nothing in the log but the check, in every form', () => {
  const only = `你要的檢查結果：${CHECK.slice(0, -1)}`;
  for (const summary of [OLD, '成本主要是人工，例如鼎泰豐一半是薪水。', '成本主要是人工：例如鼎泰豐。', '成本（例如人工）逐年上升。', '租金高；譬如台北。', 'Costs are mostly wages, e.g. half of it.', '做法有三步。\n\n1. 先想像\n2. 再動手\n3. 給人看'])
    for (const reply of [{}, { summary }, { summary: `${summary} [S1]` }]) {
      const result = parse(reply, { summary });
      assert.equal(result.summary, summary); assert.equal(log(result), only);
    }
  const { runLog, settledTexts } = load('core/conclusion-base.ts', { obsidian });
  const wrong = parse({ changes: [row(1, 'changed', '創作是模仿。')] });
  assert.match(runLog(wrong, 'zh-TW', true), /該改（查到的不是這樣）/, 'the user wrote the conclusion: it stays, and the log says what is wrong');
  const refused = parse({ changes: [row(2, 'changed', CHECK)] }, { summary: '成本主要是人工。例如甲店很貴。' });
  assert.equal(settledTexts(refused.summaryChanges, false).length, 0, 'a refused correction gives no example of the Detail up');
  const [first, second] = CHECK.split('，');
  assert.equal(parse({ changes: [row(1, 'changed', first), row(2, 'changed', second)] }).summary, OLD);
  assert.equal(parse({ changes: [row(1, 'changed', first), row(2, 'changed', '丙是庚。'), row(3, 'changed', second)] }, { summary: '甲是乙。丙是丁。戊是己。' }).summary, '甲是乙。丙是庚。戊是己。');
  const same = parse({ changes: [row(2, 'changed', '例如鼎泰豐一半是薪水。')] }, { summary: '成本主要是人工，例如鼎泰豐一半是薪水。' });
  assert.equal(log(same), only); assert.equal(settledTexts(same.summaryChanges, false).length, 0);
  assert.match(parse({ changes: [row(2, 'removed')] }, { summary: '甲是乙。\n丙是丁。\n- 一號\n- 二號\n- 三號，例如台北。' }).summary, /一號[^]*二號[^]*三號/);
});
test('two thousand random conclusions and corrections: each reason is in the log, nothing else changes, the check stays out', () => {
  let seed = 7;
  const pick = list => list[(seed = (seed * 48271) % 2147483647) % list.length];
  const S = ['甲是乙。', '會成功。', '不是每個人都會成功。', '成本約 1.5 倍。', 'A is B.', '好壞看它有沒有打動人。'], E = ['，例如鼎泰豐一半是薪水。', '例如台北。', '（例如人工）。', ' For example, Paris.', ''], P = ['成本', '人工成本', '先想像', '會成功'];
  const { conclusionBase } = load('core/conclusion-base.ts', { obsidian });
  const { sameWords } = load('core/summary-examples.ts', { obsidian }), same = (a, b) => sameWords(a) === sameWords(b);
  for (let round = 0; round < 2000; round++) {
    const mark = pick(['- ', '1. ', '']);
    const summary = mark ? `${pick(S)}\n\n${[1, 2, 3, 4].slice(0, pick([2, 3, 4])).map(n => `${mark === '- ' ? mark : `${n}. `}${pick(P)}`).join('\n')}` : `${pick(S)}${pick(S)}${pick(S)}${pick(E)}`;
    const total = conclusionBase(summary).statements.length;
    const changes = Array.from({ length: total }, (_, n) => row(n + 1, pick(['changed', 'removed', 'none', 'none']), pick([...S, CHECK, '新的說法比較長一點。'.repeat(pick([1, 9]))]), `理由${round}之${n}號`)).filter(it => it.what !== 'none');
    const result = parse({ changes }, { summary }), told = log(result), note = JSON.stringify({ summary, changes, now: result.summary, told });
    for (const { n, what, text, why } of changes) assert.ok(told.includes(why) || (what === 'changed' && same(text, conclusionBase(summary).statements[n - 1])), note);
    if (!changes.length) assert.equal(result.summary, summary);
    assert.ok(result.summary && !result.summary.includes('需要更正') && !/沒有留|放不下/.test(told), note);
  }
});
test('what counts as the answer: marks do not hide it, half of it is no conclusion, and a short answer blocks nothing', () => {
  const answer = '九張卡裡有兩張要更正 [S1]。最值得補的是反例。';
  assert.equal(parse({ checkAnswer: answer, summary: answer.replace(' [S1]', '') }, { summary: '' }).summary, '');
  assert.equal(parse({ checkAnswer: answer, summary: '九張卡裡有兩張要更正。' }, { summary: '' }).summary, '');
  assert.equal(parse({ checkAnswer: answer, changes: [row(1, 'changed', answer.replace(' [S1]', ''))] }).summary, OLD);
  const good = '創作沒有固定規則，但有方法。';
  assert.equal(parse({ checkAnswer: '沒有。', summary: good }, { summary: '' }).summary, good);
  assert.match(parse({ checkAnswer: '沒有。', changes: [row(1, 'changed', good)] }).summary, /創作沒有固定規則/);
});
test('the check does not come in as a correction, and a conclusion that was not taken is told', () => {
  assert.equal(parse({ changes: [row(1, 'changed', CHECK), row(2, 'removed')] }).summary, '藝術家先看見還不存在的樣子，再用作品說出來。');
  assert.equal(parse({ changes: [row(1, 'changed', CHECK), row(2, 'changed', `查過了：${CHECK}`)] }).summary, OLD);
  const other = parse({ summary: '創作就是把心裡的畫面做出來。' });
  assert.equal(other.summary, OLD);
  assert.match(log(other), /沒有採用：「創作就是把心裡的畫面做出來」/);
  assert.doesNotMatch(log(parse({ summary: OLD })), /沒有採用/);
  assert.doesNotMatch(log(parse({ summary: OLD }, { summary: `${OLD}例如導演先想好最後一個鏡頭。` })), /沒有採用/);
  const long = log(parse({ checkAnswer: '字'.repeat(900) }));
  assert.ok(long.length < 200, String(long.length));
});

/** The whole batch the chat starts: a root and its cards, all with a conclusion. */
async function batch(requirements, over = {}, request = {}) {
  const seen = [];
  const h = await fast({ language: 'zh-TW', ask: entry => {
    seen.push(entry.context);
    return step().parse(JSON.stringify({ summary: CHECK, detail: `### 核心結論\n\nNEW-${entry.title}`, suggestions: [], checkAnswer: CHECK }), { context: entry.context, language: 'zh-TW', providerLabel: 'x' });
  } });
  for (const node of h.view.map.nodes) await h.repo.updateNote(node.path, { summary: OLD, detail: '### 核心結論\n\n舊的內文。', aiDetail: 'rewrite', ...over });
  const topics = [];
  h.select(allIds(h));
  await h.view.multiResearch.startMultiResearch({ requirements, ...request, researchMode: 'local', researchDepth: 'normal', imageSearch: false }, undefined, undefined, undefined, undefined, topic => topics.push(topic), undefined, undefined, { userWords: [requirements] });
  await h.finished();
  return { h, seen, topics, notes: await Promise.all(h.view.map.nodes.map(node => h.note(node))) };
}
test('a batch with a check keeps the conclusion of every card, the one written from the cards below it too', async () => {
  const { seen, topics, notes } = await batch('幫我檢查每張卡，算出幾張要更正、該補什麼');
  assert.ok(notes.length >= 3 && seen.some(context => context.mode === 'synthesize') && seen.some(context => context.mode !== 'synthesize'));
  for (const note of notes) {
    assert.equal(note.summary, OLD, note.title);
    assert.match(note.detail, /NEW-/);
    assert.ok(note.detail.includes(`你要的檢查結果：${CHECK.slice(0, -1)}`), note.detail);
  }
  assert.equal(topics.length, notes.length);
  assert.deepEqual(topics.map(topic => topic.answer), topics.map(() => CHECK));
});
test('a batch with a check over empty cards leaves them without a conclusion, not with the check', async () => {
  const { notes } = await batch('幫我檢查每張卡，算出幾張要更正、該補什麼', { summary: '' });
  for (const note of notes) {
    assert.doesNotMatch(note.summary, /需要更正/, note.title);
    assert.match(note.detail, /NEW-/); assert.match(note.detail, /你要的檢查結果/);
  }
});
test('one card integrated with words of the user keeps its conclusion too and gives the answer back; the button alone asks no check', async () => {
  const { h, seen } = await batch('');
  const root = h.view.map.nodes[0];
  await h.repo.updateNote(root.path, { summary: OLD });
  const { chatSynthesisOptions } = load('experiences/visual-map/topic-integration.ts', { obsidian });
  const answers = [];
  const run = async direction => {
    seen.length = 0;
    let failure;
    await h.view.topicIntegration.integrateChildren(root, { ...chatSynthesisOptions({ outputLanguage: 'zh-TW', referenceGroups: [] }), onAnswer: text => answers.push(text) }, direction, undefined, text => (failure = text));
    assert.equal(failure, undefined);
    return seen[0].extraRequest;
  };
  assert.equal(await run('整合下面的卡，順便告訴我幾張要更正、缺了什麼'), true);
  assert.equal((await h.note(root)).summary, OLD);
  assert.deepEqual(answers, [CHECK]);
  const { t } = load('i18n.ts', { obsidian });
  for (const own of ['', t('ui.identify_shared_conclusions_key_differences_tradeoffs_and_ne'), load('experiences/visual-map/topic-chat.ts', { obsidian }).topicChatSuggestion('synthesize')])
    assert.equal(await run(own), undefined, own);
  assert.equal(answers.length, 1);
});
test('looking sentences up again is no check, unless the first request was one', async () => {
  assert.ok((await batch('再查這幾句', {}, { noOwnRequest: true })).seen.every(context => !context.extraRequest));
});
test('a batch without a request is no check, whatever the reply says', async () => {
  const { seen, notes } = await batch('');
  assert.ok(seen.every(context => !context.extraRequest));
  assert.ok(notes.every(note => note.summary !== OLD && !note.detail.includes('你要的檢查結果')));
});
