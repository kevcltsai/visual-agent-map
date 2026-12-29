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
    window: (h, node) => { let modal; h.view.uiParts.openMapModal = opened => { modal = opened; }; h.view.researchBar.chooseAgain([node.id]); modal.options.start('quick', [node.id], {}); },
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

test('「研究」 of picked cards, 「再研究」 and 「retry failed」 open the one research window, with the cards named and what was asked before', async () => {
  const h = await open();
  const seen = [];
  h.view.uiParts.openMapModal = modal => { seen.push(modal); };
  const ids = h.kids.slice(0, 2).map(kid => kid.id);
  h.view.selection.replaceMulti(ids);
  h.view.researchBar.researchSelection();
  h.view.researchBar.chooseAgain(ids);
  const batch = 'some-batch';
  h.host.expansionBatches.set(batch, { status: 'completed', failures: ['x', 'y'], failedPaths: h.kids.slice(0, 2).map(kid => kid.path), stoppedPaths: [], done: 2, total: 2 });
  h.view.multiResearch.batchRequests.set(batch, { requirements: 'only 2025', noteStyle: 'builtin:textbook', settled: { researchDepth: 'fast' }, imagesOff: true, videosRequired: true });
  h.view.researchStatus.retryFailed(batch);
  assert.deepEqual(new Set(seen.map(modal => modal.constructor.name)).size, 1, 'one window');
  assert.equal(seen.length, 3);
  assert.deepEqual(plain(seen[0].options.selected), ids);
  assert.deepEqual([seen[1], seen[2]].map(modal => plain(modal.options.only)), [ids, ids]);
  assert.equal(seen[2].options.depth, 'quick');
  assert.deepEqual(plain(seen[2].options.own), { requirements: 'only 2025', noteStyle: 'builtin:textbook', pictures: 'none', videos: true });
});

test('「retry with another provider」 does the same job with another model: the words of that one research go along, quick or full', async () => {
  for (const depth of ['quick', 'full']) {
    const h = await open();
    const [kid] = h.kids;
    const settled = { ...plain(h.view.runAvailability.modeOptions()), researchDepth: 'fast', visualMode: 'off' };
    const asked = { requirements: 'only 2025', noteStyle: 'builtin:textbook', rewrite: true, imagesOff: true, videosRequired: true, ...(depth === 'quick' ? { settled } : { check: true }) };
    h.host.expansionBatches.set('some-batch', { status: 'completed', failures: ['x'], failedPaths: [kid.path], stoppedPaths: [], done: 1, total: 1 });
    h.view.multiResearch.batchRequests.set('some-batch', { ...asked, userWords: ['no pictures, please'] });
    const batches = [];
    h.view.multiResearch.startMultiResearch = async batch => { batches.push(batch); return { kind: 'not_started' }; };
    await h.view.researchStatus.retryWithOtherProvider([kid], 'claude:sonnet', 'some-batch');
    assert.equal(batches.length, 1, depth);
    assert.deepEqual(plain(batches[0].request), { ...asked, model: 'claude:sonnet' }, depth);
    assert.deepEqual(plain(batches[0].userWords), ['no pictures, please'], depth);
    assert.equal(batches[0].retryOf, 'some-batch', depth);
  }
});

test('a research keeps what was asked for once, so a retry can do the same job', async () => {
  const h = await open();
  const left = watchDone(h.view);
  void h.view.researchAll.briefCard(h.kids[0], new AbortController().signal, '', { pictures: 'none', videos: true });
  await until(() => left().done.length === 1, 'the research ends'); await settled();
  const kept = [...h.view.multiResearch.batchRequests.values()].at(-1);
  assert.deepEqual([kept.imagesOff, kept.videosRequired, kept.settled.visualMode], [true, true, 'off']);
});

test('what the window is told for one run reaches the cards, quick or full', async () => {
  for (const depth of ['quick', 'full']) {
    const h = await open();
    const left = watchDone(h.view);
    let modal;
    h.view.uiParts.openMapModal = opened => { modal = opened; };
    const ids = h.kids.slice(0, 2).map(kid => kid.id);
    h.view.researchBar.chooseAgain(ids);
    const requests = [];
    const start = h.view.multiResearch.startMultiResearch.bind(h.view.multiResearch);
    h.view.multiResearch.startMultiResearch = batch => { requests.push(batch.request); return start(batch); };
    modal.options.start(depth, ids, { requirements: 'only 2025', noteStyle: 'builtin:textbook' });
    await until(() => left().done.length === 2, depth); await settled();
    assert.ok(requests.length, depth);
    for (const request of requests) assert.deepEqual([request.requirements, request.noteStyle], ['only 2025', 'builtin:textbook'], depth);
  }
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
