'use strict';
// The points on the right of a card, written in the reply that writes its text: every way that writes a text brings them, whatever the card
// had before. Until 2026-12-30 such a card showed its preview cut into sentences there. Prepared replies only, no AI.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian, plain } = require('./support.cjs');
const { fast, raHarness, poll, settled } = require('./support-research-plan.cjs');

const { pointsOf } = load('experiences/visual-map/levels/card-points.ts', { obsidian });
const from = load('core/points-from.ts');
const { summaryOwner, summaryTextHash } = load('core/detail-ai-hash.ts');
const { createTaskStep } = load('core/steps/task/step.ts', { obsidian });
const { taskResponseShape } = load('core/steps/task/schemas.ts', { obsidian });
const { researchOutlineStep } = load('core/steps/research-outline/step.ts', { obsidian });

const SAID = [{ name: '', says: '先看水溫，太酸就調高一點' }, { name: '萃取', says: '水把咖啡粉裡的味道帶出來的程度' }];
const LINES = ['先看水溫，太酸就調高一點', '**萃取**：水把咖啡粉裡的味道帶出來的程度'];
const DETAIL = '### 核心結論\n\n太酸多半是萃取不足。\n\n- 一項 40 人的試驗測到 d=0.2\n- 這一點還是推論\n\n### 為什麼\n\n水溫 92 度時味道出得比較多。';
const PREVIEW = '一項 40 人的試驗測到 d=0.2，效果很小。\n\n這一點還是推論，不是公認的標準。';
const OLD = '太酸就調整。';
const reply = (over = {}) => ({ summary: '太酸多半是味道沒帶出來。', detail: DETAIL, suggestions: [], points: SAID, preview: PREVIEW, ...over });
const context = (over = {}) => ({ title: '咖啡為什麼會酸', summary: '', rules: '', detail: '', task: 'x', ancestors: '', mode: 'task', researchMode: 'local', researchDepth: 'fast', visualMode: 'off', notePreview: true, cardPoints: true, ...over });
const read = (over, asked) => plain(createTaskStep('task.run', {}).parse(JSON.stringify(reply(over)), { context: context(asked), language: 'zh-TW', providerLabel: 'x' }));
const right = note => plain(pointsOf(note.summary, note.preview, note.detail));

test('the points of a reply stand under its sentence; what cannot stand on a card is left out, and nobody who did not ask gets them', () => {
  assert.equal(read().summary, `太酸多半是味道沒帶出來。\n\n- ${LINES.join('\n- ')}`);
  assert.equal(read({ points: [...SAID, { name: '', says: '再等 73 秒會更好喝' }, { name: '', says: '水溫 92 度剛好[S1]' }, 'x', null] }).summary.split('\n').at(-1), '- 水溫 92 度剛好', 'a number the text has, without its source mark');
  for (const points of [undefined, null, [], 'x', [{ name: 'x' }]]) assert.deepEqual([read({ points }).summary, read({ points }).cardPoints], ['太酸多半是味道沒帶出來。', undefined]);
  for (const over of [{ cardPoints: undefined }, { notePreview: undefined }]) {
    assert.equal(read({}, over).summary, '太酸多半是味道沒帶出來。');
    assert.ok(!('points' in taskResponseShape(context(over), 'zh-TW').schema.properties));
  }
  assert.ok(taskResponseShape(context(), 'zh-TW').schema.required.includes('points'));
  assert.match(read({ points: [{ name: '', says: '舊筆記說的 88 度也行' }] }, { updateMode: 'top', detail: '水溫 88 度。' }).summary, /88 度也行/, 'only new findings came back: the note counts too');
});

test('a 詳細摘要 keeps its whole paragraph above the points, and a point may use the words of the paragraph', () => {
  const paragraph = '咖啡太酸，多半是水把咖啡粉裡的味道帶得不夠，先看水溫，太酸就調高一點，再看磨得細不細。'.repeat(3);
  const request = { title: 'T', language: 'zh-TW', cards: [{ id: 'a', title: 'A', parentId: null, summary: '' }], write: ['a'], findings: '', covers: false, today: '2026-12-30', summaryMax: 300 };
  const got = plain(researchOutlineStep.parse(JSON.stringify({ cards: [{ card: 'n1', summary: paragraph, points: SAID, preview: '另一段預覽。', cover: 'none' }] }), request).get('a'));
  assert.deepEqual([got.summary, got.points, got.preview], [paragraph, LINES, '另一段預覽。']);
  const kept = read({ summary: paragraph }, { summary: paragraph }).summary;
  assert.equal(kept, `${paragraph}\n\n- ${LINES.join('\n- ')}`);
});

async function built(notes, over = {}) {
  const h = await fast({ make: raHarness, knowledge: over.knowledge ?? true, children: 2, language: 'zh-TW', ask: entry => (over.asked?.push(entry), createTaskStep('task.run', {}).parse(JSON.stringify({ ...reply(over.reply), detail: `${DETAIL}\n\nNEW-${entry.title}` }), { context: entry.context, language: 'zh-TW', providerLabel: 'x' })) });
  Object.assign(h.host.settings, { cliModel: 'claude:opus', planThenSearch: false });
  h.host.currentModelChoice = () => ({ model: 'claude:opus', reasoning: 'low' });
  h.host.logs = { appendLog: () => {} };
  h.view.mapWrite.hydrate = async () => { for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map)); };
  for (const node of [h.root, ...h.kids]) await h.repo.updateNote(node.path, notes);
  await h.view.mapWrite.hydrate();
  return h;
}
const list = `${OLD}\n\n- 一項 40 人的試驗\n- 這是推論\n- 不是公認的標準`;
/** What a card can have before it is written. */
const CARDS = {
  'a new card': { summary: OLD, summaryTextHash: summaryTextHash(OLD) },
  'a card researched with an older version': { summary: OLD, summaryTextHash: summaryTextHash(OLD), detail: DETAIL, aiDetail: 'rewrite', autoPreview: PREVIEW },
  'a card with an older list of the AI': { summary: list, summaryTextHash: summaryTextHash(list), detail: DETAIL, aiDetail: 'rewrite' }
};
const RUNS = {
  '淺研究 of one card': [h => h.view.treeProof.levels.card(h.kids[0].id), h => [h.kids[0]]],
  '淺研究 of all cards': [h => h.view.treeProof.levels.start('preview'), h => h.kids],
  'integration of one card': [h => h.view.topicIntegration.integrateSubtree(h.root, new AbortController().signal, []), h => [h.root]]
};
const go = async (h, run) => { await run(h); await poll(() => !h.view.researchBar.researchAllRunning(), 'the run ends'); await settled(); };
for (const [had, notes] of Object.entries(CARDS)) for (const [name, [run, cards, knowledge]] of Object.entries(RUNS)) {
  if (name === '淺研究 of all cards' && notes.detail) continue; // It leaves a researched card alone.
  test(`${name}, ${had}: the right side shows the new points and nothing of the preview`, async () => {
    const h = await built(notes, { knowledge });
    await go(h, run);
    for (const node of cards(h)) {
      const note = await h.note(node);
      assert.match(note.detail, /NEW-/);
      assert.deepEqual(right(note), ['先看水溫，太酸就調高一點', '萃取\n水把咖啡粉裡的味道帶出來的程度'], `${note.summary}`);
      assert.deepEqual([from.pointsFromText(note), summaryOwner(note)], ['now', 'ai']);
      assert.match(note.preview, /d=0\.2/, 'the numbers stay in the preview');
      assert.match(note.detail, /d=0\.2/);
    }
  });
}

// The owner, 2026-12-30: 「深度研究先不要修」.
for (const [had, notes] of Object.entries(CARDS)) test(`深度研究, ${had}: asked and written as before, without points; the command can still write them`, async () => {
  const asked = [], h = await built(notes, { asked });
  await go(h, x => x.view.researchAll.startResearchAll(undefined, true));
  const kids = asked.filter(({ context: sent }) => sent.mode === 'task');
  assert.ok(kids.length >= 2);
  for (const { context: sent } of kids) assert.deepEqual([sent.cardPoints, sent.summary], [undefined, notes.summary]);
  for (const node of h.kids) {
    const note = await h.note(node);
    // A reply without a list never took the place of one.
    assert.deepEqual([note.summary, note.pointsFrom ?? ''], [notes.summary === list ? list : '太酸多半是味道沒帶出來。', '']);
    assert.doesNotMatch(right(note).join(' '), /萃取\n/);
    assert.equal(plain(load('experiences/visual-map/quick-points.ts', { obsidian }).standingOf(note)), 'old');
  }
});

test('深度研究 after 詳細摘要: the paragraph is sent alone and stays whole when the reply is one short sentence, as before the points stood under it', async () => {
  const paragraph = '太酸多半不是豆子壞了，是味道沒帶出來。水太涼、粉太粗、時間太短，都會讓先跑出來的酸味留在杯子裡，後面的甜味還沒出來就沖完了。所以先別換豆子，一次只改一件，改到甜味蓋過酸味為止。';
  const under = `${paragraph}\n\n- ${LINES.join('\n- ')}`;
  for (const notes of [{ summary: paragraph }, { summary: under }, { summary: under, detail: DETAIL, status: 'completed' }]) {
    const asked = [], h = await built({ ...notes, summaryTextHash: summaryTextHash(notes.summary) }, { asked });
    await go(h, x => x.view.researchAll.startResearchAll(undefined, true));
    for (const { context: sent } of asked.filter(entry => entry.context.mode === 'task')) assert.deepEqual([sent.summary, sent.uncheckedPoints], [paragraph, undefined]);
    if (notes.detail) continue; // It leaves a researched card alone.
    for (const node of h.kids) assert.equal((await h.note(node)).summary, paragraph);
  }
});

test('a sentence the user wrote stays and the points stand under it; points the user wrote stay as they are', async () => {
  for (const run of [RUNS['淺研究 of one card'], RUNS['integration of one card']]) {
    const mine = await built({ summary: '我自己寫的一句。', summaryTextHash: 'manual' });
    await go(mine, run[0]);
    let note = await mine.note(run[1](mine)[0]);
    assert.equal(note.summary, `我自己寫的一句。\n\n- ${LINES.join('\n- ')}`);
    assert.deepEqual([summaryOwner(note), from.pointsFromText(note)], ['user', 'now']);
    await go(mine, run[0]);
    assert.equal((await mine.note(run[1](mine)[0])).summary, note.summary, 'the next one writes them anew, not a second time');
    const theirs = await built({ summary: list, summaryTextHash: 'manual' });
    await go(theirs, run[0]);
    note = await theirs.note(run[1](theirs)[0]);
    assert.deepEqual([note.summary, from.pointsFromText(note)], [list, undefined]);
  }
});

test('a step of the program on the text leaves them points of that text; an edit of the user does not', async () => {
  const h = await built(CARDS['a new card']);
  await go(h, RUNS['淺研究 of one card'][0]);
  const { path } = h.kids[0];
  const was = await h.note(h.kids[0]);
  await h.repo.updateNote(path, { detail: `${was.detail}\n\n圖。`, aiDetail: 'follow-up' });
  assert.equal(from.pointsFromText(await h.note(h.kids[0])), 'now');
  await h.repo.updateNote(path, { detail: `${was.detail}\n\n我加的。` });
  assert.equal(from.pointsFromText(await h.note(h.kids[0])), 'before');
});
test('the answer the AI leads with stays, however close it is to the sentence; a later point that says it again goes', () => {
  // A real AI's reply (2026-12-30): the first point is the answer and shares many words with the sentence beside it.
  const title = '咖啡豆要買多少？', lead = '咖啡豆買多少：每天用豆量乘上打算喝完的天數，扣掉家中存豆，再換成包數';
  const answer = '每天用豆量乘喝完天數，扣掉家裡剩的豆，就是這趟最多買的克數';
  const others = ['不足一包的部分捨去，不到一包就找更小包裝或先不買', '還不確定能放多久時，先別因為可以冷凍就多買'];
  const said = list => list.map(says => ({ name: '', says }));
  const stored = list => plain(rules().cardPoints(said(list), { title, lead, text: '' }));
  assert.deepEqual(stored([answer, ...others]), [answer, ...others]);
  assert.deepEqual(stored([others[0], '每天用豆量乘上喝完天數，扣掉家中存豆', others[1]]), others, 'not the answer: goes as before');
  for (const copy of [`${lead}。`, title]) assert.deepEqual(stored([copy, ...others]), others, 'the very words on the left say nothing new');
  // The points of new cards and the points read from a text (「補上每張卡的重點」) go through the same rule.
  const quick = load('core/quick-points.ts'), texts = load('core/text-points.ts');
  const reply = new Map([['c1', said([answer, ...others])]]);
  const target = { id: 'a', parentId: null, title, now: lead, above: [], under: [] };
  assert.deepEqual(plain([...quick.pointsOfReply(reply, { cards: [{ id: 'c1' }], targets: [target] }, '').values()]), [[answer, ...others]]);
  const read = new Map([['c1', { points: said([answer, ...others]) }]]);
  assert.deepEqual(plain([...texts.textPointsOfReply(read, { cards: [{ id: 'c1' }], targets: [{ ...target, text: '內文。' }] }).values()]), [[answer, ...others]]);
});


// Loaded when used, so that the others can be tried on the program as it was before this file.
const rules = () => load('core/card-points-reply.ts');
const summaryOfReply = (...said) => rules().summaryOfReply(...said), summaryAfterProof = (...said) => rules().summaryAfterProof(...said), pointsAreTheirs = note => rules().pointsAreTheirs(note);
const { mergedOwner } = load('experiences/visual-map/merge-topics.ts', { obsidian });
const { outlinePatch } = load('experiences/visual-map/research-guard.ts', { obsidian });
const under = (lead, ...points) => `${lead}\n\n${points.map(p => `- ${p}`).join('\n')}`;
const card = (over = {}) => ({ title: 'T', summary: '我的一句。', summaryTextHash: 'manual', detail: DETAIL, preview: '', previewAutoHash: '', previewInitialized: true, status: 'completed', ...over });
const marked = (summary, over = {}) => card({ summary, pointsFrom: from.pointsFromMark(summary, DETAIL), ...over });

test('whose the points are is asked of what stands on the right: a preview the user wrote stays there too, a sentence of theirs does not stop points', () => {
  const said = { summary: under('AI 的一句。', '新的一條'), cardPoints: true };
  assert.deepEqual(plain(summaryOfReply(card(), said, true)), { summary: under('我的一句。', '新的一條'), summaryTextHash: 'manual', pointsRead: true });
  const own = card({ preview: '我自己寫的話。還有第二句。', previewAutoHash: 'manual' });
  assert.equal(pointsAreTheirs(own), true);
  assert.deepEqual(plain(summaryOfReply(own, said, true)), { summary: '我的一句。', summaryTextHash: 'manual' });
  assert.equal(pointsAreTheirs(marked(under('我的一句。', 'AI 的'))), false);
  assert.deepEqual(plain(summaryOfReply(marked(under('我的一句。', '新的一條')), said, true)).pointsRead, true, 'the same points again are points of the new text');
});

test('what a 深度研究 is sent of a card: a 詳細摘要 without the points of the AI, long or short; a sentence with its list, and anything of the user, as it stands', () => {
  const { asBeforePoints } = rules();
  const long = '水太涼、粉太粗、時間太短，都會讓酸味留在杯子裡。'.repeat(4), short = '太酸就把水調熱一點。';
  const sent = (summary, more = {}) => asBeforePoints(card({ summary, summaryTextHash: summaryTextHash(summary), ...more })).summary;
  assert.equal(sent(under(long, '一條')), long);
  assert.equal(sent(under(short, '一條'), { detail: '', pointsFrom: from.pointsFromMark(under(short, '一條'), '') }), short);
  for (const [summary, more] of [[under(short, '一條'), {}], [under(short, '一條'), { detail: '' }], [under(long, '我的一條'), { summaryTextHash: 'manual' }], [long, {}]])
    assert.equal(sent(summary, more), summary);
});

test('no point of a reply can be used: points the AI read from the old text stay, for the next run to read again', () => {
  const was = marked(under('舊的一句。', '舊的一條'), { summaryTextHash: undefined });
  assert.deepEqual(plain(summaryOfReply(was, { summary: '新的一句。', cardPoints: false }, false)), { summary: under('新的一句。', '舊的一條') });
});

test('a proofread puts a wrong point of the AI right under a sentence of the user, and never the sentence', () => {
  const was = marked(under('我的一句。', '水溫 92 度'));
  assert.equal(summaryAfterProof(was, under('改過的一句。', '水溫 90 度')), under('我的一句。', '水溫 90 度'));
  const theirs = card({ summary: under('我的一句。', '我的一條') });
  assert.equal(summaryAfterProof(theirs, under('改過的一句。', '別的')), theirs.summary);
});

test('cards joined by hand: points read from both texts stay points of the text, and a word of the user makes the sentence theirs', () => {
  const ai = text => ({ summary: text, summaryTextHash: summaryTextHash(text) });
  const [a, b] = [marked(under('一。', '甲'), ai(under('一。', '甲'))), marked(under('二。', '乙'), ai(under('二。', '乙')))];
  assert.deepEqual(plain(mergedOwner([a, b], 'x')), { summaryTextHash: summaryTextHash('x'), pointsRead: true });
  assert.deepEqual(plain(mergedOwner([a, card()], 'x')), { summaryTextHash: 'manual', pointsRead: true });
  assert.deepEqual(plain(mergedOwner([a, card({ summary: under('我的。', '我的一條') })], 'x')), { summaryTextHash: 'manual' });
});

test('詳細摘要 of a card without a text: points from the web are marked as read, points from what the AI knows are not', () => {
  const write = points => plain(outlinePatch(card({ detail: '' }), false, { summary: under('一。', '甲'), preview: '', points }));
  assert.equal(write(true).pointsRead, true);
  assert.equal(write(false).pointsRead, undefined);
});
