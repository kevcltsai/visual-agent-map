// A research or an integration starts from the conclusion a card has: what it changes is in the update log, and no example is lost
// (core/conclusion-base.ts, core/summary-examples.ts, keepDroppedExamples). Every way in, offline.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const { fast, raHarness, poll, settled } = require('./support-research-plan.cjs');

const CLAIM = '心智模型是人對事物怎麼運作的想像。';
const EXAMPLE = '例如長輩以為關掉螢幕就是關機，要先找出他怎麼想像，再示範操作。';
const OLD = CLAIM + EXAMPLE;
const NEW = '心智模型是簡化的內在表徵，會隨經驗修正，也可能有錯。';
const DETAIL_EXAMPLE = '例如主管專心看業績時漏掉客訴激增，可以指定另一個人留意異常。';
const context = (over = {}) => ({ title: '心智模型', summary: OLD, rules: '', detail: '', task: 'x', ancestors: '', workingFindings: '', sourceContext: '', mode: 'task', researchMode: 'local', researchDepth: 'fast', visualMode: 'off', notePreview: true, ...over });

/** What the product stores of a reply; `reply(context)` is what the model wrote. */
const result = (reply, over) => {
  const { createTaskStep } = load('core/steps/task/step.ts', { obsidian });
  return createTaskStep('task.run', {}).parse(JSON.stringify({ summary: NEW, detail: 'D', suggestions: [], ...reply }), { context: context(over), language: 'zh-TW', providerLabel: 'x' });
};
const read = (reply, over) => result(reply, over).summary;
/** What the update log says became of the old conclusion. */
const logged = (reply, over) => load('core/conclusion-base.ts', { obsidian }).changeLog(result(reply, over).summaryChanges, 'zh-TW');
const UNEXPLAINED = `結論原本寫「${CLAIM.slice(0, -1)}」，這次改寫了，AI 沒有說明原因`;

/** Root with two Kids that all have an example in the conclusion and one in the AI's text; the model forgets both. */
async function forgetful(knowledge = true) {
  const reads = entry => {
    const { createTaskStep } = load('core/steps/task/step.ts', { obsidian });
    return createTaskStep('task.run', {}).parse(JSON.stringify({ summary: NEW, detail: `### 核心結論\n\nNEW-${entry.title}`, suggestions: [] }), { context: entry.context, language: 'zh-TW', providerLabel: 'x' });
  };
  const h = await fast({ make: raHarness, knowledge, children: 2, language: 'zh-TW', ask: reads });
  Object.assign(h.host.settings, { cliModel: 'claude:opus', planThenSearch: false });
  h.host.currentModelChoice = () => ({ model: 'claude:opus', reasoning: 'low' });
  h.host.logs = { appendLog: () => {} };
  h.view.mapWrite.hydrate = async () => { for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map)); };
  for (const node of [h.root, ...h.kids]) await h.repo.updateNote(node.path, { summary: OLD, detail: `### 核心結論\n\n舊的內文。${DETAIL_EXAMPLE}`, aiDetail: 'rewrite' });
  await h.view.mapWrite.hydrate();
  return h;
}
const RUNS = {
  'quick research of one card': [h => h.view.treeProof.levels.card(h.kids[0].id), h => [h.kids[0]]],
  'quick research of all cards': [h => h.view.treeProof.levels.start('preview'), h => [h.root, ...h.kids]],
  'full research of all cards': [h => h.view.researchAll.startResearchAll(undefined, false, true), h => [h.root, ...h.kids]],
  'full research of a question tree, the parent integrated': [h => h.view.researchAll.startResearchAll(undefined, false, true), h => [h.root, ...h.kids], false],
  'integration of one card': [h => h.view.topicIntegration.integrateSubtree(h.root, new AbortController().signal, []), h => [h.root]]
};
for (const [name, [run, cards, knowledge]] of Object.entries(RUNS))
  test(`${name}: the example of the conclusion is there afterwards, and the update log says the old sentence is gone`, async () => {
    const h = await forgetful(knowledge);
    await run(h);
    await poll(() => !h.view.researchBar.researchAllRunning(), 'the run ends');
    await settled();
    for (const node of cards(h)) {
      const note = await h.note(node);
      assert.match(note.detail, /NEW-/, `${node.path} was written`);
      assert.equal(note.summary, NEW + EXAMPLE, node.path);
      assert.equal(note.detail.split(UNEXPLAINED).length, 2, `${node.path}: once in the log\n${note.detail}`);
      if (knowledge === false && node === h.root) assert.equal(h.asks.filter(entry => entry.title === note.title).at(-1).mode, 'synthesize');
      // A run that keeps the text of the card keeps the example in it; a whole rewrite (the file is backed up) starts anew.
      const sent = h.asks.filter(entry => entry.title === note.title).at(-1);
      if (sent.updateMode !== 'fresh') assert.ok(note.detail.includes(DETAIL_EXAMPLE), `${sent.updateMode}: ${note.detail}`);
    }
  });

test('the detailed summary written over a one-sentence conclusion keeps its example', async () => {
  const h = await forgetful();
  const text = '人照著腦中的想像操作東西，想像錯了，做法就會錯，所以要先問出他怎麼想，再示範正確的做法。';
  await h.repo.updateNote(h.kids[0].path, { summary: `人會想像。${DETAIL_EXAMPLE}`, detail: '', aiDetail: 'rewrite' });
  h.host.topicRuns.outline = async request => new Map([...request.write].map(id => [id, { summary: text, preview: 'P.' }]));
  h.host.topicRuns.outlineLookup = async () => '';
  h.host.researchCovers = { start: () => ({ put: async () => {}, take: async () => {} }) };
  await h.view.mapWrite.hydrate();
  await h.view.treeProof.levels.start('outline');
  assert.equal((await h.note(h.kids[0])).summary, text + DETAIL_EXAMPLE);
});

test('an example changes only with a reason; left out, malformed or changed without one, it stays', () => {
  const changed = '例如長輩以為關掉螢幕就省電，先問他怎麼想，再示範。';
  assert.equal(read({ changes: [{ n: 2, what: 'changed', text: changed, why: '研究說的是省電，不是關機。' }] }), NEW + changed);
  assert.equal(read({ changes: [{ n: 2, what: 'changed', text: '長輩以為關掉螢幕就省電。', why: '不符。' }] }), `${NEW}例如長輩以為關掉螢幕就省電。`, 'it still names itself an example, so the next run sees it');
  const row = (over) => [{ n: 2, what: 'changed', text: changed, why: 'w', ...over }];
  for (const changes of [undefined, null, 'x', [], [null], row({ n: 3 }), row({ n: '2' }), row({ why: ' ' }), row({ text: '' }), row({ text: '例如' }), row({ what: 'other' }), row({ what: 'unfound' }), row({ what: 'removed', why: '' })])
    assert.equal(read({ changes }), NEW + EXAMPLE, JSON.stringify(changes));
});

test('research after research the text neither grows nor loses the example, also when the reply writes it into the conclusion', () => {
  let summary = OLD;
  for (let round = 0; round < 4; round++) {
    summary = read({ summary: round % 2 ? NEW + EXAMPLE : NEW }, { summary });
    assert.equal(summary, NEW + EXAMPLE, `round ${round}`);
  }
  const long = '這個結論寫得很長'.repeat(10);
  const kept = read({ summary: long });
  assert.ok(kept.endsWith(EXAMPLE), 'the limit of 80 is for the conclusion, not taken from the example');
  assert.ok(read({}, { summary: kept }).endsWith(EXAMPLE));
});

test('several examples, one in brackets, one joined with a comma, and English ones all stay; a card without one is stored as before', () => {
  assert.equal(read({}, { summary: '甲。例如乙。例如丙。' }), `${NEW}例如乙。例如丙。`);
  assert.equal(read({}, { summary: '工具很多（例如槌子、鋸子），要先挑。' }), `${NEW}例如槌子、鋸子。`);
  assert.equal(read({}, { summary: '可以用很多工具，例如槌子與鋸子' }), `${NEW}例如槌子與鋸子。`);
  assert.equal(read({ summary: 'A model is simplified.' }, { summary: 'People guess, for example that a dark screen is off.' }), 'A model is simplified. For example that a dark screen is off.');
  assert.equal(read({}, { summary: '沒有例子。' }), NEW);
  assert.equal(read({ summary: `${NEW}例如新的。` }, { summary: '沒有例子。' }), `${NEW}例如新的。`);
  assert.equal(read({}, { notePreview: undefined }), NEW, 'a chapter of a picture book keeps its own rules');
});

test('a detailed summary keeps an example it lost, and one said in other words is not said twice', () => {
  const body = '人照著腦中的想像操作東西。想像錯了，做法就會錯。所以教人之前，要先問出他怎麼想，再示範正確的做法，最後請他自己做一次，看想像有沒有跟著改變。一次只改一個想像，改太多會記不住。';
  const lost = read({ summary: `${body}這一段更新過了。` }, { summary: `${body}${EXAMPLE}` });
  assert.equal(lost, `${body}這一段更新過了。${EXAMPLE}`);
  const reworded = `${body}有些長輩會以為關掉螢幕就是關機，先找出他怎麼想像，再示範操作。`;
  assert.equal(read({ summary: reworded }, { summary: `${body}${EXAMPLE}` }), reworded);
  const points = `主句。\n\n- 一\n- 二\n- ${EXAMPLE}`;
  assert.ok(read({ summary: '新主句。\n\n- 甲\n- 乙\n- 丙' }, { summary: points }).endsWith(`- 丙\n- ${EXAMPLE}`));
});

test('the update log says what became of each old sentence, and only what is true of the stored text', () => {
  const row = (n, what, text, why) => ({ n, what, text, why });
  assert.equal(logged({ summary: CLAIM }), '', 'a copy, the example behind it');
  assert.equal(logged({ summary: CLAIM.replace('。', '，會隨經驗修正。') }), '', 'copied and added to');
  assert.equal(logged({ changes: [row(1, 'changed', NEW, '研究說它也可能有錯。')] }), `結論原本寫「${CLAIM.slice(0, -1)}」，改成「${NEW.slice(0, -1)}」：研究說它也可能有錯`);
  assert.equal(logged({ changes: [row(1, 'removed', '', '沒有研究這樣說。')] }), `結論拿掉「${CLAIM.slice(0, -1)}」：沒有研究這樣說`);
  assert.equal(logged({ changes: [row(1, 'changed', '別的句子。', '不符。')] }), `結論拿掉「${CLAIM.slice(0, -1)}」：不符`, 'the new sentence it names is not there');
  assert.equal(logged({}), UNEXPLAINED);
  assert.equal(logged({ changes: [row(1, 'changed', NEW, '')] }), UNEXPLAINED, 'no reason given');
  assert.equal(logged({ summary: CLAIM, changes: [row(1, 'removed', '', '不符。')] }), '', 'said to be removed, still there');
  assert.equal(logged({ summary: CLAIM, changes: [row(1, 'unfound', '', '')] }), `結論的「${CLAIM.slice(0, -1)}」這次沒查到依據，先留著`);
  assert.equal(logged({ changes: [row(1, 'unfound', '', '')] }), UNEXPLAINED, 'said to be kept, gone');
  const gone = { summary: CLAIM, changes: [row(2, 'removed', '', '關螢幕的例子是錯的。')] };
  assert.equal(read(gone), CLAIM);
  assert.match(logged(gone), /^結論拿掉「例如長輩.+」：關螢幕的例子是錯的$/);
  assert.ok(!logged({ changes: [row(1, 'removed', '', '第一行\n- 第二行')] }).includes('\n'), 'one line');
  const linked = '心智模型[很有用](https://a.example/x)，見[[筆記|這篇]] [S1]。';
  assert.equal(logged({ summary: '心智模型很有用，見這篇。' }, { summary: linked }), '', 'the same words, without the links');
  const unsafe = logged({ changes: [row(1, 'removed', '', '![x](https://a.example/p.png) `= this.file` <img src=x> 不符[S2] %%藏%%')] });
  assert.ok(!/[`[\]<]|%%|https/.test(unsafe) && unsafe.includes('不符'), unsafe);
});

test('a detailed summary starts from the old one too: a removed example is not put back, and it stops growing', () => {
  const body = '人照著腦中的想像操作東西。想像錯了，做法就會錯。所以教人之前，要先問出他怎麼想，再示範正確的做法，最後請他自己做一次，看想像有沒有跟著改變。一次只改一個想像，改太多會記不住。';
  const over = { summary: `${body}${EXAMPLE}` };
  const removed = { summary: body, changes: [{ n: 5, what: 'removed', text: '', why: '例子不符。' }] };
  assert.equal(read(removed, over), body);
  assert.match(logged(removed, over), /^結論拿掉「例如長輩.+」：例子不符$/);
  assert.equal(read({ summary: body }, over), body + EXAMPLE);
  let summary = body;
  for (let round = 0; round < 12; round++) summary = read({ summary: `${summary}${'又補一句新的發現。'.repeat(20)}` }, { summary });
  assert.ok(Array.from(summary).length <= 250, `${Array.from(summary).length}`);
});

test('the request numbers the old conclusion and asks what changed, in every mode and in a planned run; a card without one is asked nothing new', () => {
  const { taskPrompt } = load('core/steps/task/render.ts', { obsidian });
  const { taskResponseShape } = load('core/steps/task/schemas.ts', { obsidian });
  const kinds = over => taskResponseShape(context(over), 'zh-TW').schema.properties.changes?.items.properties.what.enum;
  for (const over of [{}, { planBrief: 'B' }, { mode: 'synthesize' }, { updateMode: 'fresh' }, { updateMode: 'top' }]) {
    const prompt = taskPrompt(context(over), 'zh-TW');
    assert.equal(prompt.split(`目前結論（逐句編號）:\n1. ${CLAIM}\n2. ${EXAMPLE}`).length, 2, JSON.stringify(over));
    assert.equal(prompt.split(CLAIM).length, 2, 'shown once');
    assert.ok(prompt.includes('編號 2 是例子') && !prompt.includes('{{'));
    assert.ok(taskResponseShape(context(over), 'zh-TW').schema.required.includes('changes'));
  }
  assert.equal(kinds({}).join(), 'changed,removed', 'nothing was looked up, so nothing can be "not found"');
  assert.equal(kinds({ lookup: 'L' }).join(), 'changed,unfound,removed');
  assert.ok(taskPrompt(context({ lookup: 'L' }), 'zh-TW').includes('unfound') && !taskPrompt(context(), 'zh-TW').includes('unfound'));
  assert.match(taskPrompt(context(), 'en'), /Current conclusion \(sentences numbered\):\n1\. /);
  assert.ok(!taskPrompt(context({ summary: '沒有例子。' }), 'zh-TW').includes('是例子'));
  for (const over of [{ summary: '尚未形成結論' }, { summary: 'No conclusion yet' }, { summary: '' }, { notePreview: undefined }, { countRepair: true }]) {
    assert.ok(!taskPrompt(context(over), 'zh-TW').includes('逐句編號'), JSON.stringify(over));
    assert.equal(kinds(over), undefined);
  }
});

test('a conclusion the user wrote stays as it is, and the log claims no change to it', async () => {
  const h = await forgetful();
  await h.repo.updateNote(h.kids[0].path, { summary: OLD, summaryTextHash: 'manual' });
  await h.view.mapWrite.hydrate();
  await h.view.treeProof.levels.card(h.kids[0].id);
  await settled();
  const note = await h.note(h.kids[0]);
  assert.match(note.detail, /NEW-/);
  assert.equal(note.summary, OLD);
  assert.ok(!note.detail.includes('結論原本寫') && !note.detail.includes('結論拿掉'), note.detail);
});

test('the text of a card: a lost example is quoted once in its section, run after run; reworded, planned with an old number, or in code it is not', () => {
  const { keepDroppedExamples } = load('core/steps/task/merge-check.ts', { obsidian });
  const { standardTemplate } = load('ai/detail-templates.ts', { obsidian });
  const template = standardTemplate('zh-TW');
  const [first, second] = template.sections.map(section => section.name);
  const keep = (oldDetail, newDetail, over = {}) => keepDroppedExamples({ oldDetail, newDetail, template, language: 'zh-TW', ...over });
  const old = `### ${first}\n\n重點。${DETAIL_EXAMPLE}\n\n### ${second}\n\n- ${EXAMPLE}`;
  const fresh = `### ${first}\n\n新的重點。\n\n### ${second}\n\n新的理由。`;
  const once = keep(old, fresh);
  assert.ok(once.indexOf(DETAIL_EXAMPLE) < once.indexOf(`### ${second}`) && once.indexOf(EXAMPLE) > once.indexOf(`### ${second}`), once);
  assert.equal(keep(once, fresh), once, 'the next run quotes the same, not a quote of a quote');
  assert.equal(keep(old, old), old);
  const reworded = `### ${first}\n\n主管專心看業績的時候會漏掉客訴激增，可以指定另一個人留意異常。長輩以為關掉螢幕就是關機，先找出他怎麼想像，再示範操作。`;
  assert.equal(keep(old, reworded), reworded);
  const priced = `### ${first}\n\n例如一樓店面每月租金 30000 元，二樓只要一半。`;
  assert.ok(keep(priced, fresh).includes('30000'));
  assert.equal(keep(priced, fresh, { planned: true }), fresh, 'a planned run writes each figure once');
  assert.equal(keep(`### ${first}\n\n\`\`\`\n${EXAMPLE}\n\`\`\``, fresh), fresh);
});
