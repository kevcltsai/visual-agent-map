// Packet 5: AI calls of a researched card. One function (researchCardCalls) says the worst case; the estimates, the call caps and the
// confirmation texts must all read it. Unit level (the counting admission and the chain limit are in the wiring, image and chain-run tests).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support.cjs');
const { loadSource } = require('./support-replay.cjs');

const M = loadSource(`
export { costliestTrees, researchBatchCalls, researchCardCalls, researchCardSteps, styleMayRepairCounts } from "./core/research-calls";
export { planFor, estimateChatCalls, mapChatCallsPerTask } from "./core/map-chat-plan";
export { integrationCalls } from "./experiences/visual-map/subtree-plan";
export { t, setUiLanguage } from "./i18n";
`);
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('researchCardCalls: the table (diagrams on / off, pictures on / off, every depth)', () => {
  // With web research off: no look-up, and no picture search whatever the picture setting says.
  const calls = (depth, diagrams, images) => {
    const base = M.researchCardCalls({ depth, diagrams, images, web: false });
    const picture = images && depth !== 'fast' ? 1 : 0; // 淺研究 searches no picture
    assert.equal(M.researchCardCalls({ depth, diagrams, images }), base + 1 + picture, 'the look-up is one more call');
    assert.equal(M.researchCardCalls({ depth, diagrams, images, web: true }), base + 1 + picture);
    return base;
  };
  // Brief: the writing call; no proofread, fix or charts.
  for (const diagrams of [true, false]) for (const images of [true, false]) assert.equal(calls('fast', diagrams, images), 1);
  // Standard and In-depth: the writing call, plus one chart call when diagrams are on. No comparison with the pages: that is 核對.
  for (const depth of ['normal', 'deep']) {
    for (const images of [true, false]) { assert.equal(calls(depth, true, images), 2, depth); assert.equal(calls(depth, false, images), 1, depth); }
  }
  // Nothing said counts as the worst case.
  assert.equal(M.researchCardCalls(), 4);
  assert.equal(M.researchCardCalls({}), 4);
  assert.equal(M.researchCardCalls({ depth: 'fast' }), 2);
});

const DEPTHS = [undefined, 'fast', 'normal', 'deep'];
const BASES = DEPTHS.flatMap(depth => [true, false].flatMap(diagrams => [true, false].flatMap(images => [true, false].map(web => ({ depth, diagrams, images, web })))));
/** What 2 to 12 cards of one tree add: the plan, and with the web the figures with the second writings (a call a card). */
const extra = (cards, web) => 1 + (web ? cards : 0);
const tree = ids => ({ parents: { root: null, ...Object.fromEntries(ids.map(id => [id, 'root'])) }, selectedCount: 0 });
const ten = Array.from({ length: 10 }, (_, i) => 'n' + i);
const research = ids => ({ kind: 'run_map_action', action: 'research_standard', nodeIds: ids, title: '', goal: '', direction: '', mode: '', images: false });

test('researchBatchCalls: every planned tree adds its plan; the fast flow (2 to 12 cards, plan switch and web on) adds per tree of two or more a call a card', () => {
  const sizes = [[], [1], [2], [7], [12], [13], [20], [1, 1], [2, 2], [6, 7], [1, 12]];
  const added = basis => sizes.map(trees => M.researchBatchCalls(trees, basis) - trees.reduce((sum, size) => sum + size, 0) * M.researchCardCalls(basis));
  assert.deepEqual(added({}), [0, 1, 3, 8, 13, 1, 1, 2, 6, 2, 2]);
  const plansOnly = [0, 0, 1, 1, 1, 1, 1, 0, 2, 2, 1];
  assert.deepEqual(added({ plan: false }), plansOnly, 'switch off: a tree with one card is not planned');
  assert.deepEqual(added({ web: false }), plansOnly, 'the switch needs the web');
  for (const basis of BASES) {
    assert.equal(M.estimateChatCalls([research(['a'])], tree(['a']), basis), M.researchCardCalls(basis) + (basis.web ? 1 : 0), 'one card is planned too');
    assert.equal(M.estimateChatCalls([research(['a'])], tree(['a']), { ...basis, plan: false }), M.researchCardCalls(basis), 'one card, the plan switch off');
  }
  for (const [file, use] of [['experiences/visual-map/research-status.ts', /researchBatchCalls\(\s*\[\.\.\.groupByRoot\(this\.map\.nodes, listed\)/], ['core/map-chat-plan.ts', /researchBatchCalls\(trees, basis\)/], ['experiences/visual-map/subtree-plan.ts', /researchBatchCalls\(\[1\], /]]) assert.match(read(file), use, file);
});

test('the chat counts the trees of the cards it researches, its own new cards under the card they go to; cards it does not know count as the costliest trees', () => {
  const basis = { plan: true };
  const context = { parents: { r: null, a: 'r', b: 'a', s: null, c: 's' }, selectedCount: 2, selectedIds: ['a', 'c'] };
  const calls = (...actions) => M.estimateChatCalls(actions, context, basis);
  assert.equal(calls(research(['a', 'b'])), M.researchBatchCalls([2], basis));
  assert.equal(calls(research(['a', 'b', 'c'])), M.researchBatchCalls([2, 1], basis));
  assert.equal(calls(research([])), M.researchBatchCalls([1, 1], basis), 'the selection');
  assert.equal(calls({ kind: 'add_child', parentId: 'b', title: 'N', summary: '', ref: 'n' }, research(['a', 'new:n'])), M.researchBatchCalls([2], basis));
  assert.equal(M.estimateChatCalls([research([])], { selectedCount: 5 }, basis), M.researchBatchCalls([2, 2, 1], basis));
  // No way to spread the cards over trees costs more than `costliestTrees`.
  const splits = (n, most = n) => (n ? Array.from({ length: Math.min(n, most) }, (_, i) => i + 1).flatMap(size => splits(n - size, size).map(rest => [size, ...rest])) : [[]]);
  for (const one of [{}, { plan: false }, { web: false }])
    for (let n = 1; n <= 15; n++) assert.equal(Math.max(...splits(n).map(sizes => M.researchBatchCalls(sizes, one))), M.researchBatchCalls(M.costliestTrees(n, one), one), `${n} ${JSON.stringify(one)}`);
});

test('parity: the chat estimate, the plan and the integration depth cards are the function times the cards, for every basis', () => {
  for (const basis of BASES) {
    const one = M.researchCardCalls(basis);
    const label = JSON.stringify(basis);
    assert.equal(M.estimateChatCalls([research(['a', 'b', 'c'])], tree(['a', 'b', 'c']), basis), 3 * one + extra(3, basis.web), `estimateChatCalls ${label}`);
    assert.equal(M.planFor([research(ten)], tree(ten), basis).estimatedCalls, 10 * one + extra(10, basis.web), `planFor ${label}`);
    // Integration: a leaf is a researched card without a chart (the root's chart step is the + 1).
    const leaf = M.researchBatchCalls([1], { ...basis, diagrams: false });
    const stats = { directParents: 2, directUnresearchedLeaves: 3, parents: 5, unresearchedLeaves: 7 };
    assert.equal(M.integrationCalls(stats, 'quick', basis), 2 + 3 * leaf + 2, `quick ${label}`);
    assert.equal(M.integrationCalls(stats, 'bottom-up', basis), 6, `bottom-up has no researched card ${label}`);
    assert.equal(M.integrationCalls(stats, 'research-first', basis), 7 * leaf + 5 + 1, `research-first ${label}`);
  }
});

test('parity: no consumer keeps a number of its own; each reads the shared functions', () => {
  const plan = read('core/map-chat-plan.ts');
  const caseBody = plan.slice(plan.indexOf('case "research_standard"'), plan.indexOf('case "expand"'));
  assert.match(caseBody, /researchBatchCalls\(/);
  assert.doesNotMatch(caseBody, /perTask|mapChatCallsPerTask/, 'a researched card is not counted as writing + chart');
  assert.match(read('experiences/visual-map/subtree-plan.ts'), /researchBatchCalls\(/);
  const view = read('experiences/visual-map/research-status.ts');
  assert.match(view, /researchCallBasis\(\{ check \}, new Set\(listed\)\);[\s\S]*researchBatchCalls\([\s\S]*basis\s*\)/, 'the multi-select window gets the most it can make');
  assert.match(read('experiences/visual-map/topic-chat-window.ts'), /integrationCalls\(stats, "quick", basis\)/);
  // The ports that used to hand over only the diagrams setting now hand over the whole basis.
  for (const file of ['experiences/visual-map/map-chat-chain-run.ts', 'experiences/visual-map/topic-chat-run.ts']) assert.match(read(file), /researchBasis\(\)/, file);
  assert.doesNotMatch(read('experiences/visual-map/map-chat-chain-run.ts'), /ports\.diagrams\(\)/);
  assert.doesNotMatch(read('experiences/visual-map/topic-chat-run.ts'), /addDiagrams/);
  // The function stays the only place with the per-step arithmetic: nobody else spells out depth "fast" next to a call sum.
  for (const file of ['core/map-chat-plan.ts', 'experiences/visual-map/subtree-plan.ts']) assert.doesNotMatch(read(file), /"fast"/, file);
});

test('confirmation texts say the most calls: Brief and Standard, pictures on and off (zh-TW, en)', () => {
  const cases = [['fast', true, 2], ['fast', false, 2], ['normal', true, 4], ['normal', false, 3], ['fast', true, 1, false], ['normal', true, 2, false]];
  for (const [lang, plural] of [
    ['zh-TW', n => `最多 ${n} 次 AI 呼叫（失敗後自動重送、整理很長的參考文件另計）`],
    ['en', n => `At most ${n} AI calls (automatic resends after a failure and condensing very long reference documents are extra)`]
  ]) {
    M.setUiLanguage(lang);
    for (const [depth, images, perCard, web = true] of cases) {
      const basis = { depth, diagrams: true, images, web };
      assert.equal(M.researchCardCalls(basis), perCard);
      const plan = M.planFor([research(ten)], tree(ten), basis);
      assert.equal(M.t('ui.map_chat_plan_calls_0', plan.estimatedCalls), plural(10 * perCard + extra(10, web)), `${lang} ${depth} images ${images}`);
      assert.ok(M.t('ui.multi_research_intro', 4, 4 * M.researchCardCalls(basis)).includes(` ${4 * perCard} `), `${lang} intro ${depth} images ${images}`);
    }
  }
  M.setUiLanguage('zh-TW');
  assert.equal(M.t('ui.multi_research_intro', 4, 20), '在背景研究 4 張卡片，通常不超過 20 次 AI 呼叫。');
  assert.equal(M.t('ui.topic_chat_choice_quick_hint_0_1', 2, 7), '2 個子卡片完整內容＋其餘卡片的標題與摘要，最多 7 次 AI（失敗後自動重送、很長的參考文件另計）');
  M.setUiLanguage('zh-CN');
  assert.equal(M.t('ui.map_chat_plan_calls_0', 7), '最多 7 次 AI 调用（失败后自动重发、整理很长的参考文档另计）');
  M.setUiLanguage('en');
});

test('the book keeps its own estimate: it does not read researchCardCalls and its numbers have no expansion passes', () => {
  const { bookEstimatedCalls, bookEstimatedTokens } = S.load('core/book-pipeline/estimate.ts');
  assert.deepEqual([1, 2, 5, 20].map(bookEstimatedCalls), [21, 46, 107, 404]);
  assert.deepEqual([1, 2, 5, 20].map(bookEstimatedTokens), [1365000, 2990000, 6955000, 26260000]);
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
    assert.equal(M.estimateChatCalls([research(['a', 'b'])], tree(['a', 'b']), on), 2 * (M.researchCardCalls(basis) + 1) + extra(2, basis.web));
    const stats = { directParents: 2, directUnresearchedLeaves: 3, parents: 5, unresearchedLeaves: 7 };
    const leaf = M.researchBatchCalls([1], { ...on, diagrams: false });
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

test('a style that leaves the sections to the AI adds the call that settles them and two look-ups to a research that opens pages, one call to a deep one, none to a brief or offline one', () => {
  const with1 = basis => M.researchCardCalls({ ...basis, sectionDraft: true }) - M.researchCardCalls(basis);
  assert.equal(with1({ depth: 'normal' }), 3);
  assert.equal(with1({ depth: 'deep' }), 1);
  assert.equal(with1({ depth: 'fast' }), 0);
  assert.equal(with1({ depth: 'normal', web: false }), 0);
});

test('a full research with everything on: the steps and their sum', () => {
  const steps = M.researchCardSteps({ depth: 'normal', sectionDraft: true });
  assert.deepEqual({ ...steps }, { sections: 1, lookUp: 3, write: 1, countRepair: 0, picture: 1, proof: 0, fix: 0, recheck: 0, charts: 1 });
  assert.equal(M.researchCardCalls({ depth: 'normal', sectionDraft: true }), 7);
  const checked = M.researchCardSteps({ depth: 'normal', check: true });
  assert.deepEqual([checked.proof, checked.fix, checked.recheck], [2, 1, 1], 'one that is compared with its pages');
  assert.equal(M.researchBatchCalls([2], { check: true }) - M.researchBatchCalls([2], {}), 2 * 4 + 2, 'and the cards with each other');
});
