// Packet 5: AI calls of a researched card. One function (researchCardCalls) says the worst case; the estimates, the call caps and the
// confirmation texts must all read it. Unit level (the counting admission and the chain limit are in the wiring, image and chain-run tests).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support.cjs');
const { loadSource } = require('./support-replay.cjs');

const M = loadSource(`
export { researchBatchCalls, researchCardCalls, styleMayRepairCounts } from "./core/research-calls";
export { planFor, estimateChatCalls, mapChatCallsPerTask } from "./core/map-chat-plan";
export { integrationCalls } from "./experiences/visual-map/subtree-plan";
export { t, setUiLanguage } from "./i18n";
`);
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('researchCardCalls: the table (diagrams on / off, pictures on / off, every depth)', () => {
  // With web research off: no look-up, and no picture search whatever the picture setting says.
  const calls = (depth, diagrams, images) => {
    const base = M.researchCardCalls({ depth, diagrams, images, web: false });
    assert.equal(M.researchCardCalls({ depth, diagrams, images }), base + 1 + (images ? 1 : 0), 'the look-up is one more call');
    assert.equal(M.researchCardCalls({ depth, diagrams, images, web: true }), base + 1 + (images ? 1 : 0));
    return base;
  };
  // Brief: the writing call; no proofread, fix or charts.
  for (const diagrams of [true, false]) for (const images of [true, false]) assert.equal(calls('fast', diagrams, images), 1);
  // Standard and In-depth: write, proofread, fix, plus one chart call when diagrams are on.
  for (const depth of ['normal', 'deep']) {
    for (const images of [true, false]) { assert.equal(calls(depth, true, images), 4, depth); assert.equal(calls(depth, false, images), 3, depth); }
  }
  // Nothing said counts as the worst case.
  assert.equal(M.researchCardCalls(), 6);
  assert.equal(M.researchCardCalls({}), 6);
  assert.equal(M.researchCardCalls({ depth: 'fast' }), 3);
});

const DEPTHS = [undefined, 'fast', 'normal', 'deep'];
const BASES = DEPTHS.flatMap(depth => [true, false].flatMap(diagrams => [true, false].flatMap(images => [true, false].map(web => ({ depth, diagrams, images, web })))));
/** What a batch of 2 to 12 cards adds: with the web the second writings, the figures and the cross proofread; without it the plans. */
const extra = (cards, web) => (web ? cards + 2 : Math.floor(cards / 2));
const research = ids => ({ kind: 'run_map_action', action: 'research_standard', nodeIds: ids, title: '', goal: '', direction: '', mode: '', images: false });

test('researchBatchCalls: 2 to 12 cards add 1 each and 2 for the batch (without the web one plan a pair); one card, or a batch of more than 12, adds nothing', () => {
  assert.deepEqual([0, 1, 2, 7, 12, 13, 20].map(cards => M.researchBatchCalls(cards, cards * 6)), [0, 6, 16, 51, 86, 78, 120]);
  assert.deepEqual([0, 1, 2, 7, 12, 13, 20].map(cards => M.researchBatchCalls(cards, cards * 4, false)), [0, 4, 9, 31, 54, 52, 80]);
  for (const basis of BASES) assert.equal(M.estimateChatCalls([research(['a'])], { selectedCount: 0 }, basis), M.researchCardCalls(basis), 'one card');
  for (const [file, use] of [['experiences/visual-map/research-status.ts', /researchBatchCalls\(\s*names\.length,/], ['core/map-chat-plan.ts', /researchBatchCalls\(cards, cards \* perCard, web\)/], ['experiences/visual-map/subtree-plan.ts', /researchBatchCalls\(1, /]]) assert.match(read(file), use, file);
});

test('parity: the chat estimate, the plan and the integration depth cards are the function times the cards, for every basis', () => {
  for (const basis of BASES) {
    const one = M.researchCardCalls(basis);
    const label = JSON.stringify(basis);
    assert.equal(M.estimateChatCalls([research(['a', 'b', 'c'])], { selectedCount: 0 }, basis), 3 * one + extra(3, basis.web), `estimateChatCalls ${label}`);
    assert.equal(M.planFor([research(Array.from({ length: 10 }, (_, i) => 'n' + i))], { parents: {}, selectedCount: 0 }, basis).estimatedCalls, 10 * one + extra(10, basis.web), `planFor ${label}`);
    // Integration: a leaf is a researched card without a chart (the root's chart step is the + 1).
    const leaf = M.researchCardCalls({ ...basis, diagrams: false });
    const stats = { directParents: 2, directUnresearchedLeaves: 3, parents: 5, unresearchedLeaves: 7 };
    assert.equal(M.integrationCalls(stats, 'quick', basis), 2 + 3 * leaf + 2, `quick ${label}`);
    assert.equal(M.integrationCalls(stats, 'bottom-up', basis), 6, `bottom-up has no researched card ${label}`);
    assert.equal(M.integrationCalls(stats, 'research-first', basis), 7 * leaf + 5 + 1, `research-first ${label}`);
  }
});

test('parity: no consumer keeps a number of its own; each reads researchCardCalls', () => {
  const plan = read('core/map-chat-plan.ts');
  const caseBody = plan.slice(plan.indexOf('case "research_standard"'), plan.indexOf('case "expand"'));
  assert.match(caseBody, /researchCardCalls\(/);
  assert.doesNotMatch(caseBody, /perTask|mapChatCallsPerTask/, 'a researched card is not counted as writing + chart');
  assert.match(read('experiences/visual-map/subtree-plan.ts'), /researchCardCalls\(/);
  const view = read('experiences/visual-map/research-status.ts');
  assert.match(view, /researchCallBasis\(\{\}, new Set\(listed\)\);[\s\S]*names\.length \* researchCardCalls\(basis\), basis\.web\)/, 'the multi-select window gets the most it can make');
  assert.match(read('experiences/visual-map/topic-chat-window.ts'), /integrationCalls\(stats, "quick", basis\)/);
  // The ports that used to hand over only the diagrams setting now hand over the whole basis.
  for (const file of ['experiences/visual-map/map-chat-chain-run.ts', 'experiences/visual-map/topic-chat-run.ts']) assert.match(read(file), /researchBasis\(\)/, file);
  assert.doesNotMatch(read('experiences/visual-map/map-chat-chain-run.ts'), /ports\.diagrams\(\)/);
  assert.doesNotMatch(read('experiences/visual-map/topic-chat-run.ts'), /addDiagrams/);
  // The function stays the only place with the per-step arithmetic: nobody else spells out depth "fast" next to a call sum.
  for (const file of ['core/map-chat-plan.ts', 'experiences/visual-map/subtree-plan.ts']) assert.doesNotMatch(read(file), /"fast"/, file);
});

test('confirmation texts say the most calls: Brief and Standard, pictures on and off (zh-TW, en)', () => {
  const cases = [['fast', true, 3], ['fast', false, 2], ['normal', true, 6], ['normal', false, 5], ['fast', true, 1, false], ['normal', true, 4, false]];
  for (const [lang, plural, intro] of [
    ['zh-TW', n => `最多 ${n} 次 AI 呼叫（整理很長的參考文件另計）`, n => `最多 ${n} 次 AI 呼叫（整理很長的參考文件另計）。`],
    ['en', n => `At most ${n} AI calls (condensing very long reference documents is extra)`, n => `at most ${n} AI calls (condensing very long reference documents is extra).`]
  ]) {
    M.setUiLanguage(lang);
    for (const [depth, images, perCard, web = true] of cases) {
      const basis = { depth, diagrams: true, images, web };
      assert.equal(M.researchCardCalls(basis), perCard);
      const plan = M.planFor([research(Array.from({ length: 10 }, (_, i) => 'n' + i))], { parents: {}, selectedCount: 0 }, basis);
      assert.equal(M.t('ui.map_chat_plan_calls_0', plan.estimatedCalls), plural(10 * perCard + extra(10, web)), `${lang} ${depth} images ${images}`);
      assert.ok(M.t('ui.multi_research_intro', 4, 12, 4 * M.researchCardCalls(basis)).endsWith(intro(4 * perCard)), `${lang} intro ${depth} images ${images}`);
    }
  }
  M.setUiLanguage('zh-TW');
  assert.equal(M.t('ui.multi_research_intro', 4, 12, 20), '在背景研究已選的 4 個議題，最多同時 12 個。會使用 AI 額度，最多 20 次 AI 呼叫（整理很長的參考文件另計）。');
  assert.equal(M.t('ui.topic_chat_choice_quick_hint_0_1', 2, 7), '2 個子議題完整內容＋其餘議題的標題與摘要，最多 7 次 AI（很長的參考文件另計）');
  M.setUiLanguage('zh-CN');
  assert.equal(M.t('ui.map_chat_plan_calls_0', 7), '最多 7 次 AI 调用（整理很长的参考文档另计）');
  M.setUiLanguage('en');
});

test('the book keeps its own estimate: it does not read researchCardCalls and its numbers have no expansion passes', () => {
  const { bookEstimatedCalls, bookEstimatedTokens } = S.load('core/book-pipeline/estimate.ts');
  assert.deepEqual([1, 2, 5, 20].map(bookEstimatedCalls), [21, 46, 107, 404]);
  assert.deepEqual([1, 2, 5, 20].map(bookEstimatedTokens), [735000, 1610000, 3745000, 14140000]);
  for (const file of ['core/book-pipeline/estimate.ts', 'experiences/visual-map/book-pipeline-start-modal.ts']) assert.doesNotMatch(read(file), /research-calls/, file);
});

test('a style with section counts can make one count repair call: the card, the chat, synthesis and integration estimates add it', () => {
  const style = (over = {}) => ({ template: { sections: [{ count: { min: 3 } }] }, contextFields: {}, updateMode: 'append', ...over });
  assert.equal(M.styleMayRepairCounts(style()), true);
  assert.equal(M.styleMayRepairCounts(style({ template: { sections: [{}] } })), false, 'no count');
  assert.equal(M.styleMayRepairCounts(style({ contextFields: { aiSections: 'decide' } })), false, 'AI decides the sections');
  assert.equal(M.styleMayRepairCounts(style({ updateMode: 'top' })), false, 'top write-back');
  for (const basis of BASES) {
    const on = { ...basis, countRepair: true };
    assert.equal(M.researchCardCalls(on), M.researchCardCalls(basis) + 1, JSON.stringify(basis));
    assert.equal(M.estimateChatCalls([research(['a', 'b'])], { selectedCount: 0 }, on), 2 * (M.researchCardCalls(basis) + 1) + extra(2, basis.web));
    const stats = { directParents: 2, directUnresearchedLeaves: 3, parents: 5, unresearchedLeaves: 7 };
    const leaf = M.researchCardCalls({ ...on, diagrams: false });
    assert.equal(M.integrationCalls(stats, 'quick', on), 3 * 2 + 3 * leaf + 1);
    assert.equal(M.integrationCalls(stats, 'bottom-up', on), 5 * 2 + 1);
    assert.equal(M.integrationCalls(stats, 'research-first', on), 7 * leaf + 5 * 2 + 1);
  }
  assert.equal(M.mapChatCallsPerTask(true, true), 3); assert.equal(M.mapChatCallsPerTask(false, true), 2);
  const synth = { kind: 'run_map_action', action: 'synthesize', nodeIds: [], title: '', goal: '', direction: '', mode: '' };
  assert.equal(M.estimateChatCalls([synth], { selectedCount: 0 }, { diagrams: true, countRepair: true }), 3);
});

test('with web research off a chat picture is never searched for, so it is no call', () => {
  const find = { ...research(['a', 'b']), action: 'find_images' };
  const place = { kind: 'place_image', query: 'q' };
  assert.equal(M.estimateChatCalls([find, place], { selectedCount: 0 }, { web: true }), 2 + 4);
  assert.equal(M.estimateChatCalls([find, place], { selectedCount: 0 }, { web: false }), 0);
  assert.equal(M.estimateChatCalls([{ ...research(['a']), images: true }], { selectedCount: 0 }, { web: false, depth: 'fast' }), 1, 'nor when this request asks for pictures');
});
