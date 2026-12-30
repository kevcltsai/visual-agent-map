// V3.3 P1.8a (ticket B04): the card action registry, experiences/visual-map/card-actions.ts. The palette, the card ⋯ and the
// right-click read it since B05–B07; every other expectation is read from the entry that draws or runs the action today
// (experiences/visual-map/view.ts) and says where.
// The contexts are: normal, read-only (notes still loading: whenEditing / canEditSummary refuse), merging, AI-locked card,
// presentation, topic selection mode, and the two picture-book locks (bookLock().ai / .structure).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support.cjs');
// The module runs in its own vm realm: compare plain copies.
const eq = (actual, expected, message) => assert.deepEqual(S.plain(actual), S.plain(expected), message);

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const obsidian = { ...S.obsidian, Platform: { isMacOS: false } };
const actions = S.load('experiences/visual-map/card-actions.ts', { obsidian });
const { MAP_KEYBOARD_SHORTCUTS } = S.load('ui/modals/keyboard-shortcuts-modal.ts', { obsidian });
const { en } = S.load('i18n/en.ts');
const { zhTW } = S.load('i18n/zh-TW.ts');
const { zhCN } = S.load('i18n/zh-CN.ts');
const { CARD_ACTIONS, actionsFor, cardActionKind, titleKeyFor, commandTitleKey, shortcutKeysFor, CARD_COMMANDS, CARD_TOOLBAR, CARD_ACTION_REASONS, ruleMoreSet, ruleContextSet, TOOLBAR_ONLY } = actions;

// a (root, child b), b (leaf under a), ai (an AI card), d (a second root).
const nodes = [
  { id: 'a', parentId: null, path: 'a.md', collapsed: false },
  { id: 'b', parentId: 'a', path: 'b.md', collapsed: false },
  { id: 'ai', parentId: null, path: 'ai.md', collapsed: false },
  { id: 'd', parentId: null, path: 'd.md', collapsed: false },
  { id: 'p', parentId: null, path: 'p.md', collapsed: false },
  { id: 'e', parentId: null, path: 'e.md', collapsed: false }
];
const byId = id => nodes.find(node => node.id === id);
const recorder = () => {
  const calls = [];
  return { calls, host: new Proxy({}, { get: (_, name) => (...args) => { calls.push([name, ...args]); } }) };
};
const CONTEXTS = ['normal', 'readOnly', 'merging', 'aiLocked', 'presentation', 'multiSelect', 'bookAi', 'bookStructure'];
/** A context as cardActionContext builds it: `target` is a card id, an array of selected ids, or null for the map. */
function ctxFor(target, state, extra = {}) {
  const single = typeof target === 'string' ? byId(target) : null;
  const ids = single ? [single.id] : Array.isArray(target) ? target : [];
  const notes = { a: { prompt: '' }, b: { prompt: '' }, d: { prompt: '' }, ai: { prompt: 'go' }, p: { prompt: 'go' }, e: { prompt: '  ' } };
  if (state === 'aiLocked') for (const id of ids) notes[id] = { ...notes[id], aiLocked: true };
  return {
    node: single,
    folded: !!single?.collapsed,
    ids,
    nodes,
    presentation: state === 'presentation',
    readOnly: state === 'readOnly',
    // A selection context is always in topic selection mode (the selection bar exists only then).
    multiSelect: state === 'multiSelect' || Array.isArray(target),
    bookLock: { ai: state === 'bookAi', structure: state === 'bookStructure' },
    hasViewport: true,
    managedMap: true,
    emptyCanvas: false,
    branchFocused: false,
    knowledgeRefs: { editable: false, copied: false },
    note: id => notes[id],
    isMerging: () => state === 'merging',
    titles: list => list.map(id => id.toUpperCase()).join(', '),
    summaryFieldOffered: () => true,
    stylesEditable: true,
    bookMenu: () => true,
    mergeBlock: () => null,
    multiResearchRunning: () => false,
    host: recorder().host,
    ...extra
  };
}
const R = CARD_ACTION_REASONS;
const CODE = { ok: { ok: true }, ro: { ok: false, reasonKey: R.readOnly }, mg: { ok: false, reasonKey: R.merging }, al: { ok: false, reasonKey: R.aiLock }, pr: { ok: false, reasonKey: R.presentation }, ms: { ok: false, reasonKey: R.multiSelect }, bk: { ok: false, reasonKey: R.bookLock }, lk: { ok: false, reasonKey: 'ui.selection_locked_0_1', reasonArgs: [2, 'A, D'] }, sm: { ok: false, reasonKey: 'ui.selection_merging_0', reasonArgs: ['A, D'] } };
const action = id => CARD_ACTIONS.find(item => item.id === id);
const availability = (id, surface, ctx) => {
  const row = actionsFor(surface, ctx).find(entry => entry.action.id === id);
  assert.ok(row, `${id} is offered on ${surface}`);
  return row.availability;
};

// [action, surface, target, expected under CONTEXTS in order] — the current condition and where it is read.
const TABLE = [
  // Command palette (mapCommand → actionsFor('command')): the card gates, the loading notes and the picture-book locks included
  // (decision #35); the topic ones need a selected card.
  ['add-topic', 'command', null, 'ok ro ok ok pr ms ok bk'],
  ['add-child', 'command', 'a', 'ok ro ok ok pr ms ok bk'],
  ['add-sibling', 'command', 'a', 'ok ro ok ok pr ms ok bk'],
  ['research', 'command', 'a', 'ok ro ok al pr ms bk ok'],
  ['ai', 'toolbar', 'a', 'ok ro ok ok pr ms bk ok'],
  ['rename', 'command', 'a', 'ok ro ok ok pr ms ok ok'],
  ['open-note', 'command', 'a', 'ok ok ok ok ok ok ok ok'], // open-details: run(!!selected)
  ['toggle-collapse', 'command', 'a', 'ok ro ok ok pr ms ok ok'],
  ['focus-branch', 'context', 'a', 'ok ro ok ok pr ms ok ok'], // enterBranchFocus refuses presenting; B13 (loading too: #35, as the menus' whenEditing)
  ['leave-focus', 'command', null, 'ok ok ok ok ok ok ok ok', { branchFocused: true }],
  ['zoom-fit', 'command', null, 'ok ok ok ok ok ok ok ok'], // run(!!this.viewportEl)
  ['zoom-reset', 'command', null, 'ok ok ok ok ok ok ok ok'],
  ['search', 'command', null, 'ok ok ok ok pr ok ok ok'], // run(!this.presentation)
  ['shortcuts', 'command', null, 'ok ok ok ok ok ok ok ok'], // run(true)
  // Card toolbar (paintCardToolbar, from CARD_TOOLBAR since B08): drawn only outside topic selection; a button refused for
  // loading or a picture-book lock is not drawn; every other button runs through whenEditing (presentation, notesLoading).
  // B08: Style (each popover choice also goes through mergeUnlocked). B19b-x (decision #62): the structure lock covers parent
  // and order only, so Style stays under both picture-book locks.
  ['style', 'toolbar', 'a', 'ok ro ok ok pr ms ok ok'],
  // B08: Add subcard left the toolbar (the edge "+ card" and Tab replace it); the right-click keeps it.
  ['add-child', 'context', 'a', 'ok ro ok ok pr ms ok bk'],
  // Note: a plain button since V3.3 A5 (no whenEditing): it works while loading and presenting.
  ['open-note', 'toolbar', 'a', 'ok ok ok ok ok ms ok ok'],
  // 相關卡片 reads the other maps and changes nothing here: only presenting and picking topics hold it back.
  ['related', 'toolbar', 'a', 'ok ok ok ok pr ms ok ok', { relatedOffered: () => true }],
  ['refit', 'toolbar', 'b', 'ok ro mg al pr ms bk ok', { refitOffered: () => true }],
  ['refit', 'context', 'b', 'ok ro mg al pr ms bk ok'],
  // Moves notes, never their text: an AI lock does not hold it back. A book's own cards are not offered it (branch-split.ts).
  ['split', 'context', 'b', 'ok ro mg ok pr ms ok bk', { splitOffered: () => true, nodes: [...nodes, { id: 'bb', parentId: 'b', path: 'bb.md', collapsed: false }] }],
  ['export-notes', 'context', 'a', 'ok ro ok ok pr ms ok ok'],
  // Reads this map only, so neither book lock nor a merge holds it back; on a 白話 tab too (onTab below).
  ['copy-as-map', 'context', 'a', 'ok ro ok ok pr ms ok ok'],
  ['copy-as-map-bare', 'context', 'a', 'ok ro ok ok pr ms ok ok'],
  // Takes text out of notes the AI may be writing (a merge, a book run); a lock against the AI does not stop the user.
  ['delete-notes', 'context', 'b', 'ok ro mg ok pr ms bk ok'],
  ['delete-notes-branch', 'context', 'a', 'ok ro mg ok pr ms bk ok'],
  ['delete-notes-selected', 'more', ['a', 'd'], 'ok ro mg ok pr ok bk ok'],
  ['add-summary-field', 'more', 'a', 'ok ro ok ok pr ms ok ok'], // B08: out of the toolbar into ⋯ (summaryFieldOffered)
  // Edge "+ card" (paintCardEdgeEntries, V3.3 A6): drawn while cardTextEditable (not loading, presenting or picking) and
  // !bookLock.structure; the click goes through whenEditing. It reads neither merging nor the AI locks.
  ['edge-add-topic', 'edge', 'a', 'ok ro ok ok pr ms ok bk'],
  ['edge-add-topic', 'edge', 'ai', 'ok ro ok ok pr ms ok bk'],
  // ⋯ (openCardMoreMenu): returns while presenting; opened from the toolbar (no selection mode); whenEditing; canEditSummary.
  ['card-settings', 'more', 'a', 'ok ro ok ok pr ms ok bk'],
  ['select-subtopics', 'more', 'a', 'ok ro ok ok pr ms ok bk'],
  ['summary-add', 'more', 'a', 'ok ro ok ok pr ms ok ok'], // canEditSummary
  ['tidy-branch', 'more', 'a', 'ok ro ok ok pr ms ok ok'], // canEditSummary and subtopics (A10)
  ['note-style', 'more', 'a', 'ok ro ok ok pr ms ok ok'], // canEditSummary
  ['add-other', 'more', 'a', 'ok ro ok ok pr ms ok bk'],
  // Right-click (onCanvasContextMenu → addCardMenuActions): canEditSummary on a card; the single-card list only outside selection mode.
  ['add-child', 'context', 'a', 'ok ro ok ok pr ms ok bk'],
  ['add-sibling', 'context', 'a', 'ok ro ok ok pr ms ok bk'],
  ['brief-research', 'context', 'a', 'ok ro ok al pr ms bk ok'],
  // Offered only for a summary that is not known to be the AI's.
  ['rewrite-summary', 'context', 'b', 'ok ro ok ok pr ms bk ok', { note: () => ({ prompt: '', summary: 'Mine', summaryTextHash: 'manual' }) }],
  ['toggle-collapse', 'context', 'a', 'ok ro ok ok pr ms ok ok'],
  ['open-note', 'context', 'a', 'ok ro ok ok pr ms ok ok'],
  ['card-settings', 'context', 'a', 'ok ro ok ok pr ms ok bk'],
  ['book', 'context', 'a', 'ok ro ok ok pr ms ok ok'], // addBookMenu (its rows keep their own reasons)
  // F01: shown only where references may change and not on a merging card (applies); the card gates otherwise.
  ['knowledge-ref-copy', 'context', 'a', 'ok ro ok ok pr ms ok ok', { knowledgeRefs: { editable: true, copied: false } }],
  ['knowledge-ref-paste', 'context', 'a', 'ok ro ok ok pr ms ok ok', { knowledgeRefs: { editable: true, copied: true } }],
  // F09: read only; only the notes-loading gate (decision #35) greys it.
  ['impact', 'context', 'a', 'ok ro ok ok ok ok ok ok'],
  ['open-old-version', 'context', 'a', 'ok ro ok ok pr ms ok ok', { oldVersion: () => () => {} }],
  ['remove', 'context', 'a', 'ok ro mg ok pr ms ok bk'], // single && !bookLock.structure; removeByKey → confirmRemoveNode refuses a merging branch
  // Keys (card keydown in renderNode, the view scope in installUndoScope, searchKey).
  ['add-child', 'key', 'a', 'ok ro ok ok pr ms ok bk'], // Tab: presentation/notesLoading/bookLock.structure swallowed, selection mode passed on
  ['add-sibling', 'key', 'a', 'ok ro ok ok pr ms ok bk'], // Enter
  ['rename', 'key', 'a', 'ok ro ok ok pr ms ok ok'], // F2
  ['toggle-collapse', 'key', 'a', 'ok ro ok ok pr ms ok ok'], // onCardSpaceDown
  ['remove', 'key', 'a', 'ok ro mg ok pr ms ok bk'], // Delete/Backspace: editable = !multiSelectMode && !notesLoading && !bookLock.structure; removeByKey
  ['reorder-sibling', 'key', 'b', 'ok ro mg ok pr ms ok ok'], // Alt+arrow; shiftSiblingByKey refuses a merging card or parent
  ['search', 'key', null, 'ok ro ok ok pr ok ok ok'], // Mod+F: presentation || notesLoading swallowed
  // Selection bar (renderSelectionBar) and its ⋯ (openSelectionMoreMenu): only in topic selection mode; no presentation or notesLoading check.
  // B19a (P1.9): an AI-locked or merging card in the selection refuses Merge and Move to as a whole, naming the cards.
  // B19b: Color is a batch write: presentation and loading notes refuse it too (changeSelectionColor rechecks). Parent ruling:
  // the picture-book structure lock covers parent and order only, so a colour stays available under both book locks.
  ['batch-color', 'toolbar', ['a', 'd'], 'ok ro sm ok pr ok ok ok'],
  // B19c: Size gates as Color (changeSelectionSize rechecks); a size changes neither parent, order nor another card's place,
  // so it stays available under both book locks.
  ['batch-size', 'toolbar', ['a', 'd'], 'ok ro sm ok pr ok ok ok'],
  ['merge', 'toolbar', ['a', 'd'], 'ok ok sm lk ok ok bk ok'], // if (!bookLock.ai); aria-disabled by mergeCheck (below)
  ['multi-research', 'toolbar', ['a', 'd'], 'ok ok ok ok ok ok bk ok'],
  ['multi-check', 'toolbar', ['a', 'd'], 'ok ok ok ok ok ok bk ok'],
  ['move-to', 'toolbar', ['a', 'd'], 'ok ok sm ok ok ok ok bk'], // chooseSelectedParent refuses merging branches
  ['finish-selection', 'toolbar', ['a', 'd'], 'ok ok ok ok ok ok ok ok'],
  ['synthesize', 'more', ['a', 'd'], 'ok ok ok ok ok ok bk ok'],
  ['synthesize-setup', 'more', ['a', 'd'], 'ok ok ok ok ok ok bk ok'],
  ['merge-plain', 'more', ['a', 'd'], 'ok ok sm ok ok ok bk ok'],
  ['copy-to', 'more', ['a', 'd'], 'ok ok mg ok ok ok ok bk'],
  ['add-frame', 'more', ['a', 'd'], 'ok ok ok ok ok ok ok ok'],
  ['summary-add-selected', 'more', ['a', 'd'], 'ok ok ok ok ok ok ok ok'],
  ['ai-lock-selected', 'more', ['a', 'd'], 'ok ok ok ok ok ok ok ok'],
  ['remove-selected', 'more', ['a', 'd'], 'ok ok mg ok ok ok ok bk'], // removeSelectedNow refuses merging branches
  // Right-click on a selection (the !single branch): canEditSummary.
  ['summary-add-selected', 'context', ['a', 'd'], 'ok ro ok ok pr ok ok ok'],
  ['note-style', 'context', ['a'], 'ok ro ok ok pr ok ok ok'] // one topic in selection mode
];

test('card actions: available matches every current entry under each context', () => {
  for (const [id, surface, target, expected, extra] of TABLE) {
    const codes = expected.split(' ');
    CONTEXTS.forEach((state, index) =>
      eq(availability(id, surface, ctxFor(target, state, extra)), CODE[codes[index]], `${id} on ${surface} (${state})`)
    );
  }
});

test('rewrite summary: offered for a summary the levels keep and for an emptied one of a researched card, not for the AI\'s own', () => {
  const { summaryTextHash } = S.load('core/detail-ai-hash.ts');
  const offered = note => actionsFor('context', ctxFor('b', 'normal', { note: () => ({ prompt: '', ...note }) })).some(entry => entry.action.id === 'rewrite-summary');
  assert.equal(offered({ summary: 'Mine', summaryTextHash: 'manual' }), true);
  assert.equal(offered({ summary: 'Old card' }), true);
  assert.equal(offered({ summary: 'By AI', summaryTextHash: summaryTextHash('By AI') }), false);
  assert.equal(offered({ summary: '', status: 'idea' }), false);
  assert.equal(offered({ summary: '', status: 'completed' }), true);
  const ids = actionsFor('context', ctxFor('b', 'normal', { note: () => ({ prompt: '', summary: 'Mine', summaryTextHash: 'manual' }) })).map(entry => entry.action.id);
  assert.ok(ids.indexOf('rewrite-summary') >= 0 && ids.indexOf('rewrite-summary') < ids.indexOf('brief-research'), 'the order of the arrow beside 全部研究: 詳細摘要, then 快速研究');
});

test('card actions: the table covers every action, and every unavailable answer has a reason in all three languages', () => {
  const covered = new Set(TABLE.map(([id]) => id));
  eq(CARD_ACTIONS.map(item => item.id).filter(id => !covered.has(id)), []);
  const reasons = new Set();
  for (const [id, surface, target, , extra] of TABLE)
    for (const state of CONTEXTS) {
      const result = availability(id, surface, ctxFor(target, state, extra));
      if (!result.ok) reasons.add(result.reasonKey);
    }
  reasons.add('ui.select_at_least_two_topics').add('ui.multi_research_already_running').add('ui.card_action_off_no_lockable');
  for (const key of [...reasons, ...Object.values(R)])
    for (const [name, dictionary] of [['en', en], ['zh-TW', zhTW], ['zh-CN', zhCN]]) assert.ok(dictionary[key]?.trim(), `${key} in ${name}`);
  assert.equal(Object.keys(R).length, 9);
  assert.equal(zhTW[R.aiLock], '這張卡或它上層的卡已鎖定，不讓 AI 修改；按上鎖那張卡的「已鎖定」解除');
});

// B19c: every greyed-out reason the registry gives, filled with its own reasonArgs, reads in all three languages with no raw {n}
// (the table's contexts, plus one and two locked cards of a selection and the selection's own reasons).
test('card actions: every disabled reason exists in en, zh-TW and zh-CN and fills every placeholder', () => {
  const { translate } = S.load('i18n.ts');
  const seen = new Map();
  const add = result => { if (!result.ok) seen.set(JSON.stringify([result.reasonKey, result.reasonArgs ?? []]), result); };
  for (const [id, surface, target, , extra] of TABLE)
    for (const state of CONTEXTS) add(availability(id, surface, ctxFor(target, state, extra)));
  const locked = (...ids) => ctxFor(['a', 'd', 'b'], 'normal', { note: id => (ids.includes(id) ? { prompt: '', aiLocked: true } : { prompt: '' }) });
  for (const surface of ['toolbar', 'more', 'context'])
    for (const ctx of [locked('d'), locked('a', 'd'), ctxFor(['a'], 'normal'), ctxFor(['a', 'd'], 'normal', { multiResearchRunning: () => true })])
      for (const entry of actionsFor(surface, ctx)) add(entry.availability);
  const keys = [...seen.values()].map(result => result.reasonKey);
  assert.ok(keys.includes('ui.selection_locked_one_0') && keys.includes('ui.selection_locked_0_1'), keys.join());
  for (const result of seen.values())
    for (const [name, dictionary] of [['en', en], ['zh-TW', zhTW], ['zh-CN', zhCN]]) {
      assert.ok(dictionary[result.reasonKey]?.trim(), `${result.reasonKey} in ${name}`);
      const text = translate(name, result.reasonKey, ...(result.reasonArgs ?? []));
      assert.doesNotMatch(text, /\{\d+\}/, `${result.reasonKey} in ${name}: ${text}`);
    }
});

test('card actions: selection reasons that come from the selection itself', () => {
  // mergeCheck's own reason is the bar's tooltip; Synthesize is disabled under two topics; Research is disabled while its batch runs.
  eq(availability('merge', 'toolbar', ctxFor(['a', 'd'], 'normal', { mergeBlock: () => 'ui.select_at_least_two_topics' })), { ok: false, reasonKey: 'ui.select_at_least_two_topics' });
  eq(availability('synthesize', 'more', ctxFor(['a'], 'normal')), { ok: false, reasonKey: 'ui.select_at_least_two_topics' });
  eq(availability('multi-research', 'toolbar', ctxFor(['a', 'd'], 'normal', { multiResearchRunning: () => true })), { ok: false, reasonKey: 'ui.multi_research_already_running' });
  // B19a: one locked card of three names only that card; the lock is said before mergeCheck's reason; a merging card
  // below a selected one (not itself selected) still gives Move to the old merging reason.
  const oneLocked = ctxFor(['a', 'd', 'b'], 'normal', { note: id => (id === 'd' ? { prompt: '', aiLocked: true } : { prompt: '' }), mergeBlock: () => 'ui.merge_ancestor_selected' });
  const lockOne = { ok: false, reasonKey: 'ui.selection_locked_one_0', reasonArgs: ['D'] };
  eq(availability('merge', 'toolbar', oneLocked), lockOne);
  // The lock keeps the AI out, never the user: only the merge by AI asks it.
  for (const id of ['move-to', 'batch-color', 'batch-size']) eq(availability(id, 'toolbar', oneLocked), { ok: true }, id);
  eq(availability('merge-plain', 'more', oneLocked), { ok: false, reasonKey: 'ui.merge_ancestor_selected' }, 'past the lock, on to the next reason');
  eq(availability('multi-research', 'toolbar', oneLocked), { ok: true }, 'Research is not a batch change');
  eq(availability('merge', 'toolbar', ctxFor(['a', 'b'], 'normal', { mergeBlock: () => 'ui.merge_ancestor_selected' })), { ok: false, reasonKey: 'ui.merge_ancestor_selected' });
  eq(availability('move-to', 'toolbar', ctxFor(['a'], 'normal', { isMerging: id => id === 'b' })), { ok: false, reasonKey: R.merging });
});

test('card actions: what a card offers follows the card, as the entries decide it now', () => {
  const ids = (surface, ctx) => actionsFor(surface, ctx).map(entry => entry.action.id);
  // No subtopics: no fold, no select subtopics; a folded card has no select subtopics either.
  assert.ok(!ids('context', ctxFor('b', 'normal')).includes('toggle-collapse'));
  assert.ok(!ids('more', ctxFor('b', 'normal')).includes('select-subtopics'));
  nodes[0].collapsed = true;
  assert.ok(!ids('more', ctxFor('a', 'normal')).includes('select-subtopics'));
  assert.equal(titleKeyFor(action('toggle-collapse'), 'context', ctxFor('a', 'normal')), 'ui.card_menu_expand');
  nodes[0].collapsed = false;
  assert.equal(titleKeyFor(action('toggle-collapse'), 'context', ctxFor('a', 'normal')), 'ui.card_menu_collapse');
  // Add summary only on an empty summary; the book row only when the card is a chapter.
  assert.ok(!ids('more', ctxFor('a', 'normal', { summaryFieldOffered: () => false })).includes('add-summary-field'));
  assert.ok(!ids('context', ctxFor('a', 'normal', { bookMenu: () => false })).includes('book'));
  // A root has no sibling order to change by Alt+arrow (shiftSiblingByKey needs a parent).
  assert.ok(!ids('key', ctxFor('a', 'normal')).includes('reorder-sibling'));
  // Rename needs the card's note (mapCommand: !!note; the keys: note).
  assert.ok(!ids('command', ctxFor('a', 'normal', { note: () => undefined })).includes('rename'));
  // Zoom needs the drawn canvas.
  assert.ok(!ids('command', ctxFor(null, 'normal', { hasViewport: false })).includes('zoom-fit'));
  // Note style on a selection only for one topic; the selection ⋯ never has it.
  assert.ok(!ids('context', ctxFor(['a', 'd'], 'normal')).includes('note-style'));
  assert.ok(!ids('more', ctxFor(['a'], 'normal')).includes('note-style'));
  // Lock from AI: the label follows the selection (all locked → Unlock); a selection with no lockable topic still lists it (B09), off, with the reason.
  assert.equal(titleKeyFor(action('ai-lock-selected'), 'more', ctxFor(['a', 'd'], 'aiLocked')), 'ui.ai_unlock_selected');
  assert.equal(titleKeyFor(action('ai-lock-selected'), 'more', ctxFor(['a', 'd'], 'normal')), 'ui.ai_lock_toggle');
  eq(availability('ai-lock-selected', 'more', ctxFor(['a', 'd'], 'normal', { note: () => undefined })), { ok: false, reasonKey: 'ui.card_action_off_no_lockable' });
  eq(availability('ai-lock-selected', 'more', ctxFor(['a', 'd'], 'normal')), { ok: true });
  assert.equal(titleKeyFor(action('synthesize'), 'more', ctxFor(['a', 'd'], 'normal')), 'ui.synthesize_0_topics');
  assert.equal(titleKeyFor(action('synthesize'), 'more', ctxFor(['a'], 'normal')), 'ui.synthesize');
  // A card's actions never come with a selection context, nor a selection's with a card's.
  assert.ok(!ids('more', ctxFor('a', 'normal')).includes('copy-to'));
  assert.ok(!ids('toolbar', ctxFor(['a', 'd'], 'normal')).includes('research'));
});

test('card actions: order, groups and the toolbar sets reproduce the entries of today', () => {
  const ids = (surface, ctx) => actionsFor(surface, ctx).map(entry => entry.action.id);
  const orders = CARD_ACTIONS.map(item => item.order);
  eq(orders, [...orders].sort((x, y) => x - y), 'CARD_ACTIONS is in order');
  assert.equal(new Set(orders).size, orders.length);
  assert.equal(new Set(CARD_ACTIONS.map(item => item.id)).size, CARD_ACTIONS.length);
  // paintCardToolbar (B08, mockup §4): AI, Style, Note (then ⋯). AI is on the toolbar only.
  eq(ids('toolbar', ctxFor('a', 'normal')), ['ai', 'style', 'open-note']);
  // openCardMoreMenu (B06, ticket 06 and mockup §4): settings, focus this branch (B13), add summary (B08), select subtopics, summary bracket, tidy this branch (A10), note style, book |
  // add subtopic (B08: off the toolbar), add sibling, add another type | fold, remove.
  const grouped = (surface, ctx) => actionsFor(surface, ctx).map(entry => `${entry.action.group}:${entry.action.id}`);
  eq(grouped('more', ctxFor('a', 'normal')), ['3:brief-research', '3:card-settings', '3:focus-branch', '3:add-summary-field', '3:select-subtopics', '3:summary-add', '3:tidy-branch', '3:note-style', '3:book', '4:add-child', '4:add-sibling', '4:add-other', '4:export-notes', '4:copy-as-map', '4:copy-as-map-bare', '4:impact', '5:toggle-collapse', '5:delete-notes', '5:delete-notes-branch', '5:remove']);
  // addCardMenuActions (B07): the toolbar's actions in its order (without AI, which only the toolbar has), then the ⋯ list in its order (the view puts a separator between them).
  eq(ids('context', ctxFor('a', 'normal')), ['style', 'open-note', ...ids('more', ctxFor('a', 'normal'))]);
  eq(ids('context', ctxFor('ai', 'normal')), ['style', 'open-note', ...ids('more', ctxFor('ai', 'normal'))]);
  assert.equal(action('add-other').group, 4, 'the ⋯ list puts a separator before Add another type');
  // renderSelectionBar (canvas controls cleanup P3): Merge, Research | Color, Size, Move to | (⋯) Done; openSelectionMoreMenu: Synthesize … AI lock | Remove (warning, last).
  eq(ids('toolbar', ctxFor(['a', 'd'], 'normal')), ['merge', 'multi-research', 'multi-check', 'batch-color', 'batch-size', 'move-to', 'finish-selection']);
  eq(ids('toolbar', ctxFor(['a', 'd'], 'normal', { aimMap: true })), ['merge', 'multi-research', 'multi-check', 'batch-color', 'move-to', 'finish-selection'], 'B19c: an old AIM map has no card size');
  eq(actionsFor('more', ctxFor(['a', 'd'], 'normal')).map(entry => `${entry.action.group}:${entry.action.id}`), ['1:synthesize', '1:synthesize-setup', '1:merge-plain', '1:copy-to', '1:add-frame', '1:summary-add-selected', '1:ai-lock-selected', '2:delete-notes-selected', '2:remove-selected']);
  // The rules B06/B07 move to: ⋯ = the card's menu actions minus the toolbar set; right-click = toolbar, separator, ⋯.
  const more = ruleMoreSet();
  assert.ok(more.every(id => !CARD_TOOLBAR.card.includes(id)));
  eq(ruleContextSet(), ['style', 'open-note', 'refit', 'separator', ...more]);
});

test('card actions: the eleven palette commands keep their ids, B13 adds Focus on this branch, and all take the card action list names', () => {
  // The ids and mapCommand actions main.ts registered before B05 (a user's hotkeys are bound to the ids), plus B13's new one; each
  // name is the list's name, the one the card ⋯ and right-click show (ticket 05).
  const commands = [
    ['map-add-topic', 'ui.command_map_add_topic', 'add-topic'],
    ['map-add-subtopic', 'ui.card_menu_add_child', 'add-subtopic'],
    ['map-add-sibling', 'ui.card_menu_add_sibling', 'add-sibling'],
    ['map-ai-explore-selected', 'ui.card_ask_ai', 'ai-explore'],
    ['map-rename-selected', 'ui.shortcut_rename', 'rename'],
    ['map-open-selected-details', 'ui.card_menu_open_note', 'open-details'],
    ['map-toggle-collapse-selected', 'ui.card_menu_collapse', 'toggle-collapse'],
    ['map-focus-branch', 'ui.focus_branch', 'focus-branch'],
    ['map-zoom-to-fit', 'ui.command_map_zoom_fit', 'zoom-fit'],
    ['map-zoom-reset', 'ui.command_map_zoom_reset', 'zoom-reset'],
    ['map-search', 'ui.command_map_search', 'search'],
    ['map-keyboard-shortcuts', 'ui.command_map_shortcuts', 'shortcuts']
  ].map(([id, key, mapAction]) => ({ id, key, mapAction }));
  assert.equal(CARD_COMMANDS.length, 12);
  eq(CARD_COMMANDS.map(entry => entry.commandId), commands.map(entry => entry.id));
  for (const { id, key, mapAction } of commands) {
    const entry = CARD_COMMANDS.find(item => item.commandId === id);
    assert.equal(entry.mapAction, mapAction, id);
    const target = action(entry.action);
    assert.ok(target.surfaces.includes('command'), id);
    assert.equal(commandTitleKey(entry.action), key, id);
    assert.equal(commandTitleKey(entry.action), target.titleKey, `${id}: the list's name`);
    if (target.surfaces.includes('more')) assert.equal(commandTitleKey(entry.action), titleKeyFor(target, 'more', ctxFor('a', 'normal')), `${id}: the ⋯ name`);
  }
  // main.ts registers exactly these, named by commandTitleKey, each checking through mapCommand.
  const source = read('main.ts');
  const loop = source.slice(source.indexOf('for (const { commandId, mapAction, action } of CARD_COMMANDS)'));
  assert.ok(loop.length < source.length, 'main.ts registers the palette commands from CARD_COMMANDS');
  assert.match(loop.slice(0, 600), /const key = commandTitleKey\(action\);[\s\S]*id: commandId,\s*name: t\(key\),[\s\S]*mapCommand\(mapAction, checking\)/);
});

test('card actions: shortcut hints come from MAP_KEYBOARD_SHORTCUTS, and the right-click hints match it', () => {
  for (const item of CARD_ACTIONS.filter(entry => entry.shortcut)) {
    const row = MAP_KEYBOARD_SHORTCUTS.find(entry => entry.action === item.shortcut);
    assert.ok(row, item.id);
    eq(shortcutKeysFor(item), row.keys);
  }
  const view = read('experiences/visual-map/view.ts') + read('experiences/visual-map/card-menu.ts');
  // The ⋯ and right-click rows (addCardActions) show the first key of the action's own row.
  assert.match(view, /const keys = shortcutKeysFor\(action\);[\s\S]{0,520}keys\?\.length &&\s*!\(at && action\.id\.startsWith\("add-"\)\)[\s\S]{0,90}\)\s*this\.uiParts\.menuHint\(item, shortcutLabel\(keys\[0\]\)\)/);
  eq(shortcutKeysFor(action('add-child')), ['Tab']);
  eq(shortcutKeysFor(action('add-sibling')), ['Enter']);
});

test('card actions: run hands each action to the view method its entry calls now', () => {
  const run = (id, target, surface, options) => {
    const { calls, host } = recorder();
    const ctx = { ...ctxFor(target, 'normal'), host, surface };
    action(id).run(ctx, options);
    return calls.map(([name, ...args]) => [name, ...args.map(value => (value && value.id ? value.id : value))]);
  };
  const menu = { fake: 'menu' };
  eq(run('add-topic', null, 'command'), [['addTopic']]);
  eq(run('add-child', 'a', 'context'), [['addChild', 'a']]);
  eq(run('add-sibling', 'b', 'context'), [['addSibling', 'b']]);
  eq(run('research', 'a', 'command'), [['research', 'a', undefined]]);
  eq(run('ai', 'a', 'toolbar'), [['openAiMenu', 'a', undefined]]);
  eq(run('rename', 'a', 'command'), [['rename', 'a']]);
  eq(run('open-note', 'a', 'context', { newTab: true }), [['openNote', 'a', true]]);
  eq(run('open-note', 'a', 'command'), [['openNote', 'a', false]]);
  // The right-click fold keeps toggleCollapsed; the command and Space keep collapseByKey (focus stays on the card).
  eq(run('toggle-collapse', 'a', 'context'), [['toggleCollapse', 'a', false]]);
  eq(run('toggle-collapse', 'a', 'key'), [['toggleCollapse', 'a', true]]);
  eq(run('toggle-collapse', 'a', 'command'), [['toggleCollapse', 'a', true]]);
  eq(run('add-summary-field', 'a', 'more'), [['addSummaryField', 'a']]);
  eq(run('style', 'a', 'toolbar', { opener: 'button' }), [['openStyle', 'a', 'button']]);
  eq(run('card-settings', 'a', 'more'), [['cardSettings', 'a']]);
  eq(run('select-subtopics', 'a', 'more'), [['selectSubtopics', 'a']]);
  eq(run('summary-add', 'a', 'more'), [['addSummary', ['a']]]);
  eq(run('tidy-branch', 'a', 'more'), [['tidyBranch', 'a']]);
  eq(run('note-style', 'a', 'more'), [['noteStyle', 'a']]);
  eq(run('note-style', ['d'], 'context'), [['noteStyle', 'd']]);
  eq(run('add-other', 'a', 'more', { menu }), [['fillAddMenu', menu, 'a']]);
  eq(run('book', 'a', 'context', { menu }), [['fillBookMenu', menu, 'a']]);
  eq(run('remove', 'a', 'key'), [['remove', 'a']]);
  eq(run('reorder-sibling', 'b', 'key', { offset: -1 }), [['reorderSibling', 'b', -1]]);
  eq(run('zoom-fit', null, 'command'), [['zoomFit']]);
  eq(run('zoom-reset', null, 'command'), [['zoomReset']]);
  eq(run('search', null, 'command'), [['search']]);
  eq(run('shortcuts', null, 'command'), [['shortcuts']]);
  eq(run('merge', ['a', 'd'], 'toolbar'), [['merge']]);
  eq(run('multi-research', ['a', 'd'], 'toolbar'), [['multiResearch']]);
  eq(run('multi-check', ['a', 'd'], 'toolbar').at(-1), ['multiCheck', ['a', 'd']]);
  eq(run('move-to', ['a', 'd'], 'toolbar'), [['chooseParent', false]]);
  eq(run('batch-color', ['a', 'd'], 'toolbar', { opener: 'button' }), [['openBatchColor', 'button']]);
  eq(run('batch-size', ['a', 'd'], 'toolbar', { opener: 'button' }), [['openBatchSize', 'button']]);
  eq(run('copy-to', ['a', 'd'], 'more'), [['chooseParent', true]]);
  eq(run('synthesize', ['a', 'd'], 'more'), [['synthesize']]);
  eq(run('add-frame', ['a', 'd'], 'more'), [['addFrame']]);
  eq(run('summary-add-selected', ['a', 'd'], 'context'), [['addSummary', ['a', 'd']]]);
  // A mixed or unlocked selection locks every lockable topic; an all-locked one unlocks.
  eq(run('ai-lock-selected', ['a', 'd'], 'more'), [['setAiLock', [byId('a'), byId('d')], true]]);
  eq(run('remove-selected', ['a', 'd'], 'more'), [['removeSelected']]);
  // The selection overflow row says "Delete selected" (the mockup), not the shared "Remove".
  const del = titleKeyFor(action('remove-selected'), 'more', ctxFor(['a', 'd'], 'normal'));
  assert.equal(del, 'ui.delete_selected');
  eq([en[del], zhTW[del], zhCN[del]], ['Delete selected', '刪除所選', '删除所选']);
  eq(run('finish-selection', ['a', 'd'], 'toolbar'), [['finishSelection']]);
});

test('card actions: B13 focus this branch (card) and leave focus (map) as enterBranchFocus / exitBranchFocus have them', () => {
  const ids = (surface, ctx) => actionsFor(surface, ctx).map(entry => entry.action.id);
  const focus = action('focus-branch');
  const leave = action('leave-focus');
  assert.ok(focus && leave, 'both registered');
  // Focus: a card with subtopics, not while already focused; the ⋯, the right-click and the palette offer it.
  for (const surface of ['more', 'context', 'command']) assert.ok(ids(surface, ctxFor('a', 'normal')).includes('focus-branch'), surface);
  assert.ok(!ids('context', ctxFor('b', 'normal')).includes('focus-branch'), 'a leaf has no branch');
  assert.ok(!ids('context', ctxFor('a', 'normal', { branchFocused: true })).includes('focus-branch'), 'hidden while focused');
  for (const surface of ['toolbar', 'key', 'edge', 'canvas']) assert.ok(!ids(surface, ctxFor('a', 'normal')).includes('focus-branch'), surface);
  assert.ok(ruleMoreSet().includes('focus-branch') && ruleContextSet().includes('focus-branch'));
  // The palette's entry (main.ts registers CARD_COMMANDS) runs the same action, named as the list names it.
  eq(CARD_COMMANDS.filter(entry => entry.action === 'focus-branch').map(entry => [entry.commandId, entry.mapAction]), [['map-focus-branch', 'focus-branch']]);
  assert.equal(commandTitleKey('focus-branch'), 'ui.focus_branch');
  // enterBranchFocus refuses while presenting; picking topics has no card entries.
  assert.deepEqual(S.plain(availability('focus-branch', 'context', ctxFor('a', 'normal'))), CODE.ok);
  assert.deepEqual(S.plain(availability('focus-branch', 'context', ctxFor('a', 'presentation'))), CODE.pr);
  assert.deepEqual(S.plain(availability('focus-branch', 'command', ctxFor('a', 'multiSelect'))), CODE.ms);
  // Leave: map scope, only while focused.
  eq(ids('command', ctxFor(null, 'normal')).filter(id => id === 'leave-focus'), []);
  eq(ids('command', ctxFor(null, 'normal', { branchFocused: true })).filter(id => id === 'leave-focus'), ['leave-focus']);
  assert.deepEqual(S.plain(availability('leave-focus', 'command', ctxFor(null, 'normal', { branchFocused: true }))), CODE.ok);
  // Runs.
  const first = recorder();
  focus.run({ ...ctxFor('a', 'normal'), host: first.host, surface: 'context' });
  eq(first.calls.map(([name, node]) => [name, node.id]), [['enterBranchFocus', 'a']]);
  const second = recorder();
  leave.run({ ...ctxFor(null, 'normal', { branchFocused: true }), host: second.host, surface: 'command' });
  eq(second.calls, [['exitBranchFocus']]);
  // Names in three languages.
  assert.equal(titleKeyFor(leave, 'command', ctxFor(null, 'normal')), 'ui.exit_branch_focus');
  for (const dictionary of [en, zhTW, zhCN]) for (const key of [focus.titleKey, leave.titleKey]) assert.ok(dictionary[key]?.trim(), key);
});

test('card actions: F01 Copy as reference / Paste reference join the card list (⋯ and right-click) where references may change', () => {
  const ids = (surface, ctx) => actionsFor(surface, ctx).map(entry => entry.action.id);
  const refs = list => list.filter(id => id.startsWith('knowledge-ref-'));
  const editable = { knowledgeRefs: { editable: true, copied: false } };
  const copied = { knowledgeRefs: { editable: true, copied: true } };
  eq(refs(ids('context', ctxFor('a', 'normal'))), []);
  eq(refs(ids('context', ctxFor('a', 'normal', editable))), ['knowledge-ref-copy']);
  eq(refs(ids('context', ctxFor('a', 'normal', copied))), ['knowledge-ref-copy', 'knowledge-ref-paste']);
  eq(refs(ids('more', ctxFor('ai', 'normal', copied))), ['knowledge-ref-copy', 'knowledge-ref-paste']);
  eq(refs(ids('context', ctxFor('a', 'normal', { knowledgeRefs: { editable: false, copied: true } }))), [], 'not editable (AIM, picking, loading, a merging card): neither');
  for (const surface of ['toolbar', 'command', 'key', 'edge', 'canvas']) eq(refs(ids(surface, ctxFor('a', 'normal', copied))), [], surface);
  // After Add another type, before the fold / remove group.
  const grouped = actionsFor('more', ctxFor('a', 'normal', copied)).map(entry => `${entry.action.group}:${entry.action.id}`);
  eq(grouped.slice(grouped.indexOf('4:add-other')), ['4:add-other', '4:export-notes', '4:copy-as-map', '4:copy-as-map-bare', '4:knowledge-ref-copy', '4:knowledge-ref-paste', '4:impact', '5:toggle-collapse', '5:delete-notes', '5:delete-notes-branch', '5:remove']);
  const calls = recorder();
  for (const id of ['knowledge-ref-copy', 'knowledge-ref-paste']) action(id).run({ ...ctxFor('a', 'normal', copied), host: calls.host, surface: 'context' });
  eq(calls.calls.map(([name, node]) => [name, node.id]), [['copyKnowledgeRef', 'a'], ['pasteKnowledgeRef', 'a']]);
});

test('card actions: the view builds the context next to mapCommand; the palette, the card ⋯, the right-click and the selection bar read the registry', () => {
  const view = ['view.ts', 'card-menu.ts', 'card-toolbar.ts', 'topic-properties.ts'].map(name => read(`experiences/visual-map/${name}`)).join('\n');
  const at = view.indexOf('  cardActionContext(');
  assert.ok(at > view.indexOf('  mapCommand(action: MapCommandAction'), 'cardActionContext follows mapCommand');
  assert.ok(at < view.indexOf('  openKeyboardShortcuts(): void'));
  // B05 mapCommand, B06/B07 addCardActions (openCardMoreMenu and addCardMenuActions call it), B09 the selection bar and its ⋯; the other entries move in B08 and B10.
  const body = name => {
    const start = view.indexOf(`  ${name}(`);
    assert.ok(start >= 0, name);
    return view.slice(start, view.indexOf('\n  }\n', start));
  };
  const count = text => (text.match(/actionsFor\(/g) ?? []).length;
  assert.equal(count(body('mapCommand')), 1, 'mapCommand');
  assert.equal(count(body('addCardActions')), 1, 'addCardActions');
  const bar = fs.readFileSync(path.join(root, 'experiences/visual-map/selection-bar.ts'), 'utf8');
  assert.equal(count(bar), 2, 'B09: the bar and its ⋯');
  // B08: the card toolbar.
  assert.equal(count(body('paintCardToolbar')), 1, 'paintCardToolbar');
  const keyNav = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map/keyboard-nav.ts'), 'utf8');
  assert.equal(count(keyNav.slice(keyNav.indexOf('  cardKeyAction('), keyNav.indexOf('\n  }\n', keyNav.indexOf('  cardKeyAction(')))), 1, 'B10: the map keys (cardKeyAction)');
  assert.equal(count(body('async changeSelectionColor')), 1, 'B19b: the batch colour write rechecks the Color gates');
  assert.equal(count(body('async changeSelectionSize')), 1, 'B19c: the batch size write rechecks the Size gates');
  assert.equal(count(view + bar) + count(keyNav), 8, 'B08 toolbar, B10 key entry, B19b batch colour write, B19c batch size write; no other entry reads the registry yet');
  assert.equal((view.match(/CARD_ACTIONS/g) ?? []).length, 0);
  assert.match(body('openCardMoreMenu'), /this\.addCardActions\(menu, "more", node\)/);
  assert.match(body('addCardMenuActions'), /this\.addCardActions\(menu, "context", node,/);
});

// INTENDED CONTRACT CHANGE (image question 2C, 2026-12-20): "Image exploration" is gone; asking about a picture is clicking it and
// typing. The image right-click is the image menu's own rows, with no card action.
test('card actions: no card action is offered on an image (Image exploration removed)', () => {
  const ids = (surface, ctx) => actionsFor(surface, ctx).map(entry => entry.action.id);
  const plainImage = { image: { id: 'img1', annotated: false } };
  assert.equal(cardActionKind(ctxFor(null, 'normal', plainImage)), 'image');
  for (const surface of ['toolbar', 'more', 'context', 'command', 'key', 'edge', 'canvas']) eq(ids(surface, ctxFor(null, 'normal', plainImage)), [], surface);
  assert.equal(CARD_ACTIONS.some(entry => entry.id === 'image-explore'), false);
  for (const dictionary of [en, zhTW, zhCN])
    for (const key of ['ui.image_explore', 'ui.image_explore_ask', 'ui.image_explore_title', 'ui.image_explore_button']) assert.equal(dictionary[key], undefined, key);
});

test('card actions: the edge "+ card" (V3.3 A6) as paintCardEdgeEntries and addTopicFromEdge have it', () => {
  const ids = (surface, ctx) => actionsFor(surface, ctx).map(entry => entry.action.id);
  // Drawn on a card with a note on a managed map.
  eq(ids('edge', ctxFor('a', 'normal')), ['edge-add-topic']);
  eq(ids('edge', ctxFor('ai', 'normal')), ['edge-add-topic']);
  eq(ids('edge', ctxFor('a', 'normal', { note: () => undefined })), []);
  eq(ids('edge', ctxFor('a', 'normal', { managedMap: false })), []);
  // Never on a selection or the map, and no other surface offers it.
  eq(ids('edge', ctxFor(['a', 'd'], 'normal')), []);
  eq(ids('edge', ctxFor(null, 'normal')), []);
  for (const surface of ['toolbar', 'more', 'context', 'command', 'key']) assert.ok(!ids(surface, ctxFor('a', 'normal')).includes('edge-add-topic'), surface);
  assert.ok(!ruleMoreSet().includes('edge-add-topic') && !ruleContextSet().includes('edge-add-topic'));
  // Names as the entry draws them, in all three languages.
  const edge = action('edge-add-topic');
  assert.equal(titleKeyFor(edge, 'edge', ctxFor('a', 'normal')), 'ui.card_edge_add');
  assert.equal(edge.ariaLabelKey, 'ui.card_edge_add_label');
  for (const dictionary of [en, zhTW, zhCN]) for (const key of [edge.titleKey, edge.ariaLabelKey]) assert.ok(dictionary[key]?.trim(), key);
  assert.equal(zhTW['ui.card_edge_add'], '＋ 卡片');
  // One click runs addTopicFromEdge (its pending flag keeps a second click from adding another topic).
  const { calls, host } = recorder();
  edge.run({ ...ctxFor('a', 'normal'), host, surface: 'edge' });
  eq(calls.map(([name, node]) => [name, node.id]), [['addTopicFromEdge', 'a']]);
  // The source gates the registry mirrors: cardTextEditable, the structure lock, a managed map, a card with a note.
  const view = read('experiences/visual-map/view.ts');
  assert.match(view, /private paintCardEdgeEntries[\s\S]{0,200}!this\.cardTextEdit\.cardTextEditable\(\) \|\|\s*this\.runAvailability\.bookLock\(\[node\.id\]\)\.structure \|\|\s*!this\.plugin\.settings \|\|\s*!isManagedMapPath\(this\.plugin\.settings, this\.path\)/);
  assert.match(view, /if \(note\) this\.paintCardEdgeEntries\(card, node\);/);
  assert.match(read('experiences/visual-map/topic-create.ts'), /\n  addTopicFromEdge\(node: MapNode \| null, afterTextId\?: string\): void \{\s*if \(this\.edgeAddPending \|\| this\.cardTextEdit\.inlineName\?\.created\) return;\s*this\.host\.whenEditing\(/);
});

// Analysis trees (v3 M1-M4): the conclusion and its evidence leave out five entries; Top-down cards keep every one.
test('analysis tree menus: M1 every card hides summary-add, note-style and add-other; M2 only the conclusion hides add-sibling', () => {
  const ids = (surface, ctx) => actionsFor(surface, ctx).map(entry => entry.action.id);
  const roleOf = role => ({ analysisRole: () => role });
  for (const role of ['root', 'member']) {
    for (const target of ['a', 'b', 'p']) {
      const more = ids('more', ctxFor(target, 'normal', roleOf(role))), context = ids('context', ctxFor(target, 'normal', roleOf(role)));
      for (const id of ['summary-add', 'note-style', 'add-other']) assert.ok(!more.includes(id) && !context.includes(id), `${role} ${target} has no ${id}`);
    }
  }
  assert.ok(!ids('context', ctxFor('a', 'normal', roleOf('root'))).includes('add-sibling'));
  assert.ok(ids('context', ctxFor('b', 'normal', roleOf('member'))).includes('add-sibling'));
  // The rest stays: a card still adds a child.
  assert.ok(ids('more', ctxFor('a', 'normal', roleOf('root'))).includes('add-child'));
});

test('analysis tree menus: M4 a Top-down card (null or no role) keeps every entry, in the same order', () => {
  const ids = (surface, ctx) => actionsFor(surface, ctx).map(entry => entry.action.id);
  const before = { more: {}, context: {}, toolbar: {} };
  for (const target of ['a', 'b', 'ai', 'p']) for (const surface of Object.keys(before)) {
    const plain = ids(surface, ctxFor(target, 'normal'));
    before[surface][target] = plain;
    eq(ids(surface, ctxFor(target, 'normal', { analysisRole: () => null })), plain, `${target} ${surface}`);
  }
  for (const id of ['summary-add', 'note-style', 'add-other']) assert.ok(before.more.b.includes(id) || before.context.b.includes(id), `${id} stays on a Top-down card`);
  assert.ok(before.context.b.includes('add-sibling') && before.context.a.includes('add-sibling'));
  // Snapshot of the lists before analysis trees existed, plus 淺研究, exporting as notes, copying to a new map and deleting notes.
  eq(before.more.a, ['brief-research', 'card-settings', 'focus-branch', 'add-summary-field', 'select-subtopics', 'summary-add', 'tidy-branch', 'note-style', 'book', 'add-child', 'add-sibling', 'add-other', 'export-notes', 'copy-as-map', 'copy-as-map-bare', 'impact', 'toggle-collapse', 'delete-notes', 'delete-notes-branch', 'remove']);
  eq(before.context.b, ['style', 'open-note', 'refit', 'brief-research', 'card-settings', 'add-summary-field', 'summary-add', 'note-style', 'book', 'add-child', 'add-sibling', 'add-other', 'export-notes', 'impact', 'delete-notes', 'remove']);
});

test('delete notes: a card the AI is writing, itself or below a branch, holds it back; an old AIM map has no entry', () => {
  const busy = { aiWriting: id => id === 'b' };
  eq(availability('delete-notes', 'context', ctxFor('b', 'normal', busy)), { ok: false, reasonKey: 'ui.split_busy' });
  eq(availability('delete-notes-branch', 'context', ctxFor('a', 'normal', busy)), { ok: false, reasonKey: 'ui.split_busy' });
  eq(availability('delete-notes', 'context', ctxFor('a', 'normal', busy)), { ok: true }, 'the card alone is free');
  eq(availability('delete-notes-selected', 'more', ctxFor(['b', 'd'], 'normal', busy)), { ok: false, reasonKey: 'ui.split_busy' });
  const mine = /^(copy-as-map|delete-notes)/;
  eq(actionsFor('context', ctxFor('a', 'normal', { aimMap: true })).filter(entry => mine.test(entry.action.id)), []);
  eq(actionsFor('context', ctxFor('b', 'normal')).map(entry => entry.action.id).filter(id => mine.test(id)), ['delete-notes'], 'a card with nothing below it: no branch entries');
  const calls = recorder();
  for (const id of ['copy-as-map', 'copy-as-map-bare', 'delete-notes', 'delete-notes-branch']) action(id).run({ ...ctxFor('a', 'normal'), host: calls.host });
  action('delete-notes-selected').run({ ...ctxFor(['a', 'd'], 'normal'), host: calls.host });
  eq(calls.calls.map(([name, what, flag]) => [name, what.id ?? what, flag]), [['copyAsMap', 'a', false], ['copyAsMap', 'a', true], ['deleteNotes', ['a'], false], ['deleteNotes', ['a'], true], ['deleteNotes', ['a', 'd'], false]]);
});

test('map chat is not offered AI card actions and drops them from a reply', () => {
  const step = S.load('core/steps/map-chat/step.ts', { obsidian });
  const enums = JSON.stringify(step.MAP_CHAT_SCHEMA.properties.actions.items.properties);
  for (const name of ['configure_ai_card', 'run_living_card', 'run_living_all']) assert.ok(!enums.includes(name), name);
  for (const language of ['en', 'zh-TW']) {
    const rendered = step.mapChatStep.render({ message: 'hi', language, context: { json: '{}' } });
    assert.doesNotMatch(rendered, /configure_ai_card|run_living/);
    assert.match(rendered, language === 'en' ? /AI cards are not available/ : /AI 卡功能目前不提供/);
  }
  const reply = JSON.stringify({ reply: 'ok', actions: [
    { kind: 'add_child', parentId: '', title: 'T', content: 'research this' },
    { kind: 'configure_ai_card', nodeId: 'x', content: 'p' },
    { kind: 'run_map_action', action: 'run_living_all', nodeIds: [] }
  ] });
  const parsed = step.mapChatStep.parse(reply, { message: 'hi', language: 'en', context: { json: '{}', ids: ['x'], parents: {}, sourcePaths: [] } });
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.actions.map(item => [item.kind, 'livingPrompt' in item]))), [['add_child', false]]);
});

test('a 白話 tab greys every structure action with its own reason; notes still loading keeps the old one', () => {
  const structure = ['remove', 'edge-add-topic', 'add-topic'].map(id => CARD_ACTIONS.find(action => action.id === id)).filter(Boolean);
  assert.ok(structure.length >= 2);
  for (const action of structure) {
    const ctx = action.scope.includes('card') ? ctxFor('b', 'normal') : ctxFor(null, 'normal');
    assert.equal(action.available({ ...ctx, readOnly: 'plain' }).reasonKey, R.plainTab, action.id);
    assert.equal(action.available({ ...ctx, readOnly: true }).reasonKey, R.readOnly, action.id);
    assert.equal(action.available({ ...ctx, readOnly: 'copy' }).reasonKey, R.folderCopy, action.id);
  }
  const fold = CARD_ACTIONS.find(action => action.id === 'toggle-collapse');
  assert.equal(fold.available({ ...ctxFor('a', 'normal'), readOnly: 'plain' }).ok, true, 'folding is of the view');
  assert.equal(R.plainTab, 'ui.card_action_off_plain_tab');
  assert.match(en[R.folderCopy], /copy/);
  assert.match(zhTW[R.folderCopy], /複製/);
  assert.notEqual(en[R.plainTab], en[R.readOnly]);
  assert.match(zhTW[R.plainTab], /分頁只能看.*原版/);
  // What only looks or marks is named here, so an action added later is refused on a tab until somebody decides it may run there.
  eq(CARD_ACTIONS.filter(action => action.onTab).map(action => action.id), ['open-note', 'related', 'focus-branch', 'leave-focus', 'select-subtopics', 'copy-as-map', 'copy-as-map-bare', 'knowledge-ref-copy', 'impact', 'open-old-version', 'toggle-collapse', 'zoom-fit', 'zoom-reset', 'search', 'shortcuts', 'ai-lock-selected', 'finish-selection']);
  for (const action of CARD_ACTIONS.filter(item => !item.onTab)) {
    const ctx = ctxFor(action.scope.includes('card') ? 'b' : null, 'normal', { readOnly: 'plain' });
    eq(action.available(ctx), { ok: false, reasonKey: R.plainTab }, action.id);
  }
});

test('remove-selected: a card the AI is writing in a picked branch (folded below or picked) holds it back and is named', () => {
  // b sits under a: picking a reaches it even when a is folded.
  const writing = new Set(['b']);
  const ctx = ctxFor(['a', 'd'], 'normal', { aiWriting: id => writing.has(id) });
  eq(availability('remove-selected', 'more', ctx), { ok: false, reasonKey: 'ui.remove_selected_ai_writing_0', reasonArgs: ['B'] });
  writing.clear();
  eq(availability('remove-selected', 'more', ctx), { ok: true });
  // Merging is told first, as before.
  writing.add('a');
  eq(availability('remove-selected', 'more', ctxFor(['a'], 'merging', { aiWriting: id => writing.has(id) })), { ok: false, reasonKey: R.merging });
  assert.equal(S.load('i18n.ts').translate('zh-TW', 'ui.remove_selected_ai_writing_0', '市場'), 'AI 還在處理「市場」。等它做完，或先停止它，再移除卡片');
});
