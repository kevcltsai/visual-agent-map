// 04d: in the map chat, "continue" confirms gate 1 of the picture-book pipeline, only when no chain can be resumed. No AI, no UI.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const S = require('./support.cjs');

const { MapChatConversation } = load('experiences/visual-map/map-chat-conversation.ts', { obsidian: S.obsidian });
const { isBookGate1Waiting } = load('experiences/visual-map/book-pipeline-ui.ts', { obsidian: S.obsidian });

function rig({ draft = '繼續', last, gate1, progress } = {}) {
  const log = [];
  const panel = {
    isBusy: false,
    draft,
    transcript: () => (last ? [last] : []),
    clearDraft: () => log.push(['clearDraft']),
    begin: (text, ...rest) => { log.push(['begin', text]); return { text }; },
    attachments: () => [],
    hasTurn: () => true,
    finish: (reply, lines) => log.push(['finish', reply, lines.length]),
    pendingPlan: () => null,
    hasQueuedSteers: () => false
  };
  const ports = {
    panel: () => panel, closed: () => false, path: () => 'Maps/A/Map.md', map: () => ({ id: 'm1' }), notesLoading: () => false,
    selectionIds: () => [], imageId: () => null,
    chain: () => ({
      current: null,
      resumeChatChain: message => { log.push(['resume']); return message.resume === 'ok'; },
      interruptChain: () => log.push(['interrupt']),
      chainForRound: () => { log.push(['chainForRound']); throw new Error('went on to the AI path'); }
    }),
    ...(gate1 ? { bookGate1Confirm: () => { log.push(['gate1']); return gate1(); } } : {}),
    ...(progress ? { bookProgressAnswer: () => { log.push(['progress']); return progress(); } } : {})
  };
  return { conv: new MapChatConversation(ports), log };
}
const names = log => log.map(entry => entry[0]);

test('gate 1 and nothing to resume: confirms, shows the reply, never reaches the AI path', async () => {
  const r = rig({ gate1: () => Promise.resolve('confirmed') });
  await r.conv.sendMapChat();
  assert.deepEqual(r.log, [['gate1'], ['begin', '繼續'], ['clearDraft'], ['finish', 'confirmed', 0]]);
  for (const word of ['continue', 'Resume', '继续', ' 繼續！']) {
    const q = rig({ draft: word, gate1: () => Promise.resolve('x') });
    await q.conv.sendMapChat();
    assert.ok(names(q.log).includes('finish'), word);
  }
});

test('a refusal is shown as the reply, not thrown', async () => {
  const r = rig({ gate1: () => Promise.resolve('目前不在「等你確認」階段，不需要確認。') });
  await r.conv.sendMapChat();
  assert.deepEqual(r.log.at(-1), ['finish', '目前不在「等你確認」階段，不需要確認。', 0]);
});

test('gate 1 but a chain can be resumed: the old resume runs, gate 1 is not asked', async () => {
  const r = rig({ last: { resume: 'ok' }, gate1: () => Promise.resolve('x') });
  await r.conv.sendMapChat();
  assert.deepEqual(r.log, [['resume'], ['clearDraft']]);
});

test('resume refused and no gate 1 / no pipeline port: the original path (AI path reached)', async () => {
  for (const gate1 of [undefined, () => null]) {
    const r = rig({ last: { resume: 'no' }, gate1 });
    await assert.rejects(() => r.conv.sendMapChat(), /AI path/);
    assert.ok(!names(r.log).includes('begin'));
  }
});

test('not the word "continue": the original path, gate 1 not asked', async () => {
  const r = rig({ draft: '請繼續寫下去', gate1: () => Promise.resolve('x') });
  await assert.rejects(() => r.conv.sendMapChat(), /AI path/);
  assert.ok(!names(r.log).includes('gate1'));
});

test('isBookGate1Waiting: gate 1 and not driving only', () => {
  const idle = phase => ({ phase, active: false });
  assert.equal(isBookGate1Waiting(idle('gate1'), { phase: 'writing' }), true);
  assert.equal(isBookGate1Waiting(undefined, { phase: 'gate1' }), true, 'after a reload the saved phase counts');
  assert.equal(isBookGate1Waiting({ phase: 'gate1', active: true }, { phase: 'gate1' }), false);
  for (const phase of ['planning', 'writing', 'gate2', 'done']) assert.equal(isBookGate1Waiting(idle(phase), { phase: 'gate1' }), false, phase);
  assert.equal(isBookGate1Waiting(undefined, { phase: 'gate2' }), false);
});

test('the confirmation sentence exists in all three languages', () => {
  const fs = require('node:fs');
  for (const lang of ['en', 'zh-TW', 'zh-CN']) assert.match(fs.readFileSync(`${__dirname}/../i18n/${lang}.ts`, 'utf8'), /"ui\.book_chat_gate1_confirmed": ".{4,}"/, lang);
});

// Decision 5: asked how far the book is, the chat answers from the bar's progress model, locally; never on its own.
test('decision 5: a short progress question on a book map is answered locally from the progress model, no AI call', async () => {
  for (const word of ['進度？', '进度', 'progress?', 'Progress', '到哪了', '書寫到哪了？', '  現在進度如何  ']) {
    const r = rig({ draft: word, progress: () => '② 寫作中\n你不用做事。\n完成 45%' });
    await r.conv.sendMapChat();
    assert.deepEqual(r.log, [['progress'], ['begin', word.trim()], ['clearDraft'], ['finish', '② 寫作中\n你不用做事。\n完成 45%', 0]], word);
  }
});

test('decision 5 counterexamples: no book (null) or no port goes to the AI; a long message or another word never asks the model', async () => {
  for (const progress of [undefined, () => null]) {
    const r = rig({ draft: '進度？', progress });
    await assert.rejects(() => r.conv.sendMapChat(), /AI path/);
    assert.ok(!names(r.log).includes('begin'));
  }
  for (const draft of ['請把第三章的進度表改成依照時間排序再重寫一次', 'hello', '繼續寫', '']) {
    const r = rig({ draft, progress: () => 'x' });
    if (draft) await assert.rejects(() => r.conv.sendMapChat(), /AI path/, draft);
    else await r.conv.sendMapChat();
    assert.ok(!names(r.log).includes('progress'), `not asked: ${draft}`);
  }
});

test('decision 5: the answer is the bar\'s explanation line and percentage from the same model', () => {
  const ui = load('experiences/visual-map/book-pipeline-ui.ts', { obsidian: S.obsidian });
  const { isBookProgressQuestion } = load('core/book-pipeline/progress.ts', {});
  ui.setUiLanguage?.('zh-TW');
  const data = { v: 1, runId: 'r', phase: 'writing', status: 'running', order: ['a', 'b'], globalPlanned: true, budget: { used: 1, limit: 300 }, revision: 1, startedAt: 'x', phaseStartedAt: 'x' };
  const stages = { a: 'checked', b: 'written' };
  const model = ui.bookProgressOf(data, { runId: 'r', phase: 'writing', status: 'running', active: true, total: 2, counts: { pending: 0, planned: 0, written: 1, checked: 1, 'needs-review': 0 }, budget: { used: 1, limit: 300 }, startedAt: 'x', phaseStartedAt: 'x' }, id => stages[id]);
  const say = ui.bookSayText(model);
  assert.equal(ui.bookProgressAnswerText(model), [say.main, say.sub, ui.bookFootText(model)].join('\n'));
  for (const q of ['進度', '進度？', '進度呢', '目前的進度如何？', '現在進度如何', '到哪了', '到哪了？', '寫到哪了', '书写到哪了？', '进度怎么样？', 'progress', "What's the progress?", 'how far along is it?', 'How far?'])
    assert.ok(isBookProgressQuestion(q), q);
  // A request that only mentions the progress is not the question: it goes to the AI.
  for (const q of ['把進度表刪掉', '進度條能改顏色嗎', '到哪裡找圖？', '把进度表删掉', 'progress bar color?', 'show progress of chapter 3', ''])
    assert.ok(!isBookProgressQuestion(q), q);
});
