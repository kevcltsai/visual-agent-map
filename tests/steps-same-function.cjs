// One function, one result, whichever entry starts it (scripts/entries.json lists the entries). Each test here presses the entries of
// one function on the same map with a fake AI and compares what they ask for.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { watchDone } = require('./support-just-done.cjs');
const { fast, raHarness, poll: until, settled, notices } = require('./support-research-plan.cjs');

const plain = value => JSON.parse(JSON.stringify(value));
const open = extra => fast({ make: raHarness, knowledge: true, children: 3, ...extra });
/** The right-click's row of an action, as its menu starts it. */
function menuRow(h, id, node) {
  const rows = [];
  const menu = { addSeparator() {}, addItem(fill) {
    const row = { hints: [], dom: { addClass() {}, createSpan(value) { row.hints.push(value.text); } }, setTitle(text) { row.title = text; return row; }, setIcon() { return row; }, setWarning() { return row; }, setDisabled() { row.off = true; return row; }, onClick(run) { row.run = run; return row; } };
    fill(row); rows.push(row);
  } };
  h.view.cardMenu.addCardActions(menu, 'context', node, [], [id]);
  return rows[0];
}
const aiMenuRow = (h, title, node) => h.view.topicChatWindows.cardAi.rows(node).find(row => row.title === title);

test('快速研究 of one card asks for the same from every entry: right-click, the card\'s AI menu, the research window, an import, 「再研究」', async () => {
  const entries = {
    'right-click': (h, node) => menuRow(h, 'brief-research', node).run(),
    'AI menu': (h, node) => aiMenuRow(h, 'Quick research', node).run(),
    window: (h, node) => { let modal; h.view.uiParts.openMapModal = opened => { modal = opened; }; h.view.researchBar.chooseAgain([node.id]); modal.options.start('quick', [node.id]); },
    import: (h, node) => void h.view.researchRun.startShallowResearch(node, [node], {}),
    again: (h, node) => { h.view.noteRecord.justDone.wasQuick = () => true; h.view.researchStatus.researchAgain(node.id); }
  };
  const asked = {};
  for (const [name, press] of Object.entries(entries)) {
    const h = await open();
    const left = watchDone(h.view);
    let chat = 0; h.view.topicChatWindows.cardAi.pick = () => { chat++; };
    press(h, h.kids[0]);
    await until(() => left().done.length === 1, `${name} ends`); await settled();
    assert.equal(chat, 0, `${name}: no chat opens`);
    const [entry, ...more] = h.asks;
    assert.equal(more.length, 0, `${name}: one card, one request`);
    const { signal: _signal, ...rest } = entry;
    // The ids differ from map to map.
    asked[name] = JSON.stringify(rest).split(h.kids[0].id).join('KID');
  }
  for (const name of Object.keys(entries)) assert.equal(asked[name], asked['right-click'], name);
});

test('快速研究 runs beside other AI work: a busy chat does not grey it on the AI menu, as it never did on the right-click', async () => {
  const h = await open();
  h.view.chat = { isBusy: true };
  const [kid] = h.kids;
  assert.equal(aiMenuRow(h, 'Quick research', kid).off, null);
  assert.equal(menuRow(h, 'brief-research', kid).off, undefined);
});

test('what greys 快速研究 is the same on both menus, with the same reason', async () => {
  const h = await open();
  const [kid] = h.kids;
  const cases = [
    ['the final question', () => { h.view.cardContext.isFinalQuestionId = id => id === kid.id; }],
    ['locked', () => { h.view.notes.get(kid.id).aiLocked = true; }],
    ['researched in full', () => { delete h.view.notes.get(kid.id).aiLocked; delete h.view.cardContext.isFinalQuestionId; Object.assign(h.view.notes.get(kid.id), { detail: 'Long.', status: 'completed', researchMode: 'research', researchDepthMark: 'full' }); }]
  ];
  for (const [name, set] of cases) {
    set();
    const row = menuRow(h, 'brief-research', kid), ai = aiMenuRow(h, 'Quick research', kid);
    assert.equal(row.off, true, name);
    assert.deepEqual(row.hints, [ai.off], name);
  }
});

test('the right-click says what becomes of the text a card has, as the AI menu does', async () => {
  const h = await open();
  const [kid] = h.kids;
  const { TEXT_AFTER } = load('experiences/visual-map/card-actions.ts', { obsidian });
  const { t } = load('i18n.ts');
  assert.deepEqual(menuRow(h, 'brief-research', kid).hints, [], 'nothing written yet: nothing to say');
  h.view.notes.get(kid.id).detail = 'Words of my own.';
  for (const after of ['kept', 'rewritten']) {
    h.view.cardContext.textAfterResearch = () => after;
    const [said] = menuRow(h, 'brief-research', kid).hints;
    assert.equal(said, t(TEXT_AFTER[after]));
    assert.ok(aiMenuRow(h, 'Quick research', kid).note.endsWith(said));
  }
});

test('a 快速研究 that failed is tried again as one, by every way to try it again, with all it was asked for', async () => {
  const words = { requirements: 'only 2025', noteStyle: 'builtin:textbook', rewrite: true, imagesOff: true, videosRequired: true };
  const ways = {
    'retry failed': h => h.view.researchStatus.retryFailed('some-batch'),
    'another provider': (h, kids) => h.view.researchStatus.retryWithOtherProvider(kids, 'claude:sonnet', 'some-batch'),
    'another provider, on the card itself': (h, kids) => h.view.researchStatus.retryWithOtherProvider(kids, 'claude:sonnet')
  };
  for (const [name, press] of Object.entries(ways)) {
    const h = await open();
    const kids = h.kids.slice(0, 2);
    const asked = { ...words, settled: { ...plain(h.view.runAvailability.modeOptions()), researchDepth: 'fast', visualMode: 'off' } };
    h.view.noteRecord.justDone.begin(h.view.map.id, { depth: 'quick', ids: kids.map(kid => kid.id) });
    h.host.expansionBatches.set('some-batch', { status: 'completed', failures: ['x', 'y'], failedPaths: kids.map(kid => kid.path), stoppedPaths: [], done: 2, total: 2 });
    h.view.multiResearch.batchRequests.set('some-batch', { ...asked, userWords: ['no pictures, please'] });
    const batches = [], windows = [];
    h.view.uiParts.openMapModal = modal => { windows.push(modal); };
    h.view.multiResearch.startMultiResearch = async batch => { batches.push(batch); return { kind: 'not_started' }; };
    await press(h, kids); await settled();
    assert.deepEqual([batches.length, windows.length], [1, 0], `${name}: it runs, as from every entry of a quick research`);
    assert.deepEqual(plain(batches[0].request), { ...asked, ...(name === 'retry failed' ? {} : { model: 'claude:sonnet' }) }, name);
    assert.deepEqual(plain(batches[0].ids), kids.map(kid => kid.id), name);
    assert.deepEqual(plain(batches[0].userWords), ['no pictures, please'], name);
    assert.equal(batches[0].retryOf, 'some-batch', name);
  }
});

test('several failed cards of a 快速研究 are tried again together, wherever it was started, and the list goes away', async () => {
  const starts = {
    'the AI chat': (h, kids) => [[h.view.runAvailability.multiResearchKey(), kids]],
    'the research window': (h, kids) => [[h.view.runAvailability.researchAllKnowledgeKey(), kids]],
    'each card\'s own menu': (h, kids) => kids.map(kid => [`brief:${h.view.path}:${kid.id}`, [kid]])
  };
  for (const [name, from] of Object.entries(starts)) {
    const h = await open();
    const kids = h.kids.slice(0, 2);
    h.view.noteRecord.justDone.begin(h.view.map.id, { depth: 'quick', ids: kids.map(kid => kid.id) });
    for (const kid of kids) h.view.notes.get(kid.id).status = 'error';
    for (const [key, cards] of from(h, kids)) h.host.expansionBatches.set(key, { status: 'completed', failures: cards.map(() => 'x'), failedPaths: cards.map(kid => kid.path), stoppedPaths: [], done: cards.length, total: cards.length });
    // A card that came out since is not tried again.
    h.host.expansionBatches.set(`brief:${h.view.path}:${h.kids[2].id}`, { status: 'completed', failures: ['x'], failedPaths: [h.kids[2].path], stoppedPaths: [], done: 1, total: 1 });
    const batches = [], buttons = [];
    h.view.uiParts.button = (_parent, text, run) => { buttons.push({ text, run }); return dom.element('button'); };
    h.view.multiResearch.startMultiResearch = async batch => { batches.push(batch); return { kind: 'not_started' }; };
    h.view.uiParts.openMapModal = modal => assert.fail(`${name}: ${modal.constructor.name} opened`);
    let closed = 0;
    h.view.researchStatus.renderRetry(dom.element('div'), () => { closed++; });
    assert.match(buttons[0].text, /2/, name);
    buttons[0].run(); await settled();
    assert.equal(closed, 1, name);
    assert.deepEqual(batches.flatMap(batch => plain(batch.ids)).sort(), kids.map(kid => kid.id).sort(), name);
    for (const batch of batches) assert.equal(batch.request.settled.researchDepth, 'fast', name);
  }
});

test('of two cards that failed in one 快速研究 from the chat, the one left is tried again as one, alone, once the other came out or had a full research', async () => {
  for (const [name, after] of Object.entries({
    'came out': (h, card) => { h.view.noteRecord.justDone.written(h.view.map.id, card.id); h.view.notes.get(card.id).status = 'completed'; },
    'had a full one that failed': (h, card) => h.view.noteRecord.justDone.startedFull(h.view.map.id, card.id)
  })) {
    const h = await open(); const kids = h.kids.slice(0, 2), [first, second] = kids, key = h.view.runAvailability.multiResearchKey();
    h.view.noteRecord.justDone.begin(h.view.map.id, { depth: 'quick', ids: kids.map(kid => kid.id) });
    for (const kid of kids) h.view.notes.get(kid.id).status = 'error';
    const failed = cards => ({ status: 'completed', failures: cards.map(() => 'x'), failedPaths: cards.map(kid => kid.path), stoppedPaths: [], done: cards.length, total: cards.length });
    h.host.expansionBatches.set(key, failed(kids));
    h.view.multiResearch.batchRequests.set(key, { requirements: 'from the chat', settled: { researchDepth: 'fast' } });
    // The other one was tried again by itself and failed again: it stands in two lists.
    h.host.expansionBatches.set(`brief:${h.view.path}:${second.id}`, failed([second]));
    after(h, first);
    const batches = [], buttons = [];
    h.view.uiParts.button = (_parent, text, run) => { buttons.push({ text, run }); return dom.element('button'); };
    h.view.uiParts.openMapModal = modal => assert.fail(`${name}: ${modal.constructor.name} opened`);
    h.view.multiResearch.startMultiResearch = async batch => { batches.push(batch); return { kind: 'not_started' }; };
    h.view.researchStatus.renderRetry(dom.element('div'), () => {});
    if (buttons.length) { assert.match(buttons[0].text, /1/, name); buttons[0].run(); await settled(); }
    h.view.researchStatus.retryFailed(key); await settled();
    assert.deepEqual(batches.map(batch => [plain(batch.ids), batch.request.settled.researchDepth]), batches.map(() => [[second.id], 'fast']), name);
    assert.equal(batches.length, buttons.length ? 2 : 1, name);
  }
});

test('after a 快速研究 and a full research of one card both failed, a retry is what failed last', async () => {
  const quick = { requirements: '', settled: { researchDepth: 'fast' } }, full = { requirements: '' };
  const again = async (h, card) => {
    const batches = [];
    h.view.multiResearch.startMultiResearch = async batch => { batches.push(batch); return { kind: 'not_started' }; };
    await h.view.researchStatus.retryWithOtherProvider([card], 'claude:sonnet'); await settled();
    return batches.map(batch => batch.request.settled?.researchDepth ?? 'full');
  };
  const failed = (h, key, card, request, depth) => {
    h.host.expansionBatches.set(key, { status: 'completed', failures: ['x'], failedPaths: [card.path], stoppedPaths: [], done: 1, total: 1 });
    h.view.multiResearch.batchRequests.set(key, request);
    h.view.noteRecord.justDone.begin(h.view.map.id, { depth, ids: [card.id] });
  };
  // The full one from the card's own AI menu, which keeps no list of its cards.
  const menu = await open(); const [card] = menu.kids;
  failed(menu, `brief:${menu.view.path}:${card.id}`, card, quick, 'quick');
  assert.deepEqual(await again(menu, card), ['fast']);
  menu.view.researchRun.researchCard = async (_node, { onStage }) => { onStage({ step: 'accepted' }); return { kind: 'failed', message: 'quota' }; };
  await menu.view.topicChatWork.runTopicChatResearch(card, 'en', 'go', new AbortController().signal);
  assert.deepEqual(await again(menu, card), ['full'], 'the AI menu\'s full research failed last');
  // Quick, full, quick: the first and the last have the same name, so the full one is the newest in the list.
  const three = await open(); const [other] = three.kids; const key = `brief:${three.view.path}:${other.id}`;
  failed(three, key, other, quick, 'quick'); failed(three, 'full-batch', other, full, 'full');
  assert.deepEqual(await again(three, other), ['full'], 'a full one failed last');
  failed(three, key, other, quick, 'quick');
  assert.deepEqual(await again(three, other), ['fast'], 'the quick one failed last');
});

test('a 快速研究 whose words are forgotten (the map was closed) is still tried again as one; a full research is not', async () => {
  for (const quick of [true, false]) {
    const h = await open();
    const kids = h.kids.slice(0, 2);
    h.host.expansionBatches.set('some-batch', { status: 'completed', failures: ['x', 'y'], failedPaths: kids.map(kid => kid.path), stoppedPaths: [], done: 2, total: 2 });
    h.view.noteRecord.justDone.begin(h.view.map.id, { depth: quick ? 'quick' : 'full', ids: kids.map(kid => kid.id) });
    const batches = [], windows = [];
    h.view.uiParts.openMapModal = modal => { windows.push(modal); };
    h.view.multiResearch.startMultiResearch = async batch => { batches.push(batch); return { kind: 'not_started' }; };
    h.view.researchStatus.retryFailed('some-batch'); await settled();
    h.view.researchStatus.researchAgain(...kids.map(kid => kid.id)); await settled();
    assert.deepEqual([batches.length, windows.length], quick ? [2, 0] : [0, 2]);
    for (const batch of batches) assert.equal(batch.request.settled.researchDepth, 'fast');
  }
});

test('快速研究 from the window runs beside 全部研究, as it does from a card\'s menu', async () => {
  const h = await open();
  const ids = h.kids.slice(0, 2).map(kid => kid.id);
  let modal;
  h.view.uiParts.openMapModal = opened => { modal = opened; };
  h.view.researchBar.chooseAgain(ids);
  h.view.researchBar.researchAllRunning = () => true;
  const batches = [];
  h.view.multiResearch.startMultiResearch = async batch => { batches.push(batch); return { kind: 'not_started' }; };
  modal.options.start('quick', ids); await settled();
  assert.deepEqual(batches.map(batch => plain(batch.ids)), [ids]);
});

test('a research keeps what was asked for once, so a retry can do the same job', async () => {
  const h = await open();
  const left = watchDone(h.view);
  void h.view.researchAll.briefCard(h.kids[0], new AbortController().signal, '', { pictures: 'none', videos: true });
  await until(() => left().done.length === 1, 'the research ends'); await settled();
  const kept = [...h.view.multiResearch.batchRequests.values()].at(-1);
  assert.deepEqual([kept.imagesOff, kept.videosRequired, kept.settled.visualMode], [true, true, 'off']);
});

test('用 AI 重寫摘要 can be stopped like every AI work on a card, and says that nothing changed', async () => {
  const h = await open();
  const [kid] = h.kids;
  notices.length = 0;
  let signal;
  h.view.plugin.topicRuns.outline = (_request, given) => { signal = given; return new Promise((_, reject) => given.addEventListener('abort', () => reject(new Error('aborted')))); };
  const before = await h.raw(kid);
  const run = h.view.treeProof.levels.rewriteSummary(kid.id);
  await until(() => signal, 'the request is out');
  const stop = h.view.cardRuns.headerStop(kid, false);
  assert.ok(stop, 'there is a stop on the card');
  stop.abort();
  await run;
  assert.equal(signal.aborted, true);
  assert.equal(await h.raw(kid), before);
  assert.equal(notices.length, 1);
  assert.match(String(notices[0]), /stopped/i);
});

test('整合 says before the press where the result goes: into this card, or into a new one', async () => {
  const h = await open({ language: 'en' });
  assert.ok(aiMenuRow(h, 'Synthesize into this card', h.root), 'one card, from the cards below it');
  const { CARD_ACTIONS } = load('experiences/visual-map/card-actions.ts', { obsidian });
  const { t } = load('i18n.ts');
  const action = CARD_ACTIONS.find(item => item.id === 'synthesize');
  const title = ids => t(action.titleFor({ ids }), ids.length);
  assert.match(title(['a', 'b']), /2 cards into a new card/);
  assert.match(t(CARD_ACTIONS.find(item => item.id === 'synthesize-setup').titleKey), /into a new card/);
  const { chatActionLabel } = load('experiences/visual-map/chat-action-label.ts', { obsidian });
  const map = { title: id => id, nodeCount: 3, anchorNote: () => '', currentModel: 'm', imageModel: 'm', modelLabel: id => id };
  const said = nodeIds => chatActionLabel(map, { kind: 'run_map_action', action: 'synthesize', nodeIds, title: '', goal: '', direction: '' });
  assert.match(said(['a']), /into that card/);
  assert.match(said(['a', 'b']), /into a new card/);
});
